#!/usr/bin/env node
// Read-only first pass over real library rows, never a reviewer or publisher.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
const mealTags={breakfast:['breakfast','brunch'],lunch:['lunch'],dinner:['dinner'],snack:['snack','appetizer']};
const styleTags={'air-fryer':['air-fryer','air-fryer-recipes','airfryer'],'meal-prep':['meal-prep'],'under-30-minutes':['under-30-minutes'],'one-pan-meals':['one-pan','sheet-pan'],'slow-cooker':['slow-cooker','crockpot'],'instant-pot':['instant-pot'],'easy-recipes':['easy','easy-recipes'],'freezer-friendly':['freezer-friendly']};
const diets=['vegan','vegetarian','dairy-free','gluten-free','nut-free','halal'];
const key=x=>String(x??'').toLowerCase().trim().replace(/\s+/g,'-');
const usableURL=x=>{try{const u=new URL(x);return u.protocol==='https:'&&u.pathname!=='/'}catch{return false}};
export function groupLibrarySources(rows){
 const groups=new Map();
 for(const row of rows){
   if(!usableURL(row.source))continue;
   const url=new URL(row.source);
   const key=url.hostname.replace(/^www\./,'')+url.pathname.replace(/\/+$/,'');
   const group=groups.get(key)??[];
   group.push({id:row.id,title:row.title});
   groups.set(key,group);
 }
 return {distinctSourcePaths:groups.size,
   sharedSourcePaths:[...groups].filter(([,v])=>v.length>1)
    .map(([source,entries])=>({source,entries})).sort((a,b)=>b.entries.length-a.entries.length)};
}
export function triageLibrary(rows){
 if(!Array.isArray(rows)||new Set(rows.map(r=>r?.id)).size!==rows.length||rows.some(r=>!r?.id))throw Error('invalid_library_export');
 return rows.map(row=>{
   const tags=new Set((Array.isArray(row.tags)?row.tags:[]).map(key));
   const matching=map=>Object.entries(map).filter(([,aliases])=>aliases.some(a=>tags.has(a))).map(([x])=>x);
   const inputs=Array.isArray(row.inputs)?row.inputs:[];
   const flags=[];
   if(!usableURL(row.source_url))flags.push('no-traceable-link');
   if(!usableURL(row.image_url))flags.push('no-photo-link');
   if(!(Number(row.servings)>0))flags.push('no-batch-servings');
   if(!inputs.length)flags.push('no-ingredient-detail');
   if(inputs.some(x=>!/\d/.test(x.amount??'')))flags.push('ingredient-amount-needs-source');
   if(inputs.some(x=>/\b(steaks?|breasts?|thighs?|pork chops?|fillets?)\b/i.test(x.name??'')&&
    /\d+(?:\.\d+)?\s*(?:oz|lb|g)\b/i.test(x.amount??'')&&typeof x.calories==='number'&&x.calories<=5))flags.push('implausible-main-ingredient-calories');
   return {id:row.id,title:row.title,source:row.source_url,potentialSlots:matching(mealTags),
    potentialStyles:matching(styleTags),potentialDiets:diets.filter(x=>tags.has(x)),
    flags,firstPartyPhotoReviewNeeded:true,approveForPlanning:false,
    inputCount:inputs.length,legacyUsdaBadge:row.legacy_usda===true};
 });
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const rows=process.argv.slice(2).flatMap(p=>JSON.parse(readFileSync(p,'utf8')));
 const results=triageLibrary(rows);
 const counts=(choices)=>Object.fromEntries([...new Set(choices)].sort().map(x=>[x,choices.filter(t=>t===x).length]));
 console.log(JSON.stringify({rows:results.length,potentialSlots:counts(results.flatMap(r=>r.potentialSlots)),
   potentialDiets:counts(results.flatMap(r=>r.potentialDiets)),potentialStyles:counts(results.flatMap(r=>r.potentialStyles)),
   flags:counts(results.flatMap(r=>r.flags)),...groupLibrarySources(results),approved:0,results},null,2));
}
