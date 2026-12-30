import { prepareOnboardingNutrition, type OnboardingNutritionForm, type OnboardingNutritionSnapshot } from './onboardingNutrition';

// Only these stable local reason codes may be shown through translated copy or
// recorded as diagnostics. Never display raw exceptions or send form values.
const reasons = [
  'below_product_reference','above_product_reference','invalid_calorie_estimate',
  'date_of_birth_required','adult_profile_required','sex_required','activity_required',
  'invalid_goal_input','invalid_numeric_input','invalid_height','invalid_weight',
  'inconsistent_goal_targets','invalid_loss_rate','invalid_preferences','inconsistent_macro_targets',
  'profile_review_required','goal_review_required','profile_timezone_required','goal_reduction_requires_review',
] as const;
export type OnboardingReason = typeof reasons[number] | 'unknown';
export function onboardingReason(failure: unknown): OnboardingReason {
  const code=failure instanceof Error?failure.message:failure;
  return (reasons as readonly unknown[]).includes(code)?code as OnboardingReason:'unknown';
}
export function inspectOnboardingTargets(form: OnboardingNutritionForm, snapshot: OnboardingNutritionSnapshot, now: Date) {
  try { return {prepared:prepareOnboardingNutrition(form,snapshot,now), reason:null}; }
  catch (failure) { return {prepared:null, reason:onboardingReason(failure)}; }
}
export function slowerOnboardingRates(form: OnboardingNutritionForm, snapshot: OnboardingNutritionSnapshot, now: Date): number[] {
  if (form.goalType!=='lose'||inspectOnboardingTargets(form,snapshot,now).reason!=='below_product_reference') return [];
  return [0.5,1,1.5,2].filter(rate=>rate<form.lossRateLbsPerWeek && inspectOnboardingTargets({...form,lossRateLbsPerWeek:rate},snapshot,now).prepared!==null);
}
// Explicit alternative, never a silent goal change. Only offer maintenance if
// its exact target also passes the unchanged product/identity/goal guards.
export function canOfferOnboardingMaintenance(form: OnboardingNutritionForm, snapshot: OnboardingNutritionSnapshot, now: Date): boolean {
  if (form.goalType==='maintain') return false;
  const requested=inspectOnboardingTargets(form,snapshot,now).reason;
  if (requested!=='below_product_reference'&&requested!=='above_product_reference') return false;
  if (slowerOnboardingRates(form,snapshot,now).length>0) return false;
  return inspectOnboardingTargets({...form,goalType:'maintain',goalWeight:form.weight},snapshot,now).prepared!==null;
}
export function onboardingIssue(reason: OnboardingReason, es:boolean, alternatives=false) {
  const say = (en:string,sp:string)=>es?sp:en;
  switch(reason) {
    case 'below_product_reference':return {step:4, message:alternatives?say('That pace would set your calories below our minimum. Choose a slower pace to continue.','Ese ritmo dejaría tus calorías por debajo de nuestro mínimo. Elige un ritmo más gradual para continuar.'):say('We cannot calculate a target for these details within our calorie limits. Review your goal; a healthcare professional can help if needed.','No podemos calcular una meta con estos datos dentro de nuestros límites de calorías. Revisa tu objetivo; un profesional de salud puede orientarte si lo necesitas.')};
    case 'above_product_reference':case 'invalid_calorie_estimate':case 'inconsistent_macro_targets':return {step:4,message:say('We cannot calculate a target within our supported range. Review your measurements and goal.','No podemos calcular una meta dentro de nuestro rango. Revisa tus medidas y objetivo.')};
    case 'date_of_birth_required':case 'sex_required':return {step:3,message:say('Review your date of birth and sex to continue.','Revisa tu fecha de nacimiento y sexo para continuar.')};
    case 'adult_profile_required':return {step:3,message:say('Personalized targets are available for adults. Review your date of birth.','Las metas personalizadas están disponibles para adultos. Revisa tu fecha de nacimiento.')};
    case 'invalid_numeric_input':case 'invalid_height':case 'invalid_weight':return {step:4,message:say('Review your height and weights, including the selected units.','Revisa tu estatura y tus pesos, incluidas las unidades seleccionadas.')};
    case 'inconsistent_goal_targets':return {step:4,message:say('Your goal weight needs to match whether you want to lose, maintain, or gain weight.','Tu peso objetivo debe corresponder a si quieres perder, mantener o aumentar peso.')};
    case 'invalid_goal_input':case 'invalid_loss_rate':return {step:5,message:say('Review your goal and selected pace.','Revisa tu objetivo y el ritmo seleccionado.')};
    case 'activity_required':return {step:6,message:say('Choose your actual activity level.','Selecciona tu nivel de actividad real.')};
    case 'invalid_preferences':return {step:7,message:say('Review your food preferences.','Revisa tus preferencias alimentarias.')};
    case 'goal_reduction_requires_review':return {step:null,message:say('Your account already has a goal that needs review before changing calories.','Tu cuenta ya tiene una meta que necesita revisión antes de cambiar las calorías.')};
    default:return {step:null,message:say('We could not verify your setup. Review your information before continuing.','No pudimos verificar tu configuración. Revisa la información antes de continuar.')};
  }
}
export function onboardingAccountIssue(es:boolean,pending:boolean) {
  return pending?(es?'No se ha confirmado el resultado de la solicitud anterior. Verifica esa misma solicitud antes de continuar.':'The previous request is not confirmed. Verify that same request before continuing.'):(es?'No pudimos verificar tu configuración. Revisa tu información o inténtalo de nuevo.':'We could not verify your setup. Review your information or try again.');
}
