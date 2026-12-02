import { allowedActors, serviceClient } from '../_shared/erasureService.ts';
import { createErasureHandler } from './handler.ts';

Deno.serve(createErasureHandler({
  allowed: allowedActors,
  getUser: async token => {
    const { data, error } = await serviceClient().auth.getUser(token);
    return error ? null : data.user;
  },
  enqueue: async actor => {
    const { data, error } = await serviceClient().rpc('account_erasure_request_v1', { p_actor: actor });
    if (error) throw new Error('Account deletion request unavailable');
    return data;
  },
}));
