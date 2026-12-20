import {createHash} from 'node:crypto';

const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'
 ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
// A catalog-wide panel identity is immutable. Ingredient amounts and recipe
// identity deliberately do not participate; coverage/precision differences do.
export function contentPinnedPanel({kind,ref,revision,panel_g,values,extended}){
 const panel={kind,ref,revision,panel_g,values,extended};
 const suffix=createHash('sha256').update(JSON.stringify(canonical(panel))).digest('hex').slice(0,20);
 return {...panel,revision:revision+'-content-'+suffix};
}
