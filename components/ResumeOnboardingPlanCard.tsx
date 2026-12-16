import React,{useCallback,useEffect,useState} from 'react';
import {Modal,Text,TouchableOpacity} from 'react-native';
import {useFocusEffect,useRouter} from 'expo-router';
import {OnboardingWeeklyPlan,verifiedWeeklyPreviewOwner} from '@/components/OnboardingWeeklyPlan';
import {supabase} from '@/lib/supabase/client';

type Props={owner:string|null;es:boolean;cardBg:string;textPrimary:string};
export function ResumeOnboardingPlanCard({owner,es,cardBg,textPrimary}:Props){
  const router=useRouter();
  const enabled=process.env.EXPO_PUBLIC_ONBOARDING_WEEKLY_PREVIEW==='1';
  const [pendingOwner,setPendingOwner]=useState<string|null>(null);
  const [openedOwner,setOpenedOwner]=useState<string|null>(null);
  useEffect(()=>{setPendingOwner(null);setOpenedOwner(null);},[owner]);
  useFocusEffect(useCallback(()=>{
    if(!enabled||!owner)return;
    let active=true;
    void (async()=>{
      const token=await verifiedWeeklyPreviewOwner(owner);
      const r=await supabase.functions.invoke<{id:string|null}>('generate-meal-plan/onboarding-preview',{
        headers:{Authorization:'Bearer '+token},body:{action:'pending'},
      });
      await verifiedWeeklyPreviewOwner(owner);
      if(active)setPendingOwner(!r.error&&r.data?.id?owner:null);
    })().catch(()=>{if(active)setPendingOwner(null);});
    return ()=>{active=false;};
  },[enabled,owner]));
  if(!enabled||!owner||pendingOwner!==owner)return null;
  const close=()=>setOpenedOwner(null);
  return <>
    <TouchableOpacity accessibilityRole="button" onPress={()=>setOpenedOwner(owner)}
      style={{backgroundColor:cardBg,borderRadius:16,padding:16,marginBottom:12}}>
      <Text style={{fontSize:15,fontWeight:'700',color:textPrimary}}>{es?'Retomar mi plan semanal':'Resume My Weekly Plan'}</Text>
    </TouchableOpacity>
    <Modal visible={openedOwner===owner} animationType="slide" onRequestClose={close}>
      {openedOwner===owner?<OnboardingWeeklyPlan key={owner} owner={owner} es={es} onBack={close} onFree={close} resumeOnly
        onSaved={planId=>{
          close();setPendingOwner(null);
          router.push({pathname:'/meal-plan-detail',params:{planId}});
        }}/>:null}
    </Modal>
  </>;
}
