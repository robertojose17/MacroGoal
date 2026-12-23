// Preserve the measurement printed on this product. Never infer density or
// the size of an unspecified household measure, another unit or another item.
const clean=s=>s.normalize('NFKC').trim().replace(/\s+/g,' ');
const aliases=[
 ['mL',/^(?:ml|millilit(?:er|re)s?|mililitros?)$/i],['L',/^(?:l|lit(?:er|re)s?|litros?)$/i],
 ['fl oz',/^(?:fl\.?\s*(?:oz\.?|ounces?)|fluid ounces?|onzas? l[ií]quidas?)$/i],
 ['oz',/^(?:oz\.?|ounces?|onzas?)$/i],['lb',/^(?:lb[s]?\.?|pounds?|libras?)$/i],
 ['kg',/^(?:kg|kilograms?|kilogramos?)$/i],['mg',/^(?:mg|milligrams?|miligramos?)$/i],
 ['tbsp',/^(?:tbsp\.?|tablespoons?|cucharadas?)$/i],['tsp',/^(?:tsp\.?|teaspoons?|cucharaditas?)$/i],
 ['cup',/^(?:cups?|tazas?)$/i],['pt',/^(?:pt|pints?|pintas?)$/i],['qt',/^(?:qt|quarts?)$/i],['gal',/^(?:gal|gallons?|galones?)$/i],
];
const unsupported=/^(?:g|gram(?:s|os?)?|serving(?:s)?|porci[oó]n(?:es)?|per|about|approx|½)$/i;
export function parseLabelMeasure(label) {
 if(typeof label!=='string'||label.length>160||/[<>≤≥~%]/.test(label))return null;
 const s=clean(label);
 // A literal primary number + unit with an optional printed equivalent in
 // parentheses. The equivalent is explanatory, not permission to convert.
 const match=s.match(/^((?:\d+\s+)?\d+\s*[/⁄]\s*\d+|\d+(?:[.,]\d+)?|[.,]\d+)\s*([\p{L}][\p{L}\p{M} .'-]{0,38}?)(?:\s*\([^()]{1,50}\))?$/u);
 if(!match)return null;
 const val=clean(match[1]).replace(/⁄/g,'/').replace(/\s*\/\s*/g,'/');
 let amount;
 if(val.includes('/')){
   const f=val.split(' '),[n,d]=(f.at(-1)||'').split('/').map(Number);
   amount=(f.length===2?Number(f[0]):0)+n/d;
 }else amount=Number(val.replace(',','.'));
 if(!(Number.isFinite(amount)&&amount>0&&amount<=10000))return null;
 const unitText=clean(match[2]);
 if(unsupported.test(unitText)||/\b(?:or|and|o|y|about|approximately|aproximad|each|por|per)\b/i.test(unitText))return null;
 const known=aliases.find(([,re])=>re.test(unitText));
 const unit=known?known[0]:unitText;
 return {amount,unit};
}
export function measureBasis(portion){
  if(!portion||typeof portion.label!=='string')return null;
  if(Number.isFinite(portion.ml)&&portion.ml>0&&portion.ml<=10000&&!portion.measure)return {amount:portion.ml,unit:'mL'};
  const parsed=parseLabelMeasure(portion.label);
  if(portion.ml!=null||!parsed||!portion.measure||parsed.amount!==portion.measure.amount||parsed.unit!==portion.measure.unit)return null;
  return parsed;
}
