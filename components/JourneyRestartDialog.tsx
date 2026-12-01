import React,{useState} from 'react';
import {ActivityIndicator,Modal,Platform,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import {useTranslation} from 'react-i18next';
import {toLocalDateString} from '@/utils/dateUtils';
import {validCalendarDay} from '@/utils/birthDate';
import type {JourneyDateBounds} from '@/utils/journeyDateBounds';

export function JourneyRestartDialog({value,bounds,units,isDark,busy,onDate,onCancel,onConfirm}:{value:Date;bounds:JourneyDateBounds;units:'metric'|'imperial';isDark:boolean;busy:boolean;onDate:(date:Date)=>void;onCancel:()=>void;onConfirm:(date:Date,weight:string)=>Promise<void>}){
 const {i18n}=useTranslation(),es=i18n.language.startsWith('es'),copy=(en:string,sp:string)=>es?sp:en;
 const [weight,setWeight]=useState(''),[nativePicker,setNativePicker]=useState(false);
 const label=copy('New starting weight','Nuevo peso inicial')+` (${units==='imperial'?'lb':'kg'})`;
 const fg=isDark?'#F3F4F6':'#1F2937',accent=isDark?'#9CCAD2':'#235D69',border=isDark?'#53606D':'#9CA3AF';
 const dateLabel=copy('New start date','Nueva fecha de inicio');
 const choose=Platform.OS==='web'?React.createElement('input',{type:'date',value:toLocalDateString(value),min:bounds.created,max:bounds.today,disabled:busy,'aria-label':dateLabel,onChange:(e:React.ChangeEvent<HTMLInputElement>)=>{if(validCalendarDay(e.target.value))onDate(new Date(e.target.value+'T12:00:00'));}}):null;
 return <Modal visible transparent animationType="fade" onRequestClose={busy?undefined:onCancel}>
  <View style={styles.scrim}><View accessibilityViewIsModal style={[styles.panel,{backgroundColor:isDark?'#202129':'#FFF'}]}>
   <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
    <Text accessibilityRole="header" style={[styles.title,{color:fg}]}>{copy('Start a new journey','Iniciar un nuevo journey')}</Text>
    <Text style={{color:fg}}>{copy('Your previous check-ins, meals and accepted calorie and macro targets stay saved. This starting weight is not a weigh-in.','Tus pesajes, comidas y metas de calorías y macros se conservan. Este peso inicial no se registra como un pesaje.')}</Text>
    <Text style={{color:fg,fontWeight:'600'}}>{dateLabel}</Text>
    {choose}
    {Platform.OS==='android'&&<Pressable accessibilityRole="button" disabled={busy} onPress={()=>setNativePicker(true)} style={styles.button}><Text style={{color:accent}}>{value.toLocaleDateString(i18n.language)}</Text></Pressable>}
    {(Platform.OS==='ios'||Platform.OS==='android'&&nativePicker)&&<DateTimePicker value={value} minimumDate={new Date(bounds.created+'T00:00:00')} maximumDate={new Date(bounds.today+'T23:59:59')} mode="date" display={Platform.OS==='ios'?'compact':'default'} onChange={(event,date)=>{setNativePicker(false);if(!busy&&event.type==='set'&&date)onDate(date);}} />}
    <Text style={{color:fg,fontWeight:'600'}}>{label}</Text>
    <TextInput value={weight} onChangeText={setWeight} keyboardType="decimal-pad" editable={!busy} accessibilityLabel={label} maxLength={12} style={[styles.input,{borderColor:border,color:fg}]} />
    <View style={styles.row}>
     <Pressable accessibilityRole="button" onPress={onCancel} disabled={busy} style={styles.button}><Text style={{color:fg}}>{copy('Cancel','Cancelar')}</Text></Pressable>
     <Pressable accessibilityRole="button" accessibilityState={{disabled:busy||!weight.trim()}} disabled={busy||!weight.trim()} onPress={()=>{void onConfirm(value,weight);}} style={styles.button}>{busy?<ActivityIndicator color={accent}/>:<Text style={{color:accent,fontWeight:'700'}}>{copy('Start journey','Iniciar journey')}</Text>}</Pressable>
    </View>
   </ScrollView>
  </View></View>
 </Modal>;
}
const styles=StyleSheet.create({scrim:{flex:1,justifyContent:'center',padding:20,backgroundColor:'rgba(0,0,0,0.45)'},panel:{width:'100%',maxWidth:490,maxHeight:'85%',alignSelf:'center',borderRadius:18},content:{padding:20,gap:12},title:{fontSize:21,fontWeight:'700'},input:{minHeight:48,paddingHorizontal:12,borderRadius:8,borderWidth:1,fontSize:18},row:{flexDirection:'row',justifyContent:'space-between',gap:12},button:{minHeight:44,justifyContent:'center',paddingHorizontal:6}});
