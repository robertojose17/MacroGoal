import { createPrivateKey, randomUUID, sign } from 'node:crypto';
type AuthorizedClaim = {
  owner: string; lineage: string; cycleId: string;
  bundleId: string; productId: string; offerId: string; appAccountToken: string;
  state: 'awaiting_apple'; verifiedProductionMonthly: true;
  verifiedZeroOffer: true; claimDeadlineMs: number;
};
// Call only after durable owner/lineage/cycle claim reservation and store validation.
// Do not accept an arbitrary client-selected product, offer or app account token.
export function signReservedAppleOffer(claim: AuthorizedClaim,keyId:string,privatePkcs8Pem:string,nowMs:number=Date.now(),nonce:string=randomUUID()){
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  if(claim.state!=='awaiting_apple'||claim.verifiedProductionMonthly!==true||claim.verifiedZeroOffer!==true||
     !uuid.test(claim.owner)||!uuid.test(claim.appAccountToken)||claim.owner!==claim.appAccountToken||!uuid.test(nonce)||!claim.lineage||!claim.cycleId||
     !Number.isSafeInteger(nowMs)||!Number.isSafeInteger(claim.claimDeadlineMs)||nowMs>=claim.claimDeadlineMs)
    throw Error('reward_claim_not_authorized');
  const parts=[claim.bundleId,keyId,claim.productId,claim.offerId,claim.appAccountToken,nonce,String(nowMs)];
  if(parts.some(x=>!x || x.includes('\u2063'))) throw Error('reward_offer_invalid');
  const key=createPrivateKey(privatePkcs8Pem);
  if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1') throw Error('reward_signing_key_invalid');
  const signature=sign('sha256',Buffer.from(parts.join('\u2063'),'utf8'),{key,dsaEncoding:'der'}).toString('base64');
  return {identifier:claim.offerId,keyIdentifier:keyId,nonce,timestamp:nowMs,signature};
}
