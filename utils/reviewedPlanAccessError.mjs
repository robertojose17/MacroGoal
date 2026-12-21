/** Only the exact entitlement response gets the subscription-specific explanation. */
export async function isReviewedPremiumRequired(error) {
  const response = error?.context;
  if (response?.status !== 403 || typeof response.clone !== 'function') return false;
  try {
    const body = await response.clone().json();
    return body?.error === 'premium_required';
  } catch { return false; }
}
