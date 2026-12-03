import { createHash } from 'node:crypto';

/**
 * Regras puras da integração: transformam o que já existe no banco (lotes e artes) no que o hub
 * recebe. Nada aqui lê ou grava; por isso é o que os testes cobrem.
 */

export interface LotRow {
  id: number;
  title: string | null;
  kind: 'artes' | 'video';
  kanban_status: 'briefing' | 'em_producao' | 'enviado_aprovacao' | 'aprovado' | 'programado';
  feedback_rating: number | null;
  total: number;
  approved: number; // inclui aprovadas por prazo
  auto: number;
  rejected: number;
  pending: number;
}

export type Estado = 'nao_enviado' | 'aguardando' | 'com_ajustes' | 'aprovado' | 'programado';
export type HubStatus = 'em_producao' | 'aprovado' | 'programado';

export interface PlanPayload {
  status?: HubStatus;
  approval: string;
  data: {
    estado: Estado;
    lotes: { id: number; titulo: string | null; tipo: string; status: string; url: string; enviadas: number; aprovadas: number; recusadas: number; pendentes: number }[];
    nota_media: number | null;
  };
}

const pl = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Estado da produção de um cliente em um mês, somando todos os lotes não arquivados. */
export function planPayload(lots: LotRow[], lotUrl: (id: number) => string): PlanPayload {
  const sum = (k: 'total' | 'approved' | 'auto' | 'rejected' | 'pending') => lots.reduce((a, l) => a + l[k], 0);
  const total = sum('total'), approved = sum('approved'), auto = sum('auto'), rejected = sum('rejected'), pending = sum('pending');
  const ratings = lots.map((l) => l.feedback_rating).filter((r): r is number => r != null);
  const data = {
    lotes: [...lots].sort((a, b) => a.id - b.id).map((l) => ({
      id: l.id, titulo: l.title, tipo: l.kind, status: l.kanban_status === 'briefing' ? 'em_producao' : l.kanban_status, url: lotUrl(l.id),
      enviadas: l.total, aprovadas: l.approved, recusadas: l.rejected, pendentes: l.pending,
    })),
    nota_media: ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : null,
  };
  // mês que já foi enviado e ficou sem lote (excluído ou arquivado): limpa o detalhe, não mexe no status
  if (!lots.length) return { approval: 'Sem lote no sistema de aprovação', data: { estado: 'nao_enviado', ...data } };

  const itens = pl(total, 'item', 'itens');
  if (lots.every((l) => l.kanban_status === 'programado')) {
    return { status: 'programado', approval: `Aprovado e programado · ${itens}`, data: { estado: 'programado', ...data } };
  }
  if (lots.every((l) => l.kanban_status === 'aprovado' || l.kanban_status === 'programado')) {
    const prazo = auto ? ` (${auto} por prazo)` : '';
    return { status: 'aprovado', approval: `Aprovado pelo cliente · ${itens}${prazo}`, data: { estado: 'aprovado', ...data } };
  }
  if (rejected > 0) {
    return { status: 'em_producao', approval: `Com pedido de ajuste · ${rejected} de ${total}`, data: { estado: 'com_ajustes', ...data } };
  }
  if (lots.some((l) => l.kanban_status === 'enviado_aprovacao')) {
    return { status: 'em_producao', approval: `Aguardando cliente · ${approved} de ${total} aprovados, ${pl(pending, 'pendente', 'pendentes')}`, data: { estado: 'aguardando', ...data } };
  }
  return { status: 'em_producao', approval: 'Em produção · ainda não enviado ao cliente', data: { estado: 'nao_enviado', ...data } };
}

/**
 * Quem manda no status do hub. A integração só move entre em_producao, aprovado e programado:
 * - registro em churn: não toca em nada (null);
 * - registro em programado no hub: o status fica com quem marcou lá; só o detalhe é atualizado.
 */
export function applyPrecedence(p: PlanPayload, hubStatus: string | null | undefined): PlanPayload | null {
  if (hubStatus === 'churn') return null;
  if (hubStatus === 'programado' && p.status !== 'programado') { const { status: _s, ...rest } = p; return rest; }
  return p;
}

export interface AlertInput {
  batch: { id: number; title: string | null; kind: 'artes' | 'video'; month: number; year: number; feedback_rating: number | null };
  total: number; rejected: number; pending: number;
  reasons: { category: string | null; comment: string | null }[]; // decisões de recusa vigentes
}

const REASON: Record<string, string> = { texto_legenda: 'texto/legenda', identidade_visual: 'identidade visual', imagem: 'imagem', outro: 'outro' };
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Atividade do hub para um lote com pedido de ajuste. `status` aberto enquanto não estiver tudo aprovado. */
export function alertPayload(a: AlertInput, status: 'aberto' | 'tratado', url: string) {
  const nome = `${a.batch.title?.trim() || (a.batch.kind === 'video' ? 'Vídeos' : 'Artes')} · ${MESES[a.batch.month - 1]}/${a.batch.year}`;
  const lines: string[] = [];
  if (status === 'tratado') lines.push('Pedido de ajuste resolvido.');
  else {
    lines.push(a.rejected > 0
      ? `${a.rejected} de ${a.total} com pedido de ajuste${a.pending ? `; ${a.pending} aguardando o cliente` : ''}.`
      : `Ajustes enviados; ${pl(a.pending, 'item aguardando', 'itens aguardando')} nova resposta do cliente.`);
    const count = new Map<string, number>();
    for (const r of a.reasons) { const k = REASON[r.category ?? 'outro'] ?? 'outro'; count.set(k, (count.get(k) ?? 0) + 1); }
    if (count.size) lines.push(`Motivos: ${[...count].map(([k, n]) => `${k} (${n})`).join(', ')}.`);
    for (const r of a.reasons) if (r.comment?.trim()) lines.push(`• ${r.comment.trim().slice(0, 300)}`);
    if (a.batch.feedback_rating != null) lines.push(`Nota do cliente: ${a.batch.feedback_rating}/5.`);
  }
  return {
    key: `aprovacao:lote:${a.batch.id}`,
    kind: 'alerta',
    title: `Criativos com pedido de ajuste · ${nome}`,
    body: lines.join('\n'),
    url,
    data: { severidade: 'atencao', gatilho: 'criativo_reprovado', status, lote_id: a.batch.id, mes: `${a.batch.year}-${String(a.batch.month).padStart(2, '0')}` },
  };
}

/** Hash estável do que seria enviado: só reenvia quando o conteúdo muda. */
export const hashOf = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

/** Espera crescente entre tentativas que falharam: 2, 4, 8… até 60 minutos. */
export const backoffMinutes = (attempts: number) => Math.min(60, 2 ** Math.max(1, attempts));

/** Meses acompanhados: do mês anterior em diante (meses mais antigos ficam como estão no hub). */
export function inWindow(year: number, month: number, now: Date) {
  const cur = now.getFullYear() * 12 + now.getMonth();
  return year * 12 + (month - 1) >= cur - 1;
}
