const {test}=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),Module=require('node:module');
const root=path.resolve(__dirname,'..');
function load(filename){const m=new Module(filename,module);m.filename=filename;m.require=id=>id.startsWith('.')?load(path.resolve(path.dirname(filename),id)+(path.extname(id)?'':'.ts')):require(id);m._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);return m.exports;}
const {calcCalorieScore,calcProteinScore,calcDailyScore,getLabel}=load(path.join(root,'utils/consistencyMath.ts'));
const {consistencyHistory}=load(path.join(root,'utils/dashboardNutrition.ts'));
const bands=[[0,0,0],[25,3,2],[49,5.88,3.92],[50,12,8],[69,12,8],[70,18,12],[84,18,12],[85,24,16],[94,24,16],[95,30,20],[100,30,20],[105,30,20],[106,24,16],[115,24,16],[116,18,12],[130,18,12],[131,12,8],[150,12,8],[151,5.88,3.92],[175,3,2],[200,0,0],[250,0,0]];
for(const [p,c,pr] of bands)test('band '+p+'%',()=>{assert.ok(Math.abs(calcCalorieScore(p)-c)<1e-9);assert.ok(Math.abs(calcProteinScore(p)-pr)<1e-9);});
test('every integer deviation is symmetric and non-increasing outside the target',()=>{for(let delta=0;delta<=100;delta++){for(const fn of [calcCalorieScore,calcProteinScore]){assert.equal(fn(100-delta),fn(100+delta));if(delta>0)assert.ok(fn(100+delta)<=fn(99+delta));}}});
test('no free points for empty meal containers or no activity',()=>{assert.equal(calcDailyScore(true,0,2000,0,150),0);assert.equal(calcDailyScore(false,2000,2000,150,150),0);});
test('nonfinite or negative ratios earn zero points; no NaN or negative scores',()=>{for(const k of [-Infinity,-20,NaN,Infinity]){assert.equal(calcCalorieScore(k),0);assert.equal(calcProteinScore(k),0);}assert.equal(calcDailyScore(true,NaN,2000,150,150),70);assert.equal(calcDailyScore(true,100,NaN,0,0),50);});
test('real examples and labels',()=>{assert.equal(calcDailyScore(true,1400,2000,105,150),80);assert.equal(calcDailyScore(true,2600,2000,195,150),80);assert.equal(calcDailyScore(true,2500,2000,150,150),88);assert.equal(calcDailyScore(true,4000,2000,300,150),50);assert.equal(getLabel(80),'Locked In');});
test('dashboard entrypoint: scheduled items excluded; historical range average unchanged',()=>{const end='2026-12-28',start='2026-12-26';const g={id:'1',created_at:'2026-12-01T00:00Z',daily_calories:2000,base_daily_calories:2000,protein_g:150,is_active:true};const meals=[{date:start,meal_items:[{calories:1400,protein:105,is_scheduled:false},{calories:600,protein:45,is_scheduled:true}]},{date:'2026-12-27',meal_items:[{calories:2600,protein:195,is_scheduled:false}]},{date:end,meal_items:[{calories:2000,protein:150,is_scheduled:true}]}];const result=consistencyHistory({meals,goals:[g],adjustments:[],start,end,today:end,timezone:'UTC'});assert.equal(result.score,53);assert.equal(result.trackedDays,2);assert.equal(result.totalDays,3);});
test('Share Progress actual score callback uses matching historical goals and scheduled filtering',async()=>{
 const source=fs.readFileSync(path.join(root,'app/share-progress.tsx'),'utf8');
 const start=source.indexOf('  const calculateConsistencyScore = useCallback('),end=source.indexOf('  const calculateRecentDeficit',start);
 assert.ok(start>=0&&end>start);
 const js=ts.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 const today=new Date().toISOString().slice(0,10),yesterday=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 const goals=[{id:'1',created_at:yesterday+'T00:00:00Z',daily_calories:2000,protein_g:150,base_daily_calories:2000,is_active:false,last_adaptive_update:null},{id:'2',created_at:today+'T00:00:00Z',daily_calories:3000,protein_g:225,base_daily_calories:3000,is_active:true,last_adaptive_update:null}];
 const meals=[{date:yesterday,meal_items:[{calories:2000,protein:150,is_scheduled:false},{calories:2000,protein:150,is_scheduled:true}]},{date:today,meal_items:[{calories:3000,protein:225,is_scheduled:false}]}];
 const rows={meals,goals,tdee_estimates:[]}; const calls=[];
 const db={from:table=>{const query={select(fields){calls.push({table,fields});return this},eq(k,v){assert.ok(k!=='user_id'||v==='owner');return this},gte(){return this},lte(){return this},order(){return this},range(a,b){return Promise.resolve({data:rows[table].slice(a,b+1),error:null})}};return query;}};
 const {asCalendarDate}=load(path.join(root,'utils/dashboardNutrition.ts'));
 const run=new Function('supabase','consistencyHistory','asCalendarDate','useCallback',js+'\nreturn calculateConsistencyScore;')(db,consistencyHistory,asCalendarDate,f=>f);
 assert.equal(await run('owner',yesterday,'UTC'),100);
 assert.equal(calls.length,3);
 rows.tdee_estimates=[{id:'bad',created_at:'not-a-date',adjustment_applied:true}];
 await assert.rejects(run('owner',yesterday,'UTC'));
});

test('Locked In cannot be earned through a major miss on either target',()=>{for(const pct of [0,50,69,131,150,200]){assert.ok(calcDailyScore(true,pct,100,100,100)<80);assert.ok(calcDailyScore(true,100,100,pct,100)<80);}assert.equal(calcDailyScore(true,70,100,70,100),80);assert.equal(calcDailyScore(true,130,100,130,100),80);assert.equal(calcDailyScore(true,100,100,100,100),100);});
