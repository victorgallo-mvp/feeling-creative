import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useDragControls, useMotionValue, useTransform, type PanInfo } from 'framer-motion';
import type { PublicCreative, RejectReason } from '../api/types';
import { PostCard } from './PostCard';
import { RejectSheet } from './RejectSheet';

type ClientInfo = { name: string; logo_url: string | null; instagram_handle: string | null };

/**
 * Regras do gesto (calibradas para celular):
 * - A decisão depende da DISTÂNCIA arrastada em relação à largura do card, não da velocidade.
 *   Soltar além de 40% da largura decide. Um "flick" rápido (> 1200 px/s) decide a partir de 22%.
 * - dragDirectionLock: se o dedo começa indo para cima/baixo (ler a legenda, rolar), o card não anda.
 * - Sem momentum: ao soltar antes do limite o card volta ao centro, sem "escapar".
 * - Cada card tem o próprio MotionValue; o que sai e o que entra não compartilham estado.
 */
const DECIDE_RATIO = 0.4;
const FLICK_RATIO = 0.22;
const FLICK_VELOCITY = 1200;

export function SwipeStack({ items, client, onDecide }: {
  items: PublicCreative[]; client: ClientInfo;
  onDecide: (c: PublicCreative, action: 'approved' | 'rejected', reason?: RejectReason, comment?: string) => Promise<void> | void;
}) {
  const [exit, setExit] = useState<'left' | 'right' | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const areaRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);
  const [sheetMin, setSheetMin] = useState(false); // folha de recusa minimizada → card volta ao tamanho normal
  const [sheetH, setSheetH] = useState(0); // altura real da folha de recusa
  const [area, setArea] = useState({ top: 0, height: 500 });
  const top = items[0];
  const next = items[1];
  // Vídeo para análise não é arrastável (o gesto atrapalharia o player e a digitação): decide pelos botões.
  const review = top?.type === 'video_analise';

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const update = () => { setWidth(el.clientWidth || 360); const r = el.getBoundingClientRect(); setArea({ top: r.top, height: r.height || 500 }); };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /**
   * Decide e libera a tela na hora. O estado local já muda de forma otimista dentro de onDecide
   * (a rede fica em segundo plano), então o próximo card entra sem esperar a resposta. Antes,
   * ✕ e ✓ ficavam desabilitados até a requisição voltar e o primeiro toque seguinte se perdia.
   */
  const finish = (action: 'approved' | 'rejected', reason?: RejectReason, comment?: string) => {
    if (!top || busy) return;
    setBusy(true);
    setExit(action === 'approved' ? 'right' : 'left');
    void onDecide(top, action, reason, comment);
    setRejecting(false);
    setBusy(false);
  };

  if (!top) return null;

  // Com a folha expandida, o card encolhe só o necessário para caber entre o topo da área e a folha.
  const free = (typeof window !== 'undefined' ? window.innerHeight : 800) - sheetH - area.top - 12;
  const rejectScale = rejecting && !sheetMin && sheetH > 0 ? Math.min(1, Math.max(0.3, free / area.height)) : 1;

  return (
    <div className="relative flex flex-1 flex-col">
      {/*
        Recusa: com a folha expandida o card encolhe para o topo (inteiro, legenda incluída);
        com a folha minimizada volta ao tamanho normal e fica interativo.
      */}
      <motion.div ref={areaRef} className="relative flex-1" style={{ transformOrigin: 'top center' }}
        animate={{ scale: rejectScale }} transition={{ type: 'spring', damping: 26, stiffness: 260 }}>
        {next && (
          <div className={`absolute inset-0 scale-[0.95] translate-y-3 transition-opacity ${rejecting && !sheetMin ? 'opacity-0' : 'opacity-60'}`}>
            <PostCard key={`next-${next.id}-${next.version}`} c={next} client={client} compact />
          </div>
        )}
        <AnimatePresence initial={false} onExitComplete={() => setExit(null)}>
          <TopCard
            key={`${top.id}-${top.version}`}
            c={top} client={client} width={width} exit={exit}
            dragEnabled={!rejecting && !busy && !review}
            onApprove={() => finish('approved')}
            onReject={() => setRejecting(true)}
          />
        </AnimatePresence>
      </motion.div>

      <RejectSheet open={rejecting} busy={busy} video={review ? { notes: top.notes?.length ?? 0 } : undefined} onMinimized={setSheetMin} onHeight={setSheetH} onCancel={() => setRejecting(false)} onConfirm={(r, c) => finish('rejected', r, c)} />

      <div className={`mt-3 flex items-center justify-center gap-8 pb-[env(safe-area-inset-bottom)] ${rejecting ? 'invisible' : ''}`}>
        <button aria-label="Recusar" onClick={() => setRejecting(true)} disabled={busy} className="flex h-16 w-16 items-center justify-center rounded-full bg-neutral-900 text-3xl text-red-400 shadow-lg ring-1 ring-white/15 transition active:scale-90 disabled:opacity-50">✕</button>
        <div className="text-center text-[11px] leading-tight text-neutral-500">{review ? <>pedir ajustes<br />ou aprovar</> : <>arraste<br />← recusar · aprovar →</>}</div>
        <button aria-label="Aprovar" onClick={() => finish('approved')} disabled={busy} className="flex h-16 w-16 items-center justify-center rounded-full bg-brand-500 text-3xl text-black shadow-lg shadow-brand-500/30 transition active:scale-90 disabled:opacity-50">✓</button>
      </div>

    </div>
  );
}

function TopCard({ c, client, width, exit, dragEnabled, onApprove, onReject }: {
  c: PublicCreative; client: ClientInfo; width: number; exit: 'left' | 'right' | null; dragEnabled: boolean;
  onApprove: () => void; onReject: () => void;
}) {
  const decideAt = width * DECIDE_RATIO;
  const x = useMotionValue(0);
  // O arraste começa por aqui, e não em qualquer toque no card: toque em cima de um player
  // ([data-no-drag]) fica inteiro com o vídeo. Antes o início do toque era barrado para não
  // arrastar o card, e sem ele o botão de play do Safari no iPhone não respondia.
  const dragControls = useDragControls();
  const rotate = useTransform(x, [-width, width], [-12, 12]);
  const okOpacity = useTransform(x, [decideAt * 0.25, decideAt], [0, 1]);
  const noOpacity = useTransform(x, [-decideAt, -decideAt * 0.25], [1, 0]);
  const bg = useTransform(x, [-decideAt, 0, decideAt], ['rgba(239,68,68,0.22)', 'rgba(0,0,0,0)', 'rgba(4,216,26,0.22)']);

  const onDragEnd = (_: unknown, info: PanInfo) => {
    const dx = info.offset.x;
    const vx = info.velocity.x;
    const sameDir = Math.sign(dx) === Math.sign(vx);
    const far = Math.abs(dx) >= decideAt;
    const flick = sameDir && Math.abs(vx) >= FLICK_VELOCITY && Math.abs(dx) >= width * FLICK_RATIO;
    if (!far && !flick) return; // volta ao centro (dragSnapToOrigin)
    if (dx > 0) onApprove();
    else onReject();
  };

  return (
    <motion.div
      className="absolute inset-0 cursor-grab active:cursor-grabbing"
      style={{ x, rotate, touchAction: 'pan-y' }}
      drag={dragEnabled ? 'x' : false}
      dragControls={dragControls}
      dragListener={false}
      onPointerDown={(e) => { if (dragEnabled && !(e.target as Element).closest('[data-no-drag]')) dragControls.start(e); }}
      dragDirectionLock
      dragSnapToOrigin
      dragMomentum={false}
      dragElastic={1}
      dragTransition={{ bounceStiffness: 500, bounceDamping: 40 }}
      onDragEnd={onDragEnd}
      initial={{ scale: 0.95, y: 12, opacity: 0.6 }}
      animate={{ scale: 1, y: 0, opacity: 1 }}
      exit={{ x: exit === 'right' ? width * 1.5 : exit === 'left' ? -width * 1.5 : 0, rotate: exit === 'right' ? 18 : -18, opacity: 0, pointerEvents: 'none', transition: { duration: 0.28 } }}
      transition={{ type: 'spring', damping: 22, stiffness: 260 }}
    >
      <motion.div className="pointer-events-none absolute -inset-2 -z-10 rounded-3xl" style={{ background: bg }} />
      <PostCard c={c} client={client} />
      <motion.div style={{ opacity: okOpacity }} className="display pointer-events-none absolute left-4 top-5 -rotate-12 rounded-lg border-4 border-brand-500 bg-black/70 px-3 py-1 text-3xl text-brand-500">Aprovar</motion.div>
      <motion.div style={{ opacity: noOpacity }} className="display pointer-events-none absolute right-4 top-5 rotate-12 rounded-lg border-4 border-red-500 bg-black/70 px-3 py-1 text-3xl text-red-500">Recusar</motion.div>
    </motion.div>
  );
}
