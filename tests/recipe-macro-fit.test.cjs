const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { calculateRecipeFit, formatRecipeFit, sumRecipeFitConsumed } = require('../utils/recipeMacroFit.ts');

const meal = (...meal_items) => [{ meal_items }];
const dinner = { is_scheduled:true, calories:800, protein:50 };
const breakfast = { is_scheduled:false, calories:500, protein:40 };
const target = { calories:1800, protein:130 };
const recipe = { calories:400, protein:22 };

test('only eaten items determine the available amounts; marking eaten changes both gaps', () => {
  const before = sumRecipeFitConsumed(meal(breakfast,dinner));
  const after = sumRecipeFitConsumed(meal(breakfast,{...dinner,is_scheduled:false}));
  assert.deepEqual(before,{calories:500,protein:40});
  assert.deepEqual(after,{calories:1300,protein:90});
  for (const [totals,want] of [[before,{servings:3,caloriesGap:100,proteinGap:24}], [after,{servings:1,caloriesGap:100,proteinGap:18}]]) {
    assert.deepEqual(calculateRecipeFit(target,totals,recipe),want);
  }
});

test('legacy consumed and explicit zero count, unknown or malformed foods do not become zero', () => {
  const source = { calories:120, protein:20, serving_size:60, serving_unit:'g', macros_per:'serving' };
  assert.deepEqual(sumRecipeFitConsumed(meal(
    { is_scheduled:null, calories:null, protein:null, grams:90, food_items:source },
    { is_scheduled:false, calories:0, protein:0 },
    { is_scheduled:true },
  )),{calories:180,protein:30});
  assert.deepEqual(sumRecipeFitConsumed([]),{calories:0,protein:0});
  for (const row of [
    { calories:0, protein:0 },
    { is_scheduled:false, calories:null, protein:0 },
    { is_scheduled:false, calories:130, protein:null },
    { is_scheduled:false, calories:null, grams:90, food_items:{...source,macros_per:null} },
    { is_scheduled:false, calories:null, grams:90, food_items:{...source,serving_unit:'mL'} },
  ]) assert.equal(sumRecipeFitConsumed(meal(row)),null);
  assert.equal(sumRecipeFitConsumed(null),null);
});

test('recommendation exposes signed real gaps, and never raises portions when calories are exhausted', () => {
  const actual = calculateRecipeFit(target,{calories:1300,protein:70},{calories:420,protein:45});
  assert.deepEqual(actual,{servings:1,caloriesGap:80,proteinGap:15});
  const overshot = calculateRecipeFit(target,{calories:1280,protein:120},{calories:420,protein:45});
  assert.deepEqual(overshot,{servings:1,caloriesGap:100,proteinGap:-35});
  assert.match(formatRecipeFit(overshot,'en-US'),/100 kcal remaining.*Protein: 35 g over target/s);
  assert.match(formatRecipeFit(overshot,'es-US'),/100 kcal restantes.*Proteína: 35 g sobre la meta/s);
  assert.deepEqual(calculateRecipeFit(target,{calories:1900,protein:126},recipe),{servings:null,caloriesGap:-100,proteinGap:4});
  assert.equal(calculateRecipeFit({calories:0,protein:0},{calories:0,protein:0},recipe),null);
  assert.equal(calculateRecipeFit(target,{calories:0,protein:0},{...recipe,protein:null}),null);
});

// Replay the shipped handler against signed-in/local-day test doubles, without data writes.
const src = readFileSync('app/recipe-finder-detail.tsx','utf8');
const start = src.indexOf('  const handleMacroFit = useCallback(');
const end = src.indexOf('  // ─── Log to food diary',start);
const code = src.slice(start,end).replace('const request: { owner: string | null }', 'const request');
const makeHandler = new Function('deps', `
  const { useCallback, recipe, params, fitRequest, fitResultOwner, es, isCoachReview, isPlanPreview,
    supabase, readActiveGoal, toLocalDateString, sumRecipeFitConsumed, calculateRecipeFit, formatRecipeFit,
    getAppLocale, showToast, setFitLoading, setMacroFitNote, setServings } = deps;
  ${code}
  return handleMacroFit;
`);
function fixture(opts={}) {
  const today = '2026-12-08';
  const seen = { filters:[], notes:[], recommendations:[], errors:[], queries:0 };
  const user = (id) => ({ error:null,data:{user:{id}} });
  let authCalls = 0, dateCalls = 0;
  const deps = {
    useCallback:f=>f, recipe:{}, params:{recipe:JSON.stringify({calories_per_serving:400,protein_per_serving:22})},
    fitRequest:{current:null},fitResultOwner:{current:null},es:false,isCoachReview:false,isPlanPreview:false,
    supabase:{
      auth:{ getUser:async()=> user(authCalls++ > 0 && opts.changeOwner ? 'other' : 'owner') },
      from(table) {
        assert.equal(table,'meals'); seen.queries++;
        return { select(fields) {
          assert.match(fields,/is_scheduled/);
          const query = { eq(field,value) {
            seen.filters.push([field,value]);
            return field === 'date' ? Promise.resolve(opts.diaryError ? {error:Error('unavailable')} : {
              data:meal(breakfast,{...dinner,is_scheduled:!opts.ate}),error:null,
            }) : query;
          }};
          return query;
        }};
      },
    },
    readActiveGoal:async(owner)=> {
      assert.equal(owner,'owner');
      if (opts.goalError) throw Error('goal unavailable');
      return {daily_calories:1800,protein_g:130};
    },
    toLocalDateString:()=> dateCalls++ > 0 && opts.changeDay ? '2026-12-09' : today,
    sumRecipeFitConsumed,calculateRecipeFit,formatRecipeFit,getAppLocale:()=> 'en-US',
    showToast:text=> seen.errors.push(text),
    setFitLoading:()=> {},setMacroFitNote:note=> { if(note) seen.notes.push(note); },
    setServings:value=> seen.recommendations.push(value),
  };
  return { seen, deps, run:makeHandler(deps) };
}
test('the real button handler refreshes own local-day meals on every act and observes the checkmark', async() => {
  const options={};
  const f=fixture(options);
  await f.run(); options.ate=true; await f.run();
  assert.deepEqual(f.seen.recommendations,[3,1]);
  assert.deepEqual(f.seen.filters,[['user_id','owner'],['date','2026-12-08'],['user_id','owner'],['date','2026-12-08']]);
  assert.equal(f.seen.errors.length,0);
  assert.match(f.seen.notes[0],/24 g remaining/);
  assert.match(f.seen.notes[1],/18 g remaining/);
});
test('switching owner/day or missing either verified source never adjusts the portion', async() => {
  for (const opts of [{changeOwner:true},{changeDay:true},{diaryError:true},{goalError:true}]) {
    const f=fixture(opts);
    await f.run();
    assert.deepEqual(f.seen.recommendations,[]);
    assert.deepEqual(f.seen.notes,[]);
    assert.equal(f.seen.errors.length,1);
  }
});
test('Coach and Plans preview modes never call the standard macro fit database query', async() => {
  for (const mode of ['isCoachReview','isPlanPreview']) {
    const f=fixture();f.deps[mode]=true;
    await makeHandler(f.deps)();
    assert.equal(f.seen.queries,0);
  }
});
