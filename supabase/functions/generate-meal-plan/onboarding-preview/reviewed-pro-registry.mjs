export const createReviewedEditorialRegistry = (function ({rpc, engineRevision}) {
  const SLOTS = ['breakfast','lunch','dinner','snack'];
  const id = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
  const rec = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const rev = v => typeof v === 'string' && v.length > 0 && v.length <= 120 && v.trim() === v;
  const quantity = v => typeof v === 'number' && v >= .5 && v <= 2 && Number.isInteger(v*4);
  if (typeof rpc !== 'function' || !rev(engineRevision)) throw Error('invalid_registry_client');
  return async function findReviewedEditorialVariant({templateId, day, selection}) {
    if (!id(templateId) || !Number.isInteger(day) || day < 1 || day > 7 || !rec(selection))
      return {status:'invalid_request'};
    const safe = {};
    for (const [slot, ids] of Object.entries(selection)) {
      if (!SLOTS.includes(slot) || !Array.isArray(ids) || ids.length<1 || ids.length>2 ||
        !ids.every(id) || new Set(ids).size !== ids.length) return {status:'invalid_request'};
      safe[slot] = [...ids]; // array order is part of the editorial variant key
    }
    let response;
    try {
      response = await rpc('read_published_pro_variant_v1',{p_template:templateId,p_day:day,p_selection:safe});
    } catch { return {status:'registry_unavailable'}; }
    if (!rec(response) || response.error || !Array.isArray(response.data)) return {status:'registry_unavailable'};
    if (response.data.length === 0) return {status:'no_reviewed_variant'};
    if (response.data.length !== 1) return {status:'registry_unavailable'};
    const row = response.data[0];
    if (!rec(row) || !id(row.variant_id) || !rev(row.review_revision) ||
      row.nutrition_engine_revision !== engineRevision || !Array.isArray(row.recipe_choices) ||
      row.recipe_choices.length !== SLOTS.length || typeof row.plan_name !== 'string' ||
      !row.plan_name.trim() || row.plan_name.length > 200) return {status:'registry_unavailable'};
    const seen = new Set();
    const choices = [];
    for (let i = 0; i < SLOTS.length; i++) {
      const item = row.recipe_choices[i];
      if (!rec(item) || item.slot !== SLOTS[i] || !id(item.recipeId) || seen.has(item.recipeId) ||
        !rev(item.recipeRevision) || !quantity(item.multiplier)) return {status:'registry_unavailable'};
      seen.add(item.recipeId);
      choices.push({slot:item.slot, recipeId:item.recipeId, recipeRevision:item.recipeRevision, multiplier:item.multiplier});
    }
    // Internal only. The recipe/catalog/goal/entitlement checks precede materialization.
    return {status:'editorial_match', variantId:row.variant_id, planName:row.plan_name,
      reviewRevision:row.review_revision, nutritionEngineRevision:engineRevision, choices};
  };
});
