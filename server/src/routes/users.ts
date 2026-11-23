import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query, one } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { HttpError, badRequest } from '../errors.js';

export const usersRouter = Router();
usersRouter.use(requireAuth);

usersRouter.get('/', async (_req, res) => {
  res.json(await query(`SELECT id, name, email, role, created_at, (email IS NOT NULL AND password_hash IS NOT NULL) AS has_login FROM users ORDER BY name`));
});

// E-mail e senha são opcionais: sem eles a pessoa existe na equipe (pode ser responsável por clientes) mas não tem login.
const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v ?? undefined);
const userSchema = z.object({
  name: z.string().trim().min(1, 'Nome é obrigatório'),
  email: z.preprocess(blankToUndefined, z.string().trim().email('E-mail inválido').optional()),
  password: z.preprocess(blankToUndefined, z.string().min(6, 'Senha precisa de ao menos 6 caracteres').optional()),
  // A tela não oferece mais a escolha de papel: quem é criado sem papel entra como gestor (acesso completo).
  role: z.enum(['designer', 'gestor']).optional(),
});
const RETURNING = `RETURNING id, name, email, role, (email IS NOT NULL AND password_hash IS NOT NULL) AS has_login`;

usersRouter.post('/', requireRole('gestor'), async (req, res) => {
  const b = userSchema.parse(req.body);
  if (b.password && !b.email) throw badRequest('Para a pessoa ter login, informe também o e-mail');
  if (b.email && (await one(`SELECT 1 FROM users WHERE email = $1`, [b.email]))) throw new HttpError(409, 'Já existe usuário com esse e-mail');
  const hash = b.password ? await bcrypt.hash(b.password, 10) : null;
  const u = await one(`INSERT INTO users (name, email, password_hash, role) VALUES ($1,$2,$3,$4) ${RETURNING}`, [b.name, b.email ?? null, hash, b.role ?? 'gestor']);
  res.status(201).json(u);
});

usersRouter.put('/:id', requireRole('gestor'), async (req, res) => {
  const b = userSchema.partial().parse(req.body);
  const id = Number(req.params.id);
  const cur = await one(`SELECT * FROM users WHERE id = $1`, [id]);
  if (!cur) throw new HttpError(404, 'Usuário não encontrado');
  const email = b.email ?? cur.email;
  if (b.password && !email) throw badRequest('Para a pessoa ter login, informe também o e-mail');
  if (b.email && (await one(`SELECT 1 FROM users WHERE email = $1 AND id <> $2`, [b.email, id]))) throw new HttpError(409, 'Já existe usuário com esse e-mail');
  const hash = b.password ? await bcrypt.hash(b.password, 10) : cur.password_hash;
  const u = await one(
    `UPDATE users SET name=$2, email=$3, password_hash=$4, role=$5 WHERE id=$1 ${RETURNING}`,
    [id, b.name ?? cur.name, email, hash, b.role ?? cur.role],
  );
  res.json(u);
});
