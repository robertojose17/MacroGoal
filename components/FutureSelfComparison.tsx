import React,{useCallback,useEffect,useRef,useState} from 'react';
import {Image,Platform,Pressable,StyleSheet,Text,View} from 'react-native';
import {useFocusEffect,useRouter} from 'expo-router';
import {supabase,SUPABASE_PROJECT_URL,supabasePublicKey} from '@/lib/supabase/client';
import {PrivateZoomablePanPhoto} from '@/components/PrivatePhotoViews';
import {getAppLocale} from '@/lib/localization';
import {newPremiumFlow} from '@/utils/premiumCheckpointContract';
import {premiumEntry} from '@/utils/premiumCheckpoints';
import {colors} from '@/styles/commonStyles';
import {isPurchasesAvailable,withRevenueCatUser} from '@/utils/purchases';
import {premiumEntitlement} from '@/utils/premiumEntitlement';
import {FUTURE_SELF_PROMPT_REVISION,relativeLossPercent} from '@/supabase/functions/_shared/future-self-goal';

type ReportReason='inappropriate'|'inaccurate'|'other';
type Preview={change_pct:number;prompt_revision:number;generated_at:string;image:string;target_kg:number;source_photo_id:string;source_kg:number};
type Payload={preview:Preview|null;target_kg:number|null;unit:string|null;ready:boolean;free_used:boolean;requires_premium:boolean};
const endpoint=SUPABASE_PROJECT_URL+'/functions/v1/future-self';
const factor=2.20462;
export default function FutureSelfComparison({owner,photo,sourceLbs,width,dark}:{
 owner:string;photo:{id:string;uri:string};sourceLbs:number|null;width:number;dark:boolean;
}){
 const es=getAppLocale().startsWith('es');
 const tr=(en:string,sp:string)=>es?sp:en;
 const [data,setData]=useState<Payload|null>(null);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState('');
 const [reportFor,setReportFor]=useState<string|null>(null);
 const [consent,setConsent]=useState<string|null>(null);
 const cycle=useRef(0);
 const responseVersion=useRef(0);
 const running=useRef(false);
 const router=useRouter();
 const api=useCallback(async(method:'GET'|'POST'|'DELETE',body?:unknown)=>{
  const epoch=cycle.current;
  const {data:{session}}=await supabase.auth.getSession();
  if(!session||session.user.id!==owner||epoch!==cycle.current)return null;
  const res=await fetch(endpoint,{method,headers:{
   Authorization:'Bearer '+session.access_token,apikey:supabasePublicKey,'Cache-Control':'no-store','Content-Type':'application/json',
  },body:body?JSON.stringify(body):undefined,redirect:'error'});
  if(res.redirected)return null;
  const json=await res.json();
  const {data:{session:after}}=await supabase.auth.getSession();
  if(epoch!==cycle.current||after?.user.id!==owner||after.access_token!==session.access_token)return null;
  return {ok:res.ok,json};
 },[owner]);
 useEffect(()=>{
  const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
   if(event==='SIGNED_OUT'||session?.user.id!==owner){cycle.current++;setData(null);setConsent(null);setReportFor(null);setNotice('');setBusy(false);running.current=false;}
  });
  return ()=>{cycle.current++;subscription.unsubscribe();};
 },[owner]);
 useFocusEffect(useCallback(()=>{
  let mounted=true;
  const version=responseVersion.current;
  void api('GET').then(res=>{if(mounted&&version===responseVersion.current&&!running.current&&res?.ok)setData(res.json);}).catch(()=>{});
  return ()=>{mounted=false;};
 },[api]));
 if(!data)return null;
 const fg=dark?colors.textDark:colors.text, muted=dark?colors.textSecondaryDark:colors.textSecondary;
 const unit=data.unit==='kg'?'kg':'lb';
 const weight=(kg:number)=>Math.round(kg*(unit==='lb'?factor:1))+' '+unit;
 const sourceKg=sourceLbs==null?null:sourceLbs/factor;
 const target=data.target_kg;
 const amount=sourceKg===null||target===null?null:relativeLossPercent(sourceKg,target);
 const matchesSaved=(payload:Payload)=>{
  const signal=sourceKg===null||payload.target_kg===null?null:relativeLossPercent(sourceKg,payload.target_kg);
  return signal!==null&&payload.preview?.source_photo_id===photo.id&&payload.preview.change_pct===signal
    &&payload.preview.prompt_revision===FUTURE_SELF_PROMPT_REVISION;
 };
 const alreadyCurrent=matchesSaved(data);
 const canGenerate=data.ready&&amount!==null&&!alreadyCurrent;
 const frameHeight=width*4/3;
 const openPremium=()=>{
  const source='future_self_preview';
  router.push(premiumEntry(source,false,newPremiumFlow(source,'dashboard')));
 };
 async function offerIfNeeded(epoch:number){
  // An identified native purchase may precede its server webhook. Never use
  // SDK state to grant generation; use it only to avoid selling access twice.
  if(Platform.OS!=='web'&&isPurchasesAvailable){
   let timer:ReturnType<typeof setTimeout>|undefined;
   try{
    const info=await Promise.race([
     withRevenueCatUser(owner,sdk=>sdk.getCustomerInfo()),
     new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('premium_check_timeout')),5000);}),
    ]);
    if(cycle.current!==epoch)return;
    if(premiumEntitlement(info)){
     setNotice(tr('Your Premium access is syncing. Try again in a moment.','Tu acceso Premium se está sincronizando. Intenta en un momento.'));
     return;
    }
   }finally{clearTimeout(timer);}
  }
  if(cycle.current===epoch)openPremium();
 }
 // Refresh before opening a purchase screen: a Premium purchase may have just
 // synced after this card regained focus. A failed read must not sell again.
 async function requestConsent(){
  if(!canGenerate||running.current)return;
  if(!data?.requires_premium){setConsent(photo.id);return;}
  running.current=true;const epoch=cycle.current;responseVersion.current++;setBusy(true);setNotice('');
  try{
   const res=await api('GET');
   if(epoch!==cycle.current)return;
   if(!res?.ok)throw Error('status_unavailable');
   setData(res.json);
   if(!res.json.ready||matchesSaved(res.json)||sourceKg===null||res.json.target_kg===null||relativeLossPercent(sourceKg,res.json.target_kg)===null)return;
   if(res.json.requires_premium)await offerIfNeeded(epoch);
   else setConsent(photo.id);
  }catch{if(epoch===cycle.current)setNotice(tr('Couldn’t refresh preview access. Try again.','No se pudo verificar el acceso. Intenta otra vez.'));}
  finally{if(epoch===cycle.current){running.current=false;setBusy(false);}}
 }
 async function generate(){
  if(!canGenerate||running.current||sourceKg===null||target===null)return;
  running.current=true;responseVersion.current++;
  const epoch=cycle.current;
  setBusy(true);setNotice('');
  try{
   const r=await api('POST',{photo_id:photo.id,source_kg:sourceKg,target_kg:target,consent:true,own_adult_photo:true});
   if(!r||cycle.current!==epoch)return;
   if(r.ok)setData(r.json);
   else if(r.json.code==='premium'){
    setData(previous=>previous&&({...previous,requires_premium:true}));
    await offerIfNeeded(epoch);
   }else if(r.json.code==='already_current'){
    const latest=await api('GET');
    if(cycle.current!==epoch)return;
    if(latest?.ok)setData(latest.json);
    setNotice(tr('Your existing preview is still here.','Tu simulación guardada sigue aquí.'));
   }else if(['monthly_limit','rate_limit','pilot_limit','busy'].includes(r.json.code)){
    setNotice(tr('No new preview is available right now. Your saved preview stays here.','No puedes generar otra ahora. Tu vista guardada sigue aquí.'));
   }else if(['photo_unsuitable','linked_weight_required'].includes(r.json.code)){
    setNotice(tr('Use a full-body photo linked to a weigh-in.','Usa una foto de cuerpo entero vinculada a un registro de peso.'));
   }else setNotice(tr('We couldn’t make a preview. This did not use a free preview.','No pudimos crear la vista. No se descontó tu vista gratis.'));
  }catch{if(cycle.current===epoch)setNotice(tr('Couldn’t finish. Check your saved preview before trying again.','No se pudo confirmar. Revisa tu vista guardada antes de intentar otra vez.'));}
  finally{if(cycle.current===epoch){running.current=false;setBusy(false);}}
 }
 async function reportPreview(reason:ReportReason){
  if(running.current||!reportFor||data?.preview?.generated_at!==reportFor)return;
  running.current=true;responseVersion.current++;
  const epoch=cycle.current;
  setBusy(true);setNotice('');
  try{
   const r=await api('POST',{action:'report',generated_at:reportFor,reason});
   if(cycle.current!==epoch)return;
   if(!r?.ok||r.json.reported!==true){
    setNotice(tr('Couldn’t send the report. Try again.','No se pudo enviar el reporte. Intenta otra vez.'));
    return;
   }
   setReportFor(null);
   setNotice(tr('Report sent. No photos were attached.','Reporte enviado. No se adjuntaron fotos.'));
  }catch{
   if(cycle.current===epoch)setNotice(tr('Couldn’t send the report. Try again.','No se pudo enviar el reporte. Intenta otra vez.'));
  }finally{if(cycle.current===epoch){running.current=false;setBusy(false);}}
 }
 const disclosure=tr('By continuing, you confirm this is a clothed, full-body photo of yourself as an adult. Macro Goal sends it to Google through OpenRouter to create and privately save this preview. It is not posted to Social.',
    'Al continuar, confirmas que esta es una foto tuya, de cuerpo entero y con ropa, como adulto. Macro Goal la envía a Google mediante OpenRouter para crear y guardar esta vista en privado. No se publica en Social.');
 const remove=async()=>{
  if(running.current)return;
  running.current=true;responseVersion.current++;const epoch=cycle.current;setBusy(true);
  try{const r=await api('DELETE');if(r?.ok&&epoch===cycle.current)setData(previous=>previous&&({...previous,preview:null}));}
  catch{}finally{if(epoch===cycle.current){running.current=false;setBusy(false);}}
 };
 return <View style={[styles.section,{borderTopColor:dark?colors.borderDark:colors.cardBorder}]}>
  <Text style={[styles.title,{color:fg}]}>{tr('See My Future Self','Mi yo del futuro')}</Text>
  <Text style={{color:muted}}>{tr('What might I look like at my goal weight?','¿Cómo podría verme al alcanzar mi peso meta?')}</Text>
  <View style={styles.row}>
   <View style={styles.slot}>
    <PrivateZoomablePanPhoto uri={photo.uri} width={width} height={frameHeight} resizeMode="contain" onTap={()=>{}}/>
    <Text style={{color:fg}}>{tr('Latest photo','Última foto')}</Text>
    {sourceKg!==null&&<Text style={{color:muted}}>{weight(sourceKg)}</Text>}
   </View>
   <View style={styles.slot}>
    {data.preview?<Image accessibilityLabel={tr('AI preview','Simulación de IA')} resizeMode="contain" source={{uri:data.preview.image}} style={{width,height:frameHeight,borderRadius:12}}/>:
     <View style={[styles.placeholder,{height:frameHeight,borderColor:muted}]}><Text style={{color:muted}}>{tr('Your preview goes here','Aquí va tu simulación')}</Text></View>}
    <Text style={{color:fg}}>{tr('AI Preview','Simulación de IA')}</Text>
    {data.preview&&<Text style={{color:muted}}>{weight(data.preview.target_kg)}</Text>}
   </View>
  </View>
  <Text style={{color:muted}}>{tr('AI simulation, not a prediction.','Simulación con IA, no una predicción.')}</Text>
  {alreadyCurrent&&target!==data.preview?.target_kg&&<Text style={{color:muted}}>{tr('Your updated goal is close enough that the same preview applies.','Tu nueva meta es lo bastante cercana para usar la misma simulación.')}</Text>}
  {data.ready&&sourceKg!==null&&target!==null&&target<sourceKg-.2&&amount===null&&<Text style={{color:muted}}>{tr('A preview isn’t available for this goal.','No hay una simulación disponible para esta meta.')}</Text>}
  {canGenerate&&consent!==photo.id&&<Pressable accessibilityRole="button" disabled={busy} onPress={()=>void requestConsent()} style={styles.button}>
   <Text style={styles.buttonText}>{data.requires_premium?tr('Generate New Preview · Premium','Generar otra · Premium'):busy?tr('Creating preview…','Creando simulación…'):data.free_used?tr('Generate New Preview','Generar otra simulación'):tr('Generate Free Preview','Generar simulación gratis')}</Text>
  </Pressable>}
  {consent===photo.id&&<View style={{gap:8}}>
   <Text style={{color:fg}}>{disclosure}</Text>
   <Pressable accessibilityRole="button" onPress={()=>{setConsent(null);void generate();}} style={styles.button}>
    <Text style={styles.buttonText}>{tr('Allow and generate','Permitir y generar')}</Text>
   </Pressable>
   <Pressable accessibilityRole="button" onPress={()=>setConsent(null)}><Text style={{color:fg}}>{tr('Cancel','Cancelar')}</Text></Pressable>
  </View>}
  {data.preview&&<Pressable accessibilityRole="button" disabled={busy} onPress={()=>void remove()}><Text style={{color:muted}}>{tr('Remove AI preview','Quitar simulación')}</Text></Pressable>}
  {data.preview?.generated_at&&reportFor!==data.preview.generated_at&&<Pressable accessibilityRole="button" disabled={busy} onPress={()=>{setReportFor(data.preview?.generated_at??null);setNotice('');}}>
   <Text style={{color:muted}}>{tr('Report AI preview','Reportar simulación de IA')}</Text>
  </Pressable>}
  {data.preview?.generated_at&&reportFor===data.preview.generated_at&&<View style={{gap:8}}>
   <Text style={{color:fg}}>{tr('Why are you reporting this preview? No photos are attached.','¿Por qué reportas esta simulación? No se adjuntan fotos.')}</Text>
   {([['inappropriate',tr('Inappropriate content','Contenido inapropiado')],['inaccurate',tr('Doesn’t look right','El resultado no se ve bien')],['other',tr('Something else','Otro motivo')]] as const).map(([reason,label])=><Pressable key={reason} accessibilityRole="button" disabled={busy} onPress={()=>void reportPreview(reason)}>
    <Text style={{color:fg}}>{label}</Text>
   </Pressable>)}
   <Pressable accessibilityRole="button" disabled={busy} onPress={()=>setReportFor(null)}><Text style={{color:muted}}>{tr('Cancel','Cancelar')}</Text></Pressable>
  </View>}
  {!!notice&&<Text accessibilityLiveRegion="polite" style={{color:muted}}>{notice}</Text>}
 </View>;
}
const styles=StyleSheet.create({
 section:{borderTopWidth:1,margin:16,paddingTop:14,gap:8},
 title:{fontSize:20,fontWeight:'700'},
 row:{flexDirection:'row',justifyContent:'space-between',gap:8},
 slot:{flex:1,alignItems:'center',gap:3},
 placeholder:{width:'100%',borderWidth:1,borderStyle:'dashed',borderRadius:12,alignItems:'center',justifyContent:'center',padding:8},
 button:{minHeight:44,borderRadius:10,backgroundColor:'#14634D',alignItems:'center',justifyContent:'center',paddingHorizontal:8},
 buttonText:{fontWeight:'700',color:'#fff',textAlign:'center'},
});
