import { actorAllowed, uuid } from '../_shared/erasureIdentity.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json',
};

export function createErasureHandler(deps: {
  getUser: (token: string) => Promise<{ id: string; is_anonymous?: boolean } | null>;
  allowed: () => string[] | null;
  enqueue: (actor: string) => Promise<unknown>;
}) {
  return async (req: Request) => {
    const reply = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: cors });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405);
    const token = /^Bearer (\S{1,12000})$/i.exec(req.headers.get('authorization') ?? '')?.[1];
    if (!token) return reply({ error: 'sign_in_required' }, 401);
    try {
      const user = await deps.getUser(token);
      if (!user || user.is_anonymous !== false) return reply({ error: 'sign_in_required' }, 401);
      if (!actorAllowed(deps.allowed(), user.id)) return reply({ error: 'not_available' }, 503);

      // Never read an actor from the body or query. Only the server-validated token decides.
      const receipt = await deps.enqueue(user.id);
      if (!uuid(receipt)) return reply({ error: 'not_available' }, 503);
      return reply({ request_id: receipt, status: 'accepted' }, 202);
    } catch {
      return reply({ error: 'not_available' }, 503);
    }
  };
}
