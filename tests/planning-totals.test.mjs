import assert from 'node:assert/strict';
import {test} from 'node:test';
import {planItemGroups, averagePlanningMacros, planningGroceryDates} from '../utils/planningTotals.ts';
const row=(id,date,calories)=>({id,date,calories,protein:calories/10,carbs:calories/5,fats:calories/20});
const select=(rows,date)=>{
  const groups=planItemGroups(rows);
  return groups.length===1?groups[0].items:groups.find(g=>g.date===date)?.items??[];
};

test('distinct plan days and repeated same-name rows stay separate and all contribute',()=>{
  const source=[row('rice-a','2026-12-07',100),row('rice-b','2026-12-07',100),row('rice-c','2026-12-08',150)];
  assert.deepEqual(planItemGroups(source).map(g=>[g.date,g.items.map(r=>r.id)]),[
    ['2026-12-07',['rice-a','rice-b']],['2026-12-08',['rice-c']],
  ]);
  assert.deepEqual(averagePlanningMacros([
    {date:'2026-12-07',planId:'full'},{date:'2026-12-08',planId:'full'},
  ],new Map([['full',source]]),select),{calories:175,protein:18,carbs:35,fats:9,assignedDays:2});
});
test('reusable menu repeats on chosen dates; after edit latest real values drive summary',()=>{
  const days=[
    {date:'2026-12-09',planId:'A'},{date:'2026-12-10',planId:'A'},{date:'2026-12-11',planId:'B'},
  ];
  const rows=new Map([['A',[row('a','2026-11-20',100)]],['B',[row('b','2026-11-09',200)]]]);
  assert.equal(averagePlanningMacros(days,rows,select).calories,133);
  rows.set('A',[row('a','2026-11-20',220)]);
  assert.equal(averagePlanningMacros(days,rows,select).calories,213);
  rows.delete('B');
  assert.equal(averagePlanningMacros(days,rows,select),null);
  assert.equal(averagePlanningMacros([...days,days[0]],rows,select),null);
  assert.equal(averagePlanningMacros([],rows,select).assignedDays,0);
});
test('dates passed from week to plan detail are distinct valid calendar dates',()=>{
  assert.deepEqual(planningGroceryDates('["2026-12-11","2026-12-09","2026-12-09","2026-02-31"]'),
    ['2026-12-09','2026-12-11']);
  assert.deepEqual(planningGroceryDates('07/12/2026'),[]);
});
