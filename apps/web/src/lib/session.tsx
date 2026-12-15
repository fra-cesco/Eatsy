import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, tokenStore } from './api';
import type { AppConfig, User } from './types';

// Utente collegato (null se nessuno) e configurazione del server
export function useSession() {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => (tokenStore.get() ? api<User>('/auth/me').catch(() => null) : Promise.resolve(null)),
    staleTime: 60_000,
  });
  return {
    user: me.data ?? null,
    loading: me.isLoading,
    async login(email: string, name?: string) {
      const res = await api<{ token: string; user: User }>('/auth/dev-login', { body: { email, name } });
      tokenStore.set(res.token);
      qc.setQueryData(['me'], res.user);
      return res.user;
    },
    logout() {
      tokenStore.clear();
      qc.clear();
      qc.setQueryData(['me'], null);
    },
  };
}

export function useConfig() {
  return useQuery({ queryKey: ['config'], queryFn: () => api<AppConfig>('/config'), staleTime: Infinity });
}
