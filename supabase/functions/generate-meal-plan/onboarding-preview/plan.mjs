// The model supplies a composition, not nutrition or ingredient names.
// IDs and preparation patterns are reviewed together. Unknown records are dropped.
const row=(id,en,es,pattern,tags=[],max=350,requiredAmountBasis)=>({id,en,es,pattern,tags,max,requiredAmountBasis});
export const pantry=[
 row(167762,'Strawberries','Fresas',/strawberr.*raw/),
 row(168483,'Baked sweet potato','Batata asada',/sweet potato.*cook.*bak/),
 row(168874,'Dry quinoa','Quinoa seca',/^quinoa, uncooked$/,[],200,'dry'),
 row(168878,'Cooked white rice','Arroz blanco cocido',/rice.*white.*cooked/),
 row(168910,'Cooked whole-wheat pasta','Pasta integral cocida',/pasta.*whole.wheat.*cooked/,['wheat']),
 row(168917,'Cooked quinoa','Quinoa cocida',/^quinoa, cooked$/,[],350,'cooked'),
 row(169247,'Romaine lettuce','Lechuga romana',/lettuce.*(romaine|cos).*raw/),
 row(169704,'Cooked brown rice','Arroz integral cocido',/rice.*brown.*cooked/),
 row(169967,'Boiled broccoli','Brócoli hervido',/broccoli.*(boil|cooked)/),
 row(170093,'Baked potato with skin','Papa asada con piel',/potato.*baked.*skin/),
 row(170394,'Boiled carrots','Zanahorias hervidas',/carrots.*boiled/),
 row(170567,'Almonds','Almendras',/nuts.*almonds/,['tree nuts'],40),
 row(170894,'Plain nonfat Greek yogurt','Yogur griego natural sin grasa',/yogurt.*greek.*plain.*nonfat/,['dairy','greek-yogurt']),
 row(171320,'Ground cinnamon','Canela molida',/^spices, cinnamon, ground$/,[],8),
 row(171413,'Olive oil','Aceite de oliva',/oil.*olive/,[],30),
 row(171477,'Roasted chicken breast','Pechuga de pollo asada',/^chicken, broilers or fryers, breast, meat only, cooked, roasted$/,['meat','chicken'],260,'cooked'),
 row(171534,'Grilled chicken breast','Pechuga de pollo a la parrilla',/chicken.*breast.*grilled/,['meat','chicken'],260),
 row(171688,'Apple','Manzana',/apples.*raw.*skin/),
 row(171705,'Avocado','Aguacate',/avocado.*raw/,[],150),
 row(171711,'Blueberries','Arándanos',/blueberr.*raw/),
 row(172421,'Cooked lentils','Lentejas cocidas',/lentils.*cooked.*boiled/,['lentils']),
 row(172470,'Smooth unsalted peanut butter','Mantequilla de maní sin sal',/^peanut butter, smooth style, without salt$/,['peanut'],60),
 row(172475,'Firm tofu','Tofu firme',/tofu.*(raw.*firm|firm.*calcium sulfate)/,['soy','tofu'],280),
 row(172187,'Scrambled egg','Huevo revuelto',/egg.*scrambled/,['egg','dairy','eggs'],200),
 row(172689,'Whole-wheat toast','Pan integral tostado',/bread.*whole.wheat.*toast/,['wheat','dairy','soy'],140),
 row(172851,'Cooked lean ground turkey','Pavo molido magro cocido',/turkey.*ground.*(cooked|pan.broiled)/,['meat','turkey'],260),
 row(173424,'Hard-boiled egg','Huevo duro',/egg.*hard.boiled/,['egg','eggs'],200),
 row(173468,'Table salt','Sal de mesa',/^salt, table$/,[],6),
 row(173647,'Drinking water','Agua potable',/^beverages, water, tap, drinking$/,[],500),
 row(173735,'Cooked black beans','Frijoles negros cocidos',/beans.*black.*cooked/,['black-beans']),
 row(173757,'Cooked chickpeas','Garbanzos cocidos',/(chickpeas|garbanzo).*cooked/,['chickpeas']),
 row(173904,'Dry rolled oats','Avena en hojuelas seca',/^cereals, oats, regular and quick, not fortified, dry$/,['oats'],200,'dry'),
 row(173944,'Banana','Banana',/bananas.*raw/),
 row(173950,'Frozen unsweetened blueberries','Arándanos congelados sin azúcar',/^blueberries, frozen, unsweetened(?: \(includes foods for usda.s food distribution program\))?$/,[],350,'frozen'),
 row(174028,'Cooked lean ground beef','Carne molida magra cocida',/beef.*ground.*cooked/,['meat','beef'],260),
 row(168250,'Roasted pork tenderloin','Lomo de cerdo asado',/pork.*tenderloin.*lean only.*cooked.*roasted/,['meat','pork'],250),
 row(171986,'Light tuna in water, drained','Atún claro en agua, escurrido',/tuna.*light.*water.*drained/,['fish','tuna'],200),
 row(175180,'Cooked shrimp','Camarones cocidos',/^crustaceans, shrimp, cooked$/,['shellfish','shrimp'],230),
 row(171956,'Cooked Atlantic cod','Bacalao atlántico cocido',/cod.*atlantic.*cooked.*dry heat/,['fish','cod'],260),
 row(175177,'Cooked tilapia','Tilapia cocida',/tilapia.*cooked.*dry heat/,['fish','tilapia'],260),
 row(172182,'Low-fat cottage cheese','Queso cottage bajo en grasa',/cheese.*cottage.*lowfat.*2%/,['dairy','cottage-cheese'],280),
 row(173177,'Whey protein isolate powder','Proteína aislada de suero en polvo',/^beverages, whey protein powder isolate$/,['dairy','whey-protein'],45),
 row(172467,'Cooked tempeh','Tempeh cocido',/^tempeh, cooked$/,['soy','tempeh'],240),
 row(168411,'Prepared edamame','Edamame preparado',/edamame.*frozen.*prepared/,['soy','edamame'],240),
 row(175168,'Cooked Atlantic salmon','Salmón atlántico cocido',/salmon.*atlantic.*farmed.*cooked/,['fish','salmon'],260),
];
const normalize=s=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
// Regional names refer only to these exact foods, not broad food groups.
const ingredientAliases={172470:['cacahuate','cacahuetes','cacahuates','maní','peanuts'],173944:['guineo','guineos','banano','bananos','bananas'],175180:['camarón','camarones','gamba','gambas','prawn','prawns']};
const knownRestrictions={
 vegetarian:['meat','fish','shellfish'], vegano:['meat','fish','shellfish','egg','dairy'],
 vegan:['meat','fish','shellfish','egg','dairy'], 'gluten free':['wheat','oats'], 'dairy free':['dairy'],
 'nut free':['peanut','tree nuts'], halal:['meat','fish','shellfish'],
};
export function approvedPantry(saved, supplementalConstraints={}){
  if(saved.dislikes_truncated)throw Error('preferences_unavailable');
  const banned=new Set(supplementalConstraints.allergens??[]);
  for(const raw of saved.dietary_restrictions){
    const tags=knownRestrictions[normalize(raw)];if(!tags)throw Error('preferences_unavailable');
    tags.forEach(t=>banned.add(t));
  }
  const aliases={fish:['seafood','pescado','mariscos','fish'],shellfish:['seafood','mariscos','shellfish'],
    dairy:['milk','dairy','lacteos','leche','cheese','queso','butter','mantequilla'],
    'tree nuts':['nuts','tree nuts','almonds','almendras','frutos secos','nueces'],
    wheat:['wheat','flour','gluten','trigo','harina','bread','pan'],
    soy:['soy','soya','soja','edamame','tofu'],egg:['eggs','egg','huevo','huevos'],
    meat:['meat','carne']};
  const words=(s)=>normalize(s).split(' ').filter(Boolean).map(w=>w.length>4&&w.endsWith('s')?w.slice(0,-1):w);
  const avoids=(supplementalConstraints.exclusions??[]).flatMap(words);
  for(const [tag,values] of Object.entries(aliases)){
    if(values.some(v=>words(v).every(w=>avoids.includes(w))))banned.add(tag);
  }
  return pantry.filter(x=>!x.tags.some(t=>banned.has(t)) &&
    ![x.en,x.es,...x.tags,...(ingredientAliases[x.id]??[])].flatMap(words).some(w=>w.length>=3&&avoids.includes(w)));
}
const genericTypes=new Set(['SR Legacy','Foundation','Survey (FNDDS)']);
const kcalKeys=['kcal','protein','carbs','fat'];
// Only exact, reviewed identities can use real zero; never conflate missing energy with zero.
const zeroEnergyIds=new Set([173468,173647]);
function macro(food,id,unit,limit){
  const a=food.foodNutrients.filter(r=>r?.nutrient?.id===id && r.nutrient.unitName?.toLowerCase()===unit);
  if(!a.length||!a.every(r=>Number.isFinite(r.amount)&&r.amount>=0&&r.amount<=limit&&r.amount===a[0].amount))return null;
  return a[0].amount;
}
export function bindUsda(item, food, capture){
  if(food?.fdcId!==item.id||!genericTypes.has(food.dataType)||food.brandOwner||food.brandName||
      !item.pattern.test(String(food.description).toLowerCase())||!Array.isArray(food.foodNutrients))return null;
  const m=(id,u='g',limit=100)=>macro(food,id,u,limit);
  const per100={kcal:m(1008,'kcal',900)??m(2048,'kcal',900)??m(2047,'kcal',900),
    protein:m(1003),carbs:m(1005),fat:m(1004),fiber:m(1079)};
  if(kcalKeys.some(k=>per100[k]===null)||per100.protein+per100.carbs+per100.fat>101)return null;
  if(per100.kcal===0){
    if(!zeroEnergyIds.has(item.id)||kcalKeys.some(k=>per100[k]!==0)||m(1093,'mg',100000)===null)return null;
  }else if(zeroEnergyIds.has(item.id))return null;
  const snapshot={nutriments:{'energy-kcal_100g':per100.kcal,'proteins_100g':per100.protein,
    'carbohydrates_100g':per100.carbs,'fat_100g':per100.fat}};
  if(per100.fiber!==null)snapshot.nutriments.fiber_100g=per100.fiber;
  const micro={calcium_mg:'calcium',iron_mg:'iron',magnesium_mg:'magnesium',phosphorus_mg:'phosphorus',
    potassium_mg:'potassium',sodium_mg:'sodium',zinc_mg:'zinc',selenium_mcg:'selenium',copper_mg:'copper',manganese_mg:'manganese',
    folate_mcg:'folate',vitamin_c_mg:'vitamin-c',vitamin_d_mcg:'vitamin-d',vitamin_e_mg:'vitamin-e',
    vitamin_k_mcg:'vitamin-k',vitamin_b1_mg:'vitamin-b1',vitamin_b2_mg:'vitamin-b2',niacin_mg:'niacin',
    vitamin_b6_mg:'vitamin-b6',vitamin_b12_mcg:'vitamin-b12'};
  for(const [key,v] of Object.entries(capture?.canonical_candidates??{})){
    if(micro[key]&&v.basis==='per_100g'&&Number.isFinite(v.amount)&&v.unit===(key.endsWith('_mcg')?'mcg':'mg')){
      snapshot.nutriments[micro[key]+'_100g']=v.amount/(v.unit==='mcg'?1e6:1e3);
    }
  }
  for(const [id,key,unit] of [[2000,'sugars','g'],[1258,'saturated-fat','g'],[1257,'trans-fat','g'],[1253,'cholesterol','mg']]){
    const n=m(id,unit,unit==='g'?100:2000);
    if(n!==null)snapshot.nutriments[key+'_100g']=n/(unit==='g'?1:1000);
  }
  if(zeroEnergyIds.has(item.id))snapshot.nutriments.sodium_100g=m(1093,'mg',100000)/1000;
  return {...item,per100,snapshot};
}
const slots=['breakfast','lunch','dinner','snack'];
const total=items=>Object.fromEntries(kcalKeys.map(k=>[k,items.reduce((s,x)=>s+x[k],0)]));
const round=(n)=>Math.round(n*100)/100;
const styles={bowl:['Bowl','Bowl'],plate:['Plate','Plato'],salad:['Salad','Ensalada'],prep:['Meal prep','Meal prep']};
export function createWeek(raw, foods, goal, es=false){
 const byId=new Map(foods.map(f=>[f.id,f]));
 if(!Array.isArray(raw?.days)||raw.days.length!==7)throw Error('incomplete_week');
 const target=[goal.daily_calories,goal.protein_g,goal.carbs_g,goal.fats_g];
 const tol=[Math.max(90,target[0]*.075),Math.max(12,target[1]*.12),Math.max(18,target[2]*.12),Math.max(9,target[3]*.14)];
 const weeks=raw.days.map((day,index)=>{
   if(!Array.isArray(day)||day.length!==4||day.some(m=>!Array.isArray(m?.items)||m.items.length<2||m.items.length>5))throw Error('incomplete_day');
   const menu=day.map((m,slot)=>{
     if(!Object.hasOwn(styles,m.style))throw Error('invalid_recipe');
     const seen=new Set();
     return {slot:slots[slot],style:m.style,
       rows:m.items.map(pair=>{
         if(!Array.isArray(pair)||pair.length!==2)throw Error('invalid_item');
         const [id,grams]=pair,f=byId.get(id);
         if(!f||seen.has(id)||!Number.isInteger(grams)||grams<3||grams>f.max)throw Error('invalid_item');
         seen.add(id);return {f,grams,min:Math.max(3,Math.ceil(grams*.55)),max:Math.min(f.max,Math.ceil(grams*1.65))};
       })};
   });
   const flat=menu.flatMap(m=>m.rows);const vector=flat.map(({f})=>kcalKeys.map(k=>f.per100[k]/100));
   // Moderate portion changes, keep dish identities. Minimize normalized differences across 4 goals.
   const mass=flat.map(x=>x.grams);
   const current=kcalKeys.map((_,k)=>flat.reduce((sum,x,i)=>sum+x.grams*vector[i][k],0));
   for(let pass=0;pass<40;pass++)for(const [i,x] of flat.entries()){
     const v=vector[i]; const regularizer=.12/(x.grams*x.grams);
     const gradient=v.reduce((s,c,k)=>s+c*(current[k]-target[k])/(tol[k]**2),regularizer*(mass[i]-x.grams));
     const curvature=v.reduce((s,c,k)=>s+c*c/(tol[k]**2),regularizer);
     const next=Math.round(Math.min(x.max,Math.max(x.min,mass[i]-gradient/curvature)));
     for(let k=0;k<4;k++)current[k]+=(next-mass[i])*v[k];
     mass[i]=next;
   }
   if(current.some((n,k)=>Math.abs(n-target[k])>tol[k]))throw Error('targets_not_matched');
   let offset=0;
   const meals=menu.map(m=>{
     const ingredients=m.rows.map(({f})=>{
       const grams=mass[offset++], label=es?f.es:f.en;
       return {fdcId:f.id,label,grams,...Object.fromEntries(kcalKeys.map(k=>[k,round(f.per100[k]*grams/100)])),
         fiber:f.per100.fiber===null?null:round(f.per100.fiber*grams/100),nutrition_snapshot:f.snapshot};
     });
     const totals=total(ingredients), grams=ingredients.reduce((s,x)=>s+x.grams,0);
     if(totals.kcal<(m.slot==='snack'?60:180)||grams>850)throw Error('implausible_meal');
     const main=ingredients.slice(0,2).map(x=>x.label);
     const title=es ? styles[m.style][1]+' de '+main.join(' y ') : main.join(' & ')+' '+styles[m.style][0].toLowerCase();
     const steps=es?[
       'Pesa las porciones indicadas. Los ingredientes cocidos se pesan después de cocinarlos.',
       'Sirve los ingredientes juntos. No se incluyen salsas ni otros extras.',
     ]:[
       'Weigh the quantities shown. Measure cooked ingredients after cooking.',
       'Serve the ingredients together. Sauces and other extras are not included.',
     ];
     return {slot:m.slot,title,steps,ingredients,totals};
   });
   return {day:index+1,meals,totals:total(meals.map(m=>m.totals))};
 });
 if(new Set(weeks.map(d=>JSON.stringify(d.meals.map(m=>m.ingredients.map(i=>i.fdcId).sort())))).size<3)throw Error('not_varied');
 return weeks;
}
export function publicPreview(row, unlocked){
 const days=row.plan, m=days[0].meals[0];
 return {id:row.preview_id,meal:{title:m.title,totals:m.totals,grams:m.ingredients.reduce((s,x)=>s+x.grams,0),
   ingredients:m.ingredients.map(({label,grams})=>({label,grams})),steps:m.steps},
   photo:row.photo??null,unlocked,...(unlocked?{days,created:row.started_at,goal:row.goal_snapshot}:{}), lockedCount:days[0].meals.length-1};
}
