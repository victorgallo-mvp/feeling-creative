import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { BatchDetail, BatchSummary, Client } from '../api/types';
import { KANBAN_LABEL, monthLabel } from '../lib/format';
import { norm } from '../lib/kanbanView';
import { Avatar, Spinner } from './ui';
import { toast, toastError } from './toastStore';

/** Caixa que abre embaixo de um botão e fecha ao clicar fora ou apertar Esc. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', out);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc); };
  }, [open]);
  return { open, setOpen, ref };
}

const panelCls = 'absolute left-0 top-full z-30 mt-1 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl bg-white shadow-xl ring-1 ring-neutral-200';
const searchCls = 'w-full border-b border-neutral-200 px-3 py-2.5 text-sm outline-none placeholder:text-neutral-400';

function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <input autoFocus type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Buscar cliente…" className={searchCls} />;
}

/** Filtro do Kanban: busca e marca um ou vários clientes. */
export function ClientFilter({ value, onChange }: { value: number[]; onChange: (ids: number[]) => void }) {
  const { open, setOpen, ref } = usePopover();
  const [q, setQ] = useState('');
  const clients = useQuery({ queryKey: ['clients'], queryFn: () => api.get<Client[]>('/api/clients'), enabled: open || value.length > 0 });
  const term = norm(q.trim());
  const list = (clients.data ?? []).filter((c) => !term || norm(`${c.name} ${c.instagram_handle ?? ''}`).includes(term));
  const toggle = (id: number) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  const label = value.length === 0 ? 'Todos os clientes'
    : value.length === 1 ? (clients.data?.find((c) => c.id === value[0])?.name ?? '1 cliente')
    : `${value.length} clientes`;
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => { setOpen(!open); setQ(''); }} title="Filtrar por cliente"
        className={`flex w-48 items-center justify-between gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-left text-sm ${value.length ? 'font-medium ring-2 ring-brand-500' : ''}`}>
        <span className="truncate">{label}</span><span className="text-neutral-400">▾</span>
      </button>
      {open && (
        <div className={panelCls + ' w-80'}>
          <SearchBox value={q} onChange={setQ} />
          <div className="max-h-72 overflow-y-auto py-1">
            {clients.isLoading && <Spinner />}
            {!clients.isLoading && list.length === 0 && <div className="px-3 py-4 text-center text-sm text-neutral-500">Nenhum cliente encontrado</div>}
            {list.map((c) => (
              <label key={c.id} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-neutral-50">
                <input type="checkbox" checked={value.includes(c.id)} onChange={() => toggle(c.id)} className="h-4 w-4 accent-black" />
                <Avatar src={c.logo_url} name={c.name} size={22} />
                <span className="truncate">{c.name}</span>
              </label>
            ))}
          </div>
          <div className="flex items-center justify-between border-t border-neutral-200 px-3 py-2 text-xs text-neutral-500">
            <span>{value.length ? `${value.length} selecionado${value.length > 1 ? 's' : ''}` : 'Nenhum selecionado: mostra todos'}</span>
            {value.length > 0 && <button type="button" className="font-medium underline" onClick={() => onChange([])}>limpar</button>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Etiquetas dos clientes escolhidos no filtro, com "x" para tirar. */
export function ClientChips({ value, onChange }: { value: number[]; onChange: (ids: number[]) => void }) {
  const clients = useQuery({ queryKey: ['clients'], queryFn: () => api.get<Client[]>('/api/clients'), enabled: value.length > 0 });
  if (!value.length) return null;
  return (
    <>
      {value.map((id) => (
        <span key={id} className="inline-flex items-center gap-1 rounded-full bg-neutral-900 py-1 pl-3 pr-1.5 text-xs font-medium text-white">
          {clients.data?.find((c) => c.id === id)?.name ?? `cliente ${id}`}
          <button type="button" aria-label="Tirar do filtro" onClick={() => onChange(value.filter((v) => v !== id))} className="rounded-full px-1 text-neutral-300 hover:bg-white/20 hover:text-white">✕</button>
        </span>
      ))}
      {value.length > 1 && <button type="button" className="text-xs text-neutral-500 underline" onClick={() => onChange([])}>limpar clientes</button>}
    </>
  );
}

const TONE: Record<string, string> = { em_producao: 'text-neutral-500', briefing: 'text-neutral-500', enviado_aprovacao: 'text-amber-700', aprovado: 'text-green-700', programado: 'text-green-700' };
const lotName = (l: BatchSummary) => l.title?.trim() || (l.kind === 'video' ? 'Vídeo para análise' : 'Artes');

/**
 * Troca de cliente dentro do lote: abre o lote do cliente escolhido no MESMO mês, sem passar
 * pelo Kanban. Sem lote no mês, oferece criar; com mais de um, deixa escolher.
 */
export function ClientSwitcher({ batch, children }: { batch: BatchDetail; children: ReactNode }) {
  const { open, setOpen, ref } = usePopover();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [expanded, setExpanded] = useState<number | null>(null);
  const clients = useQuery({ queryKey: ['clients'], queryFn: () => api.get<Client[]>('/api/clients'), enabled: open });
  const lots = useQuery({ queryKey: ['batches', batch.month, batch.year, false], queryFn: () => api.get<BatchSummary[]>(`/api/batches?month=${batch.month}&year=${batch.year}`), enabled: open });
  const go = (id: number) => { setOpen(false); nav(`/app/lotes/${id}`); };
  const create = useMutation({
    mutationFn: (clientId: number) => api.post<{ id: number }>('/api/batches', { client_id: clientId, month: batch.month, year: batch.year, title: null, kind: batch.kind }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['batches'] }); toast('Lote criado'); go(r.id); },
    onError: toastError,
  });

  const mes = monthLabel(batch.month, batch.year);
  const term = norm(q.trim());
  const sameManager = (c: Client) => batch.manager_id != null && c.manager_id === batch.manager_id;
  const list = (clients.data ?? [])
    .filter((c) => c.id !== batch.client_id && (!term || norm(`${c.name} ${c.instagram_handle ?? ''}`).includes(term)))
    .sort((a, b) => Number(sameManager(b)) - Number(sameManager(a)) || a.name.localeCompare(b.name, 'pt-BR'));
  const lotsOf = (id: number) => (lots.data ?? []).filter((l) => l.client_id === id);
  const firstOther = list.findIndex((c) => !sameManager(c));

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => { setOpen(!open); setQ(''); setExpanded(null); }} title="Trocar de cliente" className="group flex items-center gap-2 rounded-lg text-left hover:bg-neutral-100">
        {children}
        <span className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs font-medium text-neutral-600 group-hover:border-neutral-400">trocar cliente ▾</span>
      </button>
      {open && (
        <div className={panelCls + ' w-96'}>
          <SearchBox value={q} onChange={(v) => { setQ(v); setExpanded(null); }} />
          <div className="max-h-80 overflow-y-auto py-1">
            {(clients.isLoading || lots.isLoading) && <Spinner />}
            {!clients.isLoading && !lots.isLoading && list.length === 0 && <div className="px-3 py-4 text-center text-sm text-neutral-500">Nenhum cliente encontrado</div>}
            {!clients.isLoading && !lots.isLoading && list.map((c, i) => {
              const mine = lotsOf(c.id);
              const status = mine.length === 0 ? <span className="text-neutral-400">sem lote</span>
                : mine.length > 1 ? <span className="text-neutral-600">{mine.length} lotes</span>
                : <span className={TONE[mine[0].kanban_status]}>{KANBAN_LABEL[mine[0].kanban_status]}</span>;
              return (
                <div key={c.id}>
                  {i === 0 && firstOther !== 0 && <div className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">Mesmo responsável</div>}
                  {i === firstOther && firstOther > 0 && <div className="mt-1 border-t border-neutral-100 px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">Outros clientes</div>}
                  <button type="button" onClick={() => (mine.length === 1 ? go(mine[0].id) : setExpanded(expanded === c.id ? null : c.id))}
                    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-neutral-50 ${expanded === c.id ? 'bg-neutral-50' : ''}`}>
                    <Avatar src={c.logo_url} name={c.name} size={24} />
                    <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                    <span className="shrink-0 text-xs">{status}</span>
                  </button>
                  {expanded === c.id && (
                    <div ref={(el) => el?.scrollIntoView({ block: 'nearest' })} className="space-y-1 bg-neutral-50 px-3 pb-3 pl-11 text-sm">
                      {mine.map((l) => (
                        <button key={l.id} type="button" onClick={() => go(l.id)} className="flex w-full items-center justify-between gap-2 rounded-lg bg-white px-3 py-1.5 text-left ring-1 ring-neutral-200 hover:ring-neutral-400">
                          <span className="truncate">{lotName(l)}</span>
                          <span className={`shrink-0 text-xs ${TONE[l.kanban_status]}`}>{KANBAN_LABEL[l.kanban_status]} · {l.approved}/{l.total}</span>
                        </button>
                      ))}
                      {mine.length === 0 && (
                        <>
                          <div className="text-xs text-neutral-500">Este cliente ainda não tem lote em {mes}.</div>
                          <div className="flex flex-wrap gap-2">
                            <button type="button" disabled={create.isPending} onClick={() => create.mutate(c.id)} className="rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-semibold text-black hover:bg-brand-400 disabled:opacity-50">
                              {batch.kind === 'video' ? `Criar vídeo para análise de ${mes}` : `Criar lote de ${mes}`}
                            </button>
                            <Link to={`/app/clientes/${c.id}`} onClick={() => setOpen(false)} className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-neutral-100">Ver página do cliente</Link>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="border-t border-neutral-200 px-3 py-2 text-xs text-neutral-500">Abre o lote de <b>{mes}</b> do cliente escolhido.</div>
        </div>
      )}
    </div>
  );
}
