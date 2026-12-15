// Errore applicativo con codice HTTP: il gestore globale lo trasforma in risposta JSON.
export class AppError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new AppError(404, 'not_found', `${what} non trovato`);
export const conflict = (message: string) => new AppError(409, 'conflict', message);
export const forbidden = () => new AppError(403, 'forbidden', 'Operazione non consentita');
