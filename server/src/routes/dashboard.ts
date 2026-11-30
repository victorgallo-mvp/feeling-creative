import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { storage } from '../services/storage/index.js';

/**
 * Dash: contratado x entregue por cliente em um mês. "Entregue" = arte aprovada (pelo cliente ou
 * por prazo). O mês é o do lote. Lotes arquivados ficam de fora.
 *
 * Como cada categoria do escopo é medida:
 * - feed    = artes dos tipos estática e carrossel
 * - vídeos  = tipos vídeo e vídeo para análise
 * - stories = tipo story (o escopo só diz sim/não)
 * - avulsas = ainda não há marcação na arte; o dash mostra só o contratado
 *
 * Cliente removido aparece até o mês da remoção (mesma regra do Kanban).
 */
export const dashboardRouter = Router();
dashboardRouter.use(requireAuth);

const group = (name: string, types: string) => `
  count(cr.id) FILTER (WHERE cr.type IN (${types}))::int AS ${name}_total,
  count(cr.id) FILTER (WHERE cr.type IN (${types}) AND cr.status IN ('approved','auto_approved'))::int AS ${name}_approved,
  count(cr.id) FILTER (WHERE cr.type IN (${types}) AND cr.status = 'auto_approved')::int AS ${name}_auto,
  count(cr.id) FILTER (WHERE cr.type IN (${types}) AND cr.status = 'pending')::int AS ${name}_pending,
  count(cr.id) FILTER (WHERE cr.type IN (${types}) AND cr.status = 'rejected')::int AS ${name}_rejected`;

dashboardRouter.get('/', async (req, res) => {
  const now = new Date();
  const q = z.object({
    month: z.coerce.number().int().min(1).max(12).default(now.getMonth() + 1),
    year: z.coerce.number().int().min(2020).max(2100).default(now.getFullYear()),
  }).parse(req.query);

  const rows = await query(`
    SELECT c.id, c.name, c.logo_key, c.instagram_handle, c.deleted_at,
           c.manager_id, m.name AS manager_name, c.traffic_manager_id, t.name AS traffic_manager_name,
           c.qty_feed, c.qty_avulsas, c.qty_videos, c.has_stories, c.notes,
           a.*, coalesce(f.batches, 0) AS batches, coalesce(f.batches_sent, 0) AS batches_sent, coalesce(f.batches_submitted, 0) AS batches_submitted,
           f.rating, coalesce(r.rejections, 0) AS rejections
      FROM clients c
      LEFT JOIN users m ON m.id = c.manager_id
      LEFT JOIN users t ON t.id = c.traffic_manager_id
      LEFT JOIN LATERAL (
        SELECT ${group('feed', `'estatica','carrossel'`)},
               ${group('videos', `'video','video_analise'`)},
               ${group('stories', `'story'`)}
          FROM batches b JOIN creatives cr ON cr.batch_id = b.id
         WHERE b.client_id = c.id AND b.month = $1 AND b.year = $2 AND b.archived_at IS NULL
      ) a ON true
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS batches,
               count(*) FILTER (WHERE link_sent_at IS NOT NULL)::int AS batches_sent,
               count(*) FILTER (WHERE submitted_at IS NOT NULL)::int AS batches_submitted,
               round(avg(feedback_rating)::numeric, 1)::float AS rating
          FROM batches WHERE client_id = c.id AND month = $1 AND year = $2 AND archived_at IS NULL
      ) f ON true
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS rejections
          FROM events e JOIN batches b ON b.id = e.batch_id
         WHERE b.client_id = c.id AND b.month = $1 AND b.year = $2 AND b.archived_at IS NULL AND e.kind = 'creative_rejected'
      ) r ON true
     WHERE c.deleted_at IS NULL OR ($2, $1) <= (
             extract(year FROM c.deleted_at AT TIME ZONE 'America/Sao_Paulo')::int,
             extract(month FROM c.deleted_at AT TIME ZONE 'America/Sao_Paulo')::int)
     ORDER BY c.name`, [q.month, q.year]);

  res.json({
    month: q.month, year: q.year,
    clients: rows.map(({ logo_key, ...r }) => ({ ...r, logo_url: logo_key ? storage.url(logo_key) : null })),
  });
});
