// Only explicit missing/invalid required data can make a canonical row
// subordinate to a same-GTIN measured entry. Never write into food_items here.
export function usableWeightRecord(row) {
 const usable=(n)=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
 const basics=['calories','protein','carbs','fat'];
 return !!row&&basics.every(k=>usable(row[k]))&&
   (row.macros_per==null||row.macros_per==='100g'||
    (row.macros_per==='serving'&&usable(row.serving_size)&&row.serving_size>0));
}
