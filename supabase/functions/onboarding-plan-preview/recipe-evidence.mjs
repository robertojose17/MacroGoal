// Reviewed metadata only. A URL alone is neither image-use permission nor a serving match.
export function canonicalRecipeUrl(value) {
  if(typeof value!=='string'||value.length>2048)return null;
  try {
    const url=new URL(value);
    if(url.protocol!=='https:'||url.username||url.password)return null;
    // A cookbook PDF can contain multiple independently reviewed recipes.
    const page=/\.pdf$/i.test(url.pathname)?/^#page=0*([1-9]\d{0,5})(?:&.*)?$/i.exec(url.hash)?.[1]:null;
    url.hash=page?'page='+page:'';
    url.pathname=url.pathname.replace(/\/+$/,'')||'/';
    for(const key of [...url.searchParams.keys()]){
      if(/^(utm_.*|fbclid|gclid|mc_cid|mc_eid)$/i.test(key))url.searchParams.delete(key);
    }
    url.searchParams.sort();
    return url.toString();
  } catch {return null;}
}
const key=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(s);
export function reviewedRecipeEvidence(row) {
  const e=row?.evidence;
  const canonical=canonicalRecipeUrl(row?.source_url);
  if(!canonical||row.canonical_source_url!==canonical||!e||e.version!==1||
     e.recipeRights!=='commercial-reuse-reviewed'||e.photoRights!=='commercial-reuse-reviewed'||
     e.servingMatch!=='same-measured-dish'||e.photoUrl!==row.image_url||
     typeof e.yieldEvidence!=='string'||!e.yieldEvidence.trim()||
     !Array.isArray(e.includedComponentKeys)||!e.includedComponentKeys.length||
     !Array.isArray(e.photoOnlyOrUnmeasuredComponentKeys)||e.photoOnlyOrUnmeasuredComponentKeys.length||
     !Array.isArray(row.ingredients)||!row.ingredients.length||
     !row.ingredients.every(i=>key(i?.componentKey))||!e.includedComponentKeys.every(key))return null;
  const measured=new Set(row.ingredients.map(i=>i.componentKey));
  const included=new Set(e.includedComponentKeys);
  if(measured.size!==row.ingredients.length||included.size!==e.includedComponentKeys.length||
     included.size!==measured.size||[...included].some(k=>!measured.has(k)))return null;
  return canonical;
}
