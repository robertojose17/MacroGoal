import React,{useCallback,useEffect} from 'react';
import {Text,TouchableOpacity,View} from 'react-native';
import {useRouter} from 'expo-router';
import {useTranslation} from 'react-i18next';
import {supabase} from '@/lib/supabase/client';
import {colors} from '@/styles/commonStyles';
import {useTdeeDashboardAttention} from '@/hooks/useTdeeDashboardAttention';
import {dashboardAttentionView} from '@/utils/tdeeDashboardAttention';
import {premiumEntry} from '@/utils/premiumCheckpoints';
import {PremiumCheckpointInline} from './PremiumCheckpointInline';
import {TdeeRules14ReviewEntry} from './TdeeRules14ReviewEntry';
import {TdeeMacroChoice} from './TdeeMacroChoice';
/** Attention is server-evaluated; coverage alone never generates an upsell or recommendation. */
export function TdeeDashboardReviewCard({ownerId,isDark}:{ownerId?:string;isDark:boolean}){
 const api=useTdeeDashboardAttention(ownerId),view=dashboardAttentionView(api.value),router=useRouter(),{i18n}=useTranslation();
 const es=i18n.language.startsWith('es'),label=(en:string,sp:string)=>es?sp:en,text=isDark?colors.textDark:colors.text;
 const refreshVerifiedGoal=useCallback(async()=>{
  const actor=ownerId;if(!actor)throw Error('rules14_account_changed');
  const before=await supabase.auth.getUser();if(before.error||before.data.user?.id!==actor)throw Error('rules14_account_changed');
  const [profile,goals]=await Promise.all([supabase.from('users').select('*').eq('id',actor).maybeSingle(),supabase.from('goals').select('*').eq('user_id',actor).eq('is_active',true).limit(2)]);
  const after=await supabase.auth.getUser();
  if(after.error||after.data.user?.id!==actor||profile.error||profile.data?.id!==actor||goals.error||goals.data?.length!==1||goals.data[0].user_id!==actor||goals.data[0].is_active!==true)throw Error('rules14_goal_unavailable');
  return {profile:profile.data,goal:goals.data[0]};
 },[ownerId]);
 const unchanged=label('Your calorie and macro targets stay the same for now','Tus metas de calorías y macros no cambian por ahora');
 const status=api.loading ? label('Checking for adjustments…','Comprobando ajustes…')
   : view.attention ? label('Adjustment recommended','Ajuste recomendado')
   : api.value?.reason==='no_change' ? label('No adjustment needed','No hace falta ajustar')
   : unchanged;
 // A transient failure should be quiet and retried once, not presented as a
 // recommendation or as proof that no adjustment is needed.
 const attempted=React.useRef(false);
 useEffect(()=>{
  if(api.value&&api.value.status!=='unavailable')attempted.current=false;
  if(attempted.current)return;
  if(!api.error && api.value?.status!=='unavailable')return;
  const timer=setTimeout(()=>{attempted.current=true;void api.refresh();},6000);
  return ()=>clearTimeout(timer);
 },[api.error,api.value?.status,api.refresh]);
 return <View style={{gap:8}}>
  <Text accessibilityLiveRegion="polite" style={{color:text,fontSize:13,fontWeight:'600'}}>{status}</Text>
  {api.value?.reason==='insufficient_data'&&<Text style={{color:text,fontSize:12}}>{label('Keep logging meals and weight in Check-ins. See Daily Burn for details on what is missing.','Sigue registrando comidas y peso en Check-ins. Consulta Daily Burn para ver qué datos faltan.')}</Text>}
  {view.attention&&<View style={{padding:16,gap:10,borderRadius:16,backgroundColor:isDark?colors.cardDark:colors.card}}>
   <Text style={{color:text}}>{view.premium?label('Your recorded data indicates a target review is worth considering. Review the proposal before choosing whether to change anything.','Tus datos registrados indican que conviene revisar tus metas. Revisa la propuesta antes de elegir si deseas cambiar algo.'):label('Your recorded data indicates a target review is worth considering. Premium lets you review a recommendation and choose whether to accept it. Your current targets have not changed.','Tus datos registrados indican que conviene revisar tus metas. Premium permite revisar una recomendación y elegir si la aceptas. Tus metas actuales no han cambiado.')}</Text>
   {!view.premium&&<PremiumCheckpointInline source="feature_gate" screen="dashboard">{flow=><TouchableOpacity accessibilityRole="button" onPress={()=>router.push(premiumEntry('feature_gate',false,flow))} style={{padding:12,borderWidth:1,borderColor:colors.primary,borderRadius:10}}><Text style={{color:colors.primary}}>{label('Explore Premium','Ver Premium')}</Text></TouchableOpacity>}</PremiumCheckpointInline>}
   {view.premium&&<TdeeMacroChoice userId={ownerId} isDark={isDark}/>}
  </View>}
  {/* Always mounted for scoped local recovery. None/Free never discards an earlier request. */}
  <TdeeRules14ReviewEntry ownerId={ownerId} isDark={isDark} blocked={!ownerId} attention={view.attention} onCheckAvailability={api.refresh} premium={view.premium} automaticRecovery refreshVerifiedGoal={refreshVerifiedGoal}/>
 </View>;
}

