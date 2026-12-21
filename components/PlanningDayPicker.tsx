import React, {useEffect,useRef} from 'react';
import {Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {useTranslation} from 'react-i18next';
import {getAppLocale} from '@/lib/localization';
import {planningSurfacePalette} from '@/utils/planningSurfaceTheme';

export type PlanningDaySelection={day:string;date:string;owner:string;previous:string|null};
type Plan={id:string;name:string};

export function PlanningDayPicker({dark,target,owner,previous,plans,busy,onDismiss,onChoose}:{
  dark:boolean;
  target:PlanningDaySelection|null;
  owner:string|null;
  previous:string|null;
  plans:readonly Plan[];
  busy:boolean;
  onDismiss:()=>void;
  onChoose:(target:PlanningDaySelection,planId:string|null)=>void;
}) {
  const {t}=useTranslation();
  const palette=planningSurfacePalette(dark);
  const shown=target && target.owner===owner && target.previous===previous && !busy ? target : null;
  const consumed=useRef<PlanningDaySelection|null>(null);
  useEffect(()=>{if(!target)consumed.current=null;},[target]);
  const select=(id:string|null)=>{
    if(!shown || consumed.current===shown || shown.previous===id ||
       (id!==null&&!plans.some(x=>x.id===id)))return;
    consumed.current=shown;
    onDismiss();
    onChoose(shown,id);
  };
  const weekday=shown?new Date(shown.date+'T12:00:00').toLocaleDateString(getAppLocale(),{weekday:'long'}):'';
  return <Modal visible={!!shown} transparent animationType="slide" onRequestClose={onDismiss}>
    {shown && <View style={styles.overlay}>
      <SafeAreaView edges={['bottom']} style={[styles.panel,{backgroundColor:palette.card}]} accessibilityViewIsModal>
        <Text accessibilityRole="header" style={[styles.title,{color:palette.text}]}>{weekday}</Text>
        <Text style={[styles.note,{color:palette.secondaryText}]}>{t('home.assignSchedulesDay')}</Text>
        <ScrollView>
          {plans.map(plan=><TouchableOpacity key={plan.id} accessibilityRole="button"
            accessibilityState={{selected:shown.previous===plan.id}} onPress={()=>select(plan.id)} style={styles.row}>
            <Text style={{color:palette.text}}>{plan.name}{shown.previous===plan.id?' ✓':''}</Text>
          </TouchableOpacity>)}
          {shown.previous!==null && <TouchableOpacity accessibilityRole="button" onPress={()=>select(null)} style={styles.row}>
            <Text style={{color:palette.error}}>{t('home.removeAssignment')}</Text>
          </TouchableOpacity>}
        </ScrollView>
        <TouchableOpacity accessibilityRole="button" onPress={onDismiss} style={styles.row}>
          <Text style={{color:palette.action}}>{t('common.cancel')}</Text>
        </TouchableOpacity>
      </SafeAreaView>
    </View>}
  </Modal>;
}
const styles=StyleSheet.create({
  overlay:{flex:1,justifyContent:'flex-end',backgroundColor:'rgba(0,0,0,0.42)'},
  panel:{paddingHorizontal:20,paddingTop:18,borderTopLeftRadius:20,borderTopRightRadius:20,maxHeight:'75%'},
  title:{fontSize:20,fontWeight:'700',marginBottom:8,textTransform:'capitalize'},
  note:{marginBottom:8},
  row:{minHeight:48,justifyContent:'center',paddingVertical:12},
});
