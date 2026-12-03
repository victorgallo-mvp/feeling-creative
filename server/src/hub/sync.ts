import cron from 'node-cron';
import { query } from '../db.js';
import { config } from '../config.js';
import { hub, hubBlockedInDev, hubEnabled, SISTEMA } from './client.js';
import { alertPayload, applyPrecedence, backoffMinutes, hashOf, inWindow, planPayload, type AlertInput, type LotRow } from './aggregate.js';

/**
 * Envio para o Feeling Hub. Este job só LÊ as tabelas do sistema (clients, batches, creatives,
 * decisions) e só ESCREVE nas tabelas hub_*. Ele compara o estado atual com o último enviado
 * (hash) e manda apenas o que mudou; por isso rodar duas vezes não duplica nada, e excluir ou
 * arquivar um lote também é percebido. Qualquer falha fica em log e em last_error e é tentada de
 * novo depois: nada aqui chega às rotas nem ao link do cliente.
 */

type Row = LotRow & { client_id: number; month: number; year: number };
const lotUrl = (id: number) => `${config.frontendUrl}/app/lotes/${id}`;
const errText = (e: unknown) => String((e as any)?.message ?? e).slice(0, 500);

let mapRefreshedAt = 0;

/** O de-para mora no hub (refs do sistema "aprovacao"); aqui fica só uma cópia para o job. */
async function refreshMap(now: Date) {
  if (now.getTime() - mapRefreshedAt < 10 * 60_000) return;
  const clients = await hub<{ id: number; refs?: Record<string, string[]> }[]>('GET', '/clients?status=todos');
  const pairs: [number, number][] = [];
  for (const c of clients) for (const ext of c.refs?.[SISTEMA] ?? []) if (/^\d+$/.test(String(ext))) pairs.push([Number(ext), c.id]);
  for (const [clientId, hubId] of pairs) {
    await query(
      `INSERT INTO hub_client_map (client_id, hub_client_id) VALUES ($1,$2)
       ON CONFLICT (client_id) DO UPDATE SET hub_client_id = EXCLUDED.hub_client_id, updated_at = now()
       WHERE hub_client_map.hub_client_id <> EXCLUDED.hub_client_id`, [clientId, hubId]);
  }
  await query(`DELETE FROM hub_client_map WHERE NOT (client_id = ANY($1::int[]))`, [pairs.map((p) => p[0])]);
  mapRefreshedAt = now.getTime();
}

export async function runHubSync(now = new Date()) {
  const out = { plans: 0, alerts: 0, errors: 0 };
  try { await refreshMap(now); } catch (e) { console.error('[hub] de-para não atualizado, usando a cópia local:', errText(e)); }

  const map = new Map((await query<{ client_id: number; hub_client_id: number }>(`SELECT client_id, hub_client_id FROM hub_client_map`)).map((r) => [r.client_id, r.hub_client_id]));
  if (!map.size) return out;

  const lots = await query<Row>(
    `SELECT b.id, b.client_id, b.month, b.year, b.title, b.kind, b.kanban_status, b.feedback_rating,
            count(cr.id)::int AS total,
            count(cr.id) FILTER (WHERE cr.status IN ('approved','auto_approved'))::int AS approved,
            count(cr.id) FILTER (WHERE cr.status = 'auto_approved')::int AS auto,
            count(cr.id) FILTER (WHERE cr.status = 'rejected')::int AS rejected,
            count(cr.id) FILTER (WHERE cr.status = 'pending')::int AS pending
       FROM batches b
       JOIN clients c ON c.id = b.client_id AND c.deleted_at IS NULL
       JOIN hub_client_map m ON m.client_id = b.client_id
       LEFT JOIN creatives cr ON cr.batch_id = b.id
      WHERE b.archived_at IS NULL
      GROUP BY b.id`);

  // ---- produção por cliente e mês ----
  const groups = new Map<string, Row[]>();
  for (const l of lots) if (inWindow(l.year, l.month, now)) {
    const k = `${l.client_id}:${l.year}:${l.month}`;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  const states = await query<{ client_id: number; year: number; month: number; hash: string | null; attempts: number; next_try_at: Date | null }>(`SELECT * FROM hub_sync_state`);
  const stateOf = new Map(states.map((s) => [`${s.client_id}:${s.year}:${s.month}`, s]));
  // mês já enviado que ficou sem lote: precisa limpar o detalhe no hub
  for (const s of states) {
    const k = `${s.client_id}:${s.year}:${s.month}`;
    if (s.hash && map.has(s.client_id) && inWindow(s.year, s.month, now) && !groups.has(k)) groups.set(k, []);
  }

  const hubPlans = new Map<string, Map<number, string>>(); // mês -> (cliente do hub -> status), lido uma vez por rodada
  const hubStatus = async (ym: string, hubClientId: number) => {
    if (!hubPlans.has(ym)) {
      const list = await hub<{ client_id: number; status: string }[]>('GET', `/content-plans?month=${ym}`);
      hubPlans.set(ym, new Map(list.map((p) => [p.client_id, p.status])));
    }
    return hubPlans.get(ym)!.get(hubClientId) ?? null;
  };

  for (const [k, rows] of groups) {
    const [clientId, year, month] = k.split(':').map(Number);
    const st = stateOf.get(k);
    const payload = planPayload(rows, lotUrl);
    const hash = hashOf(payload);
    if (st?.hash === hash) continue;
    if (st?.next_try_at && st.next_try_at > now) continue;
    const ym = `${year}-${String(month).padStart(2, '0')}`;
    try {
      const hubId = map.get(clientId)!;
      const body = applyPrecedence(payload, await hubStatus(ym, hubId));
      if (body) { await hub('PUT', `/content-plans/by-client/${hubId}/${ym}`, body); out.plans++; }
      await query(
        `INSERT INTO hub_sync_state (client_id, year, month, hash, sent_at, attempts, next_try_at, last_error) VALUES ($1,$2,$3,$4,now(),0,NULL,NULL)
         ON CONFLICT (client_id, year, month) DO UPDATE SET hash = EXCLUDED.hash, sent_at = now(), attempts = 0, next_try_at = NULL, last_error = NULL`,
        [clientId, year, month, hash]);
    } catch (e) {
      out.errors++;
      const attempts = (st?.attempts ?? 0) + 1;
      await query(
        `INSERT INTO hub_sync_state (client_id, year, month, attempts, next_try_at, last_error) VALUES ($1,$2,$3,$4, $5::timestamptz + ($6 || ' minutes')::interval, $7)
         ON CONFLICT (client_id, year, month) DO UPDATE SET attempts = EXCLUDED.attempts, next_try_at = EXCLUDED.next_try_at, last_error = EXCLUDED.last_error`,
        [clientId, year, month, attempts, now, backoffMinutes(attempts), errText(e)]);
    }
  }

  // ---- pedido de ajuste vira alerta na linha do tempo do cliente ----
  const alerts = await query<{ batch_id: number; hub_client_id: number; status: string; hash: string | null; payload: any; attempts: number; next_try_at: Date | null }>(`SELECT * FROM hub_alert_state`);
  const alertOf = new Map(alerts.map((a) => [a.batch_id, a]));
  const lotOf = new Map(lots.map((l) => [l.id, l]));
  const wanted = new Map<number, { hubId: number; body: ReturnType<typeof alertPayload> }>();

  const rejectedLots = lots.filter((l) => l.rejected > 0 && (inWindow(l.year, l.month, now) || alertOf.has(l.id)));
  const reasons = rejectedLots.length ? await query<{ batch_id: number; category: string | null; comment: string | null }>(
    `SELECT cr.batch_id, d.reason_category AS category, d.comment
       FROM creatives cr JOIN decisions d ON d.creative_id = cr.id AND d.version = cr.current_version AND d.action = 'rejected'
      WHERE cr.status = 'rejected' AND cr.batch_id = ANY($1::int[]) ORDER BY cr.sort_order, cr.id`, [rejectedLots.map((l) => l.id)]) : [];
  const input = (l: Row): AlertInput => ({
    batch: { id: l.id, title: l.title, kind: l.kind, month: l.month, year: l.year, feedback_rating: l.feedback_rating },
    total: l.total, rejected: l.rejected, pending: l.pending, reasons: reasons.filter((r) => r.batch_id === l.id),
  });
  for (const l of rejectedLots) wanted.set(l.id, { hubId: map.get(l.client_id)!, body: alertPayload(input(l), 'aberto', lotUrl(l.id)) });
  for (const a of alerts) {
    if (a.status !== 'aberto' || wanted.has(a.batch_id)) continue;
    const l = lotOf.get(a.batch_id);
    if (l && l.pending > 0) wanted.set(l.id, { hubId: a.hub_client_id, body: alertPayload(input(l), 'aberto', lotUrl(l.id)) });
    else if (l) wanted.set(l.id, { hubId: a.hub_client_id, body: alertPayload(input(l), 'tratado', lotUrl(l.id)) });
    // lote excluído, arquivado ou de cliente removido: fecha com o que foi publicado por último
    else if (a.payload) wanted.set(a.batch_id, { hubId: a.hub_client_id, body: { ...a.payload, body: 'Lote encerrado no sistema de aprovação.', data: { ...a.payload.data, status: 'tratado' } } });
  }

  for (const [batchId, w] of wanted) {
    const st = alertOf.get(batchId);
    const hash = hashOf(w.body);
    if (st?.hash === hash) continue;
    if (st?.next_try_at && st.next_try_at > now) continue;
    try {
      await hub('POST', `/clients/${w.hubId}/activities`, w.body);
      out.alerts++;
      await query(
        `INSERT INTO hub_alert_state (batch_id, hub_client_id, status, hash, payload, sent_at) VALUES ($1,$2,$3,$4,$5,now())
         ON CONFLICT (batch_id) DO UPDATE SET status = EXCLUDED.status, hash = EXCLUDED.hash, payload = EXCLUDED.payload, sent_at = now(), attempts = 0, next_try_at = NULL, last_error = NULL`,
        [batchId, w.hubId, w.body.data.status, hash, JSON.stringify(w.body)]);
    } catch (e) {
      out.errors++;
      const attempts = (st?.attempts ?? 0) + 1;
      // sem registro anterior, guarda como "pendente" (nada foi publicado ainda) só para controlar as tentativas
      await query(
        `INSERT INTO hub_alert_state (batch_id, hub_client_id, status, attempts, next_try_at, last_error) VALUES ($1,$2,'pendente',$3, $4::timestamptz + ($5 || ' minutes')::interval, $6)
         ON CONFLICT (batch_id) DO UPDATE SET attempts = EXCLUDED.attempts, next_try_at = EXCLUDED.next_try_at, last_error = EXCLUDED.last_error`,
        [batchId, w.hubId, attempts, now, backoffMinutes(attempts), errText(e)]);
    }
  }
  return out;
}

/** Agenda o envio a cada 2 minutos. Sem HUB_URL + HUB_API_KEY não faz nada. */
export function scheduleHubSync() {
  if (hubBlockedInDev) return console.log('Integração com o Feeling Hub BLOQUEADA: ambiente local não envia para o hub de produção');
  if (!hubEnabled) return console.log('Integração com o Feeling Hub desligada (sem HUB_URL / HUB_API_KEY)');
  let running = false;
  cron.schedule('*/2 * * * *', async () => {
    if (running) return;
    running = true;
    try {
      const r = await runHubSync();
      if (r.plans || r.alerts || r.errors) console.log(`[hub] produção enviada: ${r.plans} · alertas: ${r.alerts} · falhas: ${r.errors}`);
    } catch (e) {
      console.error('[hub] erro no envio', errText(e));
    } finally { running = false; }
  });
  console.log('Integração com o Feeling Hub ligada: envio a cada 2 minutos');
}
