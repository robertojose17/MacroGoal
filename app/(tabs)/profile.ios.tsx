import { getAppLocale } from '@/lib/localization';
import { ConfiguredFollowerActions } from '@/features/communityPrivacyV2/ConfiguredFollowerActions';
import { OnboardingEntry } from '@/features/onboarding/entryContext';
import { mayOpenTabs } from '@/features/onboarding/entryGate';
import { withOwnerProfileReads, type OwnerProfileReadAccess } from '@/features/onboarding/ownerProfileReads';
import { ownerProfileCommunityKey } from '@/features/communityPrivacyV2/ownerProfileAccess';
import { getCommunityPrivacyActivation, revalidateCommunityPrivacyOwner, useCommunityPrivacyRollout, withCommunityPrivacyScope } from '@/features/communityPrivacyV2/communityPrivacyRollout';
import type { CommunityPrivacyScope } from '@/features/communityPrivacyV2/communityPrivacyRollout';
import { remainingCommunityReads } from '@/features/communityPrivacyV2Compatibility/configuredRemainingReads';
import { useProtectedReaderSnapshot } from '@/features/communityPrivacyV2Compatibility/ProtectedReaderBoundary';

import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { acceptedGoalSnapshot, type ActiveGoal } from '@/utils/activeGoal';
import React, { useState, useCallback, useContext, useRef, useMemo, useLayoutEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  Modal,
  Image,
  FlatList,
  ImageSourcePropType,
  Alert,
  Platform,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { useColorScheme } from '@/hooks/useColorScheme';
import { IconSymbol } from '@/components/IconSymbol';
import { supabase } from '@/lib/supabase/client';
import { usePremium } from '@/hooks/usePremium';
import ProgressCircle from '@/components/ProgressCircle';
import { toLocalDateString } from '@/utils/dateUtils';
import { profileNutritionAverage, profileNutritionByDate, type ProfileNutritionTotals } from '@/utils/profileNutritionTotals';
import CalendarDateRangePicker from '@/components/CalendarDateRangePicker';
import { calcDailyScore } from '@/utils/consistencyMath';
import FeedPostCard from '@/components/social/FeedPostCard';
import { toggleLike, savePost, unsavePost } from '@/utils/socialApi';

function resolveImageSource(source: string | number | ImageSourcePropType | undefined): ImageSourcePropType {
  if (!source) return { uri: '' };
  if (typeof source === 'string') return { uri: source };
  return source as ImageSourcePropType;
}

function relativeTime(dateStr: string, t: TFunction): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diffMs = now - then;
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return t('localization.profileUi.justNow');
  if (diffMins < 60) return t('localization.profileUi.minutesAgo', { count: diffMins });
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return t('localization.profileUi.hoursAgo', { count: diffHours });
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return t('localization.profileUi.daysAgo', { count: diffDays });
  return new Date(dateStr).toLocaleDateString(getAppLocale(), { month: 'short', day: 'numeric' });
}

type FollowUser = {
  id: string;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
};

type FollowModalType = 'followers' | 'following' | null;
type NutritionRange = 'today' | '7d' | '30d' | 'custom';
type OwnerDisplayProfile = {
  id: string;
  name?: string;
  full_name?: string | null;
  username?: string | null;
  bio?: string | null;
  avatar_url?: string | null;
  user_type?: string | null;
  created_at?: string | null;
};


function MacroSummaryRowCompact({ label, eaten, goal, color, isDark }: any) {
  const { t } = useTranslation();
  const percentage = typeof eaten === 'number' && typeof goal === 'number' && goal > 0 ? Math.min((eaten / goal) * 100, 100) : 0;
  return (
    <View style={styles.macroSummaryRowCompact}>
      <Text style={[styles.macroSummaryLabelCompact, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
        {label}
      </Text>
      <View style={styles.macroSummaryBarContainer}>
        <View style={[styles.macroSummaryBarBackground, { backgroundColor: isDark ? colors.borderDark : colors.border }]}>
          <View style={[styles.macroSummaryBarFill, { width: `${percentage}%` as any, backgroundColor: color }]} />
        </View>
        <Text style={[styles.macroSummaryProgressCompact, { color: isDark ? colors.textDark : colors.text }]}>
          {eaten ?? '--'}
          {' / '}
          {goal ?? '—'}
          {t('localization.profileUi.grams')}
        </Text>
      </View>
    </View>
  );
}

async function scopedAcceptedConnectionCount(scope: CommunityPrivacyScope, actorId: string, direction: 'followers' | 'following') {
  try {
    const rows = await remainingCommunityReads.connections(actorId, direction, scope.signal);
    scope.assertCurrent();
    return { count: rows.length, error: null };
  } catch {
    scope.assertCurrent();
    return { count: null, error: new Error('Accepted connections are unavailable.') };
  }
}

export default function ProfileScreen() {
  const { owner, gate } = useContext(OnboardingEntry);
  return owner && mayOpenTabs(owner, gate) ? <OwnerProfileBody key={owner} owner={owner} /> : null;
}

function OwnerProfileBody({ owner }: { owner: string }) {
  const activation = useCommunityPrivacyRollout();
  const privacyProtected = activation.mode === 'protected';
  const reader = useProtectedReaderSnapshot(privacyProtected && activation.actorId === owner.toLowerCase());
  const focused = useIsFocused();
  const ownerDenied = useRef(false);
  const ownerAbort = useRef(new AbortController());
  const [ownerAuthorized, setOwnerAuthorized] = useState(true);
  const communityKey = ownerAuthorized ? ownerProfileCommunityKey(owner, activation, reader, focused) : null;
  const communityEpoch = useMemo(() => communityKey ? Symbol(communityKey) : null, [communityKey]);
  const currentCommunityEpoch = useRef<symbol | null>(null);
  const [appliedCommunityEpoch, setAppliedCommunityEpoch] = useState<symbol | null>(null);
  const communityVisible = communityEpoch !== null && appliedCommunityEpoch === communityEpoch;
  const communityRead = useRef(0);
  const router = useRouter();
  const { t } = useTranslation();
  const TOOLTIP_CONTENT: Record<string, { title: string; description: string }> = {
    streak: { title: t('localization.profileUi.streakTitle'), description: t('localization.profileUi.streakDescription') },
    best: { title: t('localization.profileUi.bestTitle'), description: t('localization.profileUi.bestDescription') },
    score: { title: t('localization.profileUi.scoreTitle'), description: t('localization.profileUi.scoreDescription') },
    member: { title: t('localization.profileUi.memberTitle'), description: t('localization.profileUi.memberDescription') },
  };
  const connectionNavigation = useRef(false);
  const profileFocused = useRef(true);
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const { isPremium, ownerId: premiumOwner } = usePremium();
  const [streakData, setStreakData] = useState<{ current_streak: number; longest_streak: number } | null>(null);
  const currentStreak = streakData?.current_streak ?? 0;
  const bestStreak = streakData?.longest_streak ?? 0;

  const [ownerProfile, setUser] = useState<OwnerDisplayProfile | null>(null);
  // This is the real layout even while its personal fields are loading; it
  // never substitutes a separate Account/Community placeholder.
  const user: OwnerDisplayProfile = ownerProfile ?? { id: owner };
  const [refreshing, setRefreshing] = useState(false);

  // Stats
  const [postsCount, setPostsCount] = useState<number | null>(null);
  const [followersCount, setFollowersCount] = useState<number | null>(null);
  const [followingCount, setFollowingCount] = useState<number | null>(null);

  // Consistency score (30-day)
  const [consistencyScore, setConsistencyScore] = useState<number | null>(null);

  // Posts feed
  const [posts, setPosts] = useState<any[]>([]);
  const [postsState, setPostsState]=useState<'loading'|'ready'|'unavailable'>('loading');
  const currentUserId = owner;
  const postActionLocks = useRef(new Set<string>());
  const postActionUncertain = useRef(new Set<string>());

  // Follow modal
  const [followerActionTarget, setFollowerActionTarget] = useState<{ id: string; name: string } | null>(null);
  const followerActionNavigation = useRef(false);
  const followerCountRefresh = useRef(0);
  const [followModalType, setFollowModalType] = useState<FollowModalType>(null);
  const [followModalUsers, setFollowModalUsers] = useState<FollowUser[]>([]);
  const [followModalLoading, setFollowModalLoading] = useState(false);

  const [followReadError, setFollowReadError] = useState(false);
  const followReadSequence = useRef(0);
  const followReadAbort = useRef<AbortController | null>(null);

  // Nutrition card
  const [nutritionTotals, setNutritionTotals] = useState<ProfileNutritionTotals | null>(null);
  const [goal, setGoal] = useState<ActiveGoal | null>(null);
  const profileRead = useRef(0);
  const nutritionRead = useRef(0);
  const scoreRead = useRef(0);
  const latestProfileLoad = useRef<(() => Promise<void>) | null>(null);

  // Range selector
  const [nutritionRange, setNutritionRange] = useState<NutritionRange>('today');
  const [customStartDate, setCustomStartDate] = useState<Date>(new Date());
  const [customEndDate, setCustomEndDate] = useState<Date>(new Date());
  const [showRangePicker, setShowRangePicker] = useState(false);
  const [rangeDayCount, setRangeDayCount] = useState(1);
  const [rangeDropdownOpen, setRangeDropdownOpen] = useState(false);

  // Tooltip
  const [tooltipKey, setTooltipKey] = useState<string | null>(null);

  // Avatar upload
  const [avatarUploading, setAvatarUploading] = useState(false);



  const bgColor = isDark ? colors.backgroundDark : colors.background;
  const cardBg = isDark ? colors.cardDark : colors.card;
  const textColor = isDark ? colors.textDark : colors.text;
  const secondaryText = isDark ? colors.textSecondaryDark : colors.textSecondary;
  const borderColor = isDark ? colors.borderDark : colors.border;
  const cardBorderColor = isDark ? colors.cardBorderDark : colors.cardBorder;

  const ownerIsCurrent = () => profileFocused.current && !ownerDenied.current && !ownerAbort.current.signal.aborted;
  const personal = <T,>(work: Parameters<typeof withOwnerProfileReads<T>>[3]) =>
    withOwnerProfileReads(owner, ownerAbort.current.signal, ownerIsCurrent, work);

  const communityIsCurrent = (epoch = communityEpoch) => !ownerDenied.current && epoch !== null &&
    currentCommunityEpoch.current === epoch && getCommunityPrivacyActivation().scopeKey === activation.scopeKey;

  const withOwnCommunity = async <T,>(work: (scope: CommunityPrivacyScope) => Promise<T>): Promise<T> => {
    const epoch = communityEpoch;
    const assertReader = () => {
      if (!communityIsCurrent(epoch)) throw new Error('Community data is unavailable.');
    };
    assertReader();
    return withCommunityPrivacyScope(async scope => {
      const assertCurrent = () => { assertReader(); scope.assertActor(owner); };
      assertCurrent();
      const scoped = async (owned?: OwnerProfileReadAccess) => work({
        ...scope, assertCurrent,
        async request(query) {
          assertCurrent();
          const response = await (owned ? owned.request(query) : scope.request(query));
          assertCurrent();
          return response;
        },
      });
      // A build with the rollout explicitly disabled uses the old reader only
      // after its own authenticated owner check; never use an anonymous query.
      const result = scope.activation.status === 'disabled'
        ? await personal(owned => scoped(owned))
        : await scoped();
      assertCurrent();
      return result;
    }, activation.scopeKey);
  };

  // Fetch nutrition data for a given date range
  const loadNutritionData = async (
    scope: OwnerProfileReadAccess,
    range: NutritionRange,
    customStart?: Date,
    customEnd?: Date,
  ) => {
    const revision = ++nutritionRead.current;
    setNutritionTotals(null);
    const today = new Date();
    let startDateStr: string;
    let endDateStr: string;
    let dayCount = 1;

    if (range === 'today') {
      startDateStr = toLocalDateString(today);
      endDateStr = startDateStr;
      dayCount = 1;
    } else if (range === '7d') {
      const start = new Date(today);
      start.setDate(start.getDate() - 6);
      startDateStr = toLocalDateString(start);
      endDateStr = toLocalDateString(today);
      dayCount = 7;
    } else if (range === '30d') {
      const start = new Date(today);
      start.setDate(start.getDate() - 29);
      startDateStr = toLocalDateString(start);
      endDateStr = toLocalDateString(today);
      dayCount = 30;
    } else {
      // custom
      const s = customStart ?? customStartDate;
      const e = customEnd ?? customEndDate;
      startDateStr = toLocalDateString(s);
      endDateStr = toLocalDateString(e);
      const msPerDay = 1000 * 60 * 60 * 24;
      dayCount = Math.max(1, Math.round((e.getTime() - s.getTime()) / msPerDay) + 1);
    }

    console.log('[Profile] loadNutritionData — range:', range, 'start:', startDateStr, 'end:', endDateStr, 'days:', dayCount);

    const query = supabase
      .from('meals')
      .select(`
        id, meal_type, date,
        meal_items (
          id, food_id, food_item_id, quantity, calories, protein, carbs, fats, fiber,
          serving_description, grams, logged_at, food_name, food_brand, is_scheduled,
          food_items!meal_items_food_item_id_fkey (
            id, name, brand, calories, protein, carbs, fat, fiber, serving_size, macros_per
          )
        )
      `)
      .eq('user_id', owner)
      .gte('date', startDateStr)
      .lte('date', endDateStr);

    const { data: mealsData, error: mealsError } = await scope.request(query);
    scope.assertCurrent();
    if (!profileFocused.current || revision !== nutritionRead.current || !ownerIsCurrent()) return;
    if (mealsError) throw new Error('Nutrition unavailable');
    console.log('[Profile] loadNutritionData — meals query:', `${mealsData?.length ?? 0} meals`);

    setNutritionTotals(profileNutritionAverage(mealsData, dayCount));
    setRangeDayCount(dayCount);

  };

  const loadConsistencyScore = async (scope: OwnerProfileReadAccess) => {
    const revision = ++scoreRead.current;
    try {
      const today = new Date();
      const start = new Date(today);
      start.setDate(start.getDate() - 29);
      const startStr = toLocalDateString(start);
      const endStr = toLocalDateString(today);

      const [mealsRes, goalsRes] = await Promise.all([
        scope.request(supabase
          .from('meals')
          .select('date, meal_items(calories, protein, carbs, fats, fiber, grams, is_scheduled, food_items!meal_items_food_item_id_fkey(calories, protein, carbs, fat, fiber, serving_size, macros_per))')
          .eq('user_id', owner)
          .gte('date', startStr)
          .lte('date', endStr)),
        scope.request(supabase
          .from('goals')
          .select('daily_calories, protein_g')
          .eq('user_id', owner)
          .eq('is_active', true)
          .maybeSingle()),
      ]);
      scope.assertCurrent();

      if (!profileFocused.current || revision !== scoreRead.current || !ownerIsCurrent()) return;
      console.log('[Profile] loadConsistencyScore — meals:', mealsRes.error ? mealsRes.error.message : `${mealsRes.data?.length ?? 0} meals`, 'goals:', goalsRes.error ? goalsRes.error.message : 'ok');

      const calorieTarget = goalsRes.data?.daily_calories;
      const proteinTarget = goalsRes.data?.protein_g;
      if (mealsRes.error || goalsRes.error || typeof calorieTarget !== 'number' || !Number.isFinite(calorieTarget) || calorieTarget <= 0 || typeof proteinTarget !== 'number' || !Number.isFinite(proteinTarget) || proteinTarget < 0) {
        setConsistencyScore(null); return;
      }

      const byDate = profileNutritionByDate(mealsRes.data);
      if (!byDate) { setConsistencyScore(null); return; }

      // Score each of the 30 days
      let totalScore = 0;
      for (let i = 0; i < 30; i++) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        const key = toLocalDateString(d);
        const dayData = byDate[key];
        const hasTracking = !!dayData;
        const dayCals = dayData?.calories ?? 0;
        const dayProt = dayData?.protein ?? 0;
        totalScore += calcDailyScore(hasTracking, dayCals, calorieTarget, dayProt, proteinTarget);
      }

      const avg = Math.round(totalScore / 30);
      console.log('[Profile] loadConsistencyScore — 30-day avg score:', avg);
      setConsistencyScore(avg);
    } catch (err) {
      scope.assertCurrent();
      if (profileFocused.current && revision === scoreRead.current && ownerIsCurrent()) setConsistencyScore(null);
      console.error('[Profile] loadConsistencyScore — error:', err);
    }

  };

  const loadData = async () => {
    if (!ownerIsCurrent()) { setRefreshing(false); return; }
    const revision = ++profileRead.current;
    ++nutritionRead.current; ++scoreRead.current;
    const isCurrent = () => ownerIsCurrent() && revision === profileRead.current;
    // Personal reads and UI do not depend on the rollout or secondary reader.
    try {
      await personal(async scope => {
        if (!isCurrent()) return;
        const metadataName = scope.user.user_metadata.full_name;
        const base: OwnerDisplayProfile = { id: owner, created_at: scope.user.created_at,
          name: typeof metadataName === 'string' ? metadataName : undefined };
        setUser(previous => previous ?? base);
        await Promise.allSettled([
          scope.request(supabase.from('users').select('id,full_name,username,avatar_url,bio,user_type,created_at').eq('id', owner).maybeSingle())
            .then(result => {
              if (isCurrent() && !result.error && result.data?.id === owner) setUser({ ...base, ...result.data });
            }),
          scope.request(supabase.from('goals').select('*').eq('user_id', owner).eq('is_active', true).maybeSingle())
            .then(result => {
              if (!isCurrent() || result.error) return;
              const row = result.data;
              if (!row || row.user_id !== owner || row.is_active !== true) { setGoal(null); return; }
              try { acceptedGoalSnapshot(row); setGoal(row); } catch { setGoal(null); }
            }),
          scope.request(supabase.from('user_xp').select('user_id,current_streak,longest_streak').eq('user_id', owner).maybeSingle())
            .then(result => {
              if (isCurrent() && !result.error && result.data?.user_id === owner) {
                setStreakData({ current_streak: result.data.current_streak ?? 0, longest_streak: result.data.longest_streak ?? 0 });
              }
            }),
          loadNutritionData(scope, nutritionRange, customStartDate, customEndDate),
          loadConsistencyScore(scope),
        ]);
      });
    } catch { /* Keep the real same-owner UI available on transient read errors. */ }
    finally { if (isCurrent()) setRefreshing(false); }
  };

  const loadCommunity = async () => {
    if (!communityIsCurrent()) return;
    const revision = ++communityRead.current;
    const isCurrent = () => communityIsCurrent() && revision === communityRead.current;
    const followerCountSequence = privacyProtected ? ++followerCountRefresh.current : 0;
    setPostsState('loading');
    return withOwnCommunity(async scope => {
    try {
      const [postsResult,followersResult,followingResult]=await Promise.all([
        scope.request(supabase.from('social_posts').select('id', { count: 'exact', head: true }).eq('user_id', owner)),
        privacyProtected ? scopedAcceptedConnectionCount(scope, owner, 'followers') : scope.request(supabase.from('social_follows').select('id', { count: 'exact', head: true }).eq('following_id', owner)),
        privacyProtected ? scopedAcceptedConnectionCount(scope, owner, 'following') : scope.request(supabase.from('social_follows').select('id', { count: 'exact', head: true }).eq('follower_id', owner)),
      ]);
      scope.assertCurrent();
      if (!isCurrent()) return;

      setPostsCount(postsResult.error ? null : (postsResult.count ?? 0));
      if (!privacyProtected || followerCountSequence === followerCountRefresh.current) {
        setFollowersCount(privacyProtected ? followersResult.count : (followersResult.error ? 0 : (followersResult.count ?? 0)));
      }
      setFollowingCount(privacyProtected ? followingResult.count : (followingResult.error ? 0 : (followingResult.count ?? 0)));

      // Load posts feed
      const { data: postsData, error: postsError } = await scope.request(supabase
        .from('social_posts')
        .select('id, user_id, content, image_url, created_at, likes_count, comments_count, is_public, post_type, post_type_v2, meal_photo_url, meal_calories, meal_protein, meal_carbs, meal_fat, meal_servings, meal_recipe_id, meal_recipe_data, question_title, progress_stats, is_pinned, is_founder_post, saves_count, auto_post_type, streak_days, weekly_recap_score, weekly_recap_days_tracked, weekly_recap_week_start, weekly_recap_day_flags, weight_goal_pct, edu_headline, edu_body, edu_example, edu_week, author:users!user_id(id, username, full_name, avatar_url)')
        .eq('user_id', owner)
        .order('created_at', { ascending: false })
        .limit(50));
      scope.assertCurrent();
      if (!isCurrent()) return;

      console.log('[Profile] loadData — posts feed:', postsError ? postsError.message : `${postsData?.length ?? 0} posts`);
      if (postsError) throw postsError;
      const ownPosts = (postsData ?? []).filter(post => post.user_id === owner);
      const ids = ownPosts.map(post => post.id);
      const [likes, saves] = ids.length ? await Promise.all([
        scope.request(supabase.from('social_post_likes').select('post_id').eq('user_id', owner).in('post_id', ids)),
        scope.request(supabase.from('social_post_saves').select('post_id').eq('user_id', owner).in('post_id', ids)),
      ]) : [{ data: [], error: null }, { data: [], error: null }];
      scope.assertCurrent();
      if (!isCurrent()) return;
      if (likes.error || saves.error) throw new Error('Post action status unavailable');
      const likedIds = new Set(likes.data?.map(row => row.post_id));
      const savedIds = new Set(saves.data?.map(row => row.post_id));
      setPosts(ownPosts.map(post => ({ ...post, liked_by_me: likedIds.has(post.id), saved_by_me: savedIds.has(post.id) })));
      setPostsState('ready');
      postActionUncertain.current.clear();
    } catch (err) {
      if (isCurrent()) setPostsState('unavailable');
      console.error('[Profile] loadData — unexpected error:', err);
    }
    }).catch(() => { if (isCurrent()) setPostsState('unavailable'); });
  };

  latestProfileLoad.current = loadData;
  const latestCommunityLoad = useRef(loadCommunity);
  latestCommunityLoad.current = loadCommunity;

  // Scope cleanup invalidates actual requests and removes old protected state.
  // Rendering also compares the epoch, so a render before this effect cannot
  // reuse previous counts, posts, modals or relationship identities.
  useLayoutEffect(() => {
    currentCommunityEpoch.current = communityEpoch;
    ++communityRead.current;
    setPosts([]); setPostsCount(null); setFollowersCount(null); setFollowingCount(null);
    setFollowModalType(null); setFollowModalUsers([]); setFollowModalLoading(false); setFollowReadError(false);
    setFollowerActionTarget(null); postActionLocks.current.clear(); postActionUncertain.current.clear();
    connectionNavigation.current = false;
    followerActionNavigation.current = false;
    setPostsState('loading');
    setAppliedCommunityEpoch(communityEpoch);
    if (communityEpoch) void latestCommunityLoad.current();
    return () => {
      currentCommunityEpoch.current = null;
      ++communityRead.current; ++followerCountRefresh.current; ++followReadSequence.current;
      followReadAbort.current?.abort();
    };
  }, [communityEpoch]);

  useLayoutEffect(() => {
    // This callback may execute while Supabase holds its auth lock. It only
    // invalidates synchronously; focused effects schedule the next read.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const denied = event === 'SIGNED_OUT' || session?.user.id !== owner || session.user.is_anonymous === true;
      if (ownerDenied.current === denied) return;
      ownerDenied.current = denied;
      setOwnerAuthorized(!denied);
      if (denied) {
        ownerAbort.current.abort();
        currentCommunityEpoch.current = null;
        ++profileRead.current; ++nutritionRead.current; ++scoreRead.current; ++communityRead.current;
        setUser(null); setGoal(null); setNutritionTotals(null); setConsistencyScore(null); setStreakData(null);
      } else {
        ownerAbort.current = new AbortController();
      }
    });
    return () => { subscription.unsubscribe(); ownerDenied.current = true; ownerAbort.current.abort(); };
  }, [owner]);

  useFocusEffect(useCallback(() => {
    profileFocused.current = true;
    if (!ownerDenied.current && ownerAbort.current.signal.aborted) ownerAbort.current = new AbortController();
    if (getCommunityPrivacyActivation().status === 'error') revalidateCommunityPrivacyOwner(owner);
    return () => {
      profileFocused.current = false;
      ownerAbort.current.abort();
      ++profileRead.current; ++nutritionRead.current; ++scoreRead.current;
    };
  }, [owner]));

  useFocusEffect(useCallback(() => {
    if (ownerAuthorized) void latestProfileLoad.current?.();
  }, [ownerAuthorized, nutritionRange, customStartDate, customEndDate]));

  const handleOwnPostAction = async (postId: string, currentValue: boolean, kind: 'like' | 'save') => {
    const revision = communityRead.current, epoch = communityEpoch;
    if (!communityVisible || !communityIsCurrent(epoch) || !posts.some(post => post.id === postId && post.user_id === owner)) return;
    const key = `${communityKey}:${owner}:${postId}`;
    if (postActionLocks.current.has(key) || postActionUncertain.current.has(key)) return;
    postActionLocks.current.add(key);
    const current = () => communityIsCurrent(epoch) && communityRead.current === revision;
    try {
      if (kind === 'like') {
        const result = await toggleLike(postId, currentValue, owner);
        if (current()) setPosts(previous => previous.map(post => post.id === postId ? { ...post, liked_by_me: result.liked, likes_count: result.likes_count } : post));
      } else {
        const result = await (currentValue ? unsavePost(postId, owner) : savePost(postId, owner));
        if (current()) setPosts(previous => previous.map(post => post.id === postId ? { ...post, saved_by_me: result.saved, saves_count: result.saves_count } : post));
      }
    } catch {
      if (!current()) return;
      postActionUncertain.current.add(key);
      Alert.alert(t('common.error'), 'The result could not be verified. Refresh before trying again.');
    } finally { postActionLocks.current.delete(key); }
  };

  const onRefresh = () => {
    console.log('[Profile] pull-to-refresh triggered');
    setRefreshing(true);
    void loadData();
    void loadCommunity();
  };

  const handleRangeChange = (range: NutritionRange) => {
    if (!ownerIsCurrent()) return;
    if (range === 'custom') setShowRangePicker(true);
    else setNutritionRange(range);
  };

  const handleCustomRangeSelect = (startDate: Date, endDate: Date) => {
    if (!ownerIsCurrent()) return;
    setCustomStartDate(startDate);
    setCustomEndDate(endDate);
    setNutritionRange('custom');
  };

  const openFollowModal = async (type: FollowModalType) => {
    return withOwnCommunity(async scope => {
    if (!communityVisible || !type) return;
    connectionNavigation.current = false;
    console.log('[Profile] openFollowModal — type:', type, 'user_id:', user.id);
    setFollowModalType(type);
    setFollowModalLoading(true);
    setFollowModalUsers([]);
    setFollowReadError(false);
    const sequence = ++followReadSequence.current;
    const current = () => communityIsCurrent() && sequence === followReadSequence.current;
    try {
      if (privacyProtected) {
        followReadAbort.current?.abort();
        const request = new AbortController();
        scope.signal.addEventListener('abort', () => request.abort(), { once: true });
        followReadAbort.current = request;
        try {
          const identities = await remainingCommunityReads.connections(user.id, type, request.signal);
      scope.assertCurrent();
          if (!request.signal.aborted && current()) { setFollowModalUsers(identities); if (type === 'followers') { ++followerCountRefresh.current; setFollowersCount(identities.length); } }
        } catch {
          if (!request.signal.aborted && current()) { setFollowModalUsers([]); setFollowReadError(true); }
        } finally {
          if (current()) setFollowModalLoading(false);
        }
        return;
      }
      let ids: string[] = [];
      if (type === 'followers') {
        const { data, error } = await scope.request(supabase
          .from('social_follows')
          .select('follower_id')
          .eq('following_id', user.id));
      scope.assertCurrent();
        console.log('[Profile] openFollowModal — followers query:', error ? error.message : `${data?.length ?? 0} rows`);
        ids = (data ?? []).map((r: any) => r.follower_id);
      } else {
        const { data, error } = await scope.request(supabase
          .from('social_follows')
          .select('following_id')
          .eq('follower_id', user.id));
      scope.assertCurrent();
        console.log('[Profile] openFollowModal — following query:', error ? error.message : `${data?.length ?? 0} rows`);
        ids = (data ?? []).map((r: any) => r.following_id);
      }

      if (!current()) return;
      if (ids.length === 0) {
        setFollowModalUsers([]);
        return;
      }

      const { data: usersData, error: usersError } = await scope.request(supabase
        .from('users')
        .select('id, username, full_name, avatar_url')
        .in('id', ids));
      scope.assertCurrent();
      console.log('[Profile] openFollowModal — users query:', usersError ? usersError.message : `${usersData?.length ?? 0} users`);
      if (current()) setFollowModalUsers(usersData ?? []);
    } catch (err) {
      console.error('[Profile] openFollowModal — error:', err);
    } finally {
      if (!privacyProtected && current()) setFollowModalLoading(false);
    }

    }).catch(() => {});
  };

  const closeFollowModal = () => {
    connectionNavigation.current = true;
    ++followReadSequence.current; followReadAbort.current?.abort(); setFollowModalLoading(false);
    console.log('[Profile] closeFollowModal');
    setFollowModalType(null);
    setFollowModalUsers([]);
  };

  const openConnectionProfile = (id: string) => {
    if (!communityVisible || !profileFocused.current || connectionNavigation.current || followModalLoading || followReadError ||
      !followModalType || !followModalUsers.some(person => person.id === id)) return;
    connectionNavigation.current = true;
    void withOwnCommunity(async scope => {
      scope.assertCurrent();
      if (!profileFocused.current) return;
      closeFollowModal();
      router.push({ pathname: '/social-profile-view', params: { userId: id } });
    }).catch(() => { connectionNavigation.current = false; });
  };

  const openFollowerActions = (person: FollowUser) => {
    if (!communityVisible || !privacyProtected || activation.rollout !== 'general' || !profileFocused.current ||
      connectionNavigation.current || followModalLoading || followReadError || followModalType !== 'followers' ||
      !user?.id || activation.actorId !== user.id || !followModalUsers.some(row => row.id === person.id)) return;
    connectionNavigation.current = true;
    followerActionNavigation.current = false;
    closeFollowModal();
    setFollowerActionTarget({ id: person.id, name: person.full_name || person.username || '' });
  };

  const refreshFollowerCount = () => {
    const actorId = user?.id;
    if (!communityVisible || !actorId || !privacyProtected || !profileFocused.current) return;
    const sequence = ++followerCountRefresh.current;
    setFollowersCount(null);
    void withOwnCommunity(async scope => {
      scope.assertActor(actorId);
      const result = await scopedAcceptedConnectionCount(scope, actorId, 'followers');
      scope.assertCurrent();
      if (profileFocused.current && sequence === followerCountRefresh.current) setFollowersCount(result.count);
    }).catch(() => {});
  };

  const invalidateFollowerSummary = () => {
    const actorId = user?.id;
    if (!communityVisible || !actorId || !privacyProtected || !profileFocused.current) return;
    void withOwnCommunity(async scope => {
      scope.assertActor(actorId); scope.assertCurrent();
      if (!profileFocused.current) return;
      ++followerCountRefresh.current;
      setFollowersCount(null);
      ++followReadSequence.current;
      followReadAbort.current?.abort();
      setFollowModalUsers([]);
      setFollowModalLoading(false);
    }).catch(() => {});
  };

  const closeFollowerActions = (pendingMutation = false) => {
    setFollowerActionTarget(null);
    if (!pendingMutation && profileFocused.current) void openFollowModal('followers');
  };

  const viewFollowerActionProfile = () => {
    if (!communityVisible || !profileFocused.current || followerActionNavigation.current || !followerActionTarget) return;
    followerActionNavigation.current = true;
    const id = followerActionTarget.id;
    setFollowerActionTarget(null);
    void withOwnCommunity(async scope => {
      scope.assertCurrent();
      if (!profileFocused.current) return;
      router.push({ pathname: '/social-profile-view', params: { userId: id } });
    }).catch(() => { followerActionNavigation.current = false; });
  };

  const handleSettingsPress = () => {
    if (ownerDenied.current) return;
    console.log('[Profile] settings gear icon pressed');
    router.push('/settings');
  };

  const handleDeletePost = (postId: string) => {
    if (!communityVisible || !communityIsCurrent() || !posts.some(post => post.id === postId && post.user_id === owner)) return;
    Alert.alert(t('localization.profileUi.deletePost'), t('localization.profileUi.deleteConfirm'), [
      { text: t('localization.profileUi.cancel'), style: 'cancel' },
      {
        text: t('localization.profileUi.delete'), style: 'destructive',
        onPress: () => {
          void withOwnCommunity(async scope => {
            const { error } = await scope.request(supabase.from('social_posts').delete().eq('id', postId).eq('user_id', owner));
            if (error) throw error;
            setPosts(prev => prev.filter(post => post.id !== postId));
            setPostsCount(prev => prev === null ? null : Math.max(0, prev - 1));
          }).catch(() => {
            if (communityIsCurrent()) Alert.alert(t('localization.profileUi.error'), t('localization.profileUi.deleteFailed'));
          });
        },
      },
    ]);
  };

  const handleAvatarPress = () => {
    console.log('[Profile iOS] Avatar tapped — showing photo picker alert');
    Alert.alert(
      t('localization.profileUi.profilePhoto'),
      t('localization.profileUi.choosePhotoMethod'),
      [
        { text: t('localization.profileUi.takePhoto'), onPress: () => pickAvatarImage('camera') },
        { text: t('localization.profileUi.chooseLibrary'), onPress: () => pickAvatarImage('library') },
        { text: t('localization.profileUi.cancel'), style: 'cancel' },
      ]
    );
  };

  const pickAvatarImage = async (source: 'camera' | 'library') => {
    console.log('[Profile iOS] pickAvatarImage — source:', source);
    try {
      let result: ImagePicker.ImagePickerResult;
      if (source === 'camera') {
        const { status } = await ImagePicker.requestCameraPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert(t('localization.profileUi.permissionRequired'), t('localization.profileUi.cameraPermission'));
          return;
        }
        result = await ImagePicker.launchCameraAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: true, aspect: [1, 1], quality: 0.8 });
      } else {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert(t('localization.profileUi.permissionRequired'), t('localization.profileUi.libraryPermission'));
          return;
        }
        result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: true, aspect: [1, 1], quality: 0.8 });
      }
      if (result.canceled) {
        console.log('[Profile iOS] pickAvatarImage — user cancelled');
        return;
      }
      console.log('[Profile iOS] pickAvatarImage — image selected, uploading');
      await uploadAvatarFromProfile(result.assets[0].uri);
    } catch (error: any) {
      console.error('[Profile iOS] pickAvatarImage — error:', error);
      Alert.alert(t('localization.profileUi.error'), t('localization.profileUi.pickImageFailed'));
    }
  };

  const uploadAvatarFromProfile = async (uri: string) => {
    if (!ownerIsCurrent()) return;
    const signal = ownerAbort.current.signal;
    const current = () => ownerIsCurrent() && !signal.aborted;
    console.log('[Profile iOS] uploadAvatarFromProfile — starting upload for user:', owner);
    setAvatarUploading(true);
    try {
      const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
      const binaryString = atob(base64);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
      const path = `${owner}/avatar.jpg`;
      await withOwnerProfileReads(owner, signal, current, async scope => scope.assertCurrent());
      const { error: uploadError } = await supabase.storage.from('avatars').upload(path, bytes, { contentType: 'image/jpeg', upsert: true });
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from('avatars').getPublicUrl(path);
      const { error: updateError } = await withOwnerProfileReads(owner, signal, current, scope => scope.request(supabase.from('users').update({ avatar_url: urlData.publicUrl, updated_at: new Date().toISOString() }).eq('id', owner)));
      if (updateError) throw updateError;
      console.log('[Profile iOS] uploadAvatarFromProfile — upload successful, reloading user data');
      await loadData();
    } catch (error: any) {
      console.error('[Profile iOS] uploadAvatarFromProfile — error:', error);
      if (current()) Alert.alert(t('localization.profileUi.error'), t('localization.profileUi.uploadFailed'));
    } finally {
      if (!ownerDenied.current) setAvatarUploading(false);
    }
  };

  if (!ownerAuthorized) return null;

  const displayName = user.full_name || user.name || t('localization.profileUi.user');
  const initials = displayName.charAt(0).toUpperCase();
  const isPremiumUser = user.user_type === 'premium' || (premiumOwner === owner && isPremium);
  const bioText = user.bio || '';

  const currentStreakDisplay = String(currentStreak);
  const bestStreakDisplay = String(bestStreak);
  const consistencyScoreDisplay = consistencyScore === null ? '—' : String(consistencyScore);
  const postsCountDisplay = communityVisible ? String(postsCount ?? '—') : '—';
  const followersCountDisplay = communityVisible ? String(followersCount ?? '—') : '—';
  const followingCountDisplay = communityVisible ? String(followingCount ?? '—') : '—';

  const totalCaloriesRounded = nutritionTotals === null ? null : Math.round(nutritionTotals.calories);

  const isMultiDay = nutritionRange !== 'today';
  const averageLabelText = isMultiDay
    ? t('localization.profileUi.dailyAverage', { count: nutritionRange === '7d' ? 7 : nutritionRange === '30d' ? 30 : rangeDayCount })
    : '';

  const memberSinceDisplay = user.created_at
    ? new Date(user.created_at).toLocaleDateString(getAppLocale(), { month: 'short', year: '2-digit' })
    : '—';

  const activeTooltip = tooltipKey ? TOOLTIP_CONTENT[tooltipKey] : null;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: bgColor }]} edges={['top']}>
      {/* Top bar */}
      <View style={[styles.topBar, { borderBottomColor: borderColor }]}>
        <Text style={[styles.topBarTitle, { color: textColor }]}>{t('localization.profileUi.profile')}</Text>
        <View style={styles.topBarRight}>
          <TouchableOpacity
            onPress={() => {
              console.log('[Profile iOS] Bug report icon pressed');
              router.push('/bug-report?tab_source=profile');
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel={t('localization.profileUi.reportBug')}
            style={styles.topBarIconBtn}
          >
            <IconSymbol
              ios_icon_name="ladybug"
              android_material_icon_name="bug_report"
              size={22}
              color={secondaryText}
            />
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel={t('localization.profileUi.settings')}
            onPress={handleSettingsPress}
            activeOpacity={0.7}
            style={styles.settingsButton}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <IconSymbol
              ios_icon_name="gearshape"
              android_material_icon_name="settings"
              size={24}
              color={textColor}
            />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
          />
        }
      >
        {/* ── Instagram-style Header ─────────────────────────────────── */}
        <View style={styles.igHeader}>
          {/* Row: avatar + info */}
          <View style={styles.igHeaderRow}>
            {/* Avatar */}
            <TouchableOpacity accessibilityLabel={t('localization.profileUi.profilePhoto')} onPress={handleAvatarPress} activeOpacity={0.8} style={{ position: 'relative' }}>
              <View style={[styles.igAvatarRing, { borderColor: colors.primary }]}>
                {user.avatar_url ? (
                  <Image
                    key={user.avatar_url}
                    source={{ uri: user.avatar_url }}
                    style={styles.igAvatarImage}
                    resizeMode="cover"
                    onError={(e) => console.warn('[Profile iOS] Avatar image load error:', e.nativeEvent.error, 'URL:', user.avatar_url)}
                  />
                ) : (
                  <View style={[styles.igAvatarFallback, { backgroundColor: colors.primary }]}>
                    <Text style={styles.igAvatarInitials}>{initials}</Text>
                  </View>
                )}
              </View>
              <View style={{
                position: 'absolute', bottom: 0, right: 0,
                width: 24, height: 24, borderRadius: 12,
                backgroundColor: colors.primary,
                alignItems: 'center', justifyContent: 'center',
                borderWidth: 2, borderColor: isDark ? colors.backgroundDark : '#fff',
              }}>
                {avatarUploading
                  ? <ActivityIndicator size="small" color="#fff" />
                  : <IconSymbol ios_icon_name="camera.fill" android_material_icon_name="camera-alt" size={12} color="#fff" />
                }
              </View>
            </TouchableOpacity>

            {/* Info column */}
            <View style={styles.igInfoCol}>
              {/* Username + badge */}
              <View style={styles.igNameRow}>
                <Text style={[styles.igUsername, { color: textColor }]} numberOfLines={1}>
                  {user.username || displayName}
                </Text>
                {isPremiumUser && (
                  <View style={[styles.igEliteBadge, { backgroundColor: colors.primary }]}>
                    <Text style={styles.igEliteBadgeText}>{t('localization.profileUi.premium')}</Text>
                  </View>
                )}
              </View>
              {/* Full name */}
              <Text style={[styles.igFullName, { color: secondaryText }]} numberOfLines={1}>
                {displayName}
              </Text>
              {/* Stats row */}
              <View style={styles.igStatsRow}>
                <TouchableOpacity onPress={() => {}} activeOpacity={0.7} style={styles.igStatItem}>
                  <Text style={[styles.igStatNumber, { color: textColor }]}>{postsCountDisplay}</Text>
                  <Text style={[styles.igStatLabel, { color: secondaryText }]}>{t('localization.profileUi.postsLabel', { count: communityVisible ? postsCount ?? 0 : 0 })}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={!communityVisible}
                  onPress={() => {
                    console.log('[Profile] Followers stat tapped');
                    openFollowModal('followers');
                  }}
                  activeOpacity={0.7}
                  style={styles.igStatItem}
                >
                  <Text style={[styles.igStatNumber, { color: textColor }]}>{followersCountDisplay}</Text>
                  <Text style={[styles.igStatLabel, { color: secondaryText }]}>{t('localization.profileUi.followersLabel', { count: communityVisible ? followersCount ?? 0 : 0 })}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={!communityVisible}
                  onPress={() => {
                    console.log('[Profile] Following stat tapped');
                    openFollowModal('following');
                  }}
                  activeOpacity={0.7}
                  style={styles.igStatItem}
                >
                  <Text style={[styles.igStatNumber, { color: textColor }]}>{followingCountDisplay}</Text>
                  <Text style={[styles.igStatLabel, { color: secondaryText }]}>{t('localization.profileUi.followingLabel', { count: communityVisible ? followingCount ?? 0 : 0 })}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* Bio — full width below */}
          {bioText.length > 0 && (
            <Text style={[styles.igBio, { color: textColor }]}>{bioText}</Text>
          )}
        </View>

        {/* ── Stats Row ──────────────────────────────────────────────────── */}
        <View style={[styles.statsRowCard, { backgroundColor: cardBg }]}>
          {/* Streak */}
          <TouchableOpacity
            style={styles.statCol}
            activeOpacity={0.7}
            onPress={() => {
              console.log('[Profile] stat tooltip tapped: streak');
              setTooltipKey('streak');
            }}
          >
            <IconSymbol ios_icon_name="flame.fill" android_material_icon_name="local_fire_department" size={16} color={colors.primary} />
            <Text style={[styles.statColValue, { color: textColor }]}>{currentStreakDisplay}</Text>
            <Text style={[styles.statColLabel, { color: secondaryText }]}>{t('localization.profileUi.streak')}</Text>
          </TouchableOpacity>

          <View style={[styles.statDivider, { backgroundColor: borderColor }]} />

          {/* Best */}
          <TouchableOpacity
            style={styles.statCol}
            activeOpacity={0.7}
            onPress={() => {
              console.log('[Profile] stat tooltip tapped: best');
              setTooltipKey('best');
            }}
          >
            <IconSymbol ios_icon_name="trophy.fill" android_material_icon_name="emoji_events" size={16} color="#F59E0B" />
            <Text style={[styles.statColValue, { color: textColor }]}>{bestStreakDisplay}</Text>
            <Text style={[styles.statColLabel, { color: secondaryText }]}>{t('localization.profileUi.best')}</Text>
          </TouchableOpacity>

          <View style={[styles.statDivider, { backgroundColor: borderColor }]} />

          {/* Consistency Score */}
          <TouchableOpacity
            style={styles.statCol}
            activeOpacity={0.7}
            onPress={() => {
              console.log('[Profile] stat tooltip tapped: score');
              setTooltipKey('score');
            }}
          >
            <IconSymbol ios_icon_name="chart.bar.fill" android_material_icon_name="bar_chart" size={16} color={colors.primary} />
            <Text style={[styles.statColValue, { color: colors.primary }]}>{consistencyScoreDisplay}</Text>
            <Text style={[styles.statColLabel, { color: secondaryText }]}>{t('localization.profileUi.score')}</Text>
          </TouchableOpacity>

          <View style={[styles.statDivider, { backgroundColor: borderColor }]} />

          {/* Member */}
          <TouchableOpacity
            style={styles.statCol}
            activeOpacity={0.7}
            onPress={() => {
              console.log('[Profile] stat tooltip tapped: member');
              setTooltipKey('member');
            }}
          >
            <IconSymbol ios_icon_name="star.fill" android_material_icon_name="star" size={16} color="#8B5CF6" />
            <Text style={[styles.statColValue, { color: textColor }]}>{memberSinceDisplay}</Text>
            <Text style={[styles.statColLabel, { color: secondaryText }]}>{t('localization.profileUi.since')}</Text>
          </TouchableOpacity>
        </View>

        {/* ── Nutrition Card ──────────────────────────────────────────────── */}
        <View style={[styles.caloriesCard, { backgroundColor: cardBg }]}>
          {/* Top-left dropdown button */}
          <View style={styles.rangeDropdownRow}>
            <TouchableOpacity
              style={[styles.rangeDropdownBtn, { borderColor: borderColor }]}
              onPress={() => {
                console.log('[Profile] range dropdown toggled, currently open:', rangeDropdownOpen);
                setRangeDropdownOpen(v => !v);
              }}
              activeOpacity={0.7}
            >
              <Text style={[styles.rangeDropdownLabel, { color: secondaryText }]}>
                {nutritionRange === 'today' ? t('localization.profileUi.today') : nutritionRange === '7d' ? t('localization.profileUi.sevenDays') : nutritionRange === '30d' ? t('localization.profileUi.thirtyDays') : t('localization.profileUi.custom')}
              </Text>
              <IconSymbol ios_icon_name="chevron.down" android_material_icon_name="expand_more" size={12} color={secondaryText} />
            </TouchableOpacity>
            {isMultiDay && (
              <Text style={[styles.avgLabel, { color: secondaryText }]}>{averageLabelText}</Text>
            )}
          </View>

          {/* Dropdown menu — shown inline below the button when open */}
          {rangeDropdownOpen && (
            <View style={[styles.rangeDropdownMenu, { backgroundColor: cardBg, borderColor: borderColor }]}>
              {(['today', '7d', '30d', 'custom'] as NutritionRange[]).map((key) => {
                const label = key === 'today' ? t('localization.profileUi.today') : key === '7d' ? t('localization.profileUi.sevenDays') : key === '30d' ? t('localization.profileUi.thirtyDays') : t('localization.profileUi.custom');
                const isActive = nutritionRange === key;
                return (
                  <TouchableOpacity
                    key={key}
                    style={[styles.rangeDropdownItem, isActive && { backgroundColor: colors.primary + '15' }]}
                    onPress={() => {
                      console.log('[Profile] range dropdown item pressed:', key);
                      setRangeDropdownOpen(false);
                      handleRangeChange(key);
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.rangeDropdownItemText, { color: isActive ? colors.primary : (isDark ? colors.textDark : colors.text) }]}>
                      {label}
                    </Text>
                    {isActive && <IconSymbol ios_icon_name="checkmark" android_material_icon_name="check" size={12} color={colors.primary} />}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {/* The actual macro content */}
          <View style={styles.caloriesContent}>
            {goal && totalCaloriesRounded !== null ? <ProgressCircle
              current={totalCaloriesRounded}
              target={goal.daily_calories}
              size={140}
              strokeWidth={12}
              color={colors.calories}
              label={t('localization.profileUi.kcal')}
            /> : <Text style={{ color: secondaryText }}>{getAppLocale().startsWith('es') ? (goal ? 'Nutrición no disponible: --' : 'Meta no disponible') : (goal ? 'Nutrition unavailable: --' : 'Goal unavailable')}</Text>}
            <View style={styles.macroSummaryCompact}>
              <MacroSummaryRowCompact label={t('localization.profileUi.protein')} eaten={nutritionTotals === null ? null : Math.round(nutritionTotals.protein)} goal={goal?.protein_g ?? null} color={colors.protein} isDark={isDark} />
              <MacroSummaryRowCompact label={t('localization.profileUi.carbs')} eaten={nutritionTotals === null ? null : Math.round(nutritionTotals.carbs)} goal={goal?.carbs_g ?? null} color={colors.carbs} isDark={isDark} />
              <MacroSummaryRowCompact label={t('localization.profileUi.fats')} eaten={nutritionTotals === null ? null : Math.round(nutritionTotals.fats)} goal={goal?.fats_g ?? null} color={colors.fats} isDark={isDark} />
              <MacroSummaryRowCompact label={t('localization.profileUi.fiber')} eaten={nutritionTotals === null ? null : Math.round(nutritionTotals.fiber)} goal={goal?.fiber_g ?? null} color={colors.fiber} isDark={isDark} />
            </View>
          </View>
        </View>

        {/* ── Posts Feed ──────────────────────────────────────────────────── */}
        {communityVisible && <View style={styles.feedSection}>
          <Text style={[styles.feedSectionTitle, { color: textColor }]}>{t('localization.profileUi.posts')}</Text>

          {posts.length === 0 ? (
            <View style={[styles.emptyState, { backgroundColor: cardBg, borderColor: cardBorderColor }]}>
              <IconSymbol ios_icon_name="star.fill" android_material_icon_name="star" size={40} color={colors.textSecondary} />
              <Text style={[styles.emptyStateText, { color: secondaryText }]}>
                {postsState==='ready' ? t('localization.profileUi.emptyAchievements')
                 : postsState==='loading' ? (getAppLocale().startsWith('es')?'Cargando publicaciones…':'Loading posts…')
                 : t('localization.profileUi.unavailable')}
              </Text>
            </View>
          ) : (
            currentUserId && posts.map((post) => (
              <FeedPostCard
                key={post.id}
                post={{
                  ...post,
                  comments_count: post.comments_count ?? 0,
                  likes_count: post.likes_count ?? 0,
                  saves_count: post.saves_count ?? 0,
                }}
                currentUserId={currentUserId}
                isDark={isDark}
                ownerActionsOnly
                onLike={(postId, liked) => { void handleOwnPostAction(postId, liked, 'like'); }}
                onSave={(postId, saved) => { void handleOwnPostAction(postId, saved, 'save'); }}
                onDelete={(postId) => {
                  handleDeletePost(postId);
                }}
                onOpenComments={() => { /* Owner feed comment navigation remains disabled. */ }}
              />
            ))
          )}
        </View>}
      </ScrollView>

      {/* ── Follow Modal ────────────────────────────────────────────────────── */}
      {communityVisible && <Modal
        visible={followModalType !== null}
        transparent
        animationType="slide"
        onRequestClose={closeFollowModal}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={closeFollowModal}
        >
          <TouchableOpacity
            style={[styles.modalSheet, { backgroundColor: cardBg }]}
            activeOpacity={1}
          >
            <View style={[styles.modalHeader, { borderBottomColor: borderColor }]}>
              <Text style={[styles.modalTitle, { color: textColor }]}>
                {followModalType === 'followers' ? t('localization.profileUi.followers') : t('localization.profileUi.following')}
              </Text>
              <TouchableOpacity
                accessibilityLabel={t('localization.profileUi.close')}
                onPress={closeFollowModal}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <IconSymbol
                  ios_icon_name="xmark"
                  android_material_icon_name="close"
                  size={20}
                  color={secondaryText}
                />
              </TouchableOpacity>
            </View>

            {followModalLoading ? (
              <View style={styles.modalLoading}>
                <ActivityIndicator size="large" color={colors.primary} />
              </View>
            ) : followModalUsers.length === 0 ? (
              <View style={styles.modalEmpty}>
                <Text style={[styles.modalEmptyText, { color: secondaryText }]}>
                  {privacyProtected && followReadError ? t('localization.profileUi.connectionsUnavailable') : (followModalType === 'followers' ? t('localization.profileUi.noFollowers') : t('localization.profileUi.noFollowing'))}
                </Text>
              </View>
            ) : (
              <FlatList
                data={followModalUsers}
                keyExtractor={(item) => item.id}
                contentContainerStyle={styles.modalList}
                renderItem={({ item }) => {
                  const itemName = item.full_name || item.username || t('localization.profileUi.user');
                  const itemInitial = itemName.charAt(0).toUpperCase();
                  const itemUsername = item.username ? `@${item.username}` : '';
                  return (
                    <View style={[styles.followUserRow, { borderBottomColor: borderColor }]}>
                    <TouchableOpacity style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}
                      accessibilityRole="button"
                      accessibilityLabel={t('localization.profileUi.viewProfile', { name: itemName })}
                      disabled={followModalLoading || followReadError}
                      onPress={() => openConnectionProfile(item.id)}>
                      {item.avatar_url ? (
                        <Image
                          source={resolveImageSource(item.avatar_url)}
                          style={styles.followAvatar}
                          resizeMode="cover"
                        />
                      ) : (
                        <View style={[styles.followAvatarFallback, { backgroundColor: colors.primary }]}>
                          <Text style={styles.followAvatarInitial}>{itemInitial}</Text>
                        </View>
                      )}
                      <View style={styles.followUserInfo}>
                        <Text style={[styles.followUserName, { color: textColor }]}>{itemName}</Text>
                        {itemUsername ? (
                          <Text style={[styles.followUserUsername, { color: secondaryText }]}>{itemUsername}</Text>
                        ) : null}
                      </View>
                      <Text style={{ color: secondaryText }} accessibilityElementsHidden>›</Text>
                    </TouchableOpacity>
                    {privacyProtected && activation.rollout === 'general' && followModalType === 'followers' &&
                      <TouchableOpacity accessibilityRole="button"
                        accessibilityLabel={t('localization.profileUi.userOptions', { name: itemName })}
                        disabled={followModalLoading || followReadError}
                        style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
                        onPress={() => openFollowerActions(item)}>
                        <Text style={{ color: textColor, fontSize: 24 }}>⋯</Text>
                      </TouchableOpacity>}
                    </View>
                  );
                }}
              />
            )}
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>}

      {communityVisible && privacyProtected && user?.id && followerActionTarget &&
        <ConfiguredFollowerActions key={`${activation.scopeKey}:${user.id}:${followerActionTarget.id}`}
          activation={activation} ownerId={user.id} requester={{ ...followerActionTarget, name: followerActionTarget.name || t('localization.profileUi.user') }}
          onClose={closeFollowerActions} onViewProfile={viewFollowerActionProfile}
          onRelationshipChanged={refreshFollowerCount} onRelationshipInvalidated={invalidateFollowerSummary} />}

      {/* ── Tooltip Modal ───────────────────────────────────────────────────── */}
      <Modal
        visible={tooltipKey !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          console.log('[Profile] tooltip modal dismissed via back button');
          setTooltipKey(null);
        }}
      >
        <TouchableOpacity
          style={styles.tooltipOverlay}
          activeOpacity={1}
          onPress={() => {
            console.log('[Profile] tooltip overlay tapped — closing');
            setTooltipKey(null);
          }}
        >
          <TouchableOpacity
            style={[styles.tooltipCard, { backgroundColor: cardBg }]}
            activeOpacity={1}
          >
            <TouchableOpacity
              accessibilityLabel={t('localization.profileUi.close')}
              style={styles.tooltipCloseBtn}
              onPress={() => {
                console.log('[Profile] tooltip close button pressed, key:', tooltipKey);
                setTooltipKey(null);
              }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <IconSymbol
                ios_icon_name="xmark"
                android_material_icon_name="close"
                size={18}
                color={secondaryText}
              />
            </TouchableOpacity>
            <Text style={[styles.tooltipTitle, { color: secondaryText }]}>
              {activeTooltip?.title ?? ''}
            </Text>
            <Text style={[styles.tooltipDescription, { color: textColor }]}>
              {activeTooltip?.description ?? ''}
            </Text>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* ── Custom Range Picker ─────────────────────────────────────────────── */}
      <CalendarDateRangePicker
        visible={showRangePicker}
        onClose={() => {
          console.log('[Profile] CalendarDateRangePicker closed');
          setShowRangePicker(false);
        }}
        onSelectRange={handleCustomRangeSelect}
        initialStartDate={customStartDate}
        initialEndDate={customEndDate}
        maxDate={new Date()}
        title={t('localization.profileUi.selectDateRange')}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topBarTitle: {
    ...typography.h3,
  },
  topBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  topBarIconBtn: {
    padding: spacing.xs,
  },
  settingsButton: {
    padding: spacing.xs,
  },
  scrollContent: {
    paddingBottom: spacing.xxl,
  },

  // ── Instagram Header (flat, no card) ──────────────────────────────────────
  igHeader: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  igHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  igAvatarRing: {
    width: 90,
    height: 90,
    borderRadius: 45,
    borderWidth: 2,
    overflow: 'hidden',
  },
  igAvatarImage: {
    width: '100%',
    height: '100%',
  },
  igAvatarFallback: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  igAvatarInitials: {
    fontSize: 32,
    fontWeight: '700',
    color: '#fff',
  },
  igInfoCol: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    gap: 4,
  },
  igNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  igUsername: {
    fontSize: 18,
    fontWeight: '700',
    flexShrink: 1,
  },
  igEliteBadge: {
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  igEliteBadgeText: {
    color: '#fff',
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  igFullName: {
    fontSize: 14,
    fontWeight: '400',
  },
  igStatsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 12,
    rowGap: 6,
    marginTop: 4,
  },
  igStatItem: {
    flexDirection: 'row',
    alignItems: 'baseline',
    maxWidth: '100%',
  },
  igStatNumber: {
    fontSize: 14,
    fontWeight: '700',
  },
  igStatLabel: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '400',
  },
  igBio: {
    fontSize: 14,
    lineHeight: 20,
    marginTop: spacing.sm,
  },

  // Stats row (unified card with 4 columns)
  statsRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: borderRadius.lg,
    padding: spacing.md,
    marginHorizontal: spacing.md,
    marginBottom: spacing.md,
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.06)',
    elevation: 2,
  } as any,
  statCol: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
  },
  statDivider: {
    width: 1,
    height: 32,
  },
  statColValue: {
    fontSize: 18,
    fontWeight: '700',
  },
  statColLabel: {
    fontSize: 10,
    fontWeight: '500',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },

  // ProgressCircle card (matches home tab exactly)
  caloriesCard: {
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
    marginHorizontal: spacing.md,
    boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.08)',
    elevation: 2,
  } as any,

  // Range dropdown
  rangeDropdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  rangeDropdownBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  rangeDropdownLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  rangeDropdownMenu: {
    position: 'absolute',
    top: 36,
    left: 0,
    zIndex: 100,
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
    minWidth: 120,
  },
  rangeDropdownItem: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rangeDropdownItemText: {
    fontSize: 13,
    fontWeight: '500',
  },
  avgLabel: {
    fontSize: 11,
    fontWeight: '400',
  },
  caloriesContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
  },
  macroSummaryCompact: {
    flex: 1,
    gap: spacing.sm,
  },
  macroSummaryRowCompact: {
    gap: 4,
  },
  macroSummaryLabelCompact: {
    fontSize: 12,
    fontWeight: '500',
  },
  macroSummaryBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  macroSummaryBarBackground: {
    flex: 1,
    height: 6,
    borderRadius: borderRadius.full,
    overflow: 'hidden',
  },
  macroSummaryBarFill: {
    height: '100%',
    borderRadius: borderRadius.full,
  },
  macroSummaryProgressCompact: {
    fontSize: 11,
    fontWeight: '500',
    minWidth: 70,
    textAlign: 'right',
  },

  // Feed
  feedSection: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  feedSectionTitle: {
    ...typography.h3,
    marginBottom: spacing.sm,
  },
  emptyState: {
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    padding: spacing.xl,
    alignItems: 'center',
  },
  emptyStateText: {
    ...typography.body,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  // Follow modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    maxHeight: '70%',
    minHeight: 200,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalTitle: {
    ...typography.h3,
  },
  modalLoading: {
    padding: spacing.xl,
    alignItems: 'center',
  },
  modalEmpty: {
    padding: spacing.xl,
    alignItems: 'center',
  },
  modalEmptyText: {
    ...typography.body,
    textAlign: 'center',
  },
  modalList: {
    paddingBottom: spacing.xl,
  },
  followUserRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: spacing.sm,
  },
  followAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  followAvatarFallback: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  followAvatarInitial: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  followUserInfo: {
    flex: 1,
  },
  followUserName: {
    ...typography.bodyBold,
  },
  followUserUsername: {
    ...typography.small,
    marginTop: 1,
  },

  // Tooltip modal
  tooltipOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
  },
  tooltipCard: {
    borderRadius: 20,
    padding: 24,
    maxWidth: 320,
    width: '100%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 8,
  },
  tooltipCloseBtn: {
    position: 'absolute',
    top: 16,
    right: 16,
    padding: 4,
  },
  tooltipTitle: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 10,
    marginRight: 28,
  },
  tooltipDescription: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '400',
  },
});

