import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { supabase } from '@/lib/supabase/client';
import { toLocalDateString } from '@/utils/dateUtils';
import { eligibleFoodReminderRows, foodReminderClock, foodReminderMinute, foodReminderPortion, foodReminderSessions, priorLocalDate } from '@/utils/foodReminderReview';
import { formatFoodRowServing } from '@/utils/servingDisplay';
import { readScannedServingDiary, scannedServingDiaryFields } from '@/utils/scannedMeasuredPortion';

type Row = {
  id: string; quantity: number; logged_at: string | null; is_scheduled: boolean;
  food_name: string | null; serving_description: string | null; grams: number | null;
  food_items: {name: string} | null; foods: {name: string} | null; measured: unknown;
};
type Draft = { selected?: boolean; amount?: string; time?: string };
function displayPortion(row: Row) {
  const measured = readScannedServingDiary(row.measured);
  const printed = measured && scannedServingDiaryFields(measured.portion, measured.text, measured.key);
  if (measured && printed) {
    return {amount:measured.text,label:printed.serving_description,unit:printed.serving_unit};
  }
  return {amount:String(row.quantity),label:formatFoodRowServing(row.serving_description,Number(row.quantity),row.grams??undefined),unit:null};
}

const STR = {
  en: {title:'Eat anything from yesterday?', sub:'Select only what you ate today. You can change the amount or time before saving.', empty:'There’s nothing to review right now.', failed:'Couldn’t load your meals. Your diary hasn’t changed.', select:'Select this meal', selected:'Meal selected', amount:'Amount', time:'Time (24-hour)', timeUnknown:'Time not recorded', food:'Food', cancel:'Not now', save:'Log selected', input:'Enter a valid amount and a time that has already passed today (HH:MM).', write:'Couldn’t confirm the save. Check Food before trying to add these again.'},
  es: {title:'¿Comiste algo de lo mismo que ayer?', sub:'Selecciona solo lo que comiste hoy. Puedes cambiar la cantidad o la hora antes de guardar.', empty:'No hay comidas para revisar ahora.', failed:'No se pudieron cargar las comidas. Tu diario no cambió.', select:'Seleccionar esta comida', selected:'Comida seleccionada', amount:'Cantidad', time:'Hora (24 horas)', timeUnknown:'Sin hora registrada', food:'Alimento', cancel:'Ahora no', save:'Registrar selección', input:'Escribe una cantidad válida y una hora de hoy que ya haya pasado (HH:MM).', write:'No se pudo confirmar el guardado. Revisa Food antes de volver a registrar estos alimentos.'},
} as const;

export default function FoodReminderReview() {
  const router = useRouter();
  const params = useLocalSearchParams<{date?: string; owner?: string}>();
  const {i18n} = useTranslation();
  const es = (i18n.resolvedLanguage || i18n.language || '').startsWith('es');
  const l = es ? STR.es : STR.en;
  const dark = useColorScheme()==='dark';
  const fg = dark ? '#f4f4f5' : '#18181b', subdued = dark ? '#c2c2c8' : '#52525b';
  const surface = dark ? '#18181b' : '#fff', border = dark ? '#3f3f46' : '#d4d4d8', accent = dark ? '#fbbf24' : '#854d0e';
  const [rows,setRows] = useState<Row[]>([]);
  const [drafts,setDrafts] = useState<Record<string,Draft>>({});
  const [zone,setZone] = useState('UTC');
  const [state,setState] = useState<'loading'|'ready'|'empty'|'failed'>('loading');
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState<'input'|'write'|null>(null);
  const busy = useRef(false);
  const ownerAllowed = useRef(false);
  const dest = params.date;
  const routeOwner = params.owner;

  useEffect(()=>{
    let live = true;
    let invalidated = false;
    ownerAllowed.current = false;
    setState('loading'); setRows([]); setDrafts({}); setError(null);
    const {data:{subscription}} = supabase.auth.onAuthStateChange((event, session)=>{
      if (!live || (event === 'INITIAL_SESSION' && !session)) return;
      if (session?.user.id !== routeOwner) {
        invalidated = true;
        ownerAllowed.current=false; setRows([]); setDrafts({}); setState('empty');
      }
    });
    const load = async () => {
      try {
        const now = new Date();
        if (!routeOwner || dest!==toLocalDateString(now)) { setState('empty'); return; }
        const auth=await supabase.auth.getUser();
        if (!live || invalidated) return;
        if (auth.error || auth.data.user?.id!==routeOwner) {setState('empty');return;}
        const previous=priorLocalDate(now);
        const prefs=await supabase.from('food_reminder_preferences').select('enabled,time_zone').eq('user_id',routeOwner).maybeSingle();
        if (!live || invalidated) return;
        if (prefs.error) throw prefs.error;
        if (!prefs.data?.enabled) {setState('empty');return;}
        const {data, error}=await supabase.from('meals').select(
          'date,meal_items(id,quantity,logged_at,is_scheduled,food_name,grams,serving_description,measured:off_data->_macrogoal_scan_volume_v1,food_items!meal_items_food_item_id_fkey(name),foods(name))',
        ).eq('user_id',routeOwner).in('date',[previous,dest]);
        if (!live || invalidated) return;
        if (error) throw error;
        const byDate=(date: string)=>((data??[]) as unknown as {date:string; meal_items:Row[]}[]).filter(m=>m.date===date).flatMap(m=>m.meal_items??[]);
        if (byDate(dest).some(row=>row.is_scheduled===false)) {setState('empty');return;}
        const prior=eligibleFoodReminderRows(byDate(previous));
        setZone(prefs.data.time_zone);
        ownerAllowed.current=true;
        setRows(prior); setState(prior.length?'ready':'empty');
      } catch {
        if (live && !invalidated) setState('failed');
      }
    };
    void load();
    return ()=>{live=false; ownerAllowed.current=false; subscription.unsubscribe();};
  },[dest,routeOwner]);

  const groups = foodReminderSessions(rows);
  const selected = rows.filter(row=>drafts[row.id]?.selected);
  const edit = (id:string, value:Draft) => {
    if (!busy.current) {setDrafts(prev=>({...prev,[id]:{...prev[id],...value}}));setError(null);}
  };
  const finish=()=>router.dismissTo('/(tabs)/(home)/');
  const save = async () => {
    if (!ownerAllowed.current || busy.current || error==='write' || !selected.length) return;
    const targetClock = foodReminderClock(new Date().toISOString(),zone);
    const currentMinute = foodReminderMinute(targetClock);
    const items=selected.map(row=>{
      const shown=displayPortion(row).amount;
      const original=Number(shown);
      const amount=foodReminderPortion(drafts[row.id]?.amount ?? shown,original);
      return {
        id:row.id,
        original_quantity:Number(row.quantity),
        source_logged_at:row.logged_at,
        quantity:amount===null?null:amount===original?Number(row.quantity):Number(row.quantity)*(amount/original),
        local_minute:foodReminderMinute(drafts[row.id]?.time ?? foodReminderClock(row.logged_at,zone)),
      };
    });
    if (items.length>200 || currentMinute===null || items.some(x=>x.quantity===null || x.local_minute===null || x.local_minute>currentMinute)) {
      setError('input');return;
    }
    busy.current=true;setSaving(true);setError(null);
    try {
      const auth=await supabase.auth.getUser();
      if (!ownerAllowed.current || auth.error || auth.data.user?.id!==routeOwner || dest!==toLocalDateString()) {
        setState('empty');return;
      }
      // Added by the reminder migration; ordinary Copy from Previous is unchanged.
      const result=await supabase.rpc('confirm_food_reminder_copy_v1',{p_target_date:dest,p_items:items});
      if (result.error || result.data!==items.length) throw new Error('Unconfirmed diary copy');
      if (ownerAllowed.current) finish();
    } catch {
      if (ownerAllowed.current) setError('write');
    } finally {
      busy.current=false;setSaving(false);
    }
  };

  return (
    <SafeAreaView style={[styles.page,{backgroundColor:surface}]}>
      <Text accessibilityRole="header" style={[styles.title,{color:fg}]}>{l.title}</Text>
      {state==='loading' ? <ActivityIndicator color={accent}/> : state!=='ready' ?
        <Text style={{color:subdued}}>{state==='failed'?l.failed:l.empty}</Text> :
        <>
          <Text style={[styles.caption,{color:subdued}]}>{l.sub}</Text>
          <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
            {groups.map(group=>{
              const all=group.rows.every(row=>drafts[row.id]?.selected);
              return <View key={group.rows[0].id} style={[styles.group,{borderColor:border}]}>
                <Pressable accessibilityRole="checkbox" accessibilityState={{checked:all}} disabled={saving}
                  accessibilityLabel={(all?l.selected:l.select)+' '+(foodReminderClock(group.time,zone)||l.timeUnknown)}
                  onPress={()=>{setError(null);setDrafts(prev=>{const next={...prev};for(const row of group.rows)next[row.id]={...prev[row.id],selected:!all};return next;});}}
                  style={styles.row}>
                  <Text style={[styles.heading,{color:accent}]}>{all?'☑':'☐'}  {foodReminderClock(group.time,zone)||l.timeUnknown}</Text>
                </Pressable>
                {group.rows.map(row=>{
                  const checked=!!drafts[row.id]?.selected;
                  const name=row.food_name || row.food_items?.name || row.foods?.name || l.food;
                  const time=foodReminderClock(row.logged_at,zone);
                  const portion=displayPortion(row);
                  return <View key={row.id} style={styles.item}>
                    <Pressable accessibilityRole="checkbox" accessibilityState={{checked}} disabled={saving} onPress={()=>edit(row.id,{selected:!checked})}>
                      <Text style={{color:fg}}>{checked?'☑':'☐'}  {name}</Text>
                      <Text style={[styles.caption,{color:subdued}]}>{portion.label}</Text>
                    </Pressable>
                    {checked && <View style={styles.fields}>
                      <View style={styles.field}><Text style={{color:subdued}}>{l.amount}{portion.unit?' ('+portion.unit+')':''}</Text><TextInput accessibilityLabel={l.amount+' '+name}
                        editable={!saving} onChangeText={amount=>edit(row.id,{amount})} value={drafts[row.id]?.amount??portion.amount}
                        keyboardType="decimal-pad" maxLength={18} style={[styles.input,{color:fg,borderColor:border}]}/></View>
                      <View style={styles.field}><Text style={{color:subdued}}>{l.time}</Text><TextInput accessibilityLabel={l.time+' '+name}
                        editable={!saving} onChangeText={time=>edit(row.id,{time})} value={drafts[row.id]?.time??time}
                        placeholder="HH:MM" placeholderTextColor={subdued} maxLength={5} style={[styles.input,{color:fg,borderColor:border}]}/></View>
                    </View>}
                  </View>;
                })}
              </View>;
            })}
          </ScrollView>
        </>}
      {error && <Text accessibilityRole="alert" style={[styles.caption,{color:accent}]}>{l[error]}</Text>}
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" disabled={saving} onPress={()=>{if(error==='write') finish(); else if(router.canGoBack()) router.back(); else finish();}} style={styles.button}><Text style={{color:fg}}>{l.cancel}</Text></Pressable>
        {state==='ready' && <Pressable accessibilityRole="button" accessibilityState={{disabled:!selected.length||saving||error==='write'}} disabled={!selected.length||saving||error==='write'} onPress={()=>void save()} style={[styles.button,{backgroundColor:accent,opacity:!selected.length||error==='write'?0.45:1}]}>
          {saving?<ActivityIndicator color={surface}/>:<Text style={{color:surface,fontWeight:'700'}}>{l.save}</Text>}
        </Pressable>}
      </View>
    </SafeAreaView>
  );
}

const styles=StyleSheet.create({
  page:{flex:1,padding:20,gap:12}, title:{fontSize:23,fontWeight:'700'}, caption:{marginTop:4,fontSize:14}, list:{gap:12,paddingVertical:6},
  group:{borderWidth:1,borderRadius:12,padding:12,gap:10}, row:{minHeight:36,justifyContent:'center'}, heading:{fontSize:16,fontWeight:'700'},
  item:{gap:6,paddingVertical:3}, fields:{flexDirection:'row',gap:12}, field:{flex:1,gap:4}, input:{borderWidth:1,borderRadius:8,padding:8},
  actions:{flexDirection:'row',justifyContent:'flex-end',gap:12,paddingTop:6}, button:{justifyContent:'center',minHeight:44,paddingHorizontal:16,borderRadius:10},
});
