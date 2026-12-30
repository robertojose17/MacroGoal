// Server-only OAuth assertion. Never include this module or its inputs in the
// native application, public RPC, telemetry, or repository credentials.
const ORIGIN='https://oauth2.googleapis.com/token';
const SCOPE='https://www.googleapis.com/auth/androidpublisher';
type Cred={email:string;privateKey:string;expectedEmail:string};
const encoder=new TextEncoder();
const b64url=(v:Uint8Array)=>btoa(String.fromCharCode(...v)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const encode=(x:unknown)=>b64url(encoder.encode(JSON.stringify(x)));
const account=/^[a-z][a-z0-9-]{4,29}@[a-z0-9-]{6,30}\.iam\.gserviceaccount\.com$/;
function decodeKey(pem:string){
 if(typeof pem!=='string'||pem.length>8192||!/^-----BEGIN PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PRIVATE KEY-----\r?\n?$/.test(pem))throw Error('credential_unavailable');
 const raw=atob(pem.replace(/^-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----\s*$/g,'').replace(/\s/g,''));
 return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
export function createGooglePlayAccessTokenReader(cred:()=>Cred,request:typeof fetch=fetch,now=Date.now){
 let cached:{value:string;expiresAt:number}|null=null,flight:Promise<string|null>|null=null;
 async function fresh():Promise<string|null>{
  try{
   const config=cred();
   if(!config.email||config.email!==config.expectedEmail||!account.test(config.email))return null;
   const started=now(),issued=Math.floor(started/1000);
   if(!Number.isSafeInteger(issued)||issued<=0)return null;
   // Exact short-lived Google OAuth scope; no subject impersonation.
   const data=encode({alg:'RS256',typ:'JWT'})+'.'+encode({iss:config.email,scope:SCOPE,aud:ORIGIN,iat:issued,exp:issued+300});
   const key=await crypto.subtle.importKey('pkcs8',decodeKey(config.privateKey),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
   const signed=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,encoder.encode(data));
   const assertion=data+'.'+b64url(new Uint8Array(signed));
   const res=await request(ORIGIN,{method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),
     headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion})});
   if(res.status!==200)return null;
   const body=await res.json() as Record<string,unknown>;
   if(typeof body.access_token!=='string'||!/^\S{1,4096}$/.test(body.access_token)||body.token_type!=='Bearer'||
      typeof body.expires_in!=='number'||!Number.isInteger(body.expires_in)||body.expires_in<60||body.expires_in>3600||now()-started>6000)return null;
   cached={value:body.access_token,expiresAt:started+body.expires_in*1000};
   return cached.value;
  }catch{return null;}
 }
 return async()=>{
   // No durable token storage. Rotate cache by process/credential on deployment.
   if(cached&&cached.expiresAt-now()>60000)return cached.value;
   if(!flight)flight=fresh().finally(()=>{flight=null});
   return flight;
 };
}
