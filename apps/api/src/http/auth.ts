import type { FastifyReply, FastifyRequest } from 'fastify';
import { forbidden } from './errors.js';

export type Role = 'customer' | 'partner' | 'admin';
export interface AuthUser {
  sub: string; // id utente
  role: Role;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AuthUser;
    user: AuthUser;
  }
}

// preHandler: verifica il token e il ruolo. L'admin può entrare ovunque.
export function requireRole(...roles: Role[]) {
  return async (req: FastifyRequest, _reply: FastifyReply) => {
    await req.jwtVerify();
    if (req.user.role !== 'admin' && !roles.includes(req.user.role)) throw forbidden();
  };
}
