import React, { useContext } from 'react';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { ReviewedPlanSetupGate } from '@/components/ReviewedPlanSetupGate';
import { OnboardingEntry } from '@/features/onboarding/entryContext';
import { mayOpenTabs } from '@/features/onboarding/entryGate';
import { isReviewedPreviewId } from '@/utils/reviewedPlanCalendar';
import { useColorScheme } from '@/hooks/useColorScheme';

const planning={pathname:'/(tabs)/(home)' as const,params:{tab:'planning'}};
export default function ReviewedPlanningScreen(){
 const params=useLocalSearchParams<{preview?:string;mode?:string}>();
 const router=useRouter();
 const entry=useContext(OnboardingEntry);
 const dark=useColorScheme()==='dark';
 if(!entry.owner||!mayOpenTabs(entry.owner,entry.gate))return <Redirect href={planning}/>;
 const previewId=isReviewedPreviewId(params.preview)?params.preview:undefined;
 return <ReviewedPlanSetupGate key={entry.owner+':'+(previewId??'invalid')} dark={dark}
  mode={params.mode==='planning'?'planning':'onboarding'} previewId={previewId} invalid={!previewId} goBack={()=>router.dismissTo(planning)} />;
}
