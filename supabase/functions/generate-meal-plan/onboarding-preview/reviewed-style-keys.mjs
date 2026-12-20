// A public meal may report only known, requested styles approved on that recipe.
const approvedKeys=new Set(['air-fryer','meal-prep','under-30-minutes','one-pan-meals',
 'slow-cooker','instant-pot','easy-recipes','freezer-friendly']);
export const reviewedStyleKeys=values=>Array.isArray(values)
 ? [...new Set(values.filter(key=>approvedKeys.has(key)))].sort()
 : [];
