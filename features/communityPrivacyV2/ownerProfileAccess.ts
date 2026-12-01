import type { CommunityPrivacyActivation } from './communityPrivacyRolloutController';
import type { InboxAuthSnapshot } from './supabaseInboxAuth';

/** An owner Profile remains available independently of this section's authority. */
export function ownerProfileCommunityKey(
  owner: string,
  activation: CommunityPrivacyActivation,
  reader: { active: boolean; auth: InboxAuthSnapshot },
  focused: boolean,
): string | null {
  if (!focused) return null;
  if (activation.status === 'disabled' && activation.mode === 'legacy') return activation.scopeKey;
  if (activation.status !== 'ready' || activation.actorId !== owner.toLowerCase()) return null;
  if (activation.mode === 'legacy') return activation.scopeKey;
  if (activation.mode !== 'protected' || !reader.active || reader.auth.status !== 'ready' ||
      reader.auth.session?.userId !== owner.toLowerCase()) return null;
  return `${activation.scopeKey}:${reader.auth.session.sessionKey}`;
}
