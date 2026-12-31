const assert=require('node:assert/strict');
const get=new Function("function getAmountUSD(event) {\n  // Official RevenueCat promotional grants are free, never sales.\n  if (event.store === 'PROMOTIONAL' || event.period_type === 'PROMOTIONAL') return 0;\n  // A zero, missing, negative or malformed provider price is not a paid\n  // transaction. Do not manufacture revenue for an earned free period.\n  const raw = event.price_in_purchased_currency;\n  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0;\n}\n\n\nreturn getAmountUSD;")();
for(const price of [0,-1,undefined,null,'9.99',NaN,Infinity])assert.equal(get({price_in_purchased_currency:price,product_id:'Monthly_MG'}),0);
assert.equal(get({price_in_purchased_currency:9.99}),9.99);
assert.equal(get({price_in_purchased_currency:49.99,store:'PROMOTIONAL'}),0);
console.log('9 zero/positive/promotional price cases passed');
