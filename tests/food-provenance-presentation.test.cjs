const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = path => fs.readFileSync(path, 'utf8');

test('recipe details suppress unverified reviews and provider links but keep internal matching', () => {
  const file = source('app/recipe-finder-detail.tsx');
  assert.doesNotMatch(file, /StarRating|Open published source|View original recipe|recipe\.reviews[^\n]*\.map/);
  assert.match(file, /\.eq\('source_url', sourceUrl\)/);
  assert.match(file, /recipe\.instructions[^\n]*\.map/);
});

test('food details and Coach hide provider names and URLs without removing nutrition or identity', () => {
  const food = source('components/FoodDetailsLayout.tsx');
  const chat = source('app/chatbot.tsx');
  const review = source('components/CoachMealReview.tsx');
  const daily = source('components/CoachDailyAction.tsx');
  const conv = source('components/CoachMealConversation.tsx');
  const actions = source('components/CoachConversationActions.tsx');
  assert.doesNotMatch(food, /\{savedCoachServing\.details\.source\}/);
  assert.doesNotMatch(chat, /\{source(?:Name|Url)\}/);
  assert.doesNotMatch(review + daily + conv + actions, /provenance\.(url|label)|\{option\.source_label\}|\{details\.source\.url\}/);
  assert.match(review, /Estimated nutrition/);
  assert.match(review, /Allergen information is not guaranteed/);
  assert.match(conv, /OpenRouter \/ Gemini/);
  assert.match(source('components/BarcodeRecoveryScreen.tsx'), /\{candidate\.brand\} · \{candidate\.variant\}/);
});
