import React, {useState} from 'react';
import {FlatList, Modal, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {Calendar} from 'react-native-calendars';
import {useTranslation} from 'react-i18next';
import {useColorScheme} from '@/hooks/useColorScheme';
import {planningSurfacePalette} from '@/utils/planningSurfaceTheme';
import {configureCalendarLocale} from '@/components/calendarLocale';
import {dateYearsAgo, calendarAge, validCalendarDay} from '@/utils/birthDate';

export default function OnboardingBirthCalendar({value,today,onChange,renderTrigger}: {value:string;today:string;onChange:(s:string)=>void;renderTrigger?:(open:()=>void,label:string)=>React.ReactNode}) {
  const {t,i18n}=useTranslation();
  const palette=planningSurfacePalette(useColorScheme()==='dark');
  const es=(i18n.resolvedLanguage??i18n.language).startsWith('es');
  const [open,show]=useState(false);
  const [phase,setPhase]=useState<'year'|'month'|'day'>('year');
  const [year,setYear]=useState(0);
  const [month,setMonth]=useState(0);
  const max=dateYearsAgo(today,18), min=dateYearsAgo(today,120);
  const years=Array.from({length:103},(_,i)=>Number(max.slice(0,4))-i);
  const locale=es?'es':'en';
  const format=(day:string)=>new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeZone:'UTC'}).format(new Date(day+'T00:00:00Z'));
  const months=Array.from({length:12},(_,i)=>({i:i+1,label:new Intl.DateTimeFormat(locale,{month:'short',timeZone:'UTC'}).format(new Date(Date.UTC(2000,i,1)))}))
    .filter(x=>(year!==Number(min.slice(0,4))||x.i>=Number(min.slice(5,7)))&&(year!==Number(max.slice(0,4))||x.i<=Number(max.slice(5,7))));
  const label=t('onboarding.birthCalendarTitle',{defaultValue:es?'Fecha de nacimiento':'Date of birth'});
  const start=`${year}-${String(month).padStart(2,'0')}-01`;
  const safeStart=start < min ? min : start;
  const textStyle={color:palette.text,fontSize:16};
  const choose=(day:string)=>{
    const age=calendarAge(day,today);
    if(age===null||age<18||day<min||day>max)return;
    onChange(day);show(false);
  };
  const openPicker=()=>{configureCalendarLocale();setPhase('year');show(true);};
  const display=validCalendarDay(value) ? format(value) : (es?'Selecciona una fecha':'Select a date');
  return <>
    {renderTrigger ? renderTrigger(openPicker,display) : <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} style={[styles.launch,{backgroundColor:palette.card,borderColor:palette.border}]}
      onPress={openPicker}>
      <Text style={textStyle}>{display}  ▾</Text>
    </TouchableOpacity>}
    <Modal visible={open} transparent animationType="fade" onRequestClose={()=>show(false)}>
      <View style={styles.overlay}><View accessibilityViewIsModal style={[styles.panel,{backgroundColor:palette.background}]}>
        <Text style={[styles.title,{color:palette.text}]}>{label}</Text>
        <Text style={textStyle}>{phase==='year'?(es?'Elige el año':'Choose a year'):phase==='month'?(es?'Elige el mes':'Choose a month'):(es?'Elige el día':'Choose a day')}</Text>
        {phase==='year' && <FlatList style={{maxHeight:320}} data={years} numColumns={3} keyExtractor={String}
          renderItem={({item})=><TouchableOpacity accessibilityRole="button" style={styles.option} onPress={()=>{setYear(item);setPhase('month');}}><Text style={textStyle}>{item}</Text></TouchableOpacity>} />}
        {phase==='month'&&<View style={styles.months}>{months.map(x=><TouchableOpacity accessibilityRole="button" key={x.i} style={styles.option} onPress={()=>{setMonth(x.i);setPhase('day');}}><Text style={textStyle}>{x.label}</Text></TouchableOpacity>)}</View>}
        {phase==='day'&&<Calendar key={start} initialDate={safeStart} minDate={min} maxDate={max}
          hideExtraDays onDayPress={d=>choose(d.dateString)} theme={{
            calendarBackground:palette.background,monthTextColor:palette.text,textSectionTitleColor:palette.secondaryText,
            dayTextColor:palette.text,textDisabledColor:palette.secondaryText,todayTextColor:palette.action,arrowColor:palette.action,
            selectedDayBackgroundColor:palette.action,selectedDayTextColor:palette.onAction,
          }} />}
        <View style={styles.actions}>
          {phase!=='year'&&<TouchableOpacity accessibilityRole="button" style={styles.action} onPress={()=>setPhase(phase==='day'?'month':'year')}><Text style={textStyle}>{es?'Atrás':'Back'}</Text></TouchableOpacity>}
          <TouchableOpacity accessibilityRole="button" style={styles.action} onPress={()=>show(false)}><Text style={textStyle}>{t('common.cancel')}</Text></TouchableOpacity>
        </View>
      </View></View>
    </Modal>
  </>;
}
const styles=StyleSheet.create({
  launch:{width:'100%',minHeight:50,padding:12,borderWidth:1,borderRadius:10,justifyContent:'center',alignItems:'center'},
  overlay:{flex:1,padding:20,backgroundColor:'#000a',justifyContent:'center',alignItems:'center'},
  panel:{width:'100%',maxWidth:408,padding:16,gap:12,borderRadius:14},
  title:{fontSize:20,fontWeight:'700'},months:{flexDirection:'row',flexWrap:'wrap'},
  option:{width:'33.33%',padding:12,alignItems:'center',minHeight:44},action:{minHeight:44,justifyContent:'center',paddingHorizontal:8},actions:{flexDirection:'row',justifyContent:'space-between',paddingVertical:12},
});
