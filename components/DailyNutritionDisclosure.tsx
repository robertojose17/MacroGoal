import React, {useEffect,useState,type ReactNode} from 'react';
import {ActivityIndicator,StyleSheet,Text,TouchableOpacity,View,type StyleProp,type ViewStyle} from 'react-native';
import {useTranslation} from 'react-i18next';
import {IconSymbol} from '@/components/IconSymbol';
import {supabase} from '@/lib/supabase/client';
import {colors,spacing} from '@/styles/commonStyles';
import {getAppLocale} from '@/lib/localization';
import {DAILY_NUTRITION_SELECT,sumDailyNutrition,type DailyNutrition} from '@/utils/dailyNutrition';

const sections=['extendedMacros','vitaminsLabel','mineralsLabel'] as const;
type State = {status:'loading'|'error'} | {status:'ready';value:DailyNutrition};

export default function DailyNutritionDisclosure({date, refreshKey, dark, style, children}: {
  date:string; refreshKey:unknown; dark:boolean; style:StyleProp<ViewStyle>; children:ReactNode;
}) {
  const {t,i18n}=useTranslation();
  const es=i18n.language.startsWith('es');
  const [open,setOpen]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [ownerEpoch,setOwnerEpoch]=useState(0);
  const [result,setResult]=useState<{date:string; refreshKey:unknown; ownerEpoch:number; state:State}|null>(null);
  const state=result?.date===date && result.refreshKey===refreshKey && result.ownerEpoch===ownerEpoch
    ? result.state : {status:'loading' as const};
  const fg=dark?colors.textDark:colors.text;
  const muted=dark?colors.textSecondaryDark:colors.textSecondary;
  const border=dark?colors.borderDark:colors.border;

  useEffect(()=>{
    let owner:string|null|undefined;
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>{
      const next=session?.user.id??null;
      if(owner!==undefined && owner!==next) {
        setResult(null);
        setOwnerEpoch(epoch=>epoch+1);
        setOpen(false);
      }
      owner=next;
    });
    return ()=>subscription.unsubscribe();
  },[]);

  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    const finish=(state:State)=>{
      if(!controller.signal.aborted)setResult({date,refreshKey,ownerEpoch,state});
    };
    finish({status:'loading'});
    (async()=>{
      const before=await supabase.auth.getSession();
      const owner=before.data.session?.user.id;
      if(controller.signal.aborted)return;
      if(before.error||!owner)throw Error('nutrition_session_missing');
      const {data,error}=await supabase.from('meals').select(DAILY_NUTRITION_SELECT)
        .eq('user_id',owner).eq('date',date).abortSignal(controller.signal);
      if(controller.signal.aborted)return;
      if(error||!Array.isArray(data))throw Error('nutrition_query_failed');
      const after=await supabase.auth.getSession();
      if(after.error||after.data.session?.user.id!==owner)throw Error('nutrition_session_changed');
      finish({status:'ready',value:sumDailyNutrition(data as unknown as Parameters<typeof sumDailyNutrition>[0])});
    })().catch(()=>finish({status:'error'}));
    return ()=>controller.abort();
  },[open,date,refreshKey,ownerEpoch,attempt]);

  const totals=state.status==='ready'?state.value:null;
  const number=new Intl.NumberFormat(getAppLocale(),{maximumFractionDigits:2});
  const formatAmount=(amount:number,unit:string)=> (amount>0&&amount<0.01?'<'+number.format(0.01):number.format(amount))+' '+unit;
  return <View style={style}>
    {children}
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('foodDetails.extendedMacros')}
      accessibilityState={{expanded:open}} onPress={()=>setOpen(value=>!value)} style={styles.toggle}>
      <IconSymbol ios_icon_name={open?'chevron.up':'chevron.down'}
        android_material_icon_name={open?'expand-less':'expand-more'} size={18} color={fg} />
    </TouchableOpacity>
    {open && <View style={[styles.panel,{borderTopColor:border}]}>
      <Text accessibilityRole="header" style={[styles.heading,{color:muted}]}>{t('foodDetails.extendedMacros')}</Text>
      {state.status==='loading' && <ActivityIndicator accessibilityLabel={t('addFood.searching')} color={colors.primary}/>}
      {state.status==='error' && <TouchableOpacity accessibilityRole="button" onPress={()=>setAttempt(n=>n+1)}>
        <Text style={{color:fg}}>{t('home.dailyNutrition.retry')}</Text>
      </TouchableOpacity>}
      {totals && totals.rows.length===0 && <Text style={{color:muted}}>{t(totals.foods?'home.dailyNutrition.noNutrients':'home.dailyNutrition.noFood')}</Text>}
      {totals && totals.rows.length>0 && <>
        {totals.rows.some(row=>row.known<totals.foods) && <Text style={[styles.note,{color:muted}]}>{t('home.dailyNutrition.partial')}</Text>}
        {sections.map(section=>{
          const rows=totals.rows.filter(row=>row.group===section);
          return rows.length>0 && <View key={section}>
            {section!=='extendedMacros' && <Text style={[styles.heading,{color:muted}]}>{t('foodDetails.'+section)}</Text>}
            {rows.map((row,i)=><View key={row.key} style={[styles.row,{borderBottomColor:border,borderBottomWidth:i===rows.length-1?0:StyleSheet.hairlineWidth}]}>
              <Text style={[styles.label,{color:fg}]}>{es?row.es:row.en}</Text>
              <View style={styles.values}>
                <Text style={[styles.value,{color:fg}]}>{formatAmount(row.amount,row.unit)}</Text>
                {row.known<totals.foods && <Text style={[styles.note,{color:muted}]}>{t('home.dailyNutrition.coverage',{known:row.known,count:totals.foods})}</Text>}
              </View>
            </View>)}
          </View>;
        })}
      </>}
    </View>}
  </View>;
}
const styles=StyleSheet.create({
  toggle:{alignSelf:'flex-end',width:44,height:44,alignItems:'center',justifyContent:'center'},
  panel:{borderTopWidth:StyleSheet.hairlineWidth,paddingTop:spacing.sm},
  note:{fontSize:12,marginBottom:spacing.xs}, heading:{fontSize:13,fontWeight:'700',textTransform:'uppercase',letterSpacing:0.6,marginVertical:spacing.xs},
  row:{flexDirection:'row',justifyContent:'space-between',gap:spacing.sm,paddingVertical:5},
  label:{fontSize:14,flex:1}, values:{alignItems:'flex-end'}, value:{fontSize:14,fontWeight:'500'},
});
