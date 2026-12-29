import React,{useEffect,useRef,useState} from 'react';
import {Alert, Text, TouchableOpacity, StyleSheet} from 'react-native';
import {useTranslation} from 'react-i18next';
import {erasureReceipts} from '@/utils/erasureReceiptNative';
import type {ReceiptState} from '@/utils/erasureReceiptCore';

export const receiptMessage=(state:ReceiptState,es:boolean)=>({
  pending:es?'Recibimos tu solicitud. El borrado está pendiente; no está confirmado todavía.':'Your request was received. Deletion is pending, not yet confirmed.',
  processed:es?'El servidor confirmó que el borrado se completó.':'The server confirmed that deletion was completed.',
  unknown:es?'No encontramos confirmación de esta solicitud. No significa que se haya borrado la cuenta.':'No confirmation was found for this request. It does not mean the account was deleted.',
  unavailable:es?'No se pudo verificar el estado. Intenta consultar de nuevo más tarde.':'Status could not be verified. Please check again later.',
  owner_changed:es?'La sesión cambió. Vuelve a verificar.':'The session changed. Please check again.',
}[state]);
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
      if(active.current)Alert.alert(es?'Estado del borrado':'Deletion status',result.length?result.map(x=>receiptMessage(x,es)).join('\n\n'):receiptMessage('unknown',es));
    }finally{inFlight.current=false;if(active.current)setBusy(false);}
  }}><Text style={styles.text}>{busy?(es?'Verificando…':'Checking…'):(es?'Consultar estado de borrado':'Check account deletion status')}</Text></TouchableOpacity>;
}
const styles=StyleSheet.create({button:{padding:12,alignItems:'center'},text:{color:'#a5b4fc',fontSize:14,fontWeight:'600',textAlign:'center'}});
