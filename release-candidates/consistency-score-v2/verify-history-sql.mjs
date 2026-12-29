
import fs from 'node:fs';import assert from 'node:assert/strict';import path from 'node:path';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript'),{PGlite}=require('@electric-sql/pglite'),Module=require('node:module');
const root=new URL('../../',import.meta.url).pathname;
function load(file){const m=new Module(file);m.filename=file;m.require=id=>id.startsWith('.')?load(path.resolve(path.dirname(file),id)+(path.extname(id)?'':'.ts')):require(id);m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file);return m.exports;}
const {consistencyHistory}=load(path.join(root,'utils/dashboardNutrition.ts'));
const db=new PGlite();
await db.exec(`create schema privacy_private;
create table users(id uuid primary key,timezone text);
create table goals(id int primary key,user_id uuid,created_at timestamptz,daily_calories integer,protein_g integer,base_daily_calories numeric,is_active boolean,last_adaptive_update date);
create table tdee_estimates(id int primary key,user_id uuid,created_at timestamptz,prescribed_calories numeric,adjustment_amount numeric,adjustment_applied boolean,week_start date);
create table meals(id int primary key,user_id uuid,date date);
create table meal_items(id int primary key,meal_id int,is_scheduled boolean,calories double precision,protein double precision);
create role anon;create role authenticated;`);
await db.exec(`CREATE FUNCTION privacy_private.valid_nutrition_amount(p_value double precision) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$ SELECT p_value IS NOT NULL AND p_value>=0 AND p_value<'Infinity'::double precision $$;`);
await db.exec(fs.readFileSync(new URL('./snapshot.ROLLBACK.sql',import.meta.url),'utf8'));
await db.exec('revoke all on function privacy_private.snapshot_consistency_score(uuid,date,double precision,double precision) from public,anon,authenticated;');
await db.exec(fs.readFileSync(new URL('./snapshot.CANDIDATE.sql',import.meta.url),'utf8'));
const acl=await db.query("select has_function_privilege('anon','privacy_private.snapshot_consistency_score(uuid,date,double precision,double precision)','EXECUTE') a, has_function_privilege('authenticated','privacy_private.snapshot_consistency_score(uuid,date,double precision,double precision)','EXECUTE') b");
assert.deepEqual(acl.rows,[{a:false,b:false}]);
const zone='America/New_York';
const end='2026-11-10',start='2026-10-12';
const dates=Array.from({length:30},(_,i)=>new Date(Date.parse(start+'T00:00:00Z')+i*86400000).toISOString().slice(0,10));
const g=(id,created_at,daily_calories,protein_g,is_active,patch={})=>({id:String(id),created_at,daily_calories,protein_g,base_daily_calories:daily_calories,is_active,last_adaptive_update:null,...patch});
const a=(id,created_at,prescribed_calories,adjustment_amount,patch={})=>({id:String(id),created_at,prescribed_calories,adjustment_amount,adjustment_applied:true,week_start:'2026-10-12',skip_reason:null,...patch});
const meals=dates.map(date=>({date,meal_items:[{calories:2000,protein:150,is_scheduled:false}]}));
const old=g(1,'2026-10-01T15:00:00Z',2000,150,false),fresh=g(2,'2026-11-10T15:00:00Z',3000,225,true);
const freshNoChange={...fresh,daily_calories:2000,protein_g:150,base_daily_calories:2000};
const cases=[
 ['manual change, DST and full month', [old,fresh], [], meals],
 ['same-day last goal wins', [old,g(3,'2026-11-10T14:00:00Z',2400,180,false),fresh], [],meals],
 ['same local day midnight UTC', [old,g(2,'2026-11-10T03:00:00Z',3000,225,true)],[],meals],
 ['accepted TDEE prescription not anchor',[old,g(2,'2026-10-29T14:00:00Z',2400,180,true,{base_daily_calories:1900,last_adaptive_update:'2026-10-29'})],[],meals],
 ['legacy in-place adjustment cannot infer protein',[{...old,last_adaptive_update:'2026-10-20'},fresh],[a(1,'2026-10-20T14:00:00Z',2200,200)],meals],
 ['missing historical targets with no-log zeros',[fresh],[],meals.slice(10)],
 ['same-instant ambiguous goals, no tracked valid targets',[old,{...old,id:'2',is_active:true}],[],meals],
 ['ambiguous applied estimates',[old,fresh],[a(1,'2026-10-20T14:00:00Z',2200,200),a(2,'2026-10-20T14:00:00Z',2300,100)],meals],
 ['scheduled entries and empty meal containers',[{...old,is_active:true}],[],[{date:start,meal_items:[{calories:2000,protein:150,is_scheduled:true}]},{date:end,meal_items:[]}]],
 ['confirmed planned item counts once',[old,freshNoChange],[],[{date:end,meal_items:[{calories:2000,protein:150,is_scheduled:false},{calories:1000,protein:50,is_scheduled:true}]}]],
 ['overshoot and under target',[{...old,is_active:true}],[],dates.map((date,i)=>({date,meal_items:[{calories:[1400,2600,4000][i%3],protein:[105,195,300][i%3],is_scheduled:false}]}))],
 ['ambiguous history with missing logs scores zero',[old,{...old,id:'2',is_active:true}],[],[]],
];
const today=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const currentEnd=today,currentStart=new Date(Date.parse(today+'T00:00:00Z')-29*86400000).toISOString().slice(0,10);
const currentGoalStart=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString();
const currentGoal=g(1,currentGoalStart,2000,150,true,{base_daily_calories:1800,last_adaptive_update:currentStart});
cases.push(['active today may score despite ambiguous legacy period',[currentGoal],[],[{date:today,meal_items:[{calories:2000,protein:150,is_scheduled:false}]}],currentStart,currentEnd]);
cases.push(['today active goal survives ambiguous historical timestamps',[g(1,currentGoalStart,2000,150,false),g(2,currentGoalStart,3000,225,true)],[],[{date:today,meal_items:[{calories:3000,protein:225,is_scheduled:false}]}],currentStart,currentEnd]);
cases.push(['today scheduled-only and deleted meals score zero',[currentGoal],[],[{date:today,meal_items:[{calories:2000,protein:150,is_scheduled:true}]}],currentStart,currentEnd]);
let ownerId=0;
for(const [name,goals,adjustments,diary,caseStart=start,caseEnd=end] of cases){
 const n=++ownerId,uid='00000000-0000-0000-0000-'+String(n).padStart(12,'0');
 await db.query('insert into users values($1,$2)',[uid,zone]);
 for(const x of goals)await db.query('insert into goals values($1,$2,$3,$4,$5,$6,$7,$8)',[n*100+Number(x.id),uid,x.created_at,x.daily_calories,x.protein_g,x.base_daily_calories,x.is_active,x.last_adaptive_update]);
 for(const x of adjustments)await db.query('insert into tdee_estimates values($1,$2,$3,$4,$5,$6,$7)',[n*100+Number(x.id),uid,x.created_at,x.prescribed_calories,x.adjustment_amount,x.adjustment_applied,x.week_start]);
 let idx=0;
 for(const m of diary){const mid=n*1000+idx++;await db.query('insert into meals values($1,$2,$3)',[mid,uid,m.date]);for(const [j,x] of m.meal_items.entries())await db.query('insert into meal_items values($1,$2,$3,$4,$5)',[mid*10+j,mid,x.is_scheduled,x.calories,x.protein]);}
 const expected=consistencyHistory({meals:diary,goals,adjustments,start:caseStart,end:caseEnd,today,timezone:zone}).score;
 const active=goals.find(x=>x.is_active);
 if(expected===null){await assert.rejects(db.query('select privacy_private.snapshot_consistency_score($1,$2,$3,$4)',[uid,caseEnd,active.daily_calories,active.protein_g]),/score unavailable/);}
 else{const got=await db.query('select privacy_private.snapshot_consistency_score($1,$2,$3,$4) score',[uid,caseEnd,active.daily_calories,active.protein_g]);assert.equal(got.rows[0].score,expected,name);}
 console.log(name,expected);
}
await db.close();console.log('Matched-history Social SQL/Dashboard TS and private ACL PASS',cases.length);
