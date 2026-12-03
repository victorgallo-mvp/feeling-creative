/**
 * Cliente HTTP do Feeling Hub. Único ponto do projeto que fala com o hub.
 * Sem HUB_URL + HUB_API_KEY a integração fica desligada e nada aqui é chamado.
 */
export const SISTEMA = 'aprovacao';
const TIMEOUT_MS = 5000;

const base = (process.env.HUB_URL || '').replace(/\/+$/, '').replace(/\/api\/v1$/, '');
const key = process.env.HUB_API_KEY || '';

// Trava: um ambiente de desenvolvimento (painel em localhost ou IP da rede interna) nunca envia
// para um hub de verdade. Os ids de cliente locais coincidem com os de produção e sobrescreveriam
// dados reais com dados de teste.
const isLocal = (u: string) => /^https?:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u);
const front = process.env.FRONTEND_URL || 'http://localhost:5173';
export const hubBlockedInDev = Boolean(base && key) && isLocal(front) && !isLocal(base);

export const hubEnabled = Boolean(base && key) && !hubBlockedInDev;

export class HubError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function hub<T = any>(method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown): Promise<T> {
  if (!hubEnabled) throw new HubError(0, 'integração com o hub desligada');
  let res: Response;
  try {
    res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e: any) {
    throw new HubError(0, e?.name === 'TimeoutError' ? `hub não respondeu em ${TIMEOUT_MS / 1000}s` : `hub inacessível: ${e?.message ?? e}`);
  }
  const text = await res.text();
  if (!res.ok) throw new HubError(res.status, `hub respondeu ${res.status}: ${text.slice(0, 200)}`);
  return (text ? JSON.parse(text) : null) as T;
}
