const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), ts=require('typescript'), Module=require('node:module'), path=require('node:path');
const pathFor=p=>path.join(__dirname,'..',p);
const helper=pathFor('utils/progressPhotoWeight.ts'), m=new Module(helper,module);
m._compile(ts.transpileModule(fs.readFileSync(helper,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,helper);
const {progressPhotoWeightLbs:weight,progressPhotoWeightLabel:label}=m.exports;
test('only exact positive linked weight is shown; missing or orphan links cannot borrow weight',()=>{
 const rows={today:170,historical:203.4,missing:null,invalid:NaN};
 assert.equal(weight('historical',rows),203.4);
 for(const id of [null,undefined,'unlinked','missing','invalid','__proto__'])assert.equal(weight(id,rows),null);
 assert.equal(weight('historical',{historical:0}),null);
});
test('bilingual labels and locale formatting',()=>{
 assert.equal(label(null,'en-US'),'No linked weight');
 assert.equal(label(null,'es-US'),'Sin peso asociado');
 assert.equal(label(203.4,'en-US'),'203.4 lbs');
});
test('actual card keeps independent photo selection and protects linked check-in reads',()=>{
 const code=fs.readFileSync(pathFor('components/PhotoProgressCard.tsx'),'utf8');
 assert.match(code,/privatePhotoReference\(\{ kind: 'original', id: photo.id \}\)/);
 assert.match(code,/setPhotos\(sorted\);[\s\S]*\.from\('check_ins'\)[\s\S]*\.eq\('user_id', userId\)[\s\S]*\.in\('id', checkInIds\)/);
 assert.match(code,/data=\{photos\}/);
 assert.match(code,/weightLbs == null && <Text/);
 assert.match(code,/progressPhotoWeightLbs\(beforePhoto\?\.check_in_id/);
 assert.match(code,/progressPhotoWeightLbs\(afterPhoto\?\.check_in_id/);
 assert.match(code,/singlePhoto && afterPhoto/);
 assert.match(code,/!emptyState && !singlePhoto && beforePhoto && afterPhoto/);
 assert.deepEqual(ts.transpileModule(code,{fileName:'PhotoProgressCard.tsx',reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.ReactJSX}}).diagnostics,[]);
});
