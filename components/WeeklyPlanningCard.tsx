import React from 'react';
import {Text,TouchableOpacity,View} from 'react-native';
export function WeeklyPlanningCard({es,dark,afterCheck=false,onPress,onDismiss}:{
  es:boolean;dark:boolean;afterCheck?:boolean;onPress:()=>void;onDismiss?:()=>void;
}){
  const title=afterCheck?(es?'Así de fácil. Prepara el resto de tu semana.':'That was easy. Set up the rest of your week.'):(es?'Tu semana resuelta':'Your week, sorted');
  return <View style={{backgroundColor:dark?'#102824':'#E9F9F4',borderRadius:16,padding:16,marginBottom:12,borderColor:'#14B8A655',borderWidth:1}}>
    <View style={{flexDirection:'row',justifyContent:'space-between'}}>
      <Text style={{color:dark?'#80EBDB':'#07665A',fontWeight:'800',fontSize:12}}>PREMIUM</Text>
      {onDismiss&&<TouchableOpacity accessibilityRole="button" accessibilityLabel={es?'Cerrar':'Dismiss'} hitSlop={10} onPress={onDismiss}><Text style={{fontSize:18,color:dark?'#fff':'#112823'}}>×</Text></TouchableOpacity>}
    </View>
    <Text accessibilityRole="header" style={{fontWeight:'800',fontSize:afterCheck?16:22,marginTop:4,color:dark?'#fff':'#112823'}}>{title}</Text>
    <Text style={{color:dark?'#B6D6D0':'#24554C',marginTop:4}}>{es?'Programa una vez. Cuando comas, solo toca ✓.':'Plan once. When you eat, just tap ✓.'}</Text>
    <TouchableOpacity accessibilityRole="button" onPress={onPress} style={{alignSelf:'flex-start',backgroundColor:'#07665A',borderRadius:10,padding:10,marginTop:10}}>
      <Text style={{color:'#fff',fontWeight:'700'}}>{es?'Ver la semana':'Preview This Week'}</Text>
    </TouchableOpacity>
  </View>;
}
