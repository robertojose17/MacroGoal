const vm=require("node:vm"),path=require("node:path"),{stripTypeScriptTypes}=require("node:module"),assert=require("node:assert/strict");
const fileMap=new Map(JSON.parse(require('node:fs').readFileSync(process.argv[2],'utf8')).map(f=>[f.name,f.content]));
(async()=>{
 const mods=new Map();
 function get(n){if(mods.has(n))return mods.get(n);const src=fileMap.get(n);if(!src)throw Error(n);
 const m=new vm.SourceTextModule(stripTypeScriptTypes(src,{mode:"transform"}),{identifier:n});mods.set(n,m);return m;}
 const entry=get([...fileMap.keys()].find(n=>n.endsWith("automaticDailyWorker.ts")));await entry.link((specifier,m)=>get(path.posix.normalize(path.posix.join(path.posix.dirname(m.identifier),specifier))));await entry.evaluate();
 const {runAutomaticAssessment}=entry.namespace;
 const owner="00000000-0000-4000-8000-000000000001",other="00000000-0000-4000-8000-000000000002",claim="00000000-0000-4000-8000-000000000003",revision="a".repeat(64),selection={ownerId:owner,contextRevision:revision};
 const start=Date.parse("2026-12-23T12:00:00Z"), signal=new AbortController().signal;
 let passed=0;
 async function test(label,fn){await fn();passed++;console.log("PASS",label)}
 function fixture(opts={}){
   let t=opts.start??start,loads=0,sources=0,selects=0,writes=0,issued=0,authority={owner,revision,timezone:"UTC",deleted:false},persisted=null,diagnostic=null,events=[],lastSource=null;
   const move=n=>{t+=n};
   const check=(scope=null)=>{if(authority.deleted||authority.owner!==owner||authority.revision!==revision||(scope&&scope.timezone!==authority.timezone))throw Error("automatic_scope_changed")};
   const source=()=>{let capturedAt=new Date(t-(opts.sourceAge??0)).toISOString();return {ordinal:sources,reason:sources===1?"no_change":"review_needed",snapshot:{version:"snapshot-review-context-v1",actor:owner,actionable:false,capturedAt,profile:{id:owner,timezone:authority.timezone},observation:{ownerId:owner,capturedAt,context:{ownerId:owner,analysisMode:"automatic-v1",premium:false}}}}};
   const ports={
     now:()=>t,newClaimId:()=>{issued++;return claim},selectDueOwners:async()=>[],
     readCurrentSelection:async()=>{events.push("selection");selects++;move(opts.selectionMs??100);check();opts.onSelect?.({selects,authority,move})},
     loadContext:async()=>{events.push("source");sources++;move(opts.sourceMs??280);const x=source();opts.onSource?.({sources,x,authority,move});return x},
     evaluate:async(_,at,__,src)=>{events.push("evaluate");lastSource=src;opts.onEvaluate?.({src,authority,move});if(src.partial)throw Error("automatic_attention_unavailable");if(src.invalidResult)return {kind:"none",reason:"x",actionable:true};return{kind:"none",reason:src.reason,actionable:false};},
     storage:{
      loadCurrent:async(scope)=>{events.push("state");loads++;move(opts.stateMs??100);opts.onState?.({loads,scope,authority,move});check(scope);if(opts.failState===loads)throw Error("store_unavailable");return{record:opts.record?.(loads,scope,persisted)??persisted,hold:null}},
      recordComplete:async(plan,expected,id,d,evaluatedAt)=>{events.push("record");writes++;opts.beforeRecord?.({authority,plan,move});check(plan);if(expected!==(persisted?.revision??0)||opts.casConflict)throw Error("automatic_completion_conflict");move(opts.recordMs??97);if(opts.failWriteBefore)throw Error("transport");persisted={version:"daily-assessment-ledger-v1",ownerId:owner,contextRevision:revision,timezone:plan.timezone,localDate:plan.localDate,key:plan.key,revision:expected+1,status:"completed",claimId:id,claimedAt:evaluatedAt,finishedAt:t};diagnostic=d;if(opts.failWriteAfter)throw Error("unknown_commit")}
     }
   };
   return {ports,events,get writes(){return writes},get issued(){return issued},get diagnostic(){return diagnostic},get lastSource(){return lastSource},get persisted(){return persisted},get now(){return t},run:(deadline=(opts.start??start)+8000)=>runAutomaticAssessment(ports,selection,deadline,signal)};
 }
 await test("happy path: seven RPC transitions, two exact scope checks before source, fresh diagnostic only",async()=>{const f=fixture();assert.equal(await f.run(),"completed");assert.deepEqual(f.events,["selection","source","state","selection","source","state","evaluate","record"]);assert.equal(f.writes,1);assert.equal(f.diagnostic.reason,"review_needed");assert.equal(f.lastSource.ordinal,2);assert.equal(f.diagnostic.kind,"preserve")});
 for(const num of [1,2])for(const reason of ["profile","goal","policy","deleted","owner"])await test(reason+" mutation after source "+num+" rejected by state RPC",async()=>{const f=fixture({onSource:({sources,authority})=>{if(sources!==num)return;if(reason==="deleted")authority.deleted=true;else if(reason==="owner")authority.owner=other;else authority.revision="b".repeat(64)}});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,0)});
 await test("timezone mutation after source rejected by current-state",async()=>{const f=fixture({onSource:({sources,authority})=>{if(sources===2)authority.timezone="America/New_York"}});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,0)});
 for(const reason of ["goal","policy","profile","deleted","timezone"])await test(reason+" changed after last check, atomic record fails with no persistence",async()=>{const f=fixture({beforeRecord:({authority})=>{if(reason==="deleted")authority.deleted=true;else if(reason==="timezone")authority.timezone="America/New_York";else authority.revision="c".repeat(64)}});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,1);assert.equal(f.persisted,null);assert.equal(f.issued,1)});
 await test("missing/partial fresh snapshot rejected before evaluation",async()=>{const f=fixture({onSource:({sources,x})=>{if(sources===2)x.snapshot=null}});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,0);assert.equal(f.lastSource,null)});
 await test("partial fresh attention source fails evaluation, prior diagnostic not reused",async()=>{const f=fixture({onSource:({sources,x})=>{if(sources===2)x.partial=true}});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,0);assert.equal(f.lastSource.ordinal,2)});
 await test("wrong source owner rejected",async()=>{const f=fixture({onSource:({sources,x})=>{if(sources===2)x.snapshot.actor=other}});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,0)});
 await test("clock crosses local day between reads; no write for old day",async()=>{const d=Date.parse("2026-12-23T23:59:59.500Z"),f=fixture({start:d,onSource:({sources,move})=>{if(sources===2)move(600)}});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,0)});
 await test("source expires during current state query",async()=>{const f=fixture({sourceAge:29950});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,0)});
 await test("deadline during last ledger read",async()=>{const f=fixture({onState:({loads,move})=>{if(loads===2)move(8001)}});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,0)});
 await test("deadline crossed during evaluation",async()=>{const f=fixture({onEvaluate:({move})=>move(8001)});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,0)});
 await test("state RPC transport failure",async()=>{const f=fixture({failState:2});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,0)});
 await test("CAS conflict never retries",async()=>{const f=fixture({casConflict:true});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,1);assert.equal(f.persisted,null)});
 await test("write transport failure before commit never retries within invocation",async()=>{const f=fixture({failWriteBefore:true});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,1);assert.equal(f.persisted,null)});
 await test("write transport ambiguous after commit never replays, next invocation sees completed",async()=>{const f=fixture({failWriteAfter:true});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,1);assert.ok(f.persisted);assert.equal(await f.run(),"skipped");assert.equal(f.writes,1)});
 await test("new ledger revision between reads prevents write",async()=>{const f=fixture({record:(n,scope)=>n===1?null:{version:"daily-assessment-ledger-v1",ownerId:owner,contextRevision:revision,timezone:"UTC",localDate:"2026-12-22",key:JSON.stringify(["daily-assessment-v1",owner,revision,"2026-12-22"]),revision:1,status:"completed",claimId:claim,claimedAt:start-86400000,finishedAt:start-86399999}});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,0)});
 await test("unfinished claim remains reconcile, no write",async()=>{const f=fixture({record:()=>({version:"daily-assessment-ledger-v1",ownerId:owner,contextRevision:revision,timezone:"UTC",localDate:"2026-12-22",key:JSON.stringify(["daily-assessment-v1",owner,revision,"2026-12-22"]),revision:1,status:"uncertain",claimId:claim,claimedAt:start-86400000,finishedAt:start-86399999})});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,0)});
 await test("invalid actionable result cannot be persisted",async()=>{const f=fixture({onSource:({sources,x})=>{if(sources===2)x.invalidResult=true}});assert.equal(await f.run(),"reconcile");assert.equal(f.writes,0)});
 console.log("TOTAL "+passed+" groups");
})().catch(e=>{console.error(e);process.exitCode=1});