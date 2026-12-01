import { authEntryDeadline } from '@/utils/authEntryDeadline';
import { supabase } from '@/lib/supabase/client';

type OwnedRequest<T> = PromiseLike<T> & {
  setHeader: (name: string, value: string) => PromiseLike<T>;
};

export type OwnerProfileReadAccess = {
  user: NonNullable<Awaited<ReturnType<typeof supabase.auth.getUser>>['data']['user']>;
  request: <R>(query: OwnedRequest<R>) => Promise<R>;
  assertCurrent: () => void;
};

export async function withOwnerProfileReads<T>(
  owner: string,
  signal: AbortSignal,
  current: () => boolean,
  work: (access: OwnerProfileReadAccess) => Promise<T>,
): Promise<T> {
  const deadline = 6000;
  const unavailable = () => new Error('Profile data is unavailable.');
  const assertCurrent = () => {
    if (!current() || signal.aborted) throw unavailable();
  };

  assertCurrent();
  const source = await authEntryDeadline(supabase.auth.getSession(), deadline);
  assertCurrent();
  const session = source?.data.session;
  if (source?.error || session?.user.id !== owner || session.user.is_anonymous === true || !session.access_token) throw unavailable();
  const resolved = await authEntryDeadline(supabase.auth.getUser(session.access_token), deadline);
  assertCurrent();
  const user = resolved?.data.user;
  if (resolved?.error || user?.id !== owner || user.is_anonymous === true) throw unavailable();

  const result = await work({
    user,
    assertCurrent,
    async request<R>(query: OwnedRequest<R>): Promise<R> {
      assertCurrent();
      // Each personal request is both owner-filtered by its caller and pinned to the
      // JWT just verified above; a later global login cannot retarget the request.
      const pinned = query.setHeader('Authorization', `Bearer ${session.access_token}`);
      // The current SDK retains abortSignal at runtime after maybeSingle(),
      // although that method's declared result narrows to PostgrestBuilder.
      if (!('abortSignal' in pinned) || typeof pinned.abortSignal !== 'function') throw unavailable();
      const answer = await authEntryDeadline(pinned.abortSignal(signal) as PromiseLike<R>, deadline);
      assertCurrent();
      if (answer === undefined) throw unavailable();
      return answer;
    },
  });
  assertCurrent();
  return result;
}
