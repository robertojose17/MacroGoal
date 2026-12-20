export const dietaryOptions = ['Vegetarian','Vegan','Gluten-Free','Dairy-Free','Halal','Nut-Free'] as const;
export const recipeStyleOptions = [
  ['air-fryer','airFryer'], ['meal-prep','mealPrep'], ['under-30-minutes','under30Minutes'],
  ['one-pan-meals','onePanMeals'], ['slow-cooker','slowCooker'], ['instant-pot','instantPot'],
  ['easy-recipes','easyRecipes'], ['freezer-friendly','freezerFriendly'],
] as const;
const normalize=(value:string)=>value.trim().toLowerCase().replace(/[\s_]+/g,'-');
const meatAndFish=new Set(['chicken','turkey','beef','pork','salmon','tuna','shrimp','cod','tilapia']);
const dairy=new Set(['greek-yogurt','cottage-cheese','whey-protein']);
export function isProteinCompatible(protein:string,restrictions:readonly string[]):boolean {
  const key=normalize(protein);
  const diets=new Set(restrictions.map(normalize));
  if((diets.has('vegetarian')||diets.has('vegan'))&&meatAndFish.has(key))return false;
  if((diets.has('vegan')||diets.has('dairy-free'))&&dairy.has(key))return false;
  if(diets.has('vegan')&&(key==='egg'||key==='eggs'))return false;
  if(diets.has('halal')&&key==='pork')return false;
  // Gluten, nuts and halal preparation are evaluated on each actual recipe.
  return true;
}
export function compatibleProteins(proteins:readonly string[],restrictions:readonly string[]):string[]{
  return proteins.filter(protein=>isProteinCompatible(protein,restrictions));
}
type Options={dietary_restrictions:string[];protein_preferences:string[]};
export function toggleMealPreference<T extends Options>(current:T,type:'diet'|'protein',item:string):T {
  const same=(value:string)=>normalize(value)===normalize(item);
  const toggle=(values:string[])=>values.some(same)?values.filter(value=>!same(value)):[...values,item];
  const diets=type==='diet'?toggle(current.dietary_restrictions):current.dietary_restrictions;
  const proteins=type==='protein'&&isProteinCompatible(item,diets)?toggle(current.protein_preferences):current.protein_preferences;
  return {...current,dietary_restrictions:diets,protein_preferences:compatibleProteins(proteins,diets)};
}
export const mealPreferenceMatches=(list:readonly string[],item:string)=>list.some(value=>normalize(value)===normalize(item));