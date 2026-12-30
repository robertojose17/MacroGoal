import React,{useEffect,useRef,useState} from 'react';
import {Alert, Linking, Text, TouchableOpacity, StyleSheet} from 'react-native';
import {useTranslation} from 'react-i18next';
import {erasureReceipts} from '@/utils/erasureReceiptNative';
import type {ReceiptState} from '@/utils/erasureReceiptCore';

export const receiptMessage=(state:ReceiptState,es:boolean)=>({
  pending:es?'Recibimos tu solicitud. El borrado está pendiente; no está confirmado todavía.':'Your request was received. Deletion is pending, not yet confirmed.',
  processed:es?'El servidor confirmó que el borrado se completó.':'The server confirmed that deletion was completed.',
  unknown:es?'No encontramos confirmación de esta solicitud. No significa que se haya borrado la cuenta.':'No confirmation was found for this request. It does not mean the account was deleted.',
  unavailable:es?'No se pudo verificar el estado. Consulta más tarde o usa la ayuda para solicitar el borrado.':'Status could not be verified. Check again later or use deletion help.',
  device_full:es?'Este dispositivo conserva el máximo de solicitudes anteriores. Puedes solicitar el borrado mediante la ayuda sin perder esos comprobantes.':'This device holds the maximum number of previous requests. Use deletion help to submit a request without losing those receipts.',
  owner_changed:es?'La sesión cambió. Vuelve a verificar.':'The session changed. Please check again.',
}[state]);
// Only a user-selected public resource; no account or receipt data accompanies it.
export const openErasureHelp=async(es:boolean)=>{
  try{await Linking.openURL('https://clear-macro-path.lovable.app/help');}
  catch{Alert.alert(es?'Ayuda para eliminar cuenta':'Account deletion help',
    es?'Escribe a macrogoalapp@gmail.com con el asunto Eliminación de cuenta o datos. No incluyas tu contraseña.':'Email macrogoalapp@gmail.com with subject Account or data deletion. Do not include your password.');}
};
export const erasureHelpLabel=(es:boolean)=>es?'Ayuda para eliminar cuenta':'Account deletion help';
export function ErasureReceiptStatus(){
  const {i18n}=useTranslation();const es=i18n.language.startsWith('es');
  const [visible,setVisible]=useState(false);const [busy,setBusy]=useState(false);
  const active=useRef(false);const inFlight=useRef(false);
  useEffect(()=>{active.current=true;void erasureReceipts.hasStored().then(v=>{if(active.current)setVisible(v)});return()=>{active.current=false;};},[]);
  if(!visible)return null;
  return <TouchableOpacity accessibilityRole="button" disabled={busy} style={styles.button} onPress={async()=>{
    if(inFlight.current)return;inFlight.current=true;setBusy(true);
    try{
      const result=await erasureReceipts.check();
      if(active.current)Alert.alert(es?'Estado del borrado':'Deletion status',result.length?result.map(x=>receiptMessage(x,es)).join('\n\n'):receiptMessage('unknown',es),[
        {text:erasureHelpLabel(es),onPress:()=>{void openErasureHelp(es);}},
        {text:'OK',style:'cancel'}
      ]);
    }finally{inFlight.current=false;if(active.current)setBusy(false);}
  }}><Text style={styles.text}>{busy?(es?'Verificando…':'Checking…'):(es?'Consultar estado de borrado':'Check account deletion status')}</Text></TouchableOpacity>;
}
const styles=StyleSheet.create({button:{padding:12,alignItems:'center'},text:{color:'#a5b4fc',fontSize:14,fontWeight:'600',textAlign:'center'}});
