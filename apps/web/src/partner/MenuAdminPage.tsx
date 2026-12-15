import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button, ErrorBox, Field } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { euro } from '../lib/format';
import type { MenuItem } from '../lib/types';

const toCents = (s: string) => Math.round(parseFloat(s.replace(',', '.')) * 100);

export function MenuAdminPage() {
  const qc = useQueryClient();
  const menu = useQuery({ queryKey: ['partner', 'menu'], queryFn: () => api<MenuItem[]>('/partner/menu') });
  const save = useMutation({
    mutationFn: ({ id, ...patch }: Partial<MenuItem> & { id: string }) => api<MenuItem>(`/partner/menu/${id}`, { method: 'PATCH', body: patch }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['partner', 'menu'] }),
  });
  const add = useMutation({
    mutationFn: (item: Partial<MenuItem>) => api<MenuItem>('/partner/menu', { body: item }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['partner', 'menu'] }),
  });
  const [draft, setDraft] = useState({ name: '', description: '', category: '', price: '' });

  const items = [...(menu.data ?? [])].sort((a, b) => a.category.localeCompare(b.category) || a.sortOrder - b.sortOrder);

  function submit(e: FormEvent) {
    e.preventDefault();
    const priceCents = toCents(draft.price);
    if (!draft.name || Number.isNaN(priceCents)) return;
    add.mutate(
      { name: draft.name, description: draft.description, category: draft.category || 'Piatti', priceCents, sortOrder: items.length },
      { onSuccess: () => setDraft({ name: '', description: '', category: draft.category, price: '' }) },
    );
  }

  return (
    <>
      <div className="content-head">
        <div>
          <h1>Menu</h1>
          <span className="muted small">Un piatto esaurito sparisce subito dall'app dei clienti.</span>
        </div>
      </div>
      <ErrorBox>{(save.error || add.error) && errorMessage(save.error ?? add.error)}</ErrorBox>
      <div className="table-box">
        <table className="t" style={{ minWidth: 640 }}>
          <thead>
            <tr>
              <th scope="col" style={{ width: '40%' }}>Piatto</th>
              <th scope="col" style={{ width: '18%' }}>Categoria</th>
              <th scope="col" style={{ width: '18%' }}>Prezzo</th>
              <th scope="col" style={{ width: '24%' }}>Disponibile</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id}>
                <th scope="row" style={{ color: i.available ? 'var(--ink)' : '#6b665e' }}>
                  {i.name}
                  {i.description && <div className="small muted" style={{ fontWeight: 400 }}>{i.description}</div>}
                </th>
                <td className="muted">{i.category}</td>
                <td>
                  <label className="sr-only" htmlFor={`price-${i.id}`}>Prezzo di {i.name}</label>
                  <input
                    id={`price-${i.id}`}
                    className="input"
                    style={{ width: 100, height: 40 }}
                    defaultValue={(i.priceCents / 100).toFixed(2).replace('.', ',')}
                    onBlur={(e) => {
                      const c = toCents(e.target.value);
                      if (!Number.isNaN(c) && c !== i.priceCents) save.mutate({ id: i.id, priceCents: c });
                    }}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={i.available}
                    aria-label={`Disponibilità di ${i.name}`}
                    className="switch-row"
                    style={{ width: 'auto', gap: 10, justifyContent: 'flex-start' }}
                    onClick={() => save.mutate({ id: i.id, available: !i.available })}
                  >
                    <span className={`switch ${i.available ? 'on' : ''}`} aria-hidden="true"><span /></span>
                    <span className="small bold">{i.available ? 'Disponibile' : 'Esaurito'}</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <form className="card stack" onSubmit={submit} style={{ maxWidth: 720 }}>
        <h2>Aggiungi un piatto</h2>
        <div className="grid">
          <Field label="Nome"><input className="input" required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
          <Field label="Categoria"><input className="input" placeholder="Es. Pizze" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} /></Field>
          <Field label="Prezzo (€)"><input className="input" required inputMode="decimal" placeholder="9,50" value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} /></Field>
        </div>
        <Field label="Descrizione"><input className="input" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></Field>
        <Button type="submit" disabled={add.isPending} style={{ alignSelf: 'flex-start' }}>Aggiungi al menu</Button>
        {add.isSuccess && <span className="small" style={{ color: 'var(--ok)' }}>Aggiunto: {add.data.name} a {euro(add.data.priceCents)}</span>}
      </form>
    </>
  );
}
