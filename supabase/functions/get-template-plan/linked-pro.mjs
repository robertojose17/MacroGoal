const SLOTS = Object.freeze(['breakfast', 'lunch', 'dinner', 'snack']);
const DAY_IDS = new Map([
 ['a1000000-0000-0000-0000-000000000001','a1000000-0001-0000-0000-000000000001'],
 ['a2000000-0000-0000-0000-000000000001','a2000000-0001-0000-0000-000000000001'],
 ['a3000000-0000-0000-0000-000000000001','a3000000-0001-0000-0000-000000000001'],
]);
const DESSERT_PLAN='a2000000-0000-0000-0000-000000000001';
const STEPS = [1, .75, 1.25, .5, 1.5, 1.75, 2];
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const keys = ['calories', 'protein_g', 'carbs_g', 'fats_g'];
const columns=['calories_per_100g','protein_per_100g','carbs_per_100g','fat_per_100g','fiber_per_100g'];
const num = v => typeof v==='number'&&Number.isFinite(v) ? v :
  typeof v==='string'&&/^(?:\d+)(?:\.\d+)?$/.test(v) ? Number(v) : null;
const valid = (v,max) => v!==null && v>=0 && v<=max;
const rounded = x => Math.round(x*1000)/1000;
export const isLinkedProPlan = id => DAY_IDS.has(id);
export function buildLinkedProMeals({planId,dayId,rows,goals,locale='en'}) {
  if(DAY_IDS.get(planId)!==dayId || !Array.isArray(rows) || rows.length!==13) throw Error('linked_pro_unavailable');
  const slots = SLOTS.map(()=>[]);
  const ids=new Set();
  for(const row of rows){
    const idx=SLOTS.indexOf(row.meal_type);
    const grams=num(row.base_grams);
    const density=columns.map(col=>num(row[col]));
    const positions=new Set((slots[idx]??[]).map(x=>x.row.position));
    if(row.day_id!==dayId||row.revision!=='fdc-sr-2018-v1'||idx<0||!Number.isInteger(row.position)||row.position<1||
        positions.has(row.position)||!UUID.test(row.id)||!UUID.test(row.food_item_id)||ids.has(row.id)||
        !row.food_name_en?.trim()||!row.food_name_es?.trim()||!valid(grams,700)||grams<=0||
        density.slice(0,4).some((x,i)=>!valid(x,i===0?900:100))||
        (row.fiber_per_100g!==null&&!valid(density[4],100))) throw Error('linked_pro_unavailable');
    ids.add(row.id);
    slots[idx].push({row,grams,density});
  }
  for(const slot of slots) {
    slot.sort((a,b)=>a.row.position-b.row.position);
    if (!slot.length || !slot.every((x,i)=>x.row.position===i+1)) throw Error('linked_pro_unavailable');
  }
  // Pick a bounded portion size for each whole dish, never resize just the tortilla,
  // cooking oil or protein. The sweet plan's dessert stays at its editorial serving.
  const allowed = slots.map((slot,i)=>(i===3&&planId===DESSERT_PLAN?[1]:STEPS)
    .filter(step=>slot.every(x=>x.grams*step<=700))
    .map(step=>({step, totals:keys.map((_,j)=>slot.reduce((s,x)=>s+x.density[j]*x.grams*step/100,0))})));
  const target=keys.map(k=>num(goals?.[k]));
  let chosen=allowed.map(a=>a[0]), best=Infinity;
  if(target.every((v,i)=>valid(v,i===0?6000:700)&&v>0)&&target[0]>=800) {
    for(const b of allowed[0]) for(const l of allowed[1]) for(const d of allowed[2]) for(const s of allowed[3]){
      const pick=[b,l,d,s]; const deviations=target.map((t,i)=>(pick.reduce((v,x)=>v+x.totals[i],0)-t)/t);
      const score=4*deviations[0]**2+2*deviations[1]**2+deviations[2]**2+deviations[3]**2
        +.012*pick.reduce((v,x)=>v+(x.step-1)**2,0);
      if(score<best){chosen=pick;best=score;}
    }
  }
  return Object.fromEntries(SLOTS.map((slot,i)=>[slot,slots[i].map(({row,grams,density})=>{
    const displayGrams=grams*chosen[i].step;
    const facts=Object.fromEntries(keys.map((k,j)=>[k,rounded(displayGrams*density[j]/100)]));
    return {id:row.id,food_item_id:row.food_item_id,food_name:locale==='es'?row.food_name_es:row.food_name_en,
      grams:displayGrams,...facts,fiber_g:density[4]===null?null:rounded(displayGrams*density[4]/100),protein_role:null};
  })]));
}
