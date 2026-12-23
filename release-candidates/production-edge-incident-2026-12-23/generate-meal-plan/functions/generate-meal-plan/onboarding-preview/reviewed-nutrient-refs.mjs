const core = ['calories','protein','carbs','fat'];
const validN = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const positive = v => validN(v) && v > 0;
const registryKey = (kind, ref, revision) => JSON.stringify([kind, ref, revision]);
function validGtin(v) {
  if (typeof v !== 'string' || !/^\d{14}$/.test(v) || /^0+$/.test(v)) return false;
  const digits = [...v].map(Number);
  return (digits[13] + digits.slice(0,13).reduce((s,d,i)=>s+d*(i%2===0?3:1),0))%10===0;
}
// Registry is populated by an evidence reviewer and passed only by trusted server code.
export function createReviewer(reviewedRecords) {
  const trusted = new Map();
  for (const r of reviewedRecords) {
    if (typeof r.revision !== 'string' || !r.revision || typeof r.ref !== 'string' ||
        !((r.kind==='usda' && /^[1-9]\d*$/.test(r.ref)) || (r.kind==='label' && validGtin(r.ref))) ||
        !positive(r.panel_g) || !core.every(k=>validN(r.values?.[k])) ||
        (r.values?.fiber!=null && !validN(r.values.fiber))) throw Error('Invalid reviewed reference');
    const k=registryKey(r.kind,r.ref,r.revision);
    if(trusted.has(k)) throw Error('Duplicate reviewed revision');
    trusted.set(k,structuredClone(r));
  }
  return function review({ingredients,servings}) {
    if(!Number.isSafeInteger(servings)||servings<1||!Array.isArray(ingredients)||!ingredients.length) throw Error('Invalid recipe portions');
    const sum=Object.fromEntries([...core,'fiber'].map(k=>[k,0]));
    let fiberKnown=true;
    for(const i of ingredients){
      if(!positive(i.grams)) throw Error('Invalid ingredient grams');
      const r=trusted.get(registryKey(i.kind,i.ref,i.revision));
      if(!r) throw Error('Unknown reviewed reference');
      if(i.panelGrams!==r.panel_g) throw Error('Reviewed reference serving basis mismatch');
      for(const k of core) sum[k]+=r.values[k]*i.grams/r.panel_g;
      if(r.values.fiber==null) fiberKnown=false;
      else sum.fiber+=r.values.fiber*i.grams/r.panel_g;
    }
    const out=Object.fromEntries(Object.entries(sum).map(([k,v])=>[k,v/servings]));
    if(!core.every(k=>validN(out[k]))||!positive(out.calories)) throw Error('Invalid recipe totals');
    return {...out,fiber:fiberKnown?out.fiber:null};
  };
}
