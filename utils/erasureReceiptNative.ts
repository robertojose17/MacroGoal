import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';
import { supabase, SUPABASE_PROJECT_URL, supabasePublicKey } from '@/lib/supabase/client';
import { createReceiptManager } from './erasureReceiptCore';
const key='macrogoal.erasure.receipts.v2';
const native=()=>{
  if(Platform.OS!=='ios'&&Platform.OS!=='android')throw Error('Native receipt store required');
};
const options={keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY};
export const currentErasureSession=async()=>{
  const {data,error}=await supabase.auth.getSession();
  if(error)throw Error('Session unavailable');
  const session=data.session;
  return session?{owner:session.user.id,token:session.access_token}:null;
};
export const erasureReceipts=createReceiptManager({
  read:async()=>{native();return SecureStore.getItemAsync(key,options);},
  write:async value=>{native();await SecureStore.setItemAsync(key,value,options);},
  random:()=>Crypto.randomUUID(),
  session:currentErasureSession,
  verify:async session=>{
    const {data,error}=await supabase.auth.getUser(session.token);
    return !error&&data.user?.id===session.owner&&data.user.is_anonymous===false;
  },
  request:async (kind,receipt,token)=>{
    native();
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    try{
      // Separate slug means an old deployment cannot treat v2 as legacy delete.
      const response=await fetch(SUPABASE_PROJECT_URL+'/functions/v1/account-erasure-v2',{
        method:'POST',headers:{
          apikey:supabasePublicKey,'Content-Type':'application/json',
          ...(kind==='status'?{'x-erasure-status':'v2'}:{'x-erasure-intake':'v2',Authorization:'Bearer '+token}),
        },body:JSON.stringify({receipt}),signal:controller.signal,redirect:'error'});
      let body:unknown=null;try{body=await response.json();}catch{}
      return {status:response.status,body};
    }finally{clearTimeout(timer);}
  }
});
