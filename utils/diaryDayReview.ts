export type DiaryReviewAction = 'claim' | 'read' | 'complete' | 'complete_diary' | 'incomplete' | 'dismiss';
export type DiaryDayReview = { ownerId:string; date:string; status:'offered'|'pending'|'available'|'complete'; contentHash:string; canConfirm:boolean; expiresAt:number|null };

export function diaryReviewDate(value:unknown):Date|null {
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
 const [year,month,day]=value.split('-').map(Number);
 const d=new Date(year,month-1,day,12);
 return d.getFullYear()===year&&d.getMonth()===month-1&&d.getDate()===day?d:null;
}

export function parseDiaryDayReview(raw:unknown,owner:string,action:DiaryReviewAction,date?:string):DiaryDayReview|null {
 if(raw===null)return null;
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('diary_review_unverified');
 const value=raw as DiaryDayReview;
 const expected:ReadonlyArray<DiaryDayReview['status']>={claim:['offered'],read:['pending','available'],complete:['complete'],complete_diary:['complete'],incomplete:['pending'],dismiss:[]}[action];
 if(value.ownerId!==owner||!diaryReviewDate(value.date)||(date!==undefined&&date!==value.date)||!expected.includes(value.status)||
    typeof value.contentHash!=='string'||!(/^[0-9a-f]{64}$/.test(value.contentHash))||typeof value.canConfirm!=='boolean'||
    ((value.status==='offered'||value.status==='available'||value.status==='complete')&&!value.canConfirm)||
    (action==='claim'?!Number.isSafeInteger(value.expiresAt):value.expiresAt!==null))throw Error('diary_review_unverified');
 return value;
}
