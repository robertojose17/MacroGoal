import { manualRecipeTarget } from './manualPlanRecipe.ts';

type RecipeTarget = NonNullable<ReturnType<typeof manualRecipeTarget>>;
type RecipeOfferParams = {
  source?: unknown;
  planningOffer?: unknown;
  recipePlanId?: unknown;
  recipePlanDate?: unknown;
  recipePlanMeal?: unknown;
  recipePlanOwner?: unknown;
};

export function planRecipeOfferParams(target: RecipeTarget, ownerId: string) {
  return {
    planningOffer: 'recipe',
    recipePlanId: target.planId,
    recipePlanDate: target.date,
    recipePlanMeal: target.meal,
    recipePlanOwner: ownerId,
  };
}

export function planRecipeResumeRoute(params: RecipeOfferParams, verifiedOwner: string | null | undefined) {
  if (params.source !== 'feature_gate' || params.planningOffer !== 'recipe' ||
    !verifiedOwner || params.recipePlanOwner !== verifiedOwner) return null;
  const target = manualRecipeTarget(params.recipePlanId, params.recipePlanDate, params.recipePlanMeal);
  if (!target) return null;
  return { pathname: '/plan-recipe-picker' as const, params: { ...target, afterUpgradeOwner: verifiedOwner } };
}

export function planRecipePaywallCopy(es: boolean) {
  return es ? {
    line1: 'Añade recetas',
    line2: 'a tu plan.',
    subtitle: 'Escoge qué cocinar y organiza la semana con Premium.',
    benefits: [
      { title: 'Añade recetas a tu plan', desc: 'Elige de la biblioteca y ajusta las porciones.' },
      { title: 'Programa la semana completa', desc: 'Deja tus comidas listas y marca ✓ cuando las comas.' },
      { title: 'Lleva tu lista de compras', desc: 'Genera una lista con lo que planificaste.' },
    ],
  } : {
    line1: 'Add recipes',
    line2: 'to your plan.',
    subtitle: 'Choose what to cook and plan the week with Premium.',
    benefits: [
      { title: 'Add recipes to your plan', desc: 'Pick from the recipe library and adjust the servings.' },
      { title: 'Schedule your whole week', desc: 'Get your meals lined up and tap ✓ when you eat.' },
      { title: 'Take your grocery list shopping', desc: 'Build a shopping list from the meals you scheduled.' },
    ],
  };
}
