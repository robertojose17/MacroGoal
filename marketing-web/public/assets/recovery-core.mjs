// One-time recovery only. No SDK auto-session, token storage, analytics, or arbitrary redirects.
export function readRecoveryHash(hash) {
  if (typeof hash !== 'string' || !hash.startsWith('#') || hash.length > 400) return null;
  const params = new URLSearchParams(hash.slice(1));
  if ([...params.keys()].length !== 2 || params.getAll('type').length !== 1 || params.getAll('token_hash').length !== 1 || params.get('type') !== 'recovery') return null;
  const value = params.get('token_hash');
  // GoTrue SHA-224 recovery token hash. Allow PKCE prefix and standard opaque hex/base64url values.
  return value && /^[A-Za-z0-9_-]{32,160}$/.test(value) ? value : null;
}
export function validatePassword(password, confirmation) {
  if (typeof password !== 'string' || [...password].length < 8 || new TextEncoder().encode(password).length > 72) return 'password_length';
  return password === confirmation ? null : 'password_mismatch';
}
// The access token and verified owner live in this closure only; the caller cannot supply one.
export function recoveryController({tokenHash, request}) {
  let hash=tokenHash, access=null, owner=null, verifiedEmail=null, busy=false, done=false;
  const discard=()=>{hash=null;access=null;owner=null;verifiedEmail=null;done=true;};
  return { discard, async submit(email, password, confirmation) {
    if (busy) return 'busy';
    if (done || (!hash&&!access)) return 'invalid';
    const normalized=typeof email==='string'?email.trim().toLowerCase():'';
    if(normalized.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized))return 'email_invalid';
    const validation=validatePassword(password,confirmation); if(validation)return validation;
    busy=true;
    try {
      if(!access){
        const oneTimeHash=hash; hash=null;
        let verified;
        try { verified=await request('/verify','POST',{type:'recovery',token_hash:oneTimeHash}); }
        catch { discard(); return 'verify_uncertain'; }
        if(done){return 'invalid';}
        if(!verified.ok){discard();return verified.status===429?'rate_limit':(verified.status>=500?'verify_uncertain':'invalid');}
        if(typeof verified.data?.access_token!=='string'||!verified.data.access_token||typeof verified.data?.user?.id!=='string'||!verified.data.user.id||typeof verified.data.user.email!=='string'){discard();return 'verify_uncertain';}
        access=verified.data.access_token; owner=verified.data.user.id; verifiedEmail=verified.data.user.email.trim().toLowerCase();
      }
      if(normalized!==verifiedEmail){
        const recoverySession=access; discard();
        try{await request('/logout?scope=local','POST',undefined,recoverySession);}catch{}
        return 'email_mismatch';
      }
      if(done)return 'invalid';
      let updated;
      try { updated=await request('/user','PUT',{password},access); }
      catch { discard();return 'update_uncertain'; }
      if(done)return 'invalid';
      if(!updated.ok){
        if(updated.status===401||updated.status===403){discard();return 'invalid';}
        if(updated.status===429)return 'rate_limit_retry';
        if((updated.status===400||updated.status===422)&&['weak_password','same_password','validation_failed'].includes(updated.code))return 'password_rejected';
        if(updated.status===400||updated.status===422){discard();return 'invalid';}
        discard();return 'update_uncertain';
      }
      // Auth /user responds with the updated User, not an arbitrary success object.
      if(updated.data?.id!==owner){discard();return 'update_uncertain';}
      const recoverySession=access; discard();
      // Confirmed password update stays successful even if best-effort logout fails.
      try { await request('/logout?scope=local','POST',undefined,recoverySession); } catch {}
      return 'success';
    } finally {busy=false;}
  }};
}
export function authRequester({base,key,fetchImpl=fetch,timeoutMs=12000}) {
  const routes=new Set(['/verify','/user','/logout?scope=local']);
  return async (path,method,body,accessToken)=>{
    if(!routes.has(path))throw new Error('Unsupported recovery route');
    const headers={apikey:key,Authorization:`Bearer ${accessToken||key}`,'Content-Type':'application/json'};
    const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeoutMs);
    try {
      const response=await fetchImpl(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:controller.signal,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
      let data=null,code;
      if(path!=='/logout?scope=local'){
        try{const body=await response.json();if(response.ok)data=body;else if(['weak_password','same_password','validation_failed'].includes(body?.error_code))code=body.error_code;}catch{}
      }
      return {ok:response.ok,status:response.status,data,...(code?{code}:{})};
    } finally{clearTimeout(timer);}
  };
}
