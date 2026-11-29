import React, {useCallback,useEffect,useRef,useState} from 'react';
import {AppState,StyleSheet,Text,TouchableOpacity,View} from 'react-native';
import {useFocusEffect} from 'expo-router';
import {useTranslation} from 'react-i18next';
import {supabase} from '@/lib/supabase/client';
import {diaryReviewDate,parseDiaryDayReview,type DiaryDayReview,type DiaryReviewAction} from '@/utils/diaryDayReview';

type Props={enabled:boolean;loading:boolean;today:boolean;date:string;refreshKey:unknown;onOpenDate:(date:Date)=>void;dark:boolean};

export default function DiaryDayReviewCard({enabled,loading,today,date,refreshKey,onOpenDate,dark}:Props){
 const {t}=useTranslation();
 const [offered,setOffered]=useState<DiaryDayReview|null>(null);
 const [pending,setPending]=useState<DiaryDayReview|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState(false);
 const session=useRef({owner:null as string|null,rev:0});
 const focused=useRef(false),answering=useRef(false),reading=useRef(0),claiming=useRef(false);
 const latest=useRef({enabled,loading,today,date});
 latest.current={enabled,loading,today,date};

 useEffect(()=>{
  const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,value)=>{
   const owner=value?.user.id??null;
   if(session.current.owner===owner)return;
   session.current={owner,rev:session.current.rev+1};
   setOffered(null);setPending(null);setBusy(false);setError(false);answering.current=false;
  });
  return ()=>{session.current.rev++;subscription.unsubscribe();};
 },[]);

 const request=useCallback(async(action:DiaryReviewAction,day?:string,captured?:DiaryDayReview)=>{
  const rev=session.current.rev;
  const {data:{user},error:authError}=await supabase.auth.getUser();
  if(authError||!user||rev!==session.current.rev||(session.current.owner!==null&&session.current.owner!==user.id)||(captured&&captured.ownerId!==user.id))return null;
  session.current.owner=user.id;
  const {data,error}=await supabase.rpc('diary_day_review_v1',{
   p_expected_owner:user.id,p_action:action,p_day:day??null,p_content_hash:captured?.contentHash??null,
  });
  if(rev!==session.current.rev||session.current.owner!==user.id)return null;
  if(error)throw Error('diary_review_unavailable');
  return parseDiaryDayReview(data,user.id,action,day);
 },[]);

 const load=useCallback(async()=>{
  const l=latest.current;
  if(!focused.current||!l.enabled||l.loading)return;
  const rev=session.current.rev;
  setOffered(previous=>previous?.expiresAt&&previous.expiresAt<=Date.now()?null:previous);
  if(l.today){
   if(claiming.current||AppState.currentState==='background')return;
   claiming.current=true;
   try{
    const result=await request('claim');
    if(result?.expiresAt&&result.expiresAt>Date.now()&&rev===session.current.rev&&focused.current&&latest.current.enabled&&latest.current.today)setOffered(result);
   }catch{/* This optional prompt must never interrupt diary loading. */}
   finally{claiming.current=false;}
   return;
  }
  const seq=++reading.current;
  try{
   const result=await request('read',l.date);
   if(seq===reading.current&&rev===session.current.rev&&focused.current&&latest.current.date===l.date)setPending(result);
  }catch{/* Older servers and offline sessions leave the diary usable. */}
 },[request]);

 useFocusEffect(useCallback(()=>{
  focused.current=true;void load();
  const subscription=AppState.addEventListener('change',state=>{if(state==='active')void load();});
  return ()=>{focused.current=false;reading.current++;subscription.remove();};
 },[load]));

 useEffect(()=>{void load();},[enabled,loading,today,date,refreshKey,load]);

 const answer=async(action:'complete'|'incomplete'|'dismiss',row:DiaryDayReview)=>{
  if(answering.current)return;
  const rev=session.current.rev;
  if(action==='dismiss'){setOffered(null);setError(false);try{await request(action,row.date,row);}catch{}return;}
  answering.current=true;reading.current++;setBusy(true);setError(false);
  try{
   const result=await request(action==='complete'&&row.status!=='offered'?'complete_diary':action,row.date,row);
   if(rev!==session.current.rev||!focused.current||!latest.current.enabled)return;
   if(!result){setError(true);if(row.status==='pending')await load();return;}
   reading.current++;setOffered(null);setPending(null);
   if(action==='incomplete'){
    const target=diaryReviewDate(result.date);
    if(target){setPending(result);onOpenDate(target);}
   }
  }catch{if(rev===session.current.rev&&focused.current)setError(true);}
  finally{if(rev===session.current.rev){answering.current=false;setBusy(false);}}
 };

 const prompt=enabled&&today&&offered?.expiresAt&&offered.expiresAt>Date.now()?offered:null;
 const edit=enabled&&!today&&pending?.date===date?pending:null;
 const row=prompt??edit;
 if(!row)return null;
 const ink=dark?'#F8FAFC':'#17243A',link=dark?'#93C5FD':'#174D99';
 const button=(label:string,action:'complete'|'incomplete'|'dismiss',disabled=false)=>(
  <TouchableOpacity accessibilityRole="button" accessibilityState={{disabled:busy||disabled}} disabled={busy||disabled} onPress={()=>void answer(action,row)} style={[styles.button,{opacity:busy||disabled?0.5:1}]}>
   <Text style={[styles.label,{color:link}]}>{label}</Text>
  </TouchableOpacity>);
 if(row.status==='available')return <View style={styles.manual}>
  {button(t('diaryDayReview.manual'),'complete',loading)}
  {error&&<Text accessibilityLiveRegion="polite" style={{color:ink}}>{t('diaryDayReview.unavailable')}</Text>}
 </View>;
 return <View style={[styles.card,{backgroundColor:dark?'#182941':'#EEF5FF',borderColor:dark?'#32506D':'#BDD5F6'}]}>
  <Text accessibilityRole="header" style={[styles.title,{color:ink}]}>{prompt?t('diaryDayReview.question'):t('diaryDayReview.pending')}</Text>
  {error&&<Text accessibilityLiveRegion="polite" style={{color:ink}}>{t('diaryDayReview.unavailable')}</Text>}
  <View style={styles.actions}>
   {button(t('diaryDayReview.complete'),'complete',!row.canConfirm||loading)}
   {prompt&&button(t('diaryDayReview.incomplete'),'incomplete')}
   {prompt&&button(t('diaryDayReview.dismiss'),'dismiss')}
  </View>
 </View>;
}
const styles=StyleSheet.create({
 manual:{alignSelf:'flex-end',marginHorizontal:16},
 card:{marginHorizontal:16,marginVertical:8,paddingHorizontal:12,paddingTop:10,borderRadius:12,borderWidth:1},
 title:{fontSize:15,fontWeight:'600'},
 actions:{flexDirection:'row',flexWrap:'wrap',columnGap:12},
 button:{minHeight:44,justifyContent:'center'},
 label:{fontSize:14,fontWeight:'600'},
});
