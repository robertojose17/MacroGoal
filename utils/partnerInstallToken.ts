export type PartnerInstallToken = { slug: string; click: string };
const slugPattern=/^[a-z0-9-]{16,80}$/;
const clickPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function parsePartnerToken(raw: unknown): PartnerInstallToken|null {
  if(typeof raw!=='string'||raw.length>125)return null;
  const parts=raw.split(':');
  if(parts.length!==3||parts[0]!=='MGREF1'||!slugPattern.test(parts[1])||!clickPattern.test(parts[2]))return null;
  return {slug:parts[1],click:parts[2]};
}
export function parsePlayInstallReferrer(raw: unknown): PartnerInstallToken|null {
  if(typeof raw!=='string'||raw.length>512)return null;
  try{
    const values=raw.split('&').flatMap(part=>{
      const eq=part.indexOf('=');
      if(eq<0||decodeURIComponent(part.slice(0,eq).replace(/\+/g,' '))!=='mg_partner')return [];
      return [decodeURIComponent(part.slice(eq+1).replace(/\+/g,' '))];
    });
    return values.length===1?parsePartnerToken(values[0]):null;
  }catch{return null;}
}
export function encodePartnerToken(token:PartnerInstallToken):string{return 'MGREF1:'+token.slug+':'+token.click;}
