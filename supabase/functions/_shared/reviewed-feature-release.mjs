// Staged code must not route real users into a partially configured feature.
export const reviewedAcknowledgement='2026-12-19-macrogoal-v1';
const reviewedServingEnabled=false;
export const isReviewedReleaseAcknowledged=(read)=>reviewedServingEnabled && read('REVIEWED_RELEASE_ACK')===reviewedAcknowledgement;
export const isReviewedFeatureEnabled=(read,flag)=>isReviewedReleaseAcknowledged(read)&&read(flag)==='true';
