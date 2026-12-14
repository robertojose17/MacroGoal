import React from 'react';
import {Text,TouchableOpacity,View} from 'react-native';
export function WeeklyPlanningCard({es,dark,afterCheck=false,onPress,onDismiss}:{
  es:boolean;dark:boolean;afterCheck?:boolean;onPress:()=>void;onDismiss?:()=>void;
}){
  if(!afterCheck)return <View style={{backgroundColor:dark?'#102824':'#E9F9F4',borderRadius:16,padding:16,marginBottom:12,borderColor:'#14B8A655',borderWidth:1}}>
    <Text accessibilityRole="header" style={{fontWeight:'800',fontSize:22,color:dark?'#fff':'#112823'}}>
      {es?'Planea una vez. Simplifica toda tu semana.':'Plan once. Make the whole week easier.'}
    </Text>
    <Text style={{color:dark?'#B6D6D0':'#24554C',marginTop:5,lineHeight:21}}>
      {es?'Con Premium, planea toda la semana y haz tus compras con una sola lista. En Food, toca ✓ para registrar cada comida cuando la comas.':'With Premium, plan your whole week and shop with one grocery list. In Food, tap ✓ to log each meal when you eat it.'}
    </Text>
    <TouchableOpacity accessibilityRole="button" accessibilityHint={es?'Abre un ejemplo con datos ficticios':'Opens an example with fictional data'} onPress={onPress}
      style={{alignSelf:'flex-start',minHeight:44,justifyContent:'center',borderRadius:10,borderWidth:1,borderColor:dark?'#80EBDB':'#07665A',paddingHorizontal:12,marginTop:12}}>
      <Text style={{color:dark?'#80EBDB':'#07665A',fontWeight:'700'}}>{es?'Ver demo':'View Demo'}</Text>
    </TouchableOpacity>
  </View>;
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
