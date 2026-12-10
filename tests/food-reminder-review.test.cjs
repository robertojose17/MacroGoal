const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {stripTypeScriptTypes} = require('node:module');
const {test} = require('node:test');
const read=(path)=>fs.readFileSync(path,'utf8');
function load(source, input={}) {
  const ctx={Date,Intl,Number, ...input};
  vm.createContext(ctx);
  vm.runInContext(stripTypeScriptTypes(source.replace(/^import .*;$/gm,'').replace(/^export /gm,'')),ctx);
  return ctx;
}
const {toLocalDateString}=load(read('utils/dateUtils.ts'));
const {parseFoodReminderDelivery,priorLocalDate,foodReminderClock,foodReminderMinute,foodReminderPortion,eligibleFoodReminderRows,foodReminderSessions}=load(read('utils/foodReminderReview.ts'),{toLocalDateString});
test('only a valid owner-and-date scoped reminder payload advances',()=>{
  const p={route:'food-reminder',localDate:'2026-12-10',recipientOwner:'91afbd8a-1394-40f4-a0d2-fed7abedd95c'};
  assert.equal(parseFoodReminderDelivery(p).localDate,p.localDate);
  assert.equal(parseFoodReminderDelivery({...p,recipientOwner:'another account'}),null);
  assert.equal(parseFoodReminderDelivery({...p,localDate:'tomorrow'}),null);
  assert.equal(parseFoodReminderDelivery({...p,route:'dashboard'}),null);
});
test('day math is local, including New Year and EST midnight',()=>{
  assert.equal(priorLocalDate(new Date(2027,0,1,0,1)),'2026-12-31');
  assert.equal(foodReminderClock('2026-12-10T04:10:00Z','America/New_York'),'23:10');
  assert.equal(foodReminderClock('2026-12-10T05:10:00Z','America/New_York'),'00:10');
  assert.equal(foodReminderClock(null,'America/New_York'),'');
});
test('review requires a real time and sensible amount; Spanish decimal accepted',()=>{
  assert.equal(foodReminderMinute('9:15'),555); assert.equal(foodReminderMinute('19:00'),1140);
  assert.equal(foodReminderMinute('24:00'),null); assert.equal(foodReminderMinute('19:60'),null);
  assert.equal(foodReminderPortion('0,5',1),0.5); assert.equal(foodReminderPortion('0',1),null);
  assert.equal(foodReminderPortion('999',1),null); assert.equal(foodReminderPortion('',1),null);
});
test('only eligible eaten rows are grouped using logged time, not created time',()=>{
  const row=(id,time,scheduled=false,quantity=1)=>({id,logged_at:time,is_scheduled:scheduled,quantity});
  const data=[
    row('planned','2026-12-09T14:30:00Z',true),
    row('bread','2026-12-09T14:10:00Z'),
    row('coffee','2026-12-09T14:28:00Z'),
    row('lunch','2026-12-09T17:00:00Z'),
    row('unknown',null),
    row('invalid-quantity','2026-12-09T13:00:00Z',false,0),
  ];
  const simplified=foodReminderSessions(eligibleFoodReminderRows(data)).map(g=>g.rows.map(r=>r.id));
  assert.equal(JSON.stringify(simplified),JSON.stringify([['bread','coffee'],['lunch'],['unknown']]));
});
test('release wiring keeps old routes and checks current owner, day, and consent before copying',()=>{
  const root=read('app/_layout.tsx');
  assert.match(root, /pendingFoodReminder\.localDate !== toLocalDateString/);
  assert.match(root, /activeOwner\.current !== pendingFoodReminder\.recipientOwner/);
  assert.match(root, /pathRef\.current === '\/'/);
  assert.match(root, /addEventListener\("foregroundWillDisplay"/);
  assert.match(root, /data\.screen === "dashboard" \|\| data\.screen === "missions"/);
  const ui=read('app/food-reminder-review.tsx');
  assert.match(ui,/!prefs\.data\?\.enabled/);
  assert.match(ui,/setDrafts\(\{\}\)/);
  assert.match(ui,/byDate\(dest\)\.some/);
  assert.match(ui,/result\.data!==items\.length/);
  const sql=read('supabase/migrations/20261210005500_confirm_food_reminder_copy.sql');
  assert.match(sql,/security invoker/);
  assert.match(sql,/m\.user_id=v_owner and m\.date=p_target_date-1 and not i\.is_scheduled/);
  assert.match(sql,/p\.user_id=v_owner and p\.enabled/);
  assert.match(sql,/pg_advisory_xact_lock/);
  assert.match(sql,/r\.fiber\*v_ratio/);
  assert.match(sql,/r\.serving_unit,false,snap,v_timestamp/);
});

test('Food Reminder Settings is connected on web, iOS, and Android',()=>{
  for(const file of ['app/settings.tsx','app/settings.ios.tsx','app/settings.android.tsx']){
    const source=read(file);
    assert.match(source,/import \{ FoodReminderSettings \}/);
    assert.match(source,/<FoodReminderSettings key=\{editor\.snapshot\.profile\.id\}/);
  }
});
