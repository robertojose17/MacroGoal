// Source-level integration of the exact platform layouts and expiry hook.
// Fake clock, AppState, React commit/cleanup and router; not native-device QA.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');

function fixture(platform) {
  let now = 1000, nextTimer = 0, owner = 'A', segments = ['(tabs)', '(home)'];
  let dirty = false, refreshes = 0, current, tabTree;
  const timers = new Map(), listeners = new Set(), pushes = [], notifications = [];
  const component = name => Object.assign(() => null, { displayName: name });
  const Tabs = component('Tabs'); Tabs.Screen = component('Screen');
  const View = component('View'), Prompt = component('FirstMealFoodPrompt');
  class FakeDate extends Date { static now() { return now; } }
  const setTimer = (fn, delay) => {
    const id = ++nextTimer;
    timers.set(id, { fn, due: now + delay });
    return id;
  };
  function frame() { return { hooks: [], index: 0, queued: [] }; }
  const parent = frame(); let child = frame(), childKey;
  function clearFrame(f) { for (const h of f.hooks) h?.cleanup?.(); }
  function sameDeps(a, b) { return a && b && a.length === b.length && a.every((x, i) => Object.is(x, b[i])); }
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useContext: () => ({ owner, gate: { state: 'verified', owner } }),
    useRef(value) {
      const i = current.index++;
      return current.hooks[i] ||= { current: value };
    },
    useReducer() {
      const i = current.index++;
      return current.hooks[i] ||= [0, () => { refreshes++; dirty = true; }];
    },
    useCallback(fn) { return fn; },
    useEffect(fn, deps) {
      const f = current, i = f.index++;
      if (sameDeps(f.hooks[i]?.deps, deps)) return;
      f.queued.push(() => {
        f.hooks[i]?.cleanup?.();
        f.hooks[i] = { deps, cleanup: fn() };
      });
    },
  };
  const mocks = {
    react: { __esModule: true, default: React, ...React },
    'react-native': {
      View, ActivityIndicator: component('Loading'), Platform: { OS: platform },
      AppState: { addEventListener: (_event, fn) => { listeners.add(fn); return { remove: () => listeners.delete(fn) }; } },
    },
    'expo-router': { Tabs, Redirect: component('Redirect'), useSegments: () => segments, useRouter: () => ({ push: x => pushes.push(x) }) },
    'react-i18next': { useTranslation: () => ({ t: x => x }) },
    '@/features/onboarding/entryContext': { OnboardingEntry: {} },
    '@/hooks/useFirstAppNotificationPrompt': { useFirstAppNotificationPrompt: value => notifications.push(value) },
    '@/hooks/useColorScheme': { useColorScheme: () => 'light' },
    '@/styles/commonStyles': { colors: {} },
    '@/components/IconSymbol': { IconSymbol: component('Icon') },
    '@/components/AdBannerFooter': { AdBannerFooter: component('Footer') },
    '@/components/OnboardingFirstMealPrompt': { __esModule: true, default: component('LegacyPrompt') },
    '@/components/FirstMealFoodPrompt': { __esModule: true, default: Prompt },
  };
  const cache = new Map();
  function load(name) {
    if (mocks[name]) return mocks[name];
    const rel = name.replace(/^@\//, '');
    const file = ['', '.ts', '.tsx'].map(ext => path.join(root, rel + ext)).find(f => fs.existsSync(f));
    assert.ok(file, name);
    if (cache.has(file)) return cache.get(file).exports;
    const mod = { exports: {} }; cache.set(file, mod);
    const result = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
      reportDiagnostics: true, fileName: file,
    });
    assert.equal(result.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0, file);
    new Function('require', 'module', 'exports', 'Date', 'setTimeout', 'clearTimeout', result.outputText)(
      load, mod, mod.exports, FakeDate, setTimer, id => timers.delete(id),
    );
    return mod.exports;
  }
  const offer = load('@/features/onboarding/firstMealOffer').firstMealAutoOpen;
  function renderIn(f, fn) {
    current = f; f.index = 0; f.queued = [];
    const tree = fn(); for (const commitEffect of f.queued) commitEffect();
    current = null; return tree;
  }
  function render() {
    dirty = false;
    const layout = load(platform === 'ios' ? 'app/(tabs)/_layout.ios' : 'app/(tabs)/_layout').default;
    const e = renderIn(parent, layout);
    if (childKey !== e.props.key) { clearFrame(child); child = frame(); childKey = e.props.key; }
    tabTree = renderIn(child, () => e.type(e.props));
    if (dirty) render();
  }
  function find(node, predicate) {
    if (!node || typeof node !== 'object') return null;
    if (predicate(node)) return node;
    for (const child of node.children || []) { const hit = find(child, predicate); if (hit) return hit; }
    return null;
  }
  function advance(to, execute = true) {
    now = to;
    if (execute) {
      for (const [id, t] of [...timers]) if (t.due <= now && timers.delete(id)) t.fn();
      if (dirty) render();
    }
  }
  function foreground(state = 'active') {
    for (const f of [...listeners]) f(state);
    if (dirty) render();
  }
  const prompt = () => find(tabTree, x => x.type === Prompt);
  const visible = () => Boolean(prompt()?.props.visible);
  const inputEnabled = () => find(tabTree, x => ['none', 'auto'].includes(x.props.pointerEvents))?.props.pointerEvents === 'auto';
  return {
    offer, render, prompt, visible, inputEnabled, advance, foreground, timers, listeners, pushes, notifications,
    selectOwner: s => { owner = s; render(); },
    route: s => { segments = s; render(); },
    unmount: () => { clearFrame(child); clearFrame(parent); },
    refreshes: () => refreshes,
    flush: () => { if (dirty) render(); },
  };
}

for (const platform of ['android', 'ios']) {
  test(platform + ': exact five-minute deadline removes overlay and restores Food controls without tap', () => {
    const f = fixture(platform);
    f.offer.stage('A', 1000); f.render();
    assert.equal(f.visible(), true); assert.equal(f.inputEnabled(), false);
    assert.equal(f.timers.size, 1); assert.equal(f.listeners.size, 1);
    f.advance(300999); assert.equal(f.visible(), true); assert.equal(f.refreshes(), 0);
    f.advance(301000);
    assert.equal(f.visible(), false); assert.equal(f.inputEnabled(), true);
    assert.equal(f.refreshes(), 1); assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
    assert.equal(f.pushes.length, 0);
    if (platform === 'ios') f.prompt().props.onDismiss();
    assert.equal(f.pushes.length, 0);
    f.unmount();
  });
  test(platform + ': foreground rechecks a suspended timer, only once', () => {
    const f = fixture(platform);
    f.offer.stage('A', 1000); f.render();
    f.foreground('background'); f.advance(301001, false);
    assert.equal(f.visible(), true);
    f.foreground(); f.foreground();
    assert.equal(f.visible(), false); assert.equal(f.inputEnabled(), true);
    assert.equal(f.refreshes(), 1); assert.equal(f.pushes.length, 0);
    assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
    f.unmount();
  });
  test(platform + ': route exit cleans listeners and old callbacks cannot refresh a new owner', () => {
    const f = fixture(platform);
    f.offer.stage('A', 1000); f.render();
    const oldTimer = [...f.timers.values()][0].fn;
    const oldState = [...f.listeners][0];
    const oldClick = f.prompt().props.onChoose;
    f.route(['(tabs)', 'dashboard']);
    assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
    f.route(['(tabs)', '(home)']); assert.equal(f.visible(), true);
    f.selectOwner('B');
    f.offer.stage('B', 1000); f.render();
    assert.equal(f.visible(), true);
    const before = f.refreshes();
    oldTimer(); oldState('active'); oldClick('search'); f.flush();
    assert.equal(f.refreshes(), before); assert.equal(f.pushes.length, 0); assert.equal(f.visible(), true);
    const lastTimer = [...f.timers.values()][0].fn;
    f.unmount(); lastTimer(); assert.equal(f.refreshes(), before);
    assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
  });
  test(platform + ': accepted search before deadline opens once, respecting iOS dismissal', () => {
    const f = fixture(platform);
    f.offer.stage('A', 1000); f.render();
    const click = f.prompt().props.onChoose;
    f.advance(300999); click('search'); click('scan'); f.flush();
    assert.equal(f.visible(), false);
    assert.equal(f.pushes.length, platform === 'ios' ? 0 : 1);
    if (platform === 'ios') { f.prompt().props.onDismiss(); f.prompt().props.onDismiss(); }
    assert.equal(f.pushes.length, 1);
    assert.equal(f.pushes[0].pathname, '/add-food');
    f.advance(301000); assert.equal(f.pushes.length, 1);
    assert.equal(f.timers.size, 0); assert.equal(f.listeners.size, 0);
    f.unmount();
  });
  test(platform + ': stale tap at deadline cannot navigate even before timer executes', () => {
    const f = fixture(platform);
    f.offer.stage('A', 1000); f.render(); const click = f.prompt().props.onChoose;
    f.advance(301000, false); click('scan'); f.flush();
    if (platform === 'ios') f.prompt().props.onDismiss();
    assert.equal(f.pushes.length, 0); assert.equal(f.visible(), false); assert.equal(f.inputEnabled(), true);
    f.unmount();
  });
}
