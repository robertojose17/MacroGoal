export function optionalFiber(nutriments:Record<string,unknown>|null|undefined):number|null {
 const raw=nutriments?.fiber_100g ?? nutriments?.fiber;
 if(raw==null||(typeof raw==='string'&&!raw.trim()))return null;
 const value=typeof raw==='number'?raw:typeof raw==='string'?Number(raw):NaN;
 return Number.isFinite(value)&&value>=0?value:null;
}

/** A missing source or unproven portion stays unknown; a declared zero stays zero. */
export function scaleOptionalFiber(value: unknown, ratio: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || !Number.isFinite(ratio) || ratio <= 0) return null;
  const result = value * ratio;
  return Number.isFinite(result) ? result : null;
}
