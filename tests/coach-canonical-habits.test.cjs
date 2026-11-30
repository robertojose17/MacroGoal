const test=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module'), ts=require('typescript');
const fs=require('node:fs'),path=require('node:path');
const dir=process.env.COACH_SOURCE_DIR??path.join(__dirname,'../supabase/functions/ai-coach');
const helper=path.join(dir,'canonical-habits.ts'), m=new Module(helper,module);
m._compile(ts.transpileModule(fs.readFileSync(helper,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,helper);
const { readCoachHabits,toHabitEntries }=m.exports;

const steps={id:'s',name:'Steps',goal_value:10000,unit:'steps',emoji:null};
const weight={id:'w',name:'Weight',goal_value:180,unit:'lb',emoji:null};
const days=[{date:'2026-11-29',weight:80,steps:0,went_to_gym:false},
 {date:'2026-11-28',weight:null,steps:11234,went_to_gym:true},
 {date:'2026-11-27',weight:null,steps:null,went_to_gym:null}];
test('canonical daily steps, gym-true only, and correctly labeled weights and goals',()=>{
 const out=toHabitEntries(days,[steps,weight]);
 assert.deepEqual(out.map(e=>[e.date,e.trackers.name,e.value,e.trackers.unit,e.trackers.goal_value]),[
  ['2026-11-29','weight',80*2.2046226218,'lb',180],['2026-11-29','steps',0,'steps',10000],
  ['2026-11-28','steps',11234,'steps',10000],['2026-11-28','gym',1,null,null]
 ]);
 assert.equal(toHabitEntries(days,[steps,{...steps,id:'duplicate'}]).find(e=>e.trackers.name==='steps').trackers.goal_value,null);
});
test('scope both reads to the same owner, dates and built-in definitions only',async()=>{
 const calls=[];
 const db={from(table){
   calls.push([table]);const ops=calls.at(-1);
   const q={then(ok){return Promise.resolve({data:table==='check_ins'?days:[steps]}).then(ok);}};
   for(const op of ['select','eq','gte','lte','order'])q[op]=(...args)=>{ops.push([op,...args]);return q;};
   return q;
 }};
 const r=await readCoachHabits(db,'fixture-owner','2026-11-23','2026-11-29');
 assert.equal(r.unavailable,false);
 assert.deepEqual(calls.map(c=>c[0]),['check_ins','trackers']);
 assert.deepEqual(calls[0].slice(2,5),[['eq','user_id','fixture-owner'],['gte','date','2026-11-23'],['lte','date','2026-11-29']]);
 assert.deepEqual(calls[1].slice(2),[['eq','user_id','fixture-owner'],['eq','is_default',true]]);
});
test('an unavailable check-ins read is distinct from recorded zero or no observations',async()=>{
 const db={from(){const q={then(ok){return Promise.resolve({error:{message:'offline'}}).then(ok);}};for(const op of ['select','eq','gte','lte','order'])q[op]=()=>q;return q;}};
 assert.deepEqual(await readCoachHabits(db,'fixture-owner','2026-11-23','2026-11-29'),{data:[],unavailable:true});
});
