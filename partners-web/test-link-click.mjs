import assert from 'node:assert/strict';
import {noteStoreClick as click} from './link-click.mjs';
let n=0,posted=[];const ids=new Map(),event={isTrusted:true,button:0,preventDefault(){throw Error('must not block navigation')}};const base={event,refValid:true,slug:'abc'.repeat(11),platform:'APP_STORE',ids,randomUuid:()=>String(++n),post:x=>{posted.push(x)}};
const checks=[
 ['closed, opted-out or no slug sends nothing',()=>{assert.equal(click({...base,refValid:false}),false);assert.equal(click({...base,slug:null}),false);assert.equal(posted.length,0)}],
 ['synthetic clicks and alternate navigation do not send events',()=>{assert.equal(click({...base,event:{...event,isTrusted:false}}),false);assert.equal(click({...base,event:{...event,ctrlKey:true}}),false);assert.equal(posted.length,0)}],
 ['valid native click produces only slug, random click ID, platform',()=>{assert.equal(click(base),true);assert.deepEqual(posted[0],{p_slug:base.slug,p_click:'1',p_platform:'APP_STORE'})}],
 ['repeated same link/platform dedup ID',()=>{assert.equal(click(base),true);assert.equal(posted[1].p_click,'1');assert.equal(click({...base,platform:'PLAY_STORE'}),true);assert.equal(posted[2].p_click,'2')}],
 ['network or missing crypto never blocks click',()=>{assert.equal(click({...base,ids:new Map,randomUuid(){throw Error()}}),false);assert.equal(click({...base,post(){throw Error()}}),false);assert.equal(click({...base,post:()=>Promise.reject(Error())}),true)}]
];
for(const [s,f] of checks){f();console.log('PASS',s)}console.log(checks.length+' navigation telemetry checks passed');
