import { useEffect } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';

export function parseDiaryReviewDate(value: unknown): Date | null {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const [year,month,day]=value.split('-').map(Number);
  const d=new Date(year,month-1,day,12);
  return d.getFullYear()===year && d.getMonth()===month-1 && d.getDate()===day ? d : null;
}
/** Select the requested date in the existing diary; consume the route hint once. */
export function useDiaryReviewDate(onOpen:(date:Date)=>void) {
  const {reviewDiaryDate}=useLocalSearchParams<{reviewDiaryDate?:string}>();
  const router=useRouter();
  useEffect(()=>{
    if(!reviewDiaryDate)return;
    const day=parseDiaryReviewDate(reviewDiaryDate);
    if(day)onOpen(day);
    router.setParams({reviewDiaryDate:undefined});
  },[reviewDiaryDate,onOpen,router]);
}
