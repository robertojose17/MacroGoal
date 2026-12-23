export function scaleNutritionPanel(values, basisAmount, basisUnit, amount, unit) {
  if(!values||typeof values!=="object"||Array.isArray(values)||
    !["g","mL","each"].includes(unit)||basisUnit!==unit||
    !Number.isFinite(basisAmount)||basisAmount<=0||!Number.isFinite(amount)||amount<0)
    throw new TypeError("invalid_nutrition_basis");
  const ratio=amount/basisAmount;
  if(!Number.isFinite(ratio))throw new TypeError("invalid_nutrition_ratio");
  return Object.fromEntries(Object.entries(values).map(([name,value])=>{
    if(value===null)return [name,null];
    const product=value*amount;
    const scaled=Number.isFinite(product)? product/basisAmount : value*ratio;
    if(!Number.isFinite(value)||value<0||!Number.isFinite(scaled))throw new TypeError("invalid_nutrient");
    return [name,scaled];
  }));
}

export function summarizeNutritionPanels(rows, servings=1) {
  if(!Array.isArray(rows)||!rows.length||!Number.isFinite(servings)||servings<=0)
    throw new TypeError("invalid_nutrition_portion");
  const out={};
  for(const key of new Set(rows.flatMap(Object.keys))){
    let known=0, missing=0;
    for(const row of rows){
      if(!Object.hasOwn(row,key)||row[key]===null){missing++;continue;}
      const value=row[key];if(!Number.isFinite(value)||value<0)throw new TypeError("invalid_nutrient");
      known+=value;
    }
    if(!Number.isFinite(known/servings))throw new TypeError("invalid_nutrition_total");
    Object.defineProperty(out,key,{enumerable:true,value:{value:missing?null:known/servings,known:known/servings,complete:missing===0}});
  }
  return out;
}
