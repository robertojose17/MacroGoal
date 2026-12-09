const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
for (const ext of ['.ts','.tsx']) require.extensions[ext] = (m, f) =>
  m._compile(ts.transpile(fs.readFileSync(f, 'utf8'), {
    jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  }), f);

test('the actual Recipe Finder card in Plans renders saved amounts without diary or AI actions', async () => {
  const React = require('react');
  const { makePlanRecipePreview } = require('../utils/planRecipePreview.ts');
  const planPreview = makePlanRecipePreview('Planned lunch', [
    { name: 'Milk', quantity: 240, unit: 'mL', calories: 100, protein: 8, carbs: 12, fats: 4 },
    { name: 'Bread', quantity: 2, unit: 'slice', calories: 120, protein: 3, carbs: 20, fats: 1 },
  ], []);
  const calls = [], effects = [];
  const client = { auth: { getUser: async () => { calls.push('unexpected diary read'); return { data: {} }; } },
    functions: { invoke: async () => calls.push('analytics or provider') },
    from: () => calls.push('unexpected table operation'), rpc: () => calls.push('unexpected diary write') };
  const fakeReact = { ...React, useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
    useCallback: f => f, useEffect: f => effects.push(f), useRef: initial => ({ current: initial }) };
  const root = path.resolve(__dirname, '..');
  const realLoad = Module._load;
  Module._load = function (name, parent, isMain) {
    if (name === 'react' && parent?.filename.endsWith('recipe-finder-detail.tsx')) return fakeReact;
    if (name === 'expo-crypto') return { randomUUID: () => 'test-id' };
    if (name === '@/hooks/usePremium') return { usePremium: () => ({ isPremium: false, ownerId: null }) };
    if (name === 'react-native') return new Proxy({ Platform: { OS: 'ios' } }, { get: (o,k) => k === 'StyleSheet' ? { create: x => x } : o[k] ?? String(k) });
    if (name === 'expo-router') return { Stack: { Screen: 'Screen' }, useLocalSearchParams: () => ({}), useRouter: () => ({ back() {} }) };
    if (name === 'react-native-safe-area-context') return { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ bottom: 0 }) };
    if (name === 'react-i18next') return { useTranslation: () => ({ t: k => k }) };
    if (name === 'lucide-react-native') return new Proxy({}, { get: (_, k) => String(k) });
    if (name === '@expo/vector-icons') return { Ionicons: 'Ionicons' };
    if (name === '@react-native-async-storage/async-storage') return {};
    if (name === '@/lib/localization') return { getAppLocale: () => 'en' };
    if (name === '@/lib/supabase/client') return { supabase: client };
    if (name === '@/hooks/useColorScheme') return { useColorScheme: () => 'light' };
    if (name === '@/hooks/useRecipeFinder') return { useRecipeFinder: () => ({ saveRecipe: () => calls.push('save'), unsaveRecipe: () => calls.push('unsave') }) };
    if (name === '@/hooks/useChatbot') return { useChatbot: () => ({ sendMessage: () => calls.push('provider'), loading: false }) };
    if (name === '@/components/RecipeImage') return { RecipeImage: 'RecipeImage' };
    if (name === '@/styles/commonStyles') return { colors: new Proxy({}, { get: () => '#333333' }), spacing: { md: 16, sm: 8 }, borderRadius: { md: 12 }, typography: {} };
    if (name.startsWith('@/')) return realLoad.call(this, path.join(root, name.slice(2)), parent, isMain);
    return realLoad.call(this, name, parent, isMain);
  };
  let tree;
  try {
    tree = require('../app/recipe-finder-detail.tsx').RecipeFinderDetailContent({ planPreview });
    for (const effect of effects) effect();
  } finally { Module._load = realLoad; }
  const nodes = [];
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    nodes.push(node);
    walk(node.props?.children);
  }
  const texts = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(texts).join(' ') : node?.props ? texts(node.props.children) : '';
  walk(tree);
  assert.ok(nodes.some(n => n.props?.label === 'localization.screens.recipe8' && n.props?.value === 220));
  assert.match(texts(tree), /240 mL/);
  assert.match(texts(tree), /2 slices/);
  assert.match(texts(tree), /no linked recipe with matching amounts/);
  assert.doesNotMatch(texts(tree), /localization\.screens\.recipe(?:14|17|18)/);
  assert.equal(nodes.some(n => n.type === 'Modal' || n.type === 'RecipeImage'), false);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, []);
});
