import React,{useEffect,useRef,useState} from 'react';
import {Pressable,Text,TextInput,View} from 'react-native';
import {supabase} from '@/lib/supabase/client';
import {checkFoodExclusions,foodExclusionMessage} from '@/utils/foodExclusionInput';

export function OnboardingFoodExclusionRecovery({owner,es,onSaved}:{owner:string;es:boolean;onSaved:()=>void}){
 const [original,setOriginal]=useState<string|null|undefined>(undefined);
 const [draft,setDraft]=useState('');
 const [message,setMessage]=useState('');
 const [editing,setEditing]=useState(false);
 const [busy,setBusy]=useState(false);
 const lock=useRef(false),mounted=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const failed=es?'No pudimos confirmar tus preferencias. Vuelve a abrir la lista para revisar los cambios.'
   :'We couldn’t confirm your preferences. Reopen the list to review any changes.';
 const assertOwner=async()=>{
   const result=await supabase.auth.getUser();
   if(!mounted.current||result.error||result.data.user?.id!==owner)throw Error('owner_changed');
 };
 const work=async(fn:()=>Promise<void>)=>{
   if(lock.current)return;
   lock.current=true;setBusy(true);setMessage('');
   try{await fn();}
   catch{if(mounted.current){setOriginal(undefined);setEditing(false);setMessage(failed);}}
   finally{lock.current=false;if(mounted.current)setBusy(false);}
 };
 const open=()=>work(async()=>{
   await assertOwner();
   const {data,error}=await supabase.from('users').select('disliked_foods').eq('id',owner).maybeSingle();
   if(error||!data)throw Error('read_failed');
   await assertOwner();
   const saved=data.disliked_foods??null;
   setOriginal(saved);setDraft(saved??'');setEditing(true);
   const checked=checkFoodExclusions(saved??'');
   const problem=foodExclusionMessage(checked,es);
   if(problem)setMessage(problem);
 });
 const save=()=>{
   if(original===undefined||lock.current)return;
   const checked=checkFoodExclusions(draft);
   if(!checked.ok){setMessage(foodExclusionMessage(checked,es)??failed);return;}
   if(checked.text===(original??'')){
     setMessage(es?'Edita la lista antes de guardar. Si la lista está bien, continúa manualmente.'
       :'Edit the list before saving. If it’s correct, you can continue manually.');
     return;
   }
   void work(async()=>{
     await assertOwner();
     const query=supabase.from('users').update({disliked_foods:checked.text,updated_at:new Date().toISOString()}).eq('id',owner);
     const {data,error}=await (original===null?query.is('disliked_foods',null):query.eq('disliked_foods',original))
       .select('id,disliked_foods').maybeSingle();
     if(error||data?.id!==owner||data.disliked_foods!==checked.text)throw Error('write_unconfirmed');
     await assertOwner();
     onSaved();
   });
 };
 return <View style={{gap:8}}>
   {editing?<><TextInput accessibilityLabel={es?'Alimentos excluidos':'Excluded foods'} multiline
     value={draft} onChangeText={text=>{setDraft(text);setMessage('');}} editable={!busy}
     style={{color:'#fff',borderWidth:1,borderColor:'#777',borderRadius:8,padding:10,minHeight:54}}/>
     <Pressable accessibilityRole="button" disabled={busy} onPress={save} style={{paddingVertical:8}}>
       <Text style={{color:'#fff',fontWeight:'700'}}>{es?'Guardar y volver a generar':'Save and regenerate'}</Text>
     </Pressable>
     <Pressable accessibilityRole="button" disabled={busy} onPress={()=>{setEditing(false);setMessage('');}}>
       <Text style={{color:'#ddd'}}>{es?'Cancelar':'Cancel'}</Text>
     </Pressable></>:<Pressable accessibilityRole="button" disabled={busy} onPress={()=>void open()} style={{paddingVertical:10}}>
       <Text style={{color:'#fff',fontWeight:'700'}}>{es?'Editar alimentos excluidos':'Edit excluded foods'}</Text>
     </Pressable>}
   {!!message&&<Text accessibilityLiveRegion="polite" style={{color:'#eee'}}>{message}</Text>}
 </View>;
}
