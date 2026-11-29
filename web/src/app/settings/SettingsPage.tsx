import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import type { User } from '../../api/types';
import { useAuth } from '../AuthContext';
import { Badge, Button, Field, Input, Modal, Spinner, Textarea } from '../../components/ui';
import { toast, toastError } from '../../components/toastStore';

export function SettingsPage() {
  const { user } = useAuth();
  const isManager = user?.role === 'gestor';
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api.get<Record<string, string>>('/api/settings') });
  const [template, setTemplate] = useState('');
  const [templateVideo, setTemplateVideo] = useState('');
  useEffect(() => { if (settings.data) { setTemplate(settings.data.whatsapp_template); setTemplateVideo(settings.data.whatsapp_template_video ?? ''); } }, [settings.data]);
  const save = useMutation({
    mutationFn: () => api.put('/api/settings', { whatsapp_template: template, whatsapp_template_video: templateVideo }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['settings'] }); toast('Mensagens salvas'); },
    onError: toastError,
  });

  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<User[]>('/api/users') });
  const [nu, setNu] = useState({ name: '', email: '', password: '' });
  const [editing, setEditing] = useState<User | null>(null);
  // Só o nome é obrigatório. Senha, se informada, precisa de 6+ caracteres e de um e-mail junto.
  const nuInvalid = !nu.name.trim() || (!!nu.password && (nu.password.length < 6 || !nu.email.trim()));
  const createUser = useMutation({
    mutationFn: () => api.post('/api/users', nu),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['users'] }); setNu({ name: '', email: '', password: '' }); toast('Pessoa adicionada à equipe'); },
    onError: toastError,
  });

  const preview = template.replaceAll('{cliente}', 'Sport Fitness').replaceAll('{qtd_artes}', '8').replaceAll('{link}', 'https://…/a/abc123').replaceAll('{lote}', 'outubro de 2026');

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="space-y-3 rounded-xl bg-white p-5 ring-1 ring-neutral-200">
        <h2 className="display text-xl">Mensagem padrão do WhatsApp</h2>
        <p className="text-sm text-neutral-500">Use os marcadores <code>{'{cliente}'}</code>, <code>{'{link}'}</code>, <code>{'{qtd_artes}'}</code> e <code>{'{lote}'}</code> (nome do lote + mês).</p>
        {settings.isLoading ? <Spinner /> : <Textarea value={template} onChange={(e) => setTemplate(e.target.value)} disabled={!isManager} className="min-h-32" />}
        <div className="rounded-lg bg-neutral-50 p-3 text-sm text-neutral-700 whitespace-pre-wrap">{preview}</div>
        <h3 className="pt-2 text-sm font-semibold">Mensagem do vídeo para análise</h3>
        <p className="text-sm text-neutral-500">Usada nos lotes de vídeo. Mesmos marcadores; <code>{'{qtd_artes}'}</code> vira a quantidade de vídeos.</p>
        {!settings.isLoading && <Textarea value={templateVideo} onChange={(e) => setTemplateVideo(e.target.value)} disabled={!isManager} className="min-h-28" />}
        {isManager ? <Button onClick={() => save.mutate()} loading={save.isPending}>Salvar</Button> : <p className="text-xs text-neutral-500">Só gestores editam o template.</p>}
      </section>

      <section className="space-y-3 rounded-xl bg-white p-5 ring-1 ring-neutral-200">
        <h2 className="display text-xl">Equipe</h2>
        <ul className="divide-y divide-neutral-100 text-sm">
          {users.data?.map((u) => (
            <li key={u.id} className="flex items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1 truncate">{u.name}{u.email && <span className="text-neutral-400"> · {u.email}</span>}</span>
              {u.has_login === false && <Badge>sem login</Badge>}
              {isManager && <button onClick={() => setEditing(u)} className="text-xs font-medium underline">editar</button>}
            </li>
          ))}
        </ul>
        {isManager && (
          <div className="space-y-2 border-t border-neutral-100 pt-3">
            <div className="text-sm font-medium">Nova pessoa</div>
            <p className="text-xs text-neutral-500">Só o nome é obrigatório: a pessoa já pode ser marcada como gestor responsável de um cliente. Preencha e-mail e senha apenas se ela for entrar no sistema.</p>
            <div className="grid grid-cols-2 gap-2">
              <Input placeholder="Nome" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} />
              <Input placeholder="E-mail (opcional)" type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} />
              <Input placeholder="Senha (opcional, mín. 6)" type="password" autoComplete="new-password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} />
            </div>
            <Field label=""><Button onClick={() => createUser.mutate()} loading={createUser.isPending} disabled={nuInvalid}>Adicionar</Button></Field>
          </div>
        )}
      </section>
      <UserModal user={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

/** Editar pessoa da equipe: corrigir o nome ou completar e-mail e senha para ela passar a ter login. */
function UserModal({ user, onClose }: { user: User | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ name: '', email: '', password: '' });
  useEffect(() => { if (user) setF({ name: user.name, email: user.email ?? '', password: '' }); }, [user]);
  const save = useMutation({
    mutationFn: () => api.put(`/api/users/${user!.id}`, f),
    // 'clients' e 'batches' também: o nome do responsável aparece nessas telas.
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['users'] }); qc.invalidateQueries({ queryKey: ['clients'] }); qc.invalidateQueries({ queryKey: ['batches'] }); toast('Pessoa salva'); onClose(); },
    onError: toastError,
  });
  const invalid = !f.name.trim() || (!!f.password && (f.password.length < 6 || !f.email.trim()));
  return (
    <Modal open={!!user} onClose={onClose} title="Editar pessoa da equipe">
      <div className="space-y-3">
        <Field label="Nome"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="E-mail" hint="Opcional"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label={user?.has_login ? 'Nova senha' : 'Senha'} hint={user?.has_login ? 'Em branco mantém a atual' : 'Opcional; com e-mail e senha a pessoa passa a ter login'}><Input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} placeholder="mín. 6" /></Field>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={invalid}>Salvar</Button>
        </div>
      </div>
    </Modal>
  );
}
