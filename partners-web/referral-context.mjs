// Preserve an opted-in referral across email verification without capturing identities.
// A browser hint NEVER assigns commission. The existing verified-user RPC is authoritative.
export const KEY='mg.partner.pendingReferral.v1';
export const TTL=7*24*60*60*1000;
export const validSlug=s=>typeof s==='string'&&/^[a-z0-9-]{16,80}$/.test(s);
export function clearReferral(storage){try{storage?.removeItem(KEY)}catch{}}
export function rememberReferral(storage,slug,now=Date.now()){
 if(!validSlug(slug))return false;
 try{storage?.setItem(KEY,JSON.stringify({slug,expiresAt:now+TTL}));return !!storage}catch{return false}
}
export function readReferral(storage,explicit,now=Date.now()){
 // Explicit URL always wins; do not silently fall back from an invalid link.
 if(explicit!==null)return validSlug(explicit)?explicit:null;
 try{const r=JSON.parse(storage?.getItem(KEY)||'null');
 if(r&&validSlug(r.slug)&&Number.isSafeInteger(r.expiresAt)&&r.expiresAt>now&&r.expiresAt<=now+TTL)return r.slug;
 clearReferral(storage);
 }catch{clearReferral(storage)}
 return null;
}
