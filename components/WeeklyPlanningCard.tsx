import React from 'react';
import {Text,TouchableOpacity,View} from 'react-native';
type PlanningColors = { cardBg: string; textPrimary: string; textSecondary: string };

export function PlanningPurposeCard({es,cardBg,textPrimary,textSecondary}: PlanningColors & {es:boolean}) {
  return (
    <View style={{backgroundColor:cardBg,borderRadius:16,padding:16,marginBottom:12}}>
      <Text accessibilityRole="header" style={{fontSize:16,fontWeight:'700',color:textPrimary}}>
        {es?'Planea una vez. Simplifica toda tu semana.':'Plan once. Make the whole week easier.'}
      </Text>
      <Text style={{fontSize:13,lineHeight:19,color:textSecondary,marginTop:5}}>
        {es?'Con Premium, planea toda la semana y haz tus compras con una sola lista. En Food, toca ✓ para registrar cada comida cuando la comas.':'With Premium, plan your whole week and shop with one grocery list. In Food, tap ✓ to log each meal when you eat it.'}
      </Text>
    </View>
  );
}

export function WeekGroceryButton({es,isPremium,hasAssignments,surfaceBg,textPrimary,textSecondary,onPress}: {
  es:boolean; isPremium:boolean; hasAssignments:boolean; surfaceBg:string;
  textPrimary:string; textSecondary:string; onPress:()=>void;
}) {
  const disabled=isPremium && !hasAssignments;
  return (
    <View style={{marginTop:14}}>
      <TouchableOpacity accessibilityRole="button" accessibilityState={{disabled}}
        onPress={disabled ? undefined : onPress} disabled={disabled} activeOpacity={0.8}
        style={{minHeight:44,backgroundColor:surfaceBg,borderRadius:10,padding:10,flexDirection:'row',alignItems:'center',justifyContent:'center',flexWrap:'wrap',gap:6}}>
        <Text style={{fontSize:14,fontWeight:'600',color:disabled?textSecondary:textPrimary}}>
          {es?'Lista de compras semanal':'Week Grocery List'}
        </Text>
        {!isPremium && <Text style={{fontSize:12,color:textSecondary}}>· Premium</Text>}
      </TouchableOpacity>
      {disabled && <Text style={{fontSize:12,color:textSecondary,marginTop:6}}>
        {es?'Asigna un plan a un día para crear tu lista.':'Assign a plan to a day to build your list.'}
      </Text>}
    </View>
  );
}

export function WeeklyPlanningCard({es,dark,onPress,onDismiss}:{
  es:boolean;dark:boolean;onPress:()=>void;onDismiss?:()=>void;
}){
  const title=es?'Así de fácil. Prepara el resto de tu semana.':'That was easy. Set up the rest of your week.';
  return <View style={{backgroundColor:dark?'#102824':'#E9F9F4',borderRadius:16,padding:16,marginBottom:12,borderColor:'#14B8A655',borderWidth:1}}>
    <View style={{flexDirection:'row',justifyContent:'space-between'}}>
      <Text style={{color:dark?'#80EBDB':'#07665A',fontWeight:'800',fontSize:12}}>DEMO</Text>
      {onDismiss&&<TouchableOpacity accessibilityRole="button" accessibilityLabel={es?'Cerrar':'Dismiss'} hitSlop={10} onPress={onDismiss}><Text style={{fontSize:18,color:dark?'#fff':'#112823'}}>×</Text></TouchableOpacity>}
    </View>
    <Text accessibilityRole="header" style={{fontWeight:'800',fontSize:16,marginTop:4,color:dark?'#fff':'#112823'}}>{title}</Text>
    <Text style={{color:dark?'#B6D6D0':'#24554C',marginTop:4}}>{es?'Mira cómo funciona con datos ficticios. Tu plan no cambia.':'See how it works with fictional data. Your plan stays unchanged.'}</Text>
    <TouchableOpacity accessibilityRole="button" onPress={onPress} style={{alignSelf:'flex-start',backgroundColor:'#07665A',borderRadius:10,padding:10,marginTop:10}}>
      <Text style={{color:'#fff',fontWeight:'700'}}>{es?'Ver demo':'View Demo'}</Text>
    </TouchableOpacity>
  </View>;
}
