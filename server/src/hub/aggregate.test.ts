import test from 'node:test';
import assert from 'node:assert/strict';
import { alertPayload, applyPrecedence, backoffMinutes, hashOf, inWindow, planPayload, type LotRow } from './aggregate.js';

const url = (id: number) => `https://painel/app/lotes/${id}`;
const lot = (o: Partial<LotRow>): LotRow => ({ id: 1, title: null, kind: 'artes', kanban_status: 'em_producao', feedback_rating: null, total: 8, approved: 0, auto: 0, rejected: 0, pending: 8, ...o });

test('lote ainda não enviado: em produção, não enviado', () => {
  const p = planPayload([lot({})], url);
  assert.equal(p.status, 'em_producao');
  assert.equal(p.data.estado, 'nao_enviado');
});

test('lote enviado ao cliente: aguardando', () => {
  const p = planPayload([lot({ kanban_status: 'enviado_aprovacao', approved: 3, pending: 5 })], url);
  assert.equal(p.status, 'em_producao');
  assert.equal(p.data.estado, 'aguardando');
  assert.match(p.approval, /3 de 8 aprovados, 5 pendentes/);
});

test('arte recusada: com ajustes, mesmo com outro lote aprovado', () => {
  const p = planPayload([lot({ id: 1, kanban_status: 'aprovado', approved: 8, pending: 0 }), lot({ id: 2, kanban_status: 'enviado_aprovacao', total: 4, approved: 2, rejected: 2, pending: 0 })], url);
  assert.equal(p.status, 'em_producao');
  assert.equal(p.data.estado, 'com_ajustes');
  assert.match(p.approval, /2 de 12/);
  assert.equal(p.data.lotes.length, 2);
});

test('todos os lotes aprovados: aprovado; todos programados: programado', () => {
  const a = planPayload([lot({ kanban_status: 'aprovado', approved: 8, auto: 2, pending: 0, feedback_rating: 5 }), lot({ id: 2, kanban_status: 'programado', approved: 2, total: 2, pending: 0, feedback_rating: 4 })], url);
  assert.equal(a.status, 'aprovado');
  assert.match(a.approval, /2 por prazo/);
  assert.equal(a.data.nota_media, 4.5);
  const p = planPayload([lot({ kanban_status: 'programado', approved: 8, pending: 0 })], url);
  assert.equal(p.status, 'programado');
});

test('mês que ficou sem lote: limpa o detalhe e não manda status', () => {
  const p = planPayload([], url);
  assert.equal(p.status, undefined);
  assert.deepEqual(p.data.lotes, []);
  assert.equal(p.data.estado, 'nao_enviado');
});

test('nunca escreve planejado nem churn', () => {
  const all: LotRow['kanban_status'][] = ['briefing', 'em_producao', 'enviado_aprovacao', 'aprovado', 'programado'];
  for (const s of all) assert.ok(['em_producao', 'aprovado', 'programado'].includes(planPayload([lot({ kanban_status: s })], url).status!));
});

test('precedência: churn não é tocado; programado no hub mantém o status de lá', () => {
  const p = planPayload([lot({ kanban_status: 'enviado_aprovacao' })], url);
  assert.equal(applyPrecedence(p, 'churn'), null);
  const kept = applyPrecedence(p, 'programado')!;
  assert.equal('status' in kept, false);
  assert.equal(kept.data.estado, 'aguardando');
  assert.equal(applyPrecedence(p, 'aprovado')!.status, 'em_producao');
  assert.equal(applyPrecedence(p, null)!.status, 'em_producao');
});

test('mesmo estado gera o mesmo hash (não reenvia); estado diferente muda o hash', () => {
  const a = planPayload([lot({ id: 2 }), lot({ id: 1 })], url);
  const b = planPayload([lot({ id: 1 }), lot({ id: 2 })], url);
  assert.equal(hashOf(a), hashOf(b));
  assert.notEqual(hashOf(a), hashOf(planPayload([lot({ id: 1 }), lot({ id: 2, rejected: 1, pending: 7 })], url)));
});

test('alerta de recusa: key estável por lote, resumo sem dados do cliente final', () => {
  const input = {
    batch: { id: 42, title: 'Black Friday', kind: 'artes' as const, month: 11, year: 2026, feedback_rating: 3 },
    total: 8, rejected: 2, pending: 0,
    reasons: [{ category: 'imagem', comment: 'Trocar a foto' }, { category: 'imagem', comment: null }],
  };
  const open = alertPayload(input, 'aberto', url(42));
  assert.equal(open.key, 'aprovacao:lote:42');
  assert.equal(open.kind, 'alerta');
  assert.deepEqual({ s: open.data.severidade, g: open.data.gatilho, st: open.data.status }, { s: 'atencao', g: 'criativo_reprovado', st: 'aberto' });
  assert.match(open.body, /2 de 8 com pedido de ajuste/);
  assert.match(open.body, /imagem \(2\)/);
  assert.match(open.body, /Trocar a foto/);
  const done = alertPayload({ ...input, rejected: 0, reasons: [] }, 'tratado', url(42));
  assert.equal(done.key, open.key);
  assert.equal(done.data.status, 'tratado');
  assert.notEqual(hashOf(done), hashOf(open));
});

test('janela de meses e espera entre tentativas', () => {
  const now = new Date(2026, 11, 3); // dez/2026
  assert.equal(inWindow(2026, 10, now), false);
  assert.equal(inWindow(2026, 11, now), true);
  assert.equal(inWindow(2027, 1, now), true);
  assert.deepEqual([1, 2, 3, 10].map(backoffMinutes), [2, 4, 8, 60]);
});
