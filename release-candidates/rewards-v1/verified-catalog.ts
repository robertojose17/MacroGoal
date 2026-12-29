import type {MonthlyPlan} from './lifecycle.ts';
// Read-only catalog observations Dec 29. No activation or provider credentials.
// Google Play's two active base plans share the same parent subscription.
export const GOOGLE_MONTHLY=Object.freeze({
  store:'android',rcProductId:'macrogoal_premium:01-monthly',storeProductId:'macrogoal_premium',
  basePlanId:'01-monthly',bundleOrPackage:'com.robertojose.macrogoal',
  rcCatalogProductId:'prod7318e57d54',rcAppId:'app51c1b3abb7'
} satisfies MonthlyPlan & {rcCatalogProductId:string;rcAppId:string});
export const APPLE_MONTHLY=Object.freeze({
  store:'ios',rcProductId:'Monthly_MG',storeProductId:'Monthly_MG',bundleOrPackage:'com.robertojose17.macrogoal',
  rcCatalogProductId:'prod90953f4a4c',rcAppId:'app48cb666b48'
} satisfies MonthlyPlan & {rcCatalogProductId:string;rcAppId:string});
export const RC_PROJECT='proj0d801cfa';
