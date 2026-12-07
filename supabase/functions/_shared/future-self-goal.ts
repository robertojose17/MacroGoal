// Shared, pure display/request rules. Exact weights never go to the image provider.
export const FUTURE_SELF_PROMPT_REVISION=2;
export function relativeLossPercent(source:number,target:number):number|null{
  if(![source,target].every(x=>Number.isFinite(x)&&x>=20&&x<=500)||target>=source-0.2)return null;
  const relative=100*(source-target)/source;
  return relative>30?null:Math.max(1,Math.round(relative));
}
