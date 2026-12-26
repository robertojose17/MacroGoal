const slugPattern=/^[a-z0-9-]{16,80}$/;
const clickPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function makeToken(slug,click) {
 if(typeof slug!=='string'||typeof click!=='string'||!slugPattern.test(slug)||!clickPattern.test(click))return null;
 return `MGREF1:${slug}:${click}`;
}
export function parseToken(raw) {
 if(typeof raw!=='string'||raw.length>125)return null;
 const [prefix,slug,click,...rest]=raw.split(':');
 if(prefix!=='MGREF1'||rest.length||makeToken(slug,click)!==raw)return null;
 return {slug,click};
}
export function parsePlayReferrer(raw) {
 if(typeof raw!=='string'||raw.length>512)return null;
 try {const p=new URLSearchParams(raw);const vals=p.getAll('mg_partner');return vals.length===1?parseToken(vals[0]):null;}catch{return null;}
}
export function playUrl(base, token) {
 const u=new URL(base);
 if(parseToken(token))u.searchParams.set('referrer',new URLSearchParams({mg_partner:token}).toString());
 return u.href;
}
