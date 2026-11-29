import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { api, ApiError } from '../api/client';
import type { PublicBatch, PublicCreative, RejectReason, VideoNote } from '../api/types';
import { Avatar, Logo, Spinner, Stars } from '../components/ui';
import { MONTHS } from '../lib/format';
import { SwipeStack } from './SwipeStack';
import { FeedGrid } from './FeedGrid';
import { PostCard } from './PostCard';
import { RejectSheet } from './RejectSheet';
import { ReviewCtx, type ReviewActions } from './VideoReviewCard';
import { REASON_LABEL } from '../lib/format';
import { toast } from '../components/toastStore';

/**
 * Rascunho de resposta de uma arte, guardado só neste aparelho. Nada chega à agência antes de o
 * cliente preencher a avaliação e tocar em Enviar: aí todas as respostas vão juntas.
 * `action` vazio = ainda sem decisão (só marcações de vídeo já feitas).
 */
type Draft = { version: number; action?: 'approved' | 'rejected'; reason_category?: RejectReason | null; comment?: string | null; decided_at?: string; notes?: VideoNote[] };
type Drafts = Record<number, Draft>;
type Stage = 'start' | 'swipe' | 'done';

const BTN = 'w-full rounded-xl bg-brand-500 py-3.5 text-base font-semibold text-black transition active:scale-[0.98] disabled:opacity-50';

function readDrafts(key: string): Drafts {
  try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { return {}; }
}

export function ApprovePage() {
  const { token = '' } = useParams();
  const draftKey = `feeling_draft_${token}`;
  const [data, setData] = useState<PublicBatch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Drafts>(() => readDrafts(draftKey));
  const [stage, setStage] = useState<Stage>('start');
  const [tab, setTab] = useState<'aprovar' | 'feed'>('aprovar');
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [changing, setChanging] = useState(false); // folha de motivo ao trocar para recusa na prévia
  const [changeMin, setChangeMin] = useState(false); // folha de recusa minimizada na prévia
  const [changeSheetH, setChangeSheetH] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [sending, setSending] = useState(false);
  // avaliação obrigatória no envio: nota 1–5 + uma frase
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await api.get<PublicBatch>(`/api/a/${token}`, { auth: false });
      setData(r);
      setSubmitted(!!r.batch.submitted_at);
      if (r.batch.feedback) { setRating(r.batch.feedback.rating); setComment(r.batch.feedback.comment ?? ''); }
      // só vale rascunho de arte que continua pendente e na mesma versão
      setDrafts((cur) => {
        const keep: Drafts = {};
        for (const c of r.creatives) { const d = cur[c.id]; if (d && c.status === 'pending' && d.version === c.version) keep[c.id] = d; }
        return keep;
      });
    } catch (e) { setError(e instanceof Error ? e.message : 'Link inválido'); }
  }, [token]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { try { localStorage.setItem(draftKey, JSON.stringify(drafts)); } catch { /* sem storage: o rascunho vale só enquanto a página estiver aberta */ } }, [drafts, draftKey]);

  // O que o cliente vê: o que veio do servidor, com os rascunhos deste aparelho por cima.
  const creatives = useMemo<PublicCreative[]>(() => (data?.creatives ?? []).map((c) => {
    const d = drafts[c.id];
    if (c.status !== 'pending' || !d || d.version !== c.version) return c;
    const notes = c.type === 'video_analise' ? d.notes ?? [] : c.notes;
    if (!d.action) return { ...c, notes };
    return { ...c, notes, draft: true, status: d.action, decision: { action: d.action, reason_category: d.reason_category ?? null, comment: d.comment ?? null, source: 'client', decided_at: d.decided_at ?? new Date().toISOString() } };
  }), [data, drafts]);
  const pending = useMemo(() => creatives.filter((c) => c.status === 'pending'), [creatives]);
  const toSend = useMemo(() => creatives.filter((c) => c.draft), [creatives]);
  const counts = useMemo(() => ({
    approved: creatives.filter((c) => c.status === 'approved' || c.status === 'auto_approved').length,
    rejected: creatives.filter((c) => c.status === 'rejected').length,
  }), [creatives]);
  const preview = previewId == null ? null : creatives.find((c) => c.id === previewId) ?? null;

  const patchDraft = (c: PublicCreative, fn: (d: Draft) => Draft) => setDrafts((cur) => ({ ...cur, [c.id]: fn(cur[c.id]?.version === c.version ? cur[c.id] : { version: c.version }) }));

  /** Responde (ou troca a resposta de) uma arte. Fica só neste aparelho até o envio. */
  const decide = (c: PublicCreative, action: 'approved' | 'rejected', reason?: RejectReason, cm?: string) => {
    patchDraft(c, (d) => ({ ...d, action, reason_category: action === 'rejected' ? reason ?? null : null, comment: action === 'rejected' ? cm?.trim() || null : null, decided_at: new Date().toISOString() }));
  };
  const change = (c: PublicCreative, action: 'approved' | 'rejected', reason?: RejectReason, cm?: string) => {
    decide(c, action, reason, cm);
    setChanging(false);
    toast(action === 'approved' ? 'Resposta alterada para aprovado' : 'Pedido de ajuste anotado');
  };

  // Marcações do vídeo para análise: também são rascunho e seguem junto com a resposta no envio.
  const review: ReviewActions = {
    canEdit: (c) => c.status === 'pending' || !!c.draft,
    add: (c, time, text) => patchDraft(c, (d) => ({ ...d, notes: [...(d.notes ?? []), { id: Date.now() + Math.floor(Math.random() * 1000), time_seconds: Math.round(time * 100) / 100, text }].sort((a, b) => a.time_seconds - b.time_seconds) })),
    remove: (c, noteId) => patchDraft(c, (d) => ({ ...d, notes: (d.notes ?? []).filter((n) => n.id !== noteId) })),
  };

  useEffect(() => { if (stage === 'swipe' && pending.length === 0) setStage('done'); }, [stage, pending.length]);

  // Fechar a página com respostas ainda não enviadas: o navegador pede confirmação.
  useEffect(() => {
    if (!toSend.length) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [toSend.length]);

  const canSubmit = rating >= 1 && comment.trim().length >= 3;
  const submit = async () => {
    if (!canSubmit) { toast(rating < 1 ? 'Avalie de 1 a 5 estrelas' : 'Escreva uma frase sobre a experiência', 'error'); return; }
    setSending(true);
    try {
      const decisions = toSend.map((c) => ({
        creative_id: c.id, version: c.version, action: c.decision!.action, reason_category: c.decision!.reason_category, comment: c.decision!.comment,
        ...(c.type === 'video_analise' ? { notes: (c.notes ?? []).map((n) => ({ time_seconds: n.time_seconds, text: n.text })) } : {}),
      }));
      await api.post(`/api/a/${token}/submit`, { rating, comment: comment.trim(), decisions }, { auth: false });
      setDrafts({});
      setSubmitted(true);
      await load();
      toast('Respostas enviadas. Obrigado!');
    } catch (e) {
      if (e instanceof ApiError) { toast(e.message, 'error'); load(); }
      else toast('Sem conexão. Suas respostas continuam guardadas neste aparelho: tente enviar de novo.', 'error');
    } finally { setSending(false); }
  };

  if (error) return <Shell><div className="m-auto max-w-sm p-6 text-center"><Logo on="dark" className="mx-auto mb-6 h-10" /><h1 className="display text-3xl">Link indisponível</h1><p className="mt-2 text-sm text-neutral-400">{error}</p></div></Shell>;
  if (!data) return <Shell><div className="m-auto"><Spinner className="border-neutral-700 border-t-brand-500" /></div></Shell>;

  const { client, batch } = data;
  const video = batch.kind === 'video'; // lote só de vídeo para análise: sem feed e sem termos de Instagram
  const monthName = `${MONTHS[batch.month - 1]} de ${batch.year}`;
  const allDone = pending.length === 0;
  // tudo respondido e nada novo para enviar → só o agradecimento
  const alreadySent = submitted && toSend.length === 0;
  const closePreview = () => { setPreviewId(null); setChanging(false); };
  const open = (c: PublicCreative) => setPreviewId(c.id);
  const sendNote = <p className="text-xs text-neutral-400">Suas respostas só chegam à agência quando você <b className="text-white">avaliar e enviar</b> no final.</p>;

  return (
    <ReviewCtx.Provider value={review}>
    <Shell>
      <header className="flex items-center gap-3 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2">
        <Avatar src={client.logo_url} name={client.name} size={36} />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate font-semibold">{client.name}</div>
          <div className="truncate text-xs text-neutral-400">{video ? (batch.title ?? 'Vídeo para análise') : batch.title ? `${batch.title} · ${monthName}` : `Conteúdo de ${monthName}`}</div>
        </div>
        {!video && (
          <div className="flex rounded-full bg-white/10 p-0.5 text-xs font-medium">
            {(['aprovar', 'feed'] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)} className={`rounded-full px-3 py-1.5 transition ${tab === t ? 'bg-brand-500 text-black' : 'text-neutral-300'}`}>{t === 'aprovar' ? 'Aprovar' : 'Ver feed'}</button>
            ))}
          </div>
        )}
      </header>

      {tab === 'feed' && !video ? (
        <div className="flex-1 overflow-y-auto">
          <div className="px-4 py-2 text-xs text-neutral-400">Prévia de como o feed vai ficar, da data mais recente para a mais antiga. Toque para ver o post{toSend.length > 0 && ' ou trocar sua resposta'}.</div>
          <StoriesRow creatives={creatives} onOpen={open} />
          <FeedGrid creatives={creatives} onOpen={open} />
          <div className="p-4">
            {pending.length > 0
              ? <button onClick={() => { setTab('aprovar'); setStage('swipe'); }} className={BTN}>Voltar para aprovar ({pending.length})</button>
              : <button onClick={() => { setTab('aprovar'); setStage('done'); }} className={toSend.length ? BTN : 'w-full rounded-xl bg-white/10 py-3 text-sm font-semibold text-white'}>{toSend.length ? 'Voltar para enviar' : 'Voltar'}</button>}
          </div>
        </div>
      ) : stage === 'start' && !allDone ? (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="m-auto flex w-full max-w-sm flex-col items-center px-6 text-center">
          <Avatar src={client.logo_url} name={client.name} size={84} />
          <h1 className="display mt-5 text-4xl">{pending.length} {video ? (pending.length === 1 ? 'vídeo para analisar' : 'vídeos para analisar') : (pending.length === 1 ? 'arte para aprovar' : 'artes para aprovar')}</h1>
          {video
            ? <p className="mt-3 text-sm text-neutral-300">Assista, <b className="text-brand-400">marque os pontos</b> que precisam de ajuste e toque em <b className="text-brand-400">✓ aprovar</b> ou <b className="text-red-400">✕ pedir ajustes</b>.</p>
            : <p className="mt-3 text-sm text-neutral-300">Cada card é um post como vai aparecer no Instagram. Arraste para a <b className="text-brand-400">direita para aprovar</b> ou para a <b className="text-red-400">esquerda para pedir ajustes</b>.</p>}
          <div className="mt-3 rounded-xl bg-white/5 px-3 py-2 ring-1 ring-white/10">{sendNote}</div>
          {toSend.length > 0 && <p className="mt-2 text-xs text-amber-300">Você já respondeu {toSend.length} neste aparelho e ainda não enviou.</p>}
          <button onClick={() => setStage('swipe')} className={`${BTN} mt-6`}>{toSend.length > 0 ? 'Continuar' : 'Começar'}</button>
          {!video && <button onClick={() => setTab('feed')} className="mt-3 text-sm text-neutral-400 underline">Ver prévia do feed</button>}
          <Footer />
        </motion.div>
      ) : stage === 'swipe' && !allDone ? (
        <div className="flex flex-1 flex-col px-4 pb-3">
          <div className="mb-2 flex items-center justify-between text-xs text-neutral-400">
            <span>{creatives.length - pending.length + 1} de {creatives.length}</span>
            <span>envio no final, com a avaliação</span>
            <span className="text-brand-400">{counts.approved} ✓</span>
          </div>
          <SwipeStack items={pending} client={client} onDecide={decide} />
        </div>
      ) : (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center overflow-y-auto px-6 pb-6 pt-4 text-center">
          <h1 className="display text-4xl">{alreadySent ? 'Enviado!' : 'Falta enviar!'}</h1>
          {!alreadySent && <p className="mt-1 text-sm text-amber-300">Suas respostas ainda não chegaram à agência.</p>}
          <div className="mt-4 grid w-full grid-cols-2 gap-2">
            <div className="rounded-xl bg-brand-500/15 p-3 ring-1 ring-brand-500/40"><div className="display text-3xl text-brand-400">{counts.approved}</div><div className="text-xs text-brand-200">{video ? `aprovado${counts.approved !== 1 ? 's' : ''}` : `aprovada${counts.approved !== 1 ? 's' : ''}`}</div></div>
            <div className="rounded-xl bg-red-500/10 p-3 ring-1 ring-red-500/30"><div className="display text-3xl text-red-400">{counts.rejected}</div><div className="text-xs text-red-200">para ajustar</div></div>
          </div>

          {alreadySent ? (
            <div className="mt-6 w-full rounded-2xl bg-white/5 p-4 ring-1 ring-white/10">
              <p className="text-sm font-medium text-brand-400">Respostas enviadas. Obrigado!</p>
              {counts.rejected > 0 && <p className="mt-1 text-xs text-neutral-400">A agência recebeu seus comentários e vai enviar as novas versões por este mesmo link.</p>}
              {batch.feedback || rating > 0 ? (
                <div className="mt-3 flex flex-col items-center gap-1.5">
                  <Stars value={batch.feedback?.rating ?? rating} size={22} />
                  <p className="text-sm text-neutral-300">“{batch.feedback?.comment ?? comment}”</p>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="mt-4 w-full rounded-2xl bg-white/5 p-4 text-left ring-2 ring-brand-500/60">
              <h2 className="display text-2xl">Avalie e envie</h2>
              <p className="mt-1 text-xs text-neutral-400">Para concluir, dê uma nota e escreva uma frase. Só depois disso suas respostas são enviadas.</p>
              <div className="mt-3 flex items-center justify-center gap-1">
                <Stars value={rating} onChange={setRating} size={34} />
              </div>
              <div className="mt-1 text-center text-xs text-neutral-500">{RATING_LABEL[rating] ?? 'Toque nas estrelas'}</div>
              <textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} placeholder={video ? 'Em uma frase: o que achou do vídeo e do processo?' : 'Em uma frase: o que achou das artes e do processo?'}
                className="mt-3 min-h-20 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-sm text-white outline-none placeholder:text-neutral-500 focus:border-brand-500" />
              <button onClick={submit} disabled={sending || !canSubmit} className={`${BTN} mt-3`}>{sending ? 'Enviando…' : 'Enviar respostas'}</button>
              {!canSubmit && <p className="mt-2 text-center text-[11px] text-neutral-500">{rating < 1 ? 'Escolha de 1 a 5 estrelas' : 'Escreva pelo menos uma frase'}</p>}
            </div>
          )}
          {video
            ? <div className="mt-4 w-full text-left"><ReviewRow reviews={creatives} onOpen={open} hint={toSend.length > 0 ? 'Toque para rever ou trocar a resposta antes de enviar.' : undefined} /></div>
            : <button onClick={() => setTab('feed')} className="mt-4 text-sm text-neutral-400 underline">{toSend.length > 0 ? 'Rever as artes ou trocar uma resposta' : 'Ver como ficou o feed'}</button>}
          <Footer />
        </motion.div>
      )}

      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={closePreview}>
          <div className={`flex w-full max-w-sm flex-col gap-2 transition-[padding] ${preview.type === 'story' || preview.type === 'video_analise' || (changing && !changeMin) ? 'h-[92vh]' : 'max-h-[92vh]'}`}
            style={{ paddingBottom: changing && !changeMin ? changeSheetH : 0 }} onClick={(e) => e.stopPropagation()}>
            {/* com a folha de recusa aberta, a coluna ganha altura fixa e reserva a altura da folha; só assim o post (h-full) encolhe de verdade */}
            <div className="min-h-0 flex-1"><PostCard c={preview} client={client} /></div>
            {/* resposta atual + troca (enquanto não enviada) */}
            <div className="shrink-0 rounded-2xl bg-neutral-950 p-3 text-sm ring-1 ring-white/15">
              {preview.status === 'pending' ? (
                <div className="text-center text-xs text-neutral-400">Ainda sem resposta.</div>
              ) : (
                <>
                  <div className="mb-2 text-center text-xs text-neutral-300">
                    {preview.status === 'rejected'
                      ? <>Você pediu ajustes{preview.type !== 'video_analise' && preview.decision?.reason_category && <>: <b className="text-red-300">{REASON_LABEL[preview.decision.reason_category]}</b></>}</>
                      : <>Você <b className="text-brand-400">aprovou</b> {preview.type === 'video_analise' ? 'este vídeo' : 'esta arte'}</>}
                    {preview.draft && <span className="text-amber-300"> · ainda não enviado</span>}
                  </div>
                  {changing ? (
                    <div className="text-center text-xs text-neutral-400">{preview.type === 'video_analise' ? 'Confirme o pedido na folha abaixo.' : 'Escolha o motivo na folha abaixo.'}</div>
                  ) : preview.draft ? (
                    <div className="grid grid-cols-2 gap-2">
                      <button disabled={preview.status === 'rejected'} onClick={() => setChanging(true)} className="rounded-xl border border-red-500/60 py-2.5 text-sm font-semibold text-red-300 disabled:opacity-35">✕ Pedir ajustes</button>
                      <button disabled={preview.status !== 'rejected'} onClick={() => change(preview, 'approved')} className="rounded-xl bg-brand-500 py-2.5 text-sm font-semibold text-black disabled:opacity-35">✓ Aprovar</button>
                    </div>
                  ) : (
                    <div className="text-center text-[11px] text-neutral-500">Resposta já enviada para a agência. Para mudar, peça uma nova versão.</div>
                  )}
                </>
              )}
            </div>
            <button onClick={closePreview} className="shrink-0 text-center text-xs text-neutral-400 underline">fechar</button>
          </div>
          <RejectSheet open={changing} video={preview.type === 'video_analise' ? { notes: preview.notes?.length ?? 0 } : undefined} onMinimized={setChangeMin} onHeight={setChangeSheetH} onCancel={() => setChanging(false)} onConfirm={(r, cm) => change(preview, 'rejected', r, cm)} />
        </div>
      )}
    </Shell>
    </ReviewCtx.Provider>
  );
}

/** Lista dos vídeos para análise com a resposta dada e as marcações. Toque abre o vídeo. */
function ReviewRow({ reviews, onOpen, hint }: { reviews: PublicCreative[]; onOpen: (c: PublicCreative) => void; hint?: string }) {
  if (!reviews.length) return null;
  return (
    <div className="space-y-1.5">
      {hint && <div className="text-xs text-neutral-400">{hint}</div>}
      {reviews.map((v, i) => (
        <button key={v.id} onClick={() => onOpen(v)} className="flex w-full items-center gap-3 rounded-xl bg-white/5 p-2 text-left ring-1 ring-white/10">
          <span className="relative h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-black">
            {v.assets[0] && <video src={v.assets[0].url} muted preload="metadata" className="h-full w-full object-cover" />}
            <span className="absolute inset-0 flex items-center justify-center text-white drop-shadow">▶</span>
          </span>
          <span className="min-w-0 flex-1 text-sm">Vídeo {i + 1}{v.version > 1 && <span className="text-neutral-500"> · versão {v.version}</span>}
            <span className="block text-xs text-neutral-400">{(v.notes?.length ?? 0) > 0 ? `${v.notes!.length} marcaç${v.notes!.length === 1 ? 'ão' : 'ões'}` : 'sem marcações'}</span>
          </span>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${v.status === 'rejected' ? 'bg-red-500/20 text-red-300' : v.status === 'pending' ? 'bg-white/10 text-neutral-300' : 'bg-brand-500 text-black'}`}>{v.status === 'rejected' ? 'ajustes pedidos' : v.status === 'pending' ? 'pendente' : 'aprovado'}</span>
        </button>
      ))}
    </div>
  );
}

/** Faixa de stories no topo da prévia do feed, como no perfil do Instagram. Toque abre o story em tela cheia. */
function StoriesRow({ creatives, onOpen }: { creatives: PublicCreative[]; onOpen: (c: PublicCreative) => void }) {
  const stories = creatives.filter((c) => c.type === 'story');
  if (!stories.length) return null;
  return (
    <div className="flex gap-3 overflow-x-auto px-4 pb-3 no-scrollbar">
      {stories.map((s, i) => {
        const a = s.assets[0];
        const ring = s.status === 'rejected' ? 'ring-red-500' : s.status === 'pending' ? 'ring-white/40' : 'ring-brand-500';
        return (
          <button key={s.id} onClick={() => onOpen(s)} className="flex w-16 shrink-0 flex-col items-center gap-1">
            <span className={`h-16 w-16 overflow-hidden rounded-full bg-neutral-800 p-0.5 ring-2 ${ring}`}>
              {a?.mime.startsWith('video') ? <video src={a.url} muted preload="metadata" className="h-full w-full rounded-full object-cover" /> : <img src={a?.thumb_url ?? a?.url} className="h-full w-full rounded-full object-cover" />}
            </span>
            <span className="text-[10px] text-neutral-400">Story {i + 1}</span>
          </button>
        );
      })}
    </div>
  );
}

const RATING_LABEL: Record<number, string> = { 1: 'Muito ruim', 2: 'Ruim', 3: 'Ok', 4: 'Bom', 5: 'Excelente' };

function Footer() {
  return (
    <div className="mt-8 flex flex-col items-center gap-2 opacity-80">
      <span className="text-[10px] uppercase tracking-widest text-neutral-500">Aprovação por</span>
      <Logo on="dark" className="h-8" />
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="glow-bg mx-auto flex min-h-full w-full max-w-md flex-col text-white sm:my-0">{children}</div>;
}
