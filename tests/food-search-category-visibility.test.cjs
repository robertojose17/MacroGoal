const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const React = require('react');

const source = readFileSync('components/FoodSearchCategoryBar.tsx', 'utf8');
const transpiled = ts.transpile(source, { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, esModuleInterop: true });
const exportsObject = {};
new Function('require', 'exports', transpiled)((name) => {
  if (name === 'react') return React;
  if (name === 'react-native') return { StyleSheet: { create: value => value }, View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity' };
  if (name === 'react-i18next') return { useTranslation: () => ({ t: key => key }) };
  throw Error('Unexpected import: ' + name);
}, exportsObject);
const CategoryBar = exportsObject.default;

test('category chips take no space until the first non-whitespace character, and disappear when cleared', () => {
  const selections = [];
  const render = (query, value = 'generic') => CategoryBar({ query, value, onChange: value => selections.push(value) });
  for (const blank of ['', ' ', '\t']) assert.equal(render(blank), null);
  const chips = render('g').props.children;
  assert.deepEqual(chips.map(chip => chip.props.testID), [
    'food-search-category-generic', 'food-search-category-barcode', 'food-search-category-restaurant',
  ]);
  assert.equal(chips[0].props.accessibilityState.selected, true);
  chips[1].props.onPress();
  assert.deepEqual(selections, ['barcode']);
  assert.equal(render(' g', 'barcode').props.children[1].props.accessibilityState.selected, true);
  assert.equal(render('', 'barcode'), null);
});

test('both food search screens drive the bar from their live input value', () => {
  for (const screen of ['app/add-food.tsx', 'app/food-search.tsx']) {
    const code = readFileSync(screen, 'utf8');
    assert.match(code, /<FoodSearchCategoryBar query=\{searchQuery\} value=\{searchCategory\}/);
    assert.match(code, /value=\{searchQuery\}/);
  }
});
