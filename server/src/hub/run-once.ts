// Roda um envio para o hub agora (mesma rotina do job). Uso: npm run hub:sync -w server
import { pool } from '../db.js';
import { hubBlockedInDev, hubEnabled } from './client.js';
import { runHubSync } from './sync.js';

if (!hubEnabled) { console.log(hubBlockedInDev ? 'Bloqueado: ambiente local não envia para o hub de produção.' : 'Integração desligada: defina HUB_URL e HUB_API_KEY.'); process.exit(0); }
const r = await runHubSync();
console.log(`produção enviada: ${r.plans} · alertas: ${r.alerts} · falhas: ${r.errors}`);
await pool.end();
