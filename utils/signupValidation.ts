/** Reject only clearly malformed input; Supabase remains authoritative. */
export function normalizeSignupEmail(value: string): string {
  return value.trim().toLowerCase();
}
export function signupEmailLooksPlausible(value: string): boolean {
  const at = value.lastIndexOf('@');
  return at > 0 && at < value.length - 1 && !/\s/.test(value) &&
    (value.indexOf('@') === at || value.startsWith('"'));
}
// Do not classify by raw provider message, expose address existence, or log PII.
export function signupFailureClass(error: unknown): 'validation' | 'other' {
  return typeof error === 'object' && error !== null &&
    'code' in error && error.code === 'validation_failed' ? 'validation' : 'other';
}
