import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { PublicCreative } from '../api/types';
import { fmtTime } from '../lib/format';

/**
 * Ações de marcação fornecidas pela página de aprovação. Sem provider (ou com canEdit falso)
 * o card fica só para leitura.
 */
export interface ReviewActions {
  canEdit: (c: PublicCreative) => boolean;
  add: (c: PublicCreative, timeSeconds: number, text: string) => void;
  remove: (c: PublicCreative, noteId: number) => void;
}
export const ReviewCtx = createContext<ReviewActions | null>(null);

/**
 * Vídeo para análise: sem moldura de Instagram e sem legenda. Quem revisa assiste, pausa no ponto
 * que precisa de ajuste, toca em "Marcar" e escreve o que mudar. Cada marcação guarda o tempo do
 * vídeo; tocar no tempo leva o player de volta àquele ponto.
 */
export function VideoReviewCard({ c, compact }: { c: PublicCreative; compact?: boolean }) {
  const actions = useContext(ReviewCtx);
  const editable = !compact && !!actions?.canEdit(c);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(0);
  const [duration, setDuration] = useState(0);
  const [draftAt, setDraftAt] = useState<number | null>(null);
  const [text, setText] = useState('');
  const asset = c.assets[0];
  const notes = c.notes ?? [];
  useEffect(() => { setDraftAt(null); setText(''); setNow(0); }, [c.id, c.version]);

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const seek = (t: number) => { const v = videoRef.current; if (!v) return; v.currentTime = t; v.pause(); setNow(t); };
  const startNote = () => { const v = videoRef.current; v?.pause(); setDraftAt(v?.currentTime ?? now); setText(''); };
  const saveNote = () => {
    if (draftAt == null || !text.trim() || !actions) return;
    actions.add(c, draftAt, text.trim());
    setDraftAt(null); setText('');
  };

  return (
    <div className="flex h-full w-full select-none flex-col overflow-hidden rounded-2xl bg-neutral-950 text-white shadow-xl ring-1 ring-white/15">
      <div className="flex items-center gap-2 px-3 py-2.5">
        <span className="rounded-md bg-brand-500 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-black">Vídeo para análise</span>
        {c.version > 1 && <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-[11px] font-medium text-neutral-200">versão {c.version}</span>}
        <span className="flex-1" />
        {notes.length > 0 && <span className="text-[11px] text-neutral-400">{notes.length} marcaç{notes.length === 1 ? 'ão' : 'ões'}</span>}
      </div>

      <div className="relative w-full shrink-0 bg-black" onPointerDownCapture={stop}>
        {asset ? (
          <video ref={videoRef} src={asset.url} controls={!compact} playsInline preload="metadata" className="mx-auto max-h-[46vh] w-full object-contain"
            onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)} />
        ) : <div className="p-10 text-center text-sm text-neutral-500">vídeo indisponível</div>}
      </div>

      {/* régua com a posição de cada marcação ao longo do vídeo */}
      {!compact && duration > 0 && notes.length > 0 && (
        <div className="relative mx-3 mt-2 h-1.5 shrink-0 rounded-full bg-white/10" onPointerDownCapture={stop}>
          {notes.map((n) => (
            <button key={n.id} type="button" onClick={() => seek(n.time_seconds)} title={`${fmtTime(n.time_seconds)} · ${n.text}`}
              className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-500 ring-2 ring-neutral-950"
              style={{ left: `${Math.min(100, (n.time_seconds / duration) * 100)}%` }} />
          ))}
        </div>
      )}

      {!compact && (
        <div className="flex min-h-0 flex-1 flex-col px-3 pb-3 pt-2" onPointerDownCapture={stop}>
          {editable && (draftAt == null ? (
            <button type="button" onClick={startNote} className="w-full shrink-0 rounded-xl border border-white/20 bg-white/5 py-2.5 text-sm font-semibold text-white active:bg-white/10">
              + Marcar ajuste em <span className="text-brand-400">{fmtTime(now)}</span>
            </button>
          ) : (
            <div className="shrink-0 rounded-xl bg-white/5 p-2 ring-1 ring-brand-500/60">
              <div className="mb-1 text-xs text-neutral-300">O que precisa mudar em <b className="text-brand-400">{fmtTime(draftAt)}</b>?</div>
              <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="ex.: cortar esta cena, trocar a música, corrigir a legenda…"
                className="min-h-16 w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-2 text-sm text-white outline-none placeholder:text-neutral-500 focus:border-brand-500" />
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setDraftAt(null)} className="rounded-lg border border-white/15 py-2 text-sm font-medium text-neutral-200">Cancelar</button>
                <button type="button" onClick={saveNote} disabled={!text.trim()} className="rounded-lg bg-brand-500 py-2 text-sm font-semibold text-black disabled:opacity-40">Salvar marcação</button>
              </div>
            </div>
          ))}

          <div className="mt-2 min-h-0 flex-1 space-y-1.5 overflow-y-auto no-scrollbar">
            {notes.length === 0 ? (
              <p className="px-1 text-xs text-neutral-500">{editable ? 'Assista ao vídeo e marque os pontos que precisam de ajuste. Se estiver tudo certo, é só aprovar.' : 'Nenhuma marcação neste vídeo.'}</p>
            ) : notes.map((n) => (
              <div key={n.id} className="flex items-start gap-2 rounded-lg bg-white/5 px-2 py-1.5 text-sm">
                <button type="button" onClick={() => seek(n.time_seconds)} className="mt-0.5 shrink-0 rounded-md bg-red-500/20 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-red-300">{fmtTime(n.time_seconds)}</button>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-neutral-100">{n.text}</span>
                {editable && <button type="button" aria-label="Remover marcação" onClick={() => actions!.remove(c, n.id)} className="shrink-0 px-1 text-neutral-500 active:text-red-400">✕</button>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
