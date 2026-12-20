const test=require('node:test');
const assert=require('node:assert/strict');
const ts=require('typescript');
const fs=require('node:fs');

test('Pro Plans request the active app language with the same reviewed variant and signed-in identity',async()=>{
 const src=fs.readFileSync('utils/templatePlansApi.ts','utf8');
 const record=[];
 let locale='es-US';
 const lib={
  '@/lib/supabase/client':{supabase:{
   auth:{getSession:async()=>({data:{session:{access_token:'fixture-access'}}})},
   functions:{invoke:async(name,args)=>{
    record.push({name,args});
    return {data:{id:'plan',reviewed_template_contract:1,selected_protein_option_ids:{}}};
   }},
  }},
  '@/lib/localization':{getAppLocale:()=>locale},
 };
 const mod={exports:{}};
 const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 Function('require','exports','module','console',js)(
  key=>lib[key],mod.exports,mod,{log(){},error(){}},
 );
 const {getTemplatePlanDetail}=mod.exports;
 for(const lang of ['es-US','en-US']){
  locale=lang;
  assert.ok(await getTemplatePlanDetail('plan','owner',undefined,{},true));
 }
 assert.deepEqual(record.map(r=>r.args.headers['Accept-Language']),['es','en']);
 for(const {name,args} of record){
  assert.equal(name,'get-template-plan');
  assert.deepEqual(args.body,{template_id:'plan',reviewed_template_contract:1,protein_option_ids:{}});
  assert.equal(args.headers.Authorization,'Bearer fixture-access');
 }
});
test('approved recipe photos remain on Pro cards and unknown gram weight is never fabricated',()=>{
 const src=fs.readFileSync('app/template-plan-detail.tsx','utf8');
 const snippet=src.slice(src.indexOf('                  const itemGrams'),src.indexOf('                  const proteinText'));
 for(const [grams,multiplier,expected] of [[null,1,'1 porción'],[null,1.25,'1,25 porciones'],[84,1.25,'84 g'],[null,0,'']]){
  const output=Function('plan','item','getAppLocale','t',snippet+'return gramsText;')(
   {reviewed_template_contract:1},{grams,multiplier},()=> 'es-ES',
   key=>key.endsWith('.serving')?'porción':'porciones',
  );
  assert.equal(output,expected);
 }
 assert.match(src,/plan\.reviewed_template_contract===1 && item\.image_url && <Image/);
 assert.match(src,/item\.image_illustrative===true/);
});
