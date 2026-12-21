import {checkFoodExclusions} from '../supabase/functions/generate-meal-plan/onboarding-preview/food-exclusions.mjs';
export {checkFoodExclusions};
export function foodExclusionMessage(result:ReturnType<typeof checkFoodExclusions>,es:boolean){
 if(result.ok)return null;
 if(result.reason==='unknown'){
  const list=result.unknown.map(term=>'“'+term+'”').join(', ');
  return es?'No reconocemos '+list+'. Corrige esos nombres; no se guardó ningún cambio.'
    :'We don’t recognize '+list+'. Correct those names; no changes were saved.';
 }
 if(result.reason==='count')return es?'Puedes excluir hasta 12 alimentos. Sepáralos con comas.'
   :'You can exclude up to 12 foods. Separate them with commas.';
 if(result.reason==='term-length')return es?'Usa un nombre de hasta 60 caracteres por alimento.'
   :'Use a name of up to 60 characters for each food.';
 return es?'La lista puede tener hasta 600 caracteres.':'The list can have up to 600 characters.';
}
