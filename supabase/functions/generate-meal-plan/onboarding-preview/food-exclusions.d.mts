export type FoodExclusionResult =
 | {ok:true;keys:string[];text:string}
 | {ok:false;reason:'length'|'count'|'term-length'}
 | {ok:false;reason:'unknown';unknown:string[]};
export function checkFoodExclusions(value:unknown):FoodExclusionResult;
export function normalizedKey(value:string):string;
export const foodKeys:Set<string>;
