import { allowedActors, serviceClient } from '../_shared/erasureService.ts';
import { readVerifiedBillingAliases } from './verifiedBillingAliases.ts';
import { createErasureHandler } from './handler.ts';
import { createReceiptStatusHandler } from './receiptStatus.ts';

Deno.serve(createErasureHandler({
  allowed: allowedActors,
  statusV2: createReceiptStatusHandler(async receipt => {
    const {data,error}=await serviceClient().rpc('account_erasure_receipt_status_v2',{p_receipt:receipt});
    if(error)throw Error('Receipt query unavailable');
    return data;
  },'v2'),
  getUser: async token => {
    const { data, error } = await serviceClient().auth.getUser(token);
    return error ? null : data.user;
  },
  enqueue: async (actor, receipt) => {
    const db = serviceClient();
    const { data: needsAliases, error: scopeError } = await db.rpc('account_erasure_billing_needs_aliases_v1', {p_actor:actor});
    if (scopeError || typeof needsAliases !== 'boolean') throw new Error('Billing identity unavailable');
    const aliases = needsAliases ? await readVerifiedBillingAliases(actor, Deno.env.get('REVENUECAT_API_KEY_V2') ?? '') : [];
    const { data, error } = receipt ? await db.rpc('account_erasure_request_v2',{p_actor:actor,p_verified_aliases:aliases,p_receipt:receipt}) : await db.rpc('account_erasure_request_v1', { p_actor: actor,p_verified_aliases:aliases });
    if (error) throw new Error('Account deletion request unavailable');
    return data;
  },
}));

