export type ReceiptState='pending'|'processed'|'unknown'|'unavailable'|'owner_changed'|'device_full';
type Receipt={owner:string;receipt:string};
type Reply={status:number;body:unknown};
type Session={owner:string;token:string};
type Dependencies={
  read:()=>Promise<string|null>;
  write:(value:string)=>Promise<void>;
  random:()=>string;
  session:()=>Promise<Session|null>;
  verify:(session:Session)=>Promise<boolean>;
  request:(kind:'status'|'intake',receipt:string,token?:string)=>Promise<Reply>;
};
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const v4=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const MAX=6;
export function createReceiptManager(d:Dependencies){
  let chain:Promise<unknown>=Promise.resolve();
  const serial=<T>(job:()=>Promise<T>):Promise<T>=>{
    const p=chain.then(job,job);chain=p.catch(()=>{});return p;
  };
  async function records():Promise<Receipt[]>{
    const raw=await d.read();if(raw===null)return [];
    const data=JSON.parse(raw);
    if(!Array.isArray(data)||data.length>MAX||data.some(r=>!r||Object.keys(r).length!==2||!uuid(r.owner)||!v4(r.receipt))||new Set(data.map(r=>r.owner)).size!==data.length||new Set(data.map(r=>r.receipt)).size!==data.length)throw Error('Invalid local receipt store');
    return data;
  }
  async function state(receipt:string):Promise<ReceiptState>{
    try{
      const res=await d.request('status',receipt);
      if(res.status!==200||!res.body||typeof res.body!=='object')return 'unavailable';
      const b=res.body as {version?:unknown;status?:unknown};
      if(b.version!=='v2'||Object.keys(b).length!==2)return 'unavailable';
      return b.status==='pending'||b.status==='processed'?b.status:b.status===null?'unknown':'unavailable';
    }catch{return 'unavailable';}
  }
  async function stillOwner(owner:string){
    return (await d.session())?.owner===owner;
  }
  return {
    // Call ONLY after an explicit fresh confirmation. No automatic intake.
    submit:(expectedOwner:string)=>serial(async():Promise<ReceiptState>=>{
      try{
        const session=await d.session();
        if(!session||session.owner!==expectedOwner||!await d.verify(session))return 'owner_changed';
        const saved=await records();
        let r=saved.find(x=>x.owner===session.owner);
        if(!r){
          if(saved.length>=MAX)return 'device_full';
          const receipt=d.random().toLowerCase();
          if(!v4(receipt)||saved.some(x=>x.receipt===receipt))return 'unavailable';
          // A prospective receipt has not been used. Check the exact endpoint first
          // so an outage or old server cannot permanently consume a local slot.
          const before=await state(receipt);
          if(!await stillOwner(session.owner))return 'owner_changed';
          // A non-null status on an unsaved receipt is not evidence for this owner.
          if(before!=='unknown')return 'unavailable';
          r={owner:session.owner,receipt};
          const encoded=JSON.stringify([...saved,r]);
          await d.write(encoded);if(await d.read()!==encoded)return 'unavailable';
        }else{
          // An existing receipt must be reconciled before any expressly confirmed retry.
          const before=await state(r.receipt);
          if(!await stillOwner(session.owner))return 'owner_changed';
          if(before!=='unknown')return before;
        }
        // Storage itself can be slow; recheck owner after write/readback, before intake.
        if(!await stillOwner(session.owner))return 'owner_changed';
        // Use exact verified token, never an automatically substituted current bearer.
        let reply:Reply|undefined;
        try{reply=await d.request('intake',r.receipt,session.token);}catch{}
        if(!await stillOwner(session.owner))return 'owner_changed';
        const body=reply?.body as {version?:unknown;status?:unknown}|undefined;
        if(reply?.status===202&&body&&typeof body==='object'&&Object.keys(body).length===2&&body.version==='v2'&&body.status==='accepted')return 'pending';
        // Lost or malformed response: independent status read; never repeat automatically.
        const after=await state(r.receipt);
        return await stillOwner(session.owner)?after:'owner_changed';
      }catch{return 'unavailable';}
    }),
    hasStored:()=>serial(async()=>{try{const owner=(await d.session())?.owner??null;return (await records()).some(r=>owner===null||r.owner===owner);}catch{return false;}}),
    check:()=>serial(async():Promise<ReceiptState[]>=>{
      try{
        const owner=(await d.session())?.owner??null;
        const saved=(await records()).filter(r=>owner===null||r.owner===owner);
        const result:ReceiptState[]=[];
        for(const r of saved){result.push(await state(r.receipt));}
        return ((await d.session())?.owner??null)===owner?result:['owner_changed'];
      }catch{return ['unavailable'];}
    })
  };
}
