const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const dictionaries = { en: require('../locales/en.json').foodReminder, es: require('../locales/es.json').foodReminder };

function loadModule(path, dependencies) {
  const source = readFileSync(path, 'utf8');
  const emitted = ts.transpileModule(source, { compilerOptions: {
    jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
  }, reportDiagnostics: true });
  assert.deepEqual(emitted.diagnostics, []);
  const out = {};
  new Function('require', 'exports', emitted.outputText)((name) => {
    if (Object.hasOwn(dependencies, name)) return dependencies[name];
    throw new Error('Unexpected import: ' + name);
  }, out);
  return out;
}

function harness({ platform = 'web', language = 'en', denied = false } = {}) {
  const operations = [], rows = new Map(), states = [];
  let position = 0, onRead, onSave;
  let requestCount = 0, settingsCount = 0;
  const supabase = {
    from(table) {
      return {
        select(fields) { return { eq(key, owner) { return { async maybeSingle() {
          operations.push({ type: 'read', table, fields, key, owner });
          return onRead ? onRead(owner) : { data: rows.get(owner) ?? null };
        } }; } }; },
        upsert(row, options) { return { select(fields) { return { async single() {
          operations.push({ type: 'save', table, row, options, fields });
          if (onSave) return onSave(row);
          rows.set(row.user_id, row);
          return { data: row };
        } }; } }; },
      };
    },
  };
  const prefs = loadModule('utils/foodReminderPreferences.ts', { '@/lib/supabase/client': { supabase } });
  const React = {
    Fragment: 'Fragment',
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState(initial) {
      const i = position++;
      if (i === states.length) states.push(initial);
      return [states[i], (value) => { states[i] = typeof value === 'function' ? value(states[i]) : value; }];
    },
    useRef(initial) { const i = position++; if (i === states.length) states.push({ current: initial }); return states[i]; },
    useCallback: (callback) => callback,
    useEffect() {},
    useLayoutEffect() {},
  };
  const Native = Object.fromEntries(['View', 'Text', 'Pressable', 'Modal', 'ScrollView', 'ActivityIndicator', 'Switch', 'TextInput'].map(n => [n, n]));
  Object.assign(Native, {
    Platform: { OS: platform }, StyleSheet: { create: value => value, absoluteFill: {} },
    Linking: { openSettings: async () => { settingsCount++; } },
  });
  const { FoodReminderSettings } = loadModule('components/FoodReminderSettings.tsx', {
    react: React, 'react-native': Native, '@react-native-community/datetimepicker': 'DateTimePicker',
    'react-i18next': { useTranslation: () => ({ i18n: { language }, t: key => dictionaries[language][key.split('.')[1]] }) },
    '@/components/IconSymbol': { IconSymbol: 'IconSymbol' }, '@/styles/commonStyles': { colors: {} },
    '@/contexts/NotificationContext': { useNotifications: () => ({
      hasPermission: false, permissionDenied: denied, loading: false, isWeb: platform === 'web',
      requestPermission: async () => { requestCount++; return false; },
    }) },
    '@/utils/foodReminderPreferences': prefs,
  });
  function render() { position = 0; return FoodReminderSettings({ userId: 'owner-a', isDark: false }); }
  return {
    operations, rows, prefs, render, setRead: f => { onRead = f; }, setSave: f => { onSave = f; },
    counts: () => ({ requestCount, settingsCount }),
  };
}

function find(node, test) {
  if (!node || typeof node !== 'object') return null;
  if (test(node)) return node;
  for (const el of (Array.isArray(node) ? node : (node.children ?? []))) {
    const result = find(el, test);
    if (result) return result;
  }
  return null;
}
const flush = () => new Promise(resolve => setImmediate(resolve));
function button(h, label) {
  const matched = find(h.render(), n => n.type === 'Pressable' && (
    n.props.accessibilityLabel === label || find(n.children, c => c.type === 'Text' && c.children.includes(label))
  ));
  assert.ok(matched, 'Missing button: ' + label);
  return matched.props.onPress;
}
function view(h, name) { return find(h.render(), n => n.type === name); }

test('Settings mounts the owner-scoped Reminders section, with EN/ES titles and no initial write', async () => {
  assert.match(readFileSync('app/settings.tsx', 'utf8'), /<FoodReminderSettings key=\{editor\.snapshot\.profile\.id\} userId=\{editor\.snapshot\.profile\.id\}/);
  for (const l of ['en', 'es']) {
    const h = harness({ language: l });
    assert.ok(find(h.render(), n => n.type === 'Text' && n.children.includes(dictionaries[l].section)));
    assert.equal(view(h, 'Modal').props.visible, false);
    assert.deepEqual(h.operations, []);
    button(h, dictionaries[l].title)();
    await flush();
    assert.equal(view(h, 'Modal').props.visible, true);
    assert.equal(view(h, 'Switch').props.value, false);
    assert.equal(view(h, 'TextInput').props.value, '19:00');
    assert.deepEqual(h.operations.map(o => [o.type, o.owner]), [['read', 'owner-a']]);
    button(h, dictionaries[l].close)();
    assert.equal(h.operations.length, 1);
  }
});

test('explicit web save enables at the edited local time and later disabling retains it', async () => {
  const h = harness();
  button(h, 'Food Reminder')();
  await flush();
  view(h, 'Switch').props.onValueChange(true);
  view(h, 'TextInput').props.onChangeText('18:45');
  assert.equal(h.operations.length, 1);
  button(h, 'Save')();
  await flush();
  const write = h.operations.at(-1);
  assert.deepEqual(write.row, { user_id: 'owner-a', enabled: true, local_minute: 1125,
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  assert.equal(write.table, 'food_reminder_preferences');
  assert.equal(write.options.onConflict, 'user_id');
  assert.equal(view(h, 'Modal').props.visible, false);
  button(h, 'Food Reminder')();
  await flush();
  assert.equal(view(h, 'Switch').props.value, true);
  assert.equal(view(h, 'TextInput').props.value, '18:45');
  view(h, 'Switch').props.onValueChange(false);
  button(h, 'Save')();
  await flush();
  assert.equal(h.rows.get('owner-a').enabled, false);
  assert.equal(h.rows.get('owner-a').local_minute, 1125);
});

test('native picker uses wall-clock minutes, labels permission separately, and defaults to 7 PM', async () => {
  for (const platform of ['ios', 'android']) {
    const h = harness({ platform, denied: platform === 'android' });
    button(h, 'Food Reminder')();
    await flush();
    button(h, 'Reminder time')();
    const picker = view(h, 'DateTimePicker').props;
    assert.equal(picker.mode, 'time');
    assert.equal(picker.timeZoneName, 'UTC');
    assert.equal(picker.value.getUTCHours(), 19);
    picker.onChange({ type: 'dismissed' }, new Date(0));
    if (platform === 'android') button(h, 'Reminder time')();
    view(h, 'DateTimePicker').props.onChange({ type: 'set' }, new Date('2026-01-15T23:05:00.000Z'));
    view(h, 'Switch').props.onValueChange(true);
    button(h, 'Save')();
    await flush();
    assert.equal(h.rows.get('owner-a').local_minute, 23 * 60 + 5);
    assert.deepEqual(h.counts(), { requestCount: 0, settingsCount: 0 });
    assert.equal(view(h, 'Modal').props.visible, true);
    button(h, platform === 'android' ? 'Open device settings' : 'Allow notifications on this phone')();
    await flush();
    assert.deepEqual(h.counts(), platform === 'android'
      ? { requestCount: 0, settingsCount: 1 } : { requestCount: 1, settingsCount: 0 });
  }
});

test('invalid times and uncertain writes do not claim success; rapid saves are fenced', async () => {
  const h = harness();
  button(h, 'Food Reminder')();
  await flush();
  view(h, 'Switch').props.onValueChange(true);
  view(h, 'TextInput').props.onChangeText('24:00');
  button(h, 'Save')();
  await flush();
  assert.equal(h.operations.filter(o => o.type === 'save').length, 0);
  assert.ok(find(h.render(), n => n.props.accessibilityRole === 'alert'));
  view(h, 'TextInput').props.onChangeText('19:00');
  let finish;
  h.setSave(() => new Promise(resolve => { finish = resolve; }));
  const save = button(h, 'Save');
  save(); save();
  finish({ error: new Error('network') });
  await flush();
  assert.ok(find(h.render(), n => n.props.accessibilityRole === 'alert'));
  assert.equal(h.operations.filter(o => o.type === 'save').length, 1);
  assert.equal(view(h, 'Modal').props.visible, true);
  h.setSave(null);
  button(h, 'Save')();
  await flush();
  assert.equal(h.rows.get('owner-a').local_minute, 1140);
  assert.equal(h.rows.get('owner-a').enabled, true);
});

test('a response from a dismissed read cannot overwrite a newly opened sheet', async () => {
  const h = harness();
  let finish;
  h.setRead(() => new Promise(resolve => { finish = resolve; }));
  button(h, 'Food Reminder')();
  button(h, 'Close')();
  h.setRead(null);
  button(h, 'Food Reminder')();
  await flush();
  finish({ data: { enabled: true, local_minute: 60, time_zone: 'UTC' } });
  await flush();
  assert.equal(view(h, 'Switch').props.value, false);
  assert.equal(view(h, 'TextInput').props.value, '19:00');
});

test('accepts minute boundaries and rejects ambiguous or out-of-range time entries', () => {
  const { prefs } = harness();
  for (const [str, minute] of [['0:00', 0], ['19:00', 1140], ['23:59', 1439]]) {
    assert.equal(prefs.parseFoodReminderTime(str), minute);
    assert.equal(prefs.reminderMinuteFromPicker(prefs.reminderPickerDate(minute)), minute);
  }
  for (const raw of ['7:0', '24:00', '3:78', '7 PM', '', '99:99']) assert.equal(prefs.parseFoodReminderTime(raw), null);
});
