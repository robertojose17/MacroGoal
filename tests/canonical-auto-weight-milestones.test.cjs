const test=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
function setup(latest,overrides={}){
 const posts=[],reads=[],owner='owner',prefs={id:owner,timezone:'UTC',journey_start_date:'2024-01-02',goal_weight:80,auto_share_achievements:true,auto_share_weight_milestones:true,auto_share_audience:'followers',...overrides.prefs};
 let authCalls=0;
 const db={auth:{getUser:async()=>({data:{user:{id:overrides.switchOwner&&++authCalls>1?'other':owner}}})},from(table){
  reads.push(table);
  if(table==='users')return {select:()=>({eq:()=>({single:async()=>({data:prefs})})})};
  if(table==='check_ins')return {select:()=>({eq:()=>({not:()=>({lte:()=>({order:()=>({limit:async()=>overrides.readError?{error:'offline'}:{data:[
   {date:'2024-01-01',weight:120},{date:'2024-01-02',weight:100},{date:'2024-01-03',weight:latest}]}})})})})})};
  if(table==='social_posts')return {upsert:async(post,options)=>{posts.push({post,options});return {error:null};}};
  throw Error('Unexpected source '+table);
 }};
 function load(value){const f=path.resolve(__dirname,'..',value);const m=new Module(f,module);m.require=id=>id==='@/lib/supabase/client'?{supabase:db}:id.startsWith('.')?load(path.join(path.dirname(f),id+'.ts')):require(id);m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);return m.exports;}
 return {run:load('utils/autoShareAchievements.ts').autoShareWeightMilestone,posts,reads};
}
test('away from goal never posts; legacy tracker is never read',async()=>{
 const x=setup(110);await x.run();assert.deepEqual(x.posts,[]);assert.deepEqual(x.reads,['users','check_ins']);
});
test('toward goal crosses the same 50% threshold while keeping settings and dedupe',async()=>{
 const x=setup(90);await x.run();assert.equal(x.posts.length,1);assert.equal(x.posts[0].post.weight_goal_pct,50);
 assert.equal(x.posts[0].post.is_public,false);assert.equal(x.posts[0].options.ignoreDuplicates,true);
});
test('failed data, disabled auto-share, changed owner or ambiguous timezone do not post',async()=>{
 for(const opts of [{readError:true},{prefs:{auto_share_weight_milestones:false}},{switchOwner:true},{prefs:{timezone:null}}]){
  const x=setup(90,opts);await x.run();assert.deepEqual(x.posts,[]);
 }
});
