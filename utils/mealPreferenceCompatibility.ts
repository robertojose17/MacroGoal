export const dietaryOptions = ['Vegetarian','Vegan','Gluten-Free','Dairy-Free','Halal','Nut-Free'] as const;
export const recipeStyleOptions = [
  ['air-fryer','airFryer'], ['meal-prep','mealPrep'], ['under-30-minutes','under30Minutes'],
  ['one-pan-meals','onePanMeals'], ['slow-cooker','slowCooker'], ['instant-pot','instantPot'],
  ['easy-recipes','easyRecipes'], ['freezer-friendly','freezerFriendly'],
] as const;

// Keep labels for previously reserved plans, but never offer unsupported styles for new plans.
const selectableRecipeStyleOrder=['easy-recipes','meal-prep','under-30-minutes'];
const selectableRecipeStyleKeys=new Set(selectableRecipeStyleOrder);
export const selectableRecipeStyleOptions=selectableRecipeStyleOrder.flatMap(key=>recipeStyleOptions.filter(([value])=>value===key));
export function eligibleRecipeStyle(selection:readonly string[],available:readonly string[]):string[]{
  return selection.length===1&&available.includes(selection[0])&&selectableRecipeStyleKeys.has(selection[0])?[selection[0]]:[];
}
// An absent write is not an explicit "No preference".
export function recipeStyleForSave(selection:readonly string[],available:readonly string[]):string[]|undefined {
  if (!selection.length) return [];
  const eligible=eligibleRecipeStyle(selection,available);
  return eligible.length?eligible:undefined;
}
const normalize=(value:string)=>value.trim().toLowerCase().replace(/[\s_]+/g,'-');
const meatAndFish=new Set(['chicken','turkey','beef','pork','salmon','tuna','shrimp','cod','tilapia']);
const dairy=new Set(['greek-yogurt','cottage-cheese','whey-protein']);
const byProteinExclusion:Record<string,readonly string[]>={
 eggs:['egg'], shrimp:['shellfish','crustacean'], tofu:['soy','soy-tofu'],
 edamame:['soy'], tempeh:['soy'], 'greek-yogurt':['milk','yogurt'],'cottage-cheese':['milk'],'whey-protein':['milk'],
};
export function isProteinCompatible(protein:string,restrictions:readonly string[],exclusions:readonly string[]=[]):boolean {
  const key=normalize(protein);
  const diets=new Set(restrictions.map(normalize));
  if(exclusions.some(x=>x===key||byProteinExclusion[key]?.includes(x)))return false;
  if((diets.has('vegetarian')||diets.has('vegan'))&&meatAndFish.has(key))return false;
  if((diets.has('vegan')||diets.has('dairy-free'))&&dairy.has(key))return false;
  if(diets.has('vegan')&&(key==='egg'||key==='eggs'))return false;
  if(diets.has('halal')&&key==='pork')return false;
  // Gluten, nuts and halal preparation are evaluated on each actual recipe.
  return true;
}
export function compatibleProteins(proteins:readonly string[],restrictions:readonly string[],exclusions:readonly string[]=[]):string[]{
  return proteins.filter(protein=>isProteinCompatible(protein,restrictions,exclusions));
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