import { useEffect, useState, type DragEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import type { BatchKind, BatchSummary, Client, KanbanStatus, User } from '../../api/types';
import { Avatar, Badge, Button, Field, Input, Modal, PageTitle, Select, Spinner, Stars } from '../../components/ui';
import { KANBAN_LABEL, MONTHS, daysAgo } from '../../lib/format';
import { toast, toastError } from '../../components/toastStore';
import { LinkActions } from '../../components/LinkActions';
import { AlertsBar } from './AlertsBar';
import { ClientChips, ClientFilter } from '../../components/ClientPicker';
import { kanbanFilter, loadKanbanView, loadManagerFilter, saveKanbanView, saveManagerFilter } from '../../lib/kanbanView';
import { BatchActions } from '../batches/BatchActions';

const COLUMNS: KanbanStatus[] = ['em_producao', 'enviado_aprovacao', 'aprovado', 'programado'];
const MANUAL: KanbanStatus[] = ['em_producao', 'programado'];

export function KanbanPage() {
  const now = new Date();
  // Mês, busca e clientes escolhidos ficam lembrados ao abrir um lote e voltar (só no próprio dia).
  const [saved] = useState(loadKanbanView);
  const [month, setMonth] = useState(saved?.month ?? now.getMonth() + 1);
  const [year, setYear] = useState(saved?.year ?? now.getFullYear());
  const [creating, setCreating] = useState<BatchKind | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [search, setSearch] = useState(saved?.search ?? '');
  const [clients, setClients] = useState<number[]>(saved?.clients ?? []);
  useEffect(() => saveKanbanView({ month, year, search, clients }), [month, year, search, clients]);
  // Filtro por gestor responsável: '' = todos, 'none' = clientes sem responsável. A escolha fica lembrada neste navegador.
  const [manager, setManagerState] = useState<string>(loadManagerFilter);
  const setManager = (v: string) => { setManagerState(v); saveManagerFilter(v); };
  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<User[]>('/api/users') });
  // Busca única (cliente, nome do lote ou responsável, sem diferenciar acentos nem maiúsculas) + responsável + clientes.
  const term = search.trim();
  const visible = kanbanFilter({ search, clients }, manager);
  const qc = useQueryClient();
  const batches = useQuery({ queryKey: ['batches', month, year, showArchived], queryFn: () => api.get<BatchSummary[]>(`/api/batches?month=${month}&year=${year}${showArchived ? '&archived=1' : ''}`) });
  const archivedCount = useQuery({ queryKey: ['batches', 'archived-count', month, year], queryFn: () => api.get<BatchSummary[]>(`/api/batches?month=${month}&year=${year}&archived=1`), select: (d) => d.length });
  const shown = (batches.data ?? []).filter(visible);

  const move = useMutation({
    mutationFn: ({ id, status }: { id: number; status: KanbanStatus }) => api.patch(`/api/batches/${id}/kanban`, { kanban_status: status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['batches'] }),
    onError: toastError,
  });

  const onDrop = (e: DragEvent, status: KanbanStatus) => {
    e.preventDefault();
    const id = Number(e.dataTransfer.getData('text/batch'));
    if (!id) return;
    if (!MANUAL.includes(status)) return toast('Essa coluna muda automaticamente', 'error');
    move.mutate({ id, status });
  };

  const years = [year - 1, year, year + 1];

  return (
    <div className="space-y-4">
      <AlertsBar />
      <div className="flex flex-wrap items-center gap-3">
        <PageTitle>Kanban</PageTitle>
        <div className="flex gap-2">
          <Select value={month} onChange={(e) => setMonth(Number(e.target.value))} className="w-36">{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select>
          <Select value={year} onChange={(e) => setYear(Number(e.target.value))} className="w-24">{years.map((y) => <option key={y} value={y}>{y}</option>)}</Select>
          <Select value={manager} onChange={(e) => setManager(e.target.value)} className={`w-48 ${manager ? 'font-medium ring-2 ring-brand-500' : ''}`} title="Filtrar por gestor responsável">
            <option value="">Todos os responsáveis</option>
            {users.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            <option value="none">Sem responsável</option>
          </Select>
          <ClientFilter value={clients} onChange={setClients} />
        </div>
        <button type="button" onClick={() => setShowArchived((v) => !v)} className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${showArchived ? 'bg-neutral-900 text-white' : 'text-neutral-500 hover:bg-neutral-100'}`}>
          {showArchived ? '← Voltar ao Kanban' : `Arquivados${archivedCount.data ? ` (${archivedCount.data})` : ''}`}
        </button>
        <div className="flex-1" />
        <Button variant="secondary" onClick={() => setCreating('video')} title="Lote só de vídeo: sem legenda nem feed; o cliente marca os pontos de ajuste">+ Vídeo para análise</Button>
        <Button onClick={() => setCreating('artes')}>+ Novo lote</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por cliente, lote ou responsável…" className="w-full max-w-md" />
        <ClientChips value={clients} onChange={setClients} />
        {(term || manager || clients.length > 0) && <span className="text-xs text-neutral-500">{shown.length} de {batches.data?.length ?? 0} lote{(batches.data?.length ?? 0) === 1 ? '' : 's'}{term && <> · <button className="underline" onClick={() => setSearch('')}>limpar busca</button></>}</span>}
      </div>
      {showArchived && <p className="text-sm text-neutral-500">Lotes arquivados deste mês: fora do Kanban, mas com artes, respostas, feedback e histórico guardados. Restaure pelo menu ⋯ do card.</p>}

      {batches.isLoading ? <Spinner /> : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          {COLUMNS.map((col) => {
            const items = shown.filter((b) => b.kanban_status === col);
            return (
              <div key={col} onDragOver={(e) => MANUAL.includes(col) && e.preventDefault()} onDrop={(e) => onDrop(e, col)}
                className={`min-h-40 rounded-xl p-2 ${MANUAL.includes(col) ? 'bg-neutral-100' : 'bg-neutral-100/60 ring-1 ring-inset ring-dashed ring-neutral-300'}`}>
                <div className="mb-2 flex items-center justify-between px-1">
                  <span className="display text-base text-neutral-800">{KANBAN_LABEL[col]}</span>
                  <span className="text-xs text-neutral-400">{items.length}</span>
                </div>
                <div className="space-y-2">
                  {items.map((b) => <Card key={b.id} b={b} draggable={b.kanban_status !== 'enviado_aprovacao' || true} />)}
                  {!MANUAL.includes(col) && items.length === 0 && <div className="px-1 text-xs text-neutral-400">automático</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <NewBatchModal open={!!creating} kind={creating ?? 'artes'} onClose={() => setCreating(null)} month={month} year={year} />
    </div>
  );
}

function Card({ b, draggable }: { b: BatchSummary; draggable: boolean }) {
  const pct = b.total ? Math.round((b.approved / b.total) * 100) : 0;
  const days = daysAgo(b.status_changed_at);
  return (
    <Link to={`/app/lotes/${b.id}`} draggable={draggable}
      onDragStart={(e) => e.dataTransfer.setData('text/batch', String(b.id))}
      className={`block rounded-lg bg-white p-3 shadow-sm ring-1 transition hover:shadow ${b.stuck ? 'ring-red-300' : 'ring-neutral-200'}`}>
      <div className="flex items-center gap-2">
        <Avatar src={b.client_logo_url} name={b.client_name} size={28} />
        <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{b.client_name}</div>{b.title && <div className="truncate text-[11px] text-neutral-500">{b.title}</div>}</div>
        <BatchActions b={b} />
      </div>
      {(b.kind === 'video' || b.client_deleted_at || b.archived_at) && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {b.kind === 'video' && <Badge tone="blue">vídeo para análise</Badge>}
          {b.client_deleted_at && <Badge tone="red">cliente removido</Badge>}
          {b.archived_at && <Badge>arquivado</Badge>}
        </div>
      )}
      <div className="mt-2 flex items-center gap-2 text-xs text-neutral-600">
        <span>{b.approved}/{b.total} {b.kind === 'video' ? 'aprovados' : 'aprovadas'}</span>
        {b.rejected > 0 && <Badge tone="red">{b.rejected} {b.kind === 'video' ? 'com ajustes' : `recusada${b.rejected > 1 ? 's' : ''}`}</Badge>}
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-neutral-100">
        <div className="h-full rounded-full bg-brand-500 transition-all" style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-2 flex items-center justify-between text-[11px] text-neutral-500">
        <span className="truncate">{b.manager_name ?? 'sem responsável'}</span>
        {b.stuck ? <span className="font-semibold text-red-600">⚠ {days}d parado</span> : <span>{days}d</span>}
      </div>
      {b.feedback_rating && <div className="mt-2 flex items-center gap-1.5 text-[11px] text-neutral-500" title={b.feedback_comment ?? ''}><Stars value={b.feedback_rating} size={12} /><span className="truncate">{b.feedback_comment}</span></div>}
      {b.link && !b.client_deleted_at && <div className="mt-2"><LinkActions link={b.link} size="sm" /></div>}
    </Link>
  );
}

export function NewBatchModal({ open, onClose, month, year, clientId: fixedClient, kind = 'artes' }: { open: boolean; onClose: () => void; month: number; year: number; clientId?: number; kind?: BatchKind }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const video = kind === 'video';
  const clients = useQuery({ queryKey: ['clients'], queryFn: () => api.get<Client[]>('/api/clients'), enabled: open && !fixedClient });
  const [clientId, setClientId] = useState<number | ''>(fixedClient ?? '');
  const [m, setM] = useState(month);
  const [y, setY] = useState(year);
  const [title, setTitle] = useState('');
  const create = useMutation({
    mutationFn: () => api.post<{ id: number }>('/api/batches', { client_id: clientId, month: m, year: y, title: title.trim() || null, kind }),
    // vídeo: já abre o lote para subir o arquivo, que é o passo seguinte
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['batches'] }); toast(video ? 'Lote de vídeo criado: agora suba o vídeo' : 'Lote criado'); setTitle(''); onClose(); if (video) nav(`/app/lotes/${r.id}`); },
    onError: toastError,
  });
  return (
    <Modal open={open} onClose={onClose} title={video ? 'Novo vídeo para análise' : 'Novo lote'}>
      <div className="space-y-3">
        {!fixedClient && (
          <Field label="Cliente">
            <Select value={clientId} onChange={(e) => setClientId(Number(e.target.value))}>
              <option value="">Selecione…</option>
              {clients.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Mês"><Select value={m} onChange={(e) => setM(Number(e.target.value))}>{MONTHS.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}</Select></Field>
          <Field label="Ano"><Select value={y} onChange={(e) => setY(Number(e.target.value))}>{[y - 1, y, y + 1].map((v) => <option key={v} value={v}>{v}</option>)}</Select></Field>
        </div>
        {video
          ? <Field label="Nome do vídeo (opcional)" hint="Aparece para o cliente no topo do link, ex.: Institucional, Reels de lançamento"><Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Vídeo institucional" /></Field>
          : <Field label="Nome do lote (opcional)" hint="Use quando houver mais de um lote no mês, ex.: Lote 2, Black Friday"><Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Conteúdo mensal" /></Field>}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => create.mutate()} disabled={!clientId} loading={create.isPending}>{video ? 'Criar e subir o vídeo' : 'Criar lote'}</Button>
        </div>
      </div>
    </Modal>
  );
}
