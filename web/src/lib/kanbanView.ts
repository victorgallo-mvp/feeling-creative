import type { BatchSummary } from '../api/types';

/**
 * O que o Kanban está mostrando (mês, busca e clientes escolhidos). Fica guardado na aba do
 * navegador para sobreviver à ida a um lote e à volta, e vale só no próprio dia: no dia seguinte
 * o Kanban abre de novo no mês atual.
 */
export interface KanbanView { month: number; year: number; search: string; clients: number[] }

const VIEW_KEY = 'feeling_kanban_view';
const MANAGER_FILTER_KEY = 'feeling_kanban_manager';
const today = () => new Date().toDateString();

export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function loadKanbanView(): KanbanView | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? 'null');
    if (!v || v.day !== today() || !Number.isInteger(v.month) || !Number.isInteger(v.year)) return null;
    return { month: v.month, year: v.year, search: String(v.search ?? ''), clients: Array.isArray(v.clients) ? v.clients.map(Number).filter(Number.isInteger) : [] };
  } catch { return null; }
}

export function saveKanbanView(v: KanbanView) {
  try { sessionStorage.setItem(VIEW_KEY, JSON.stringify({ ...v, day: today() })); } catch { /* sem storage: só não lembra */ }
}

/** Filtro por gestor responsável: '' = todos, 'none' = sem responsável. Lembrado neste navegador. */
export function loadManagerFilter(): string {
  try { return localStorage.getItem(MANAGER_FILTER_KEY) ?? ''; } catch { return ''; }
}
export function saveManagerFilter(v: string) {
  try { if (v) localStorage.setItem(MANAGER_FILTER_KEY, v); else localStorage.removeItem(MANAGER_FILTER_KEY); } catch { /* idem */ }
}

/** Os mesmos filtros do Kanban, para quem precisa da mesma lista (ex.: setas anterior/próximo no lote). */
export function kanbanFilter(view: Pick<KanbanView, 'search' | 'clients'>, manager: string) {
  const term = norm(view.search.trim());
  return (b: BatchSummary) =>
    (!manager || (manager === 'none' ? b.manager_id == null : String(b.manager_id) === manager)) &&
    (!view.clients.length || view.clients.includes(b.client_id)) &&
    (!term || norm(`${b.client_name} ${b.title ?? ''} ${b.manager_name ?? ''} ${b.instagram_handle ?? ''}`).includes(term));
}
