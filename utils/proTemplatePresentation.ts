// Photos are illustrations of exactly the linked ingredients for a single editorial dish.
const proIllustrations:Record<string,{ids:string[];uri:string;en:string;es:string}>={
  "a1000000-0000-0000-0000-000000000001/breakfast": {
    "ids": [
      "1c286fa7-d454-41f0-b3b6-dc5d05fdcfb1",
      "0244501e-3cfa-4206-9ec8-66b5f0ad2f1f",
      "05478028-28b6-4308-aa70-bfe423f4e0fa"
    ],
    "uri": "https://raw.githubusercontent.com/robertojose17/MacroGoal/a8133baa544e0bfaa36fc611ebfbf84fdc3b6589/assets/reviewed-pro-gallery/fat-loss-oats-egg-white.jpg",
    "en": "Blueberry oatmeal with scrambled egg whites",
    "es": "Avena con arándanos y claras revueltas"
  },
  "a1000000-0000-0000-0000-000000000001/lunch": {
    "ids": [
      "a9429187-c089-4484-9fff-3681000e5735",
      "f4272ef7-00cb-4024-9ebf-c3f55a94c2ea",
      "e422c352-8ff3-40c0-8539-d56287e5d30c",
      "eafab6a4-b80d-4a13-8aee-9fe806ff8c41"
    ],
    "uri": "https://raw.githubusercontent.com/robertojose17/MacroGoal/a8133baa544e0bfaa36fc611ebfbf84fdc3b6589/assets/reviewed-pro-gallery/fat-loss-chicken-brown-rice.jpg",
    "en": "Roast chicken, brown rice and broccoli",
    "es": "Pollo asado, arroz integral y brócoli"
  },
  "a1000000-0000-0000-0000-000000000001/dinner": {
    "ids": [
      "ef02b54b-0430-4e9b-951d-8d347e546bfb",
      "a3467e1e-a628-45af-9748-2ba5929e2778",
      "e4c3b9c5-1cc7-4707-ba77-8002f27d46e8",
      "eafab6a4-b80d-4a13-8aee-9fe806ff8c41"
    ],
    "uri": "https://raw.githubusercontent.com/robertojose17/MacroGoal/a8133baa544e0bfaa36fc611ebfbf84fdc3b6589/assets/reviewed-pro-gallery/fat-loss-salmon-sweet-potato.jpg",
    "en": "Salmon, sweet potato and asparagus",
    "es": "Salmón con batata y espárragos"
  },
  "a1000000-0000-0000-0000-000000000001/snack": {
    "ids": [
      "a61ae8bb-6799-42e3-801d-123126a797ea",
      "0244501e-3cfa-4206-9ec8-66b5f0ad2f1f"
    ],
    "uri": "https://raw.githubusercontent.com/robertojose17/MacroGoal/a8133baa544e0bfaa36fc611ebfbf84fdc3b6589/assets/reviewed-pro-gallery/fat-loss-yogurt-blueberries.jpg",
    "en": "Plain Greek yogurt with blueberries",
    "es": "Yogur griego natural con arándanos"
  },
  "a2000000-0000-0000-0000-000000000001/breakfast": {
    "ids": [
      "760f4cc5-437d-436b-bc26-0ce1f107c8d2",
      "84527696-7f48-4faa-986f-df6a3aa373ae",
      "71fc1528-5170-42c9-af78-e4ada1f355be"
    ],
    "uri": "https://raw.githubusercontent.com/robertojose17/MacroGoal/a8133baa544e0bfaa36fc611ebfbf84fdc3b6589/assets/reviewed-pro-gallery/lean-eggs-toast-orange-juice.jpg",
    "en": "Scrambled eggs, whole-wheat toast and orange juice",
    "es": "Huevos revueltos, tostada integral y jugo de naranja"
  },
  "a2000000-0000-0000-0000-000000000001/dinner": {
    "ids": [
      "a9429187-c089-4484-9fff-3681000e5735",
      "e374e923-e56d-4256-96e0-ac431625c514",
      "8cc7ac09-b25b-4e9b-ab58-643a8f6ff5a8",
      "eafab6a4-b80d-4a13-8aee-9fe806ff8c41"
    ],
    "uri": "https://raw.githubusercontent.com/robertojose17/MacroGoal/a8133baa544e0bfaa36fc611ebfbf84fdc3b6589/assets/reviewed-pro-gallery/lean-chicken-quinoa-zucchini.jpg",
    "en": "Roast chicken, quinoa and zucchini",
    "es": "Pollo asado, quinoa y calabacín"
  },
  "a3000000-0000-0000-0000-000000000001/breakfast": {
    "ids": [
      "5be86d90-bc18-4ab6-b3f1-747a4fb125a8",
      "ba56aed1-d883-4a73-a0b8-f21dca6b841a",
      "0963bb3b-f75f-415e-ade5-49b7f5f16bdb"
    ],
    "uri": "https://raw.githubusercontent.com/robertojose17/MacroGoal/a8133baa544e0bfaa36fc611ebfbf84fdc3b6589/assets/reviewed-pro-gallery/high-protein-eggs-cottage-cheese.jpg",
    "en": "Hard-boiled eggs, cottage cheese and banana",
    "es": "Huevos duros, queso cottage y banana"
  },
  "a3000000-0000-0000-0000-000000000001/lunch": {
    "ids": [
      "a9429187-c089-4484-9fff-3681000e5735",
      "a7de07a4-3c8c-4be9-9ede-1ae3e8811fe0",
      "e422c352-8ff3-40c0-8539-d56287e5d30c",
      "eafab6a4-b80d-4a13-8aee-9fe806ff8c41"
    ],
    "uri": "https://raw.githubusercontent.com/robertojose17/MacroGoal/a8133baa544e0bfaa36fc611ebfbf84fdc3b6589/assets/reviewed-pro-gallery/high-protein-chicken-white-rice.jpg",
    "en": "Roast chicken, white rice and broccoli",
    "es": "Pollo asado, arroz blanco y brócoli"
  },
  "a3000000-0000-0000-0000-000000000001/dinner": {
    "ids": [
      "f7c12444-e067-4596-9a61-ca806c8b53ea",
      "a3467e1e-a628-45af-9748-2ba5929e2778",
      "4f2db402-e060-4a14-be6d-4ad0e7b54310",
      "eafab6a4-b80d-4a13-8aee-9fe806ff8c41"
    ],
    "uri": "https://raw.githubusercontent.com/robertojose17/MacroGoal/a8133baa544e0bfaa36fc611ebfbf84fdc3b6589/assets/reviewed-pro-gallery/high-protein-turkey-sweet-potato.jpg",
    "en": "Lean ground turkey, sweet potato and green beans",
    "es": "Pavo molido magro, batata y habichuelas verdes"
  },
  "a3000000-0000-0000-0000-000000000001/snack": {
    "ids": [
      "a61ae8bb-6799-42e3-801d-123126a797ea",
      "187ee725-22a7-4519-a272-521ddf2580b9"
    ],
    "uri": "https://raw.githubusercontent.com/robertojose17/MacroGoal/a8133baa544e0bfaa36fc611ebfbf84fdc3b6589/assets/reviewed-pro-gallery/high-protein-yogurt-almonds.jpg",
    "en": "Plain Greek yogurt with roasted almonds",
    "es": "Yogur griego natural con almendras tostadas"
  },
  "a2000000-0000-0000-0000-000000000001/lunch": {
    "ids": [
      "605a5e75-10f7-43e4-8f40-e3dfe4619acf",
      "685b10de-0f5c-45cb-9eed-98257965af69",
      "73eabafb-9f12-426a-a1c8-c73b8f79372c",
      "eafab6a4-b80d-4a13-8aee-9fe806ff8c41"
    ],
    "uri": "https://raw.githubusercontent.com/robertojose17/MacroGoal/e128e00cda6ccd20dd388b180da73ec75a77df73/assets/reviewed-recipes/turkey-romaine-wrap-v1.jpg",
    "en": "Turkey and romaine wrap",
    "es": "Wrap de pavo y lechuga romana"
  },
  "a2000000-0000-0000-0000-000000000001/snack": {
    "ids": [
      "4ef030f4-11d4-4e3d-a2e9-0fb4991707ab",
      "0244501e-3cfa-4206-9ec8-66b5f0ad2f1f"
    ],
    "uri": "https://raw.githubusercontent.com/robertojose17/MacroGoal/e128e00cda6ccd20dd388b180da73ec75a77df73/assets/reviewed-recipes/vanilla-blueberries-v1.jpg",
    "en": "Light vanilla ice cream with blueberries",
    "es": "Helado ligero de vainilla con arándanos"
  }
};
export function exactProIllustration(planId:string,slot:string,ids:(string|null|undefined)[]){
  const match=proIllustrations[planId+'/'+slot];
  if(!match||ids.length!==match.ids.length||!match.ids.every(id=>ids.includes(id)))return null;
  return {uri:match.uri,en:match.en,es:match.es};
}
export function showsLeanWrapIllustration(planId:string,slot:string,ids:(string|null|undefined)[]){
  return planId==='a2000000-0000-0000-0000-000000000001'&&slot==='lunch'&&!!exactProIllustration(planId,slot,ids);
}
type MacroFields = { calories: number; protein_g: number; carbs_g: number; fats_g: number };
const tolerances = { calories: .10, protein_g: .15, carbs_g: .15, fats_g: .15 };
export function proGoalFit(totals: MacroFields, goals: MacroFields): 'near' | 'different' | 'unknown' {
  const keys = Object.keys(tolerances) as (keyof MacroFields)[];
  if (keys.some(k => !Number.isFinite(totals[k]) || totals[k] < 0 || !Number.isFinite(goals[k]) || goals[k] <= 0)) return 'unknown';
  return keys.every(k => Math.abs(totals[k] - goals[k]) <= goals[k]*tolerances[k]) ? 'near' : 'different';
}
