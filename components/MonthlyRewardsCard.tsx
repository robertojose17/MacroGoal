import React, {useState} from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useTranslation} from 'react-i18next';
import {colors} from '@/styles/commonStyles';
import {useRewardStatus} from '@/features/rewards/useRewardStatus';
import {remainingRewardDays, REWARD_DAYS} from '@/features/rewards/contract';
import {rewardDashboardTitle,rewardOfferCopy} from '@/features/rewards/presentation';

export default function MonthlyRewardsCard({userId,isDark}: {userId:string;isDark:boolean}) {
  const {i18n} = useTranslation();
  const es = i18n.language.startsWith('es');
  const {status,refresh} = useRewardStatus(true,userId);
  const [details,setDetails] = useState(false);
  if (!status?.eligible) return null;
  const confirmed = status.rewardState === 'confirmed';
  const earned = status.rewardState !== 'tracking';
  const optedOut = status.renewalOptedOutAtEnrollment===true;
  const title = rewardDashboardTitle(es,status.rewardState,optedOut);
  const rewardCopy = rewardOfferCopy(es,status.store);
  const date = (value: string | null) => value ? new Date(value).toLocaleDateString(es?'es':'en',{month:'short',day:'numeric',year:'numeric'}) : '';
  const dateTime = (value:string|null) => value ? new Date(value).toLocaleString(es?'es':'en',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}) : '';
  const remaining = remainingRewardDays(status);
  const fg = isDark?colors.textDark:colors.text, sub = isDark?colors.textSecondaryDark:colors.textSecondary;
  const background = isDark?colors.cardDark:colors.card, border = isDark?colors.cardBorderDark:colors.cardBorder;
  const next = confirmed
    ? (es?'Próximo cobro confirmado: ':'Confirmed next payment: ')+date(status.confirmedNextChargeAt)
    : status.priorConfirmedNextChargeAt
    ? (es?'Mes gratis anterior confirmado. Próximo cobro: ':'Previous free month confirmed. Next payment: ')+date(status.priorConfirmedNextChargeAt)
    : optedOut ? (es?'La renovación estaba desactivada al iniciar. La tienda debe verificar elegibilidad.':'Auto-renew was off at enrollment. The store must verify eligibility.')
    : earned ? (status.store==='android'?(es?'Google Play aún no confirma la extensión':'Google Play has not confirmed the extension'):(es?'Pendiente de confirmación de la tienda':'Awaiting store confirmation'))
      : (es?'Renovación: ':'Renewal: ')+date(status.renewalAt);
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={()=>setDetails(true)} style={[styles.card,{backgroundColor:background,borderColor:border}]}>
      <Text style={[styles.title,{color:fg}]}>{title}</Text>
      <Text style={[styles.sub,{color:sub}]}>{Math.min(REWARD_DAYS,status.qualifyingDays)}/{REWARD_DAYS} {es?'días válidos':'qualifying days'}</Text>
      <View accessibilityRole="progressbar" accessibilityValue={{min:0,max:REWARD_DAYS,now:Math.min(REWARD_DAYS,status.qualifyingDays)}} style={[styles.rail,{backgroundColor:border}]}>
        <View style={[styles.fill,{width:`${Math.min(100,status.qualifyingDays/REWARD_DAYS*100)}%`,backgroundColor:colors.primary}]}/>
      </View>
      {!earned && remaining>0 && <Text style={[styles.sub,{color:sub}]}>{remaining} {es?'días válidos más para ganar':'more qualifying days to unlock'}</Text>}
      <Text style={[styles.sub,{color:sub}]}>{next}</Text>
      {earned && !confirmed && status.priorConfirmedNextChargeAt && <Text style={[styles.sub,{color:sub}]}>{es?'La recompensa actual aún requiere confirmación de la tienda.':'The current reward still requires store confirmation.'}</Text>}
      {status.priorPendingRewards>0 && <Text style={[styles.sub,{color:sub}]}>{es?'Tienes una recompensa anterior pendiente.':'You have a previously earned reward pending.'}</Text>}

    </Pressable>
    <Modal visible={details} transparent animationType="fade" onRequestClose={()=>setDetails(false)}>
      <View style={styles.overlay}><View style={[styles.sheet,{backgroundColor:background}]}>
        <ScrollView contentContainerStyle={{gap:12}}><Text style={[styles.title,{color:fg}]}>{title}</Text>
        <Text style={[styles.sub,{color:sub}]}>{es?'25 días completos del ciclo mensual (hasta 30 días), con una puntuación diaria de 85 o más. Los días no tienen que ser consecutivos. Hoy es provisional hasta terminar el día.':'25 full days in your monthly challenge window (up to 30 days) with a daily score of 85 or higher. Days do not need to be consecutive. Today is provisional until the day closes.'}</Text>
        <Text style={[styles.sub,{color:sub}]}>{rewardCopy.details}</Text>
        <Text style={[styles.sub,{color:sub}]}>{status.store==='android'?(es?'Aunque ganes el reto, si Google Play no confirma una extensión para ese cobro y la renovación sigue activa, se aplica el precio mensual regular.':'Even if you earn the reward, if Google Play has not confirmed an extension for that charge and auto-renew is on, the regular monthly price applies.'):(es?'Debes aceptar la oferta de Apple; un premio tardío puede aplicarse al siguiente cobro elegible.':'Accept the Apple offer; a late reward may apply to the next eligible payment.')}</Text>
        <Text style={[styles.sub,{color:sub}]}>{rewardCopy.management}</Text>
        <Text style={[styles.sub,{color:sub}]}>{next}</Text>
        {optedOut&&<Text style={[styles.sub,{color:sub}]}>{es?'Puedes completar el reto durante el mes pagado. No reactivaremos tu suscripción; un mes gratis requiere una renovación elegible y confirmada por la tienda.':'You can complete your challenge during the paid month. We will not reactivate your subscription; a free month requires an eligible store-confirmed renewal.'}</Text>}
        <Text style={[styles.sub,{color:sub}]}>{es?'Días completos de este ciclo: ':'Full qualifying-calendar days this cycle: '}{status.fullDays}</Text>
        <Text style={[styles.sub,{color:sub}]}>{(es?'Fin del ciclo: ':'Cycle ends: ')+dateTime(status.cycleEndsAt)}</Text>
        {status.store==='ios' && <Text style={[styles.sub,{color:sub}]}>{(es?'Para el cobro próximo, acepta la oferta antes de: ':'For the upcoming payment, accept the offer before: ')+dateTime(status.claimCutoffAt)}. {es?'Si la ganas más tarde, se conserva para otro cobro elegible.':'If earned later, the reward carries forward to another eligible payment.'}</Text>}
        <Text style={[styles.title,{color:fg}]}>{es?'Días de este reto':'Challenge days'}</Text>
        {status.days.map(day=><View key={day.day} style={{flexDirection:'row',justifyContent:'space-between'}}>
          <Text style={[styles.sub,{color:sub}]}>{day.day}</Text>
          <Text style={[styles.sub,{color:day.state==='closed' && (day.score??0)>=85?colors.primary:sub}]}>{day.state==='closed'?(Number.isInteger(day.score)?String(day.score):day.score?.toFixed(1)):day.state==='unavailable'?(es?'No disponible':'Unavailable'):'Provisional'}</Text>
        </View>)}
        <Pressable accessibilityRole="button" onPress={()=>{void refresh();}}><Text style={[styles.title,{color:colors.primary}]}>{es?'Actualizar':'Refresh'}</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={()=>setDetails(false)}><Text style={[styles.title,{color:colors.primary}]}>{es?'Cerrar':'Close'}</Text></Pressable>
        </ScrollView>
      </View></View>
    </Modal>
  </>;
}
const styles=StyleSheet.create({
  card:{borderWidth:1,borderRadius:18,padding:16,marginBottom:12,gap:8},
  title:{fontSize:17,fontWeight:'700'},sub:{fontSize:13,lineHeight:19},
  rail:{height:7,borderRadius:6,overflow:'hidden'},fill:{height:7,borderRadius:6},
  overlay:{flex:1,backgroundColor:'rgba(0,0,0,0.55)',justifyContent:'center',padding:22},
  sheet:{borderRadius:20,padding:22,maxHeight:'85%'},
});
