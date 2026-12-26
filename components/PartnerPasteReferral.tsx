import React from 'react';
import { Text, View, Platform } from 'react-native';
import { ClipboardPasteButton, isPasteButtonAvailable } from 'expo-clipboard';
import { useTranslation } from 'react-i18next';
import { parsePartnerToken,type PartnerInstallToken } from '@/utils/partnerInstallToken';

/** Explicit, optional iPhone paste. No automatic read or clipboard inspection. */
export function PartnerPasteReferral({value,onChange,disabled}:{value:PartnerInstallToken|null;onChange:(v:PartnerInstallToken|null)=>void;disabled:boolean}){
 const {i18n}=useTranslation();
 const es=i18n.language?.toLowerCase().startsWith('es');
 const [invalid,setInvalid]=React.useState(false);
 if(Platform.OS!=='ios'||!isPasteButtonAvailable)return null;
 return <View style={{marginVertical:8,gap:5}}>
   <Text style={{fontSize:12,color:'#b9b9b9'}}>{es?'¿Abriste un enlace de afiliado? (Opcional)':'Opened an affiliate link? (Optional)'}</Text>
   {value?<Text accessibilityRole="button" onPress={()=>{if(!disabled)onChange(null)}} style={{color:'#a4e28b',fontSize:12}}>{es?'Referido preparado · Quitar':'Referral ready · Remove'}</Text>:
   <ClipboardPasteButton acceptedContentTypes={['plain-text']} displayMode="iconAndLabel" style={{width:110,height:36,opacity:disabled?0.45:1}} onPress={data=>{if(disabled)return;const token=data.type==='text'?parsePartnerToken(data.text):null;onChange(token);setInvalid(!token)}}/>}
   {!value&&invalid?<Text style={{fontSize:12,color:'#b9b9b9'}}>{es?'No se encontró un referido válido. Puedes continuar.':'No valid referral found. You can continue.'}</Text>:null}
 </View>;
}
