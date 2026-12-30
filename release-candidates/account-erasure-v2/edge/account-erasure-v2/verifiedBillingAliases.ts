import { uuid } from '../_shared/erasureIdentity.ts';

const ORIGIN = 'https://api.revenuecat.com';
const ANONYMOUS = /^\$RCAnonymousID:[0-9A-Za-z_-]{1,120}$/;

// Official v2 GET, strict pagination, no writes to RevenueCat or data logging.
// Reject any group containing a second app identity rather than retiring it.
export async function readVerifiedBillingAliases(actor: string, key: string, request = fetch): Promise<string[]> {
  if (!uuid(actor) || !key.trim()) throw Error('Billing alias verification unavailable');
  const route = '/v2/projects/proj0d801cfa/customers/'+encodeURIComponent(actor)+'/aliases';
  const seen = new Set<string>(), aliases = new Set<string>();
  const signal = AbortSignal.timeout(6500);
  let url = new URL(route+'?limit=100', ORIGIN);
  for (let i=0;i<5;i++) {
    if (url.origin!==ORIGIN || url.pathname!==route || url.username || url.password || url.hash || seen.has(url.href) ||
        [...url.searchParams.keys()].some(k=>k!=='limit'&&k!=='starting_after') ||
        url.searchParams.getAll('starting_after').length>1 || url.searchParams.getAll('limit').length>1) throw Error('Billing alias scope changed');
    seen.add(url.href);
    const res = await request(url, {
      method:'GET',redirect:'error',signal,
      headers:{Authorization:'Bearer '+key,Accept:'application/json'},
    });
    if (res.status===404 && i===0) return [];
    if (res.status!==200) throw Error('Billing alias verification unavailable');
    const page = await res.json();
    if (page?.object!=='list'||!Array.isArray(page.items)||page.items.length>100||!Object.hasOwn(page,'next_page')) throw Error('Invalid billing aliases');
    for (const item of page.items) {
      if (item?.object!=='customer.alias'||typeof item.id!=='string') throw Error('Invalid billing alias');
      if (uuid(item.id)&&item.id.toLowerCase()===actor.toLowerCase()) continue;
      if (!ANONYMOUS.test(item.id)) throw Error('Billing identity is shared or unresolved');
      aliases.add(item.id);
      if (aliases.size>100) throw Error('Too many billing aliases');
    }
    if (page.next_page===null) return [...aliases].sort();
    if (typeof page.next_page!=='string'||!page.next_page) throw Error('Invalid billing pagination');
    url=new URL(page.next_page,ORIGIN);
  }
  throw Error('Billing alias verification incomplete');
}

