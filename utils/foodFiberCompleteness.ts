/** Known grams only. Unknown is never a reported zero and planned items never count. */
export function foodFiberCompleteness(items:ReadonlyArray<{fiber:number|null|undefined;is_scheduled?:boolean}>){
  let known=0,knownRows=0,unknownRows=0;
  for(const item of items){
    if(item.is_scheduled===true)continue;
    if(typeof item.fiber!=='number'||!Number.isFinite(item.fiber)||item.fiber<0){unknownRows++;continue;}
    known+=item.fiber;
    knownRows++;
  }
  if(!unknownRows)return {known,status:'complete' as const};
  if(!knownRows)return {known:null,status:'unknown' as const};
  return {known,status:'partial' as const};
}
