// Alias only a checksum-valid UPC12/EAN13 pair. Invalid legacy codes remain
// exact-match only; never remove a leading zero to manufacture another identity.
export function validRetailBarcode(barcode) {
  if(typeof barcode!=='string'||!/^\d{12,13}$/.test(barcode))return false;
  const body=barcode.slice(0,-1);let sum=0;
  for(let i=0;i<body.length;i++)sum+=Number(body[i])*((body.length-1-i)%2===0?3:1);
  return String((10-sum%10)%10)===barcode.at(-1);
}
export function canonicalNewBarcode(barcode) {
  return typeof barcode==='string'&&barcode.length===12&&validRetailBarcode(barcode)?`0${barcode}`:barcode;
}

export function barcodeCandidates(barcode) {
  if (!validRetailBarcode(barcode)) return [barcode];
  const canonical = canonicalNewBarcode(barcode);
  if (canonical.length === 13 && canonical.startsWith('0')) return [canonical, canonical.slice(1)];
  return [barcode];
}

export async function insertLookupItemOrReturnWinner(item, repo) {
  try {
    const saved = await repo.insert(item);
    if (!saved?.id) throw new Error('lookup insert returned no persisted row');
    return { item: saved, inserted: true };
  } catch (error) {
    if (error?.code !== '23505') throw error;
    const rows = await repo.findByBarcodes(barcodeCandidates(item.barcode));
    const unique = [...new Map(rows.map(row => [row.id, row])).values()];
    if (unique.length === 1) return { item: unique[0], inserted: false };
    throw new Error('lookup insert conflict did not resolve to one persisted barcode row');
  }
}

// Exact lookup wins. Only try checksum-validated equivalents on a definitive
// miss. A timeout or provider error is not evidence that the product is absent.
export async function findExactOffProduct(barcode, fetchBarcode, tryAliasOnUnavailable=false) {
  const codes = [...new Set([barcode, ...barcodeCandidates(barcode)])];
  let unavailable=false;
  for (const code of codes) {
    let response;
    try{response=await fetchBarcode(code);}catch(error){if(!tryAliasOnUnavailable)throw error;response={status:'unavailable'};}
    const { status, product } = response;
    if (status === 'missing') continue;
    if(status!=='found'){if(!tryAliasOnUnavailable)return {status:'unavailable'};unavailable=true;continue;}
    if (!product || typeof product.code !== 'string' || !codes.includes(product.code)) {
      return { status: 'identity_mismatch' };
    }
    return { status: 'found', product };
  }
  return { status: unavailable?'unavailable':'missing' };
}


// At most one retry per scan, same exact code, inside the original global deadline.
// Do not retry rate limits, explicit Retry-After, identity errors or uncertain timeouts.
export function boundedBarcodeFetch(request,signal,deadlineMs,now=Date.now){
  let retried=false;
  return async code=>{
    const first=await request(code);
    if(retried||signal.aborted||deadlineMs-now()<425||![502,503,504].includes(first.status)||first.headers.has('Retry-After'))return first;
    retried=true;
    void first.body?.cancel().catch(()=>{});
    return request(code);
  };
}
