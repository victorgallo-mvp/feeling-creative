import { Router } from 'express';
import { z } from 'zod';
import { query, one, tx } from '../db.js';
import { notFound, badRequest } from '../errors.js';
import { logEvent } from '../services/events.js';
import { creativesOfBatch } from '../services/creativeQueries.js';
import { recomputeBatchStatus } from '../services/batchStatus.js';
import { storage } from '../services/storage/index.js';

/** Rotas do link do cliente: sem login, o token é a única credencial. */
export const publicRouter = Router();

async function loadBatch(token: string) {
  if (!token || token.length < 24) throw notFound('Link inválido');
  const b = await one(
    `SELECT b.*, c.name AS client_name, c.logo_key, c.instagram_handle
       FROM batches b JOIN clients c ON c.id = b.client_id
      WHERE b.link_token = $1 AND c.deleted_at IS NULL`, [token]);
  if (!b) throw notFound('Esse link não existe ou foi substituído. Peça um novo link para a agência.');
  if (b.archived_at) throw notFound('Este lote foi arquivado pela agência. Se precisar, peça um novo link.');
  return b;
}

publicRouter.get('/:token', async (req, res) => {
  const b = await loadBatch(req.params.token);
  if (!b.viewed_at) {
    await tx(async (db) => {
      // RETURNING garante um único evento mesmo com dois GETs simultâneos na primeira abertura
      const r = await query(`UPDATE batches SET viewed_at = now() WHERE id = $1 AND viewed_at IS NULL RETURNING id`, [b.id], db);
      if (r.length) await logEvent({ batch_id: b.id, kind: 'link_viewed', payload: { ua: req.headers['user-agent'] ?? null } }, db);
    });
  }
  const creatives = await creativesOfBatch(b.id);
  res.json({
    client: { name: b.client_name, logo_url: b.logo_key ? storage.url(b.logo_key) : null, instagram_handle: b.instagram_handle },
    batch: {
      id: b.id, month: b.month, year: b.year, title: b.title ?? null, kind: b.kind, submitted_at: b.submitted_at,
      feedback: b.feedback_rating ? { rating: b.feedback_rating, comment: b.feedback_comment, at: b.feedback_at } : null,
    },
    creatives: creatives.map((c) => ({
      id: c.id, type: c.type, caption: c.caption, scheduled_date: c.scheduled_date, status: c.status,
      version: c.current_version, decision: c.decision, notes: c.notes,
      assets: c.assets.map((a) => ({ id: a.id, url: a.url, thumb_url: a.thumb_url, mime: a.mime, width: a.width, height: a.height })),
    })),
  });
});

const decisionSchema = z.object({
  creative_id: z.number().int(),
  version: z.number().int(),
  action: z.enum(['approved', 'rejected']),
  reason_category: z.enum(['texto_legenda', 'identidade_visual', 'imagem', 'outro']).optional().nullable(),
  comment: z.string().max(2000).optional().nullable(),
  // só em vídeo para análise: pontos do vídeo que precisam de ajuste
  notes: z.array(z.object({ time_seconds: z.number().min(0).max(86400), text: z.string().trim().min(1).max(500) })).max(100).optional(),
});

/**
 * Envio das respostas. As decisões (aprovar / pedir ajustes) ficam como rascunho no aparelho do
 * cliente e só passam a valer aqui, junto com o feedback obrigatório (nota de 1 a 5 e uma frase).
 * Sem enviar, a agência continua vendo tudo como pendente. Tudo entra numa única transação: ou
 * todas as respostas e o feedback são gravados, ou nada é.
 */
publicRouter.post('/:token/submit', async (req, res) => {
  const b = await loadBatch(req.params.token);
  const fb = z.object({
    rating: z.coerce.number().int().min(1).max(5),
    comment: z.string().trim().min(3).max(1000),
  }).safeParse(req.body ?? {});
  if (!fb.success) {
    const field = fb.error.issues[0]?.path[0];
    throw badRequest(field === 'comment' ? 'Escreva uma frase sobre como foi a experiência (mín. 3 caracteres).' : 'Avalie a experiência de 1 a 5 estrelas.');
  }
  const { decisions } = z.object({ decisions: z.array(decisionSchema).max(300).default([]) }).parse(req.body ?? {});

  const result = await tx(async (db) => {
    for (const d of decisions) {
      const cr = await one(`SELECT * FROM creatives WHERE id = $1 AND batch_id = $2 FOR UPDATE`, [d.creative_id, b.id], db);
      // arte removida, ou já respondida (outro aparelho, auto-aprovação): a resposta deste envio não se aplica
      if (!cr || cr.status !== 'pending') continue;
      if (cr.current_version !== d.version) throw badRequest('Uma das artes recebeu uma versão nova. Recarregue a página e responda de novo.');
      const review = cr.type === 'video_analise';
      const comment = d.comment?.trim() || null;
      const notes = review ? d.notes ?? [] : [];
      let reason: string | null = null;
      if (d.action === 'rejected') {
        // vídeo para análise não tem categoria: o que precisa mudar está nas marcações e/ou no comentário
        if (review) {
          if (!notes.length && !comment) throw badRequest('No vídeo com pedido de ajustes, marque os pontos ou escreva um comentário.');
          reason = d.reason_category ?? 'outro';
        } else {
          if (!d.reason_category) throw badRequest('Escolha um motivo para cada recusa.');
          reason = d.reason_category;
        }
      }
      await query(`UPDATE creatives SET status = $2 WHERE id = $1`, [cr.id, d.action], db);
      await query(
        `INSERT INTO decisions (creative_id, version, action, reason_category, comment, source, decided_at)
         VALUES ($1,$2,$3,$4,$5,'client', now())
         ON CONFLICT (creative_id, version) DO UPDATE SET action = EXCLUDED.action, reason_category = EXCLUDED.reason_category, comment = EXCLUDED.comment, source = 'client', decided_at = now()`,
        [cr.id, d.version, d.action, reason, comment], db,
      );
      if (review) {
        await query(`DELETE FROM creative_notes WHERE creative_id = $1 AND version = $2`, [cr.id, d.version], db);
        for (const n of notes) {
          await query(`INSERT INTO creative_notes (creative_id, version, time_seconds, text) VALUES ($1,$2,$3,$4)`, [cr.id, d.version, Math.round(n.time_seconds * 100) / 100, n.text], db);
        }
      }
      await logEvent({
        batch_id: b.id, creative_id: cr.id,
        kind: d.action === 'approved' ? 'creative_approved' : 'creative_rejected',
        payload: { version: d.version, reason_category: reason, comment, ...(review ? { notes: notes.length } : {}) },
      }, db);
    }
    const [c] = await query(
      `SELECT count(*) FILTER (WHERE status IN ('approved','auto_approved'))::int AS approved,
              count(*) FILTER (WHERE status = 'rejected')::int AS rejected,
              count(*) FILTER (WHERE status = 'pending')::int AS pending
         FROM creatives WHERE batch_id = $1`, [b.id], db);
    if (c.pending > 0) throw badRequest(`Ainda há ${c.pending} ${b.kind === 'video' ? 'vídeo(s)' : 'arte(s)'} sem resposta.`);
    await query(
      `UPDATE batches SET submitted_at = now(), feedback_rating = $2, feedback_comment = $3, feedback_at = now(), feedback_read_at = NULL WHERE id = $1`,
      [b.id, fb.data.rating, fb.data.comment], db,
    );
    await logEvent({ batch_id: b.id, kind: 'batch_submitted', payload: { ...c, rating: fb.data.rating, comment: fb.data.comment } }, db);
    return c;
  });
  await recomputeBatchStatus(b.id);
  res.json({ ok: true, ...result });
});
