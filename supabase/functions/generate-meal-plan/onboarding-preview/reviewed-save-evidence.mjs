const pos=n=>typeof n==='number'&&Number.isFinite(n)&&n>0;
const nonnegative=n=>n===0||pos(n);
const str=(s,max)=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=max&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(s);
const slots=['breakfast','lunch','dinner','snack'];
const basisUnits=new Set(['g','mL','piece','slice','clove','packet','can']);
const nutrientUnit=new Set(['g','mg','µg','kcal','IU']);
const panelKey=x=>JSON.stringify([x.kind,x.ref,x.revision]);
const validNutrient=(x)=>x&&nutrientUnit.has(x.unit)&&(
 x.status==='unknown'?x.value===null:
 x.status==='below_loq'?x.value===null&&pos(x.upper):
 ['quantified','label_rounded'].includes(x.status)&&nonnegative(x.value));
const uid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const sku=/^(catalog:[a-z0-9-]{1,96}|gtin:[0-9]{8,14})$/;

export function createSaveEvidence(panels){
 const by=new Map(panels.map(r=>[panelKey(r),structuredClone(r)]));
 return function attest(recipe,scaled,multiplier,nutrition) {
  const evidence=recipe.saveEvidence;
  if(!evidence)return null;
  if(!str(evidence.displayName,200)||!str(evidence.releaseReview,100)||
    !(evidence.measuredServingG===null||pos(evidence.measuredServingG))||
    (evidence.measuredServingG!==null&&!str(evidence.finishedWeightEvidence,400))||
    !Array.isArray(evidence.retail)||evidence.retail.length!==scaled.length)throw Error('incomplete_recipe_save_evidence');
  const grocery=evidence.retail.map((item,i)=>{
   const ingredient=scaled[i];
   if(item?.ingredientIndex!==i||item.ingredientRef!==ingredient.ref||item.ingredientKind!==ingredient.kind||
      item.ingredientRevision!==ingredient.revision||!sku.test(item.productKey)||!str(item.name,160)||
      !(item.brand===null||str(item.brand,160))||!basisUnits.has(item.unit)||
      !(item.amount===null||pos(item.amount))||!str(item.amountEvidence,400)||
      (ingredient.kind==='label'&&(item.productKey!=='gtin:'+ingredient.ref||!item.brand)))
    throw Error('inconsistent_grocery_evidence');
   // Retail amount is supplied in independently reviewed base units; it is not inferred from nutrient grams.
   return {productKey:item.productKey,name:item.name,brand:item.brand,amount:item.amount,unit:item.unit};
  });
  const pp=scaled.map(x=>by.get(panelKey(x)));
  if(pp.some(p=>!p?.extended||typeof p.extended!=='object'||Array.isArray(p.extended)))throw Error('missing_extended_panels');
  const keys=[...new Set(pp.flatMap(p=>Object.keys(p.extended)))].sort();
  const extended={fiber:{value:nutrition.fiber,unit:'g',status:nutrition.fiber===null?'unknown':'quantified'}};
  for(const id of keys){
   if(!/^[a-z0-9-]{1,48}$/.test(id)||id==='fiber')throw Error('invalid_extended_key');
   let known=0,knownRows=0,unknown=0,rounded=false,loq=0,unit;
   for(let i=0;i<pp.length;i++){
    const nutrient=pp[i].extended[id];
    if(nutrient===undefined){unknown++;continue;}
    if(!validNutrient(nutrient)||unit&&unit!==nutrient.unit)throw Error('invalid_extended_nutrient');
    unit=nutrient.unit;
    const factor=scaled[i].grams/pp[i].panel_g;
    if(nutrient.status==='unknown'){unknown++;continue;}
    if(nutrient.status==='below_loq'){loq+=nutrient.upper*factor;continue;}
    known+=nutrient.value*factor;knownRows++;rounded||=nutrient.status==='label_rounded';
   }
   if(!nonnegative(known)||!nonnegative(loq))throw Error('invalid_extended_total');
   extended[id]=unknown||loq?{value:null,unit,status:unknown?(knownRows||loq?'partial':'unknown'):(knownRows?'bounded':'below_loq'),
     ...(knownRows?{known,rounded}:{}),...(loq?{belowLoqUpperExclusive:loq,...(!rounded?{upperExclusive:known+loq,upperCoversKnownSubset:!!unknown}:{})}:{}),
   }:{value:known,unit,status:rounded?'label_rounded':'quantified'};
  }
  return {displayName:evidence.displayName,measuredServingG:evidence.measuredServingG===null?null:evidence.measuredServingG*multiplier,
    grocery:{schema:1,basis:'base_serving',items:grocery},extendedNutrition:extended};
 };
}
export function hasSaveSnapshot(plan){
 const m=plan?.meals;
 return plan?.saveSnapshotSchema===2&&Array.isArray(m)&&m.length===4&&
   slots.every(slot=>m.some(x=>x?.slot===slot))&&new Set(m.map(x=>x.recipeId)).size===4&&
   m.every(x=>uid.test(x.recipeId)&&str(x.displayName,200)&&str(x.recipeRevision,100)&&typeof x.imageUrl==='string'&&x.imageUrl.startsWith('https://')&&
     pos(x.multiplier)&&x.multiplier>=.5&&x.multiplier<=2&&Number.isInteger(x.multiplier*4)&&
     (x.measuredServingG===null||pos(x.measuredServingG))&&Array.isArray(x.ingredients)&&x.ingredients.length>0&&
     x.grocery?.schema===1&&x.grocery.basis==='base_serving'&&x.grocery.items?.length===x.ingredients.length&&
     x.extendedNutrition?.fiber?.unit==='g'&&x.extendedNutrition.fiber.value===x.nutrition?.fiber&&
     ['protein','carbs','fat'].every(k=>nonnegative(x.nutrition?.[k]))&&pos(x.nutrition?.calories));
}

