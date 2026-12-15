import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, errorMessage } from '../lib/api';
import { useConfig, useSession } from '../lib/session';
import type { Role, User } from '../lib/types';
import { Button, ErrorBox, Field } from './ui';

// Accesso di prova: email (e nome per i nuovi clienti). Da sostituire con codice via email/SMS.
export function LoginForm({ roles, onDone, askName }: { roles: Role[]; onDone: (u: User) => void; askName?: boolean }) {
  const { login } = useSession();
  const config = useConfig();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const demo = useQuery({
    queryKey: ['demo-accounts'],
    queryFn: () => api<{ email: string; name: string; role: Role; restaurant: string | null }[]>('/auth/demo-accounts'),
    enabled: !!config.data?.demoLogin,
  });

  async function go(mail: string, nm?: string) {
    setBusy(true);
    setError(null);
    try {
      const u = await login(mail, nm);
      if (!roles.includes(u.role) && u.role !== 'admin') setError('Questo account non ha accesso a quest\'area');
      else onDone(u);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    go(email, name || undefined);
  };

  if (config.data && !config.data.demoLogin) {
    return <ErrorBox>L'accesso con codice via email non è ancora attivo su questo server.</ErrorBox>;
  }

  const suggestions = (demo.data ?? []).filter((a) => roles.includes(a.role));
  return (
    <div className="stack-lg">
      <form onSubmit={submit} className="stack">
        <Field label="Email">
          <input className="input" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        {askName && (
          <Field label="Nome" hint="Solo se è la prima volta">
            <input className="input" autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
        <ErrorBox>{error}</ErrorBox>
        <Button type="submit" className="btn-block" disabled={busy}>Continua</Button>
      </form>
      {suggestions.length > 0 && (
        <div className="stack">
          <span className="small muted">Account di prova</span>
          {suggestions.map((a) => (
            <Button key={a.email} variant="secondary" disabled={busy} onClick={() => go(a.email)} style={{ justifyContent: 'space-between' }}>
              <span>{a.restaurant ?? a.name}</span>
              <span className="small muted">{a.email}</span>
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
