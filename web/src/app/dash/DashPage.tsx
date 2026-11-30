import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import type { DashClient, DashData } from '../../api/types';
import { Avatar, Badge, Empty, Input, PageTitle, Select, Spinner, Stars } from '../../components/ui';
import { MONTHS } from '../../lib/format';

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const pct = (done: number, goal: number) => (goal > 0 ? Math.round((done / goal) * 100) : null);

type Status = 'completo' | 'andamento' | 'sem_lote' | 'sem_escopo';
const STATUS: Record<Status, { label: string; tone: 'green' | 'amber' | 'red' | 'neutral' }> = {
  completo: { label: '✓ Escopo entregue', tone: 'green' },
  andamento: { label: '◐ Em andamento', tone: 'amber' },
  sem_lote: { label: '✕ Sem lote no mês', tone: 'red' },
  sem_escopo: { label: '– Sem escopo cadastrado', tone: 'neutral' },
};

/** Situação do cliente no mês. "Entregue" = aprovado (pelo cliente ou por prazo). */
function statusOf(c: DashClient): Status {
  if (!c.qty_feed && !c.qty_videos && !c.qty_avulsas && !c.has_stories) return 'sem_escopo';
  if (!c.batches) return 'sem_lote';
  const feedOk = c.feed_approved >= c.qty_feed;
  const videosOk = c.videos_approved >= c.qty_videos;
  const storiesOk = !c.has_stories || c.stories_approved > 0;
  return feedOk && videosOk && storiesOk ? 'completo' : 'andamento';
}

/**
 * Dash: contratado x entregue por cliente no mês, com visão por gestor.
 * Forma: linha de números de destaque + lista de medidores (um por cliente e categoria), em vez de
 * gráfico: cada linha é uma razão contra o seu próprio limite.
 */
export function DashPage() {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [manager, setManager] = useState('');
  const [traffic, setTraffic] = useState('');
  const [status, setStatus] = useState<'' | Status>('');
  const [search, setSearch] = useState('');
  const q = useQuery({ queryKey: ['dash', month, year], queryFn: () => api.get<DashData>(`/api/dashboard?month=${month}&year=${year}`) });
  const all = q.data?.clients ?? [];

  const people = (key: 'manager' | 'traffic_manager') => {
    const m = new Map<number, string>();
    for (const c of all) { const id = c[`${key}_id`]; const name = c[`${key}_name`]; if (id && name) m.set(id, name); }
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  };
  const term = norm(search.trim());
  const rows = useMemo(() => all.filter((c) =>
    (!manager || (manager === 'none' ? !c.manager_id : String(c.manager_id) === manager))
    && (!traffic || (traffic === 'none' ? !c.traffic_manager_id : String(c.traffic_manager_id) === traffic))
    && (!status || statusOf(c) === status)
    && (!term || norm(`${c.name} ${c.manager_name ?? ''} ${c.traffic_manager_name ?? ''}`).includes(term)),
  ), [all, manager, traffic, status, term]);

  const sum = (f: (c: DashClient) => number) => rows.reduce((n, c) => n + f(c), 0);
  const t = {
    feedGoal: sum((c) => c.qty_feed), feedDone: sum((c) => c.feed_approved), feedAuto: sum((c) => c.feed_auto), feedPending: sum((c) => c.feed_pending),
    videoGoal: sum((c) => c.qty_videos), videoDone: sum((c) => c.videos_approved),
    approved: sum((c) => c.feed_approved + c.videos_approved + c.stories_approved),
    auto: sum((c) => c.feed_auto + c.videos_auto + c.stories_auto),
    rejections: sum((c) => c.rejections),
    noBatch: rows.filter((c) => statusOf(c) === 'sem_lote').length,
    done: rows.filter((c) => statusOf(c) === 'completo').length,
  };
  const rated = rows.filter((c) => c.rating != null);
  const rating = rated.length ? rated.reduce((n, c) => n + c.rating!, 0) / rated.length : null;

  // resumo por gestor responsável, dentro do recorte filtrado
  const byManager = useMemo(() => {
    const m = new Map<string, { name: string; clients: number; goal: number; done: number; pending: number; rejections: number; done_clients: number; ratings: number[] }>();
    for (const c of rows) {
      const k = c.manager_name ?? 'Sem responsável';
      const g = m.get(k) ?? { name: k, clients: 0, goal: 0, done: 0, pending: 0, rejections: 0, done_clients: 0, ratings: [] };
      g.clients++; g.goal += c.qty_feed; g.done += c.feed_approved; g.pending += c.feed_pending; g.rejections += c.rejections;
      if (statusOf(c) === 'completo') g.done_clients++;
      if (c.rating != null) g.ratings.push(c.rating);
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.clients - a.clients);
  }, [rows]);

  const years = [year - 1, year, year + 1];
  const filtered = !!(manager || traffic || status || term);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <PageTitle>Dash</PageTitle>
        <span className="text-sm text-neutral-500">contratado x entregue no mês · entregue = arte aprovada</span>
      </div>
      {/* filtros em uma linha, acima de tudo */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-36 shrink-0"><Select value={month} onChange={(e) => setMonth(Number(e.target.value))}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select></div>
        <div className="w-24 shrink-0"><Select value={year} onChange={(e) => setYear(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</Select></div>
        <div className="w-52 shrink-0"><Select value={manager} onChange={(e) => setManager(e.target.value)} title="Gestor responsável"><option value="">Todos os responsáveis</option>{people('manager').map(([id, n]) => <option key={id} value={id}>{n}</option>)}<option value="none">Sem responsável</option></Select></div>
        <div className="w-60 shrink-0"><Select value={traffic} onChange={(e) => setTraffic(e.target.value)} title="Gestor de tráfego"><option value="">Todos os gestores de tráfego</option>{people('traffic_manager').map(([id, n]) => <option key={id} value={id}>{n}</option>)}<option value="none">Sem gestor de tráfego</option></Select></div>
        <div className="w-52 shrink-0"><Select value={status} onChange={(e) => setStatus(e.target.value as any)} title="Situação"><option value="">Todas as situações</option>{(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s}>{STATUS[s].label.slice(2)}</option>)}</Select></div>
        <div className="w-56 shrink-0"><Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar cliente…" /></div>
        {filtered && <button className="text-xs text-neutral-500 underline" onClick={() => { setManager(''); setTraffic(''); setStatus(''); setSearch(''); }}>limpar filtros</button>}
      </div>

      {q.isLoading ? <Spinner /> : !all.length ? <Empty>Nenhum cliente cadastrado.</Empty> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Tile label="Clientes" value={rows.length} note={`${t.done} com escopo entregue`} />
            <Tile label="Artes de feed aprovadas" value={t.feedDone} note={t.feedGoal ? `de ${t.feedGoal} contratadas · ${pct(t.feedDone, t.feedGoal)}%` : 'sem escopo cadastrado'} meter={t.feedGoal ? t.feedDone / t.feedGoal : undefined} />
            <Tile label="Vídeos aprovados" value={t.videoDone} note={t.videoGoal ? `de ${t.videoGoal} contratados · ${pct(t.videoDone, t.videoGoal)}%` : 'nenhum contratado'} meter={t.videoGoal ? t.videoDone / t.videoGoal : undefined} />
            <Tile label="Aprovadas por prazo" value={t.auto} note={t.approved ? `${pct(t.auto, t.approved)}% das aprovadas, sem resposta do cliente` : 'nenhuma aprovação ainda'} />
            <Tile label="Recusas no mês" value={t.rejections} note={`${t.feedPending} arte${t.feedPending === 1 ? '' : 's'} de feed aguardando o cliente`} />
            <Tile label="Nota média" value={rating != null ? rating.toFixed(1) : '—'} note={rated.length ? `${rated.length} cliente${rated.length === 1 ? '' : 's'} avaliaram · ${t.noBatch} sem lote` : `sem avaliações · ${t.noBatch} sem lote`} />
          </div>

          <section className="overflow-hidden rounded-xl bg-white ring-1 ring-neutral-200">
            <h2 className="display px-4 pt-3 text-xl">Por gestor responsável</h2>
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-neutral-500">
                <tr><th className="px-4 py-2">Gestor</th><th className="px-4 py-2 text-right">Clientes</th><th className="px-4 py-2">Feed aprovado / contratado</th><th className="px-4 py-2 text-right">Aguardando cliente</th><th className="px-4 py-2 text-right">Recusas</th><th className="px-4 py-2 text-right">Escopo entregue</th><th className="px-4 py-2 text-right">Nota</th></tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {byManager.map((g) => (
                  <tr key={g.name}>
                    <td className="px-4 py-2 font-medium">{g.name}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{g.clients}</td>
                    <td className="px-4 py-2"><Meter done={g.done} goal={g.goal} wide /></td>
                    <td className="px-4 py-2 text-right tabular-nums">{g.pending}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{g.rejections}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{g.done_clients} de {g.clients}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{g.ratings.length ? (g.ratings.reduce((a, b) => a + b, 0) / g.ratings.length).toFixed(1) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="overflow-x-auto rounded-xl bg-white ring-1 ring-neutral-200">
            <div className="flex flex-wrap items-baseline gap-2 px-4 pt-3">
              <h2 className="display text-xl">Por cliente</h2>
              <span className="text-xs text-neutral-500">{rows.length} de {all.length} · {MONTHS[month - 1]} de {year}</span>
            </div>
            {!rows.length ? <div className="p-6 text-center text-sm text-neutral-500">Nenhum cliente com esses filtros.</div> : (
              <table className="w-full min-w-[1040px] text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-neutral-500">
                  <tr><th className="px-4 py-2">Cliente</th><th className="px-4 py-2">Responsável</th><th className="px-4 py-2">Artes de feed</th><th className="px-4 py-2">Vídeos</th><th className="px-4 py-2">Stories</th><th className="px-4 py-2">Avulsas</th><th className="px-4 py-2 text-right">Recusas</th><th className="px-4 py-2">Nota</th></tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {rows.map((c) => {
                    const s = STATUS[statusOf(c)];
                    return (
                      <tr key={c.id} className="align-top hover:bg-neutral-50">
                        <td className="px-4 py-2.5">
                          <div className="flex items-start gap-2">
                            <Avatar src={c.logo_url} name={c.name} size={28} />
                            <div className="min-w-0">
                              {c.deleted_at ? <span className="font-medium">{c.name} <Badge tone="red">removido</Badge></span> : <Link to={`/app/clientes/${c.id}`} className="font-medium hover:underline">{c.name}</Link>}
                              <div className="mt-0.5"><Badge tone={s.tone}>{s.label}</Badge>{c.batches > 0 && c.batches_sent === 0 && <span className="ml-1 text-xs text-neutral-500">link ainda não enviado</span>}</div>
                              {c.notes && <div className="mt-0.5 max-w-56 truncate text-xs text-neutral-500" title={c.notes}>{c.notes}</div>}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-neutral-700">{c.manager_name ?? <span className="text-neutral-400">sem responsável</span>}{c.traffic_manager_name && <div className="text-xs text-neutral-500">tráfego: {c.traffic_manager_name}</div>}</td>
                        <td className="px-4 py-2.5"><Meter done={c.feed_approved} goal={c.qty_feed} detail={detail(c.feed_total, c.feed_pending, c.feed_rejected, c.feed_auto)} /></td>
                        <td className="px-4 py-2.5"><Meter done={c.videos_approved} goal={c.qty_videos} detail={detail(c.videos_total, c.videos_pending, c.videos_rejected, c.videos_auto)} /></td>
                        <td className="px-4 py-2.5 text-neutral-700">{c.has_stories ? <>{c.stories_approved} aprovado{c.stories_approved === 1 ? '' : 's'}<div className="text-xs text-neutral-500">contratado</div></> : c.stories_total ? <>{c.stories_approved} aprovado{c.stories_approved === 1 ? '' : 's'}<div className="text-xs text-neutral-500">fora do escopo</div></> : <span className="text-neutral-400">não contratado</span>}</td>
                        <td className="px-4 py-2.5 text-neutral-700">{c.qty_avulsas ? <>{c.qty_avulsas} contratada{c.qty_avulsas === 1 ? '' : 's'}<div className="text-xs text-neutral-500">entrega ainda não medida</div></> : <span className="text-neutral-400">—</span>}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{c.rejections || <span className="text-neutral-400">0</span>}</td>
                        <td className="px-4 py-2.5">{c.rating != null ? <span className="flex items-center gap-1.5"><span className="tabular-nums">{c.rating.toFixed(1)}</span><Stars value={Math.round(c.rating)} size={12} /></span> : <span className="text-neutral-400">—</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>
          <p className="text-xs text-neutral-500">Feed = artes estáticas e carrosséis. Vídeos = vídeos do lote e vídeos para análise. Conta o mês do lote; lotes arquivados ficam de fora. "Aprovadas por prazo" são as que o sistema aprovou sozinho porque o cliente não respondeu.</p>
        </>
      )}
    </div>
  );
}

/** O que está por trás do número: enviadas, aguardando o cliente, com ajuste pedido e aprovadas por prazo. */
function detail(total: number, pending: number, rejected: number, auto: number) {
  if (!total) return 'nada enviado';
  return [`${total} enviada${total === 1 ? '' : 's'}`, pending > 0 && `${pending} aguardando`, rejected > 0 && `${rejected} com ajuste`, auto > 0 && `${auto} por prazo`].filter(Boolean).join(' · ');
}

/** Número de destaque. O medidor opcional mostra a razão contra o contratado. */
function Tile({ label, value, note, meter }: { label: string; value: number | string; note?: string; meter?: number }) {
  return (
    <div className="rounded-xl bg-white p-4 ring-1 ring-neutral-200">
      <div className="text-xs text-neutral-500">{label}</div>
      <div className="mt-1 text-3xl font-semibold tabular-nums text-neutral-900">{value}</div>
      {meter != null && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-brand-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${Math.min(100, Math.round(meter * 100))}%` }} /></div>}
      {note && <div className="mt-1.5 text-xs text-neutral-500">{note}</div>}
    </div>
  );
}

/**
 * Medidor de uma razão contra o seu limite (aprovado / contratado). A trilha é um tom mais claro
 * do mesmo verde do preenchimento; os números ficam em tinta neutra, nunca na cor da barra.
 */
function Meter({ done, goal, detail, wide }: { done: number; goal: number; detail?: string; wide?: boolean }) {
  if (!goal) return <div className="text-neutral-700">{done > 0 ? <>{done} aprovada{done === 1 ? '' : 's'}<div className="text-xs text-neutral-500">sem meta no escopo</div></> : <span className="text-neutral-400">não contratado</span>}</div>;
  const ratio = Math.min(1, done / goal);
  return (
    <div className={wide ? 'max-w-xs' : 'w-40'} title={`${done} de ${goal} (${Math.round((done / goal) * 100)}%)${detail ? ` · ${detail}` : ''}`}>
      <div className="flex items-baseline justify-between gap-2 tabular-nums"><span className="font-medium text-neutral-900">{done} <span className="font-normal text-neutral-500">de {goal}</span></span><span className="text-xs text-neutral-500">{Math.round((done / goal) * 100)}%</span></div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-brand-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${ratio * 100}%` }} /></div>
      {detail && <div className="mt-1 text-xs text-neutral-500">{detail}</div>}
    </div>
  );
}
