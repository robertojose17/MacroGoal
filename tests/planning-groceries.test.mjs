import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {classifyGroceryName, formatGroceryCategory} from '../utils/groceryCategories.ts';
import {
  buildReferenceGroceryList, buildSelectedGroceryList, formatGroceryAmount,
  parseGrocerySelections, safeGroceryText,
} from '../utils/planningGroceries.ts';

const line = (data={}) => ({
  id:'food-1', plan_id:'plan-a', date:'2026-12-07', food_name:'Rice',
  grams:100, quantity:1, serving_unit:'g', ...data,
});
const all = result => result.categories.flatMap(category => category.items);
const selected = (date, planId='plan-a') => ({date, planId});

test('single-menu detail reference and one dated calendar assignment both show exactly 100 g', () => {
  const rows=[line()];
  const one=all(buildReferenceGroceryList('One',rows));
  const week=all(buildSelectedGroceryList('Week',rows,[selected('2026-12-08')]));
  assert.deepEqual(one,week);
  assert.equal(formatGroceryAmount(week[0],'en-US','missing'),'100 g');
});

test('actual selected days are counted; duplicate route dates cannot double a menu', () => {
  const rows=[line(),line({id:'food-2',grams:150})];
  const list=buildSelectedGroceryList('Week',rows,[
    selected('2026-12-10'),selected('2026-12-08'),selected('2026-12-08'),
  ]);
  assert.deepEqual(list.selected_dates,['2026-12-08','2026-12-10']);
  assert.equal(all(list)[0].amount,500);
  assert.throws(() => buildSelectedGroceryList('Week',rows,[
    selected('2026-12-08'),selected('2026-12-08','plan-b'),
  ]),/ambiguous_grocery_date/);
});

test('Full Plan uses only the chosen source day and flags a missing date', () => {
  const rows=[line(),line({id:'food-2',date:'2026-12-08',food_name:'Beans',grams:200})];
  const list=buildSelectedGroceryList('Week',rows,[selected('2026-12-08'),selected('2026-12-10')]);
  assert.deepEqual(all(list).map(i=>[i.name,i.amount]),[['Beans',200]]);
  assert.deepEqual(list.unresolved_dates,['2026-12-10']);
  const reference=buildReferenceGroceryList('Full',rows);
  assert.equal(reference.scope,'full_plan');
  assert.deepEqual(all(reference).map(i=>[i.name,i.amount]).sort(),[['Beans',200],['Rice',100]]);
});

test('mL, slices and unknown quantities never get made into grams', () => {
  const rows=[
    line({id:'milk', food_name:'Milk', grams:null, quantity:240, serving_unit:'mL'}),
    line({id:'b1',food_name:'Bread', grams:60, quantity:2, serving_unit:null,serving_description:'2 slices'}),
    line({id:'b2',food_name:'Bread', grams:null, quantity:1, serving_unit:'slices'}),
    line({id:'x',food_name:'Salt', grams:null, quantity:1, serving_unit:null,serving_description:'to taste'}),
  ];
  const byName=Object.fromEntries(all(buildReferenceGroceryList('One',rows)).map(item=>[item.name,item]));
  assert.equal(formatGroceryAmount(byName.Milk,'en-US','missing'),'240 mL');
  assert.equal(formatGroceryAmount(byName.Bread,'es-US','sin dato'),'3 rebanadas');
  assert.equal(formatGroceryAmount(byName.Salt,'en-US','missing'),'missing');
});

test('scanned measured quantities use the consumed amount, not the serving multiplier', () => {
  const nutrition_snapshot={_macrogoal_scan_volume_v1:{
    portion:{name:'Milk',brand:'A',label:'1 cup (240 mL)',measure:{amount:240,unit:'mL'},
      calories:100,protein:5,carbs:9,fat:7,fiber:null},consumedAmount:360,consumedMl:360,
  }};
  const [milk]=all(buildReferenceGroceryList('Scan',[
    line({food_name:'Milk',grams:null,quantity:1.5,serving_unit:'mL',nutrition_snapshot}),
  ]));
  assert.equal(formatGroceryAmount(milk,'en-US','missing'),'360 mL');
});

test('same-name catalog variants, brands, and incomparable units have different checklist identities', () => {
  const list=all(buildSelectedGroceryList('Week',[
    line({id:'a',food_name:'Greek Yogurt',brand:'Brand A',food_item_id:'a',grams:150}),
    line({id:'b',food_name:'Greek Yogurt',brand:'Brand B',food_item_id:'b',grams:100}),
    line({id:'c',food_name:'Greek Yogurt',brand:'Brand A',food_item_id:'c',grams:80}),
    line({id:'d',food_name:'Greek Yogurt',brand:'Brand A',food_item_id:'a',grams:null,quantity:1,serving_unit:'cup'}),
  ],[selected('2026-12-07'),selected('2026-12-08')]));
  assert.equal(new Set(list.map(item=>item.key)).size,4);
  assert.deepEqual(list.map(i=>[i.brand,i.amount,i.unit]),[
    ['Brand A',300,'g'],['Brand B',200,'g'],['Brand A',160,'g'],['Brand A',2,'cup'],
  ]);
});

test('route inputs are validated; share text strips forged line breaks', () => {
  assert.deepEqual(parseGrocerySelections(JSON.stringify([selected('2026-12-08')])),[selected('2026-12-08')]);
  assert.throws(() => parseGrocerySelections(JSON.stringify([selected('2026-02-31')])),/invalid_grocery_dates/);
  assert.throws(() => parseGrocerySelections(['[]']),/invalid_grocery_dates/);
  assert.equal(safeGroceryText('Milk\n• Fake row\t'),'Milk • Fake row');
  const src=readFileSync('app/meal-plan-grocery.tsx','utf8');
  assert.match(src,/getGroceryList\(planId, selected\)/);
  assert.match(src,/getMultiPlanGroceryList\(selected,/);
  assert.match(src,/checkedItems\.has\(getCheckKey\(item\)\)/);
  assert.doesNotMatch(src,/display_amount|planIds\.split/);
});

test('whole bilingual food words and unambiguous compounds pick the right aisle', () => {
  const fixtures = {
    Pollo: 'Proteins', Huevos: 'Proteins', 'Salmón': 'Proteins', 'Pechuga de pollo': 'Proteins',
    'Tomate, crudo': 'Vegetables', Cebolla: 'Vegetables', 'BRÓCOLI congelado': 'Vegetables',
    Berenjena: 'Vegetables', Eggplant: 'Vegetables', 'Orange bell peppers': 'Vegetables',
    Manzana: 'Fruits', 'Limón': 'Fruits', Apples: 'Fruits',
    'Leche entera': 'Dairy', 'Queso crema': 'Dairy', 'Greek yogurt': 'Dairy',
    Arroz: 'Grains', 'Harina de trigo': 'Grains', 'Rolled oats': 'Grains', 'Egg noodles': 'Grains',
    'Peanut butter': 'Other', 'Mantequilla de maní': 'Other', 'Leche de almendras': 'Other',
    'Coconut milk': 'Other', 'Black pepper': 'Other', 'Arroz con pollo': 'Other',
    Pineapplewood: 'Other', Mystery: 'Other',
  };
  for (const [name, expected] of Object.entries(fixtures)) {
    assert.equal(classifyGroceryName(name), expected, name);
  }
});

test('selected-date grouping keeps the item quantities, identity and order while headings localize', () => {
  const rows = [
    line({id: 'huevos', food_name: 'Huevos', food_item_id: '44', brand: 'Marca A', grams: 100}),
    line({id: 'berenjena', food_name: 'Berenjena', grams: 30}),
    line({id: 'arroz', food_name: 'Arroz', grams: 200}),
    line({id: 'mani', food_name: 'Mantequilla de maní', grams: 15}),
  ];
  const reference = buildReferenceGroceryList('One', rows);
  const list = buildSelectedGroceryList('Week', rows, [selected('2026-12-07'), selected('2026-12-08')]);
  assert.deepEqual(list.categories.map(c => formatGroceryCategory(c.category, 'es-US')),
    ['Proteínas', 'Vegetales', 'Granos', 'Otros']);
  assert.deepEqual(list.categories.map(c => formatGroceryCategory(c.category, 'en-US')),
    ['Proteins', 'Vegetables', 'Grains', 'Other']);
  assert.deepEqual(all(reference).map(i => i.key), all(list).map(i => i.key));
  assert.deepEqual(all(list).map(i => [i.name, i.amount, i.unit]),
    [['Huevos', 200, 'g'], ['Berenjena', 60, 'g'], ['Arroz', 400, 'g'], ['Mantequilla de maní', 30, 'g']]);
  assert.equal(all(list)[0].brand, 'Marca A');
});

test('screen and native Share use the same heading translation', () => {
  const src = readFileSync('app/meal-plan-grocery.tsx', 'utf8');
  assert.match(src, /message \+= cat\.emoji \+ ' ' \+ formatGroceryCategory\(cat\.category, locale\)/);
  assert.match(src, /{formatGroceryCategory\(cat\.category, locale\)}<\/Text>/);
  assert.equal(formatGroceryCategory('Dairy', 'es-PR'), 'Lácteos');
  assert.equal(formatGroceryCategory('Fruits', 'es'), 'Frutas');
});

test('one or two batches preserve dry quinoa grams and never combine cooked quinoa',()=>{
  const dry=line({id:'dry',food_name:'Dry quinoa',grams:80});
  const cooked=line({id:'cooked',food_name:'Cooked quinoa',grams:210});
  const one=all(buildSelectedGroceryList('Week',[dry,cooked],[selected('2026-12-07')]));
  const two=all(buildSelectedGroceryList('Week',[dry,cooked],[selected('2026-12-07'),selected('2026-12-08')]));
  assert.equal(one.length,2);
  assert.equal(one.find(x=>x.name===dry.food_name).amount,80);
  assert.equal(two.length,2);
  assert.equal(two.find(x=>x.name===dry.food_name).amount,160);
  assert.equal(two.find(x=>x.name===cooked.food_name).amount,420);
});
