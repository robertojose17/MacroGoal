/** Engagement-only telemetry. Never blocks navigation or awards a commission. */
export function noteStoreClick({event,refValid,slug,platform,ids,randomUuid,post}){
 if(!refValid||typeof slug!=='string'||!slug||!['APP_STORE','PLAY_STORE'].includes(platform)||!event?.isTrusted||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return false;
 const key=slug+':'+platform;
 try{
  let clickId=ids.get(key);if(!clickId){clickId=randomUuid();ids.set(key,clickId)}
  // Don't await; the anchor's default action remains untouched.
  Promise.resolve(post({p_slug:slug,p_click:clickId,p_platform:platform})).catch(()=>{});
  return true;
 }catch{return false}
}
