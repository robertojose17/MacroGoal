import {rulesFixture,now} from './rules14-fixture.mjs';
export function intakeFixture(dayTotals,direction='increase'){
 const x=rulesFixture(direction),s=x.snapshot,o=s.observation,dates=s.readiness.days.slice(-14).map(d=>d.date);
 o.context.accessValidUntil=now+60000;
 const byMeal=new Map(o.sources.meals.map(m=>[m.id,m.date]));
 const totals=new Map(dates.map((d,i)=>[d,dayTotals[i]??null]));
 for(const d of s.readiness.days) if(totals.has(d.date)&&totals.get(d.date)===null)d.hasValidLoggedIntake=false;
 o.sources.items=o.sources.items.filter(i=>totals.get(byMeal.get(i.meal_id))!==null);
 o.sources.meals=o.sources.meals.filter(m=>totals.get(m.date)!==null);
 Object.assign(o.counts,{items:o.sources.items.length,meals:o.sources.meals.length});
 for(const i of o.sources.items){
  const date=byMeal.get(i.meal_id);
  if(totals.has(date)){
   const kcal=totals.get(date);
   i.calories=kcal/2;
  }
 }
 return x;
}

export const same=(n,kcal)=>Array(n).fill(kcal);
const mix=(lowN,low,other,n=14)=>[...same(lowN,low),...same(n-lowN,other)];
export const intakeCases=[
 ['reported pattern: 1400 for 14 days',same(14,1400),'intake_target_adherence_gap'],
 ['at 75% in exactly 60% of 10 observed days',mix(6,1500,2000,10),'intake_target_adherence_gap'],
 ['one calorie above the inclusive day threshold',mix(6,1501,2000,10),'raise'],
 ['five of ten does not reach the persistence threshold',mix(5,1500,2000,10),'raise'],
 ['nine of fourteen reaches the threshold',mix(9,1500,2000),'intake_target_adherence_gap'],
 ['eight of fourteen does not reach the threshold',mix(8,1500,2000),'raise'],
 ['one anomalous day does not block a valid adjustment',mix(1,500,2000),'raise'],
 ['regular intake stays eligible for an increase',same(14,2000),'raise'],
 ['regular intake stays eligible for a decrease',same(14,2000),'reduce','decrease'],
 ['nine intake days still fail minimum coverage',same(9,1400),'observed_log_days_insufficient'],
 ['persistent low logs also prevent a decrease',same(14,1400),'intake_target_adherence_gap','decrease'],
];
