import { getAppLocale } from '@/lib/localization';
import { ConfiguredFollowerActions } from '@/features/communityPrivacyV2/ConfiguredFollowerActions';
import { CommunityPrivacyRolloutBoundary } from '@/features/communityPrivacyV2/CommunityPrivacyRolloutBoundary';
import { OwnerProfilePersonalSurface } from '@/features/communityPrivacyV2/OwnerProfilePersonalSurface';
import { withCommunityPrivacyScope } from '@/features/communityPrivacyV2/communityPrivacyRollout';
import type { CommunityPrivacyActivation, CommunityPrivacyScope } from '@/features/communityPrivacyV2/communityPrivacyRollout';
import { remainingCommunityReads } from '@/features/communityPrivacyV2Compatibility/configuredRemainingReads';
import { ProtectedReaderBoundary } from '@/features/communityPrivacyV2Compatibility/ProtectedReaderBoundary';

import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { acceptedGoalSnapshot, type ActiveGoal } from '@/utils/activeGoal';
import React, { useState, useCallback, useRef, useEffect } from 'react';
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
import { useStreakStatus } from '@/hooks/useStreakStatus';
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
  return <CommunityPrivacyRolloutBoundary unavailable={state => <OwnerProfilePersonalSurface checking={state.status==='pending'} />}>{activation => activation.mode === 'protected'
    ? <ProtectedReaderBoundary scopeKey={activation.scopeKey} unavailable={checking => <OwnerProfilePersonalSurface checking={checking} />}><OwnerProfileBody activation={activation} /></ProtectedReaderBoundary>
    : <OwnerProfileBody activation={activation} />}</CommunityPrivacyRolloutBoundary>;
}

function OwnerProfileBody({ activation }: { activation: CommunityPrivacyActivation }) {
  const privacyProtected = activation.mode === 'protected';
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
  const { isPremium } = usePremium();
  const { streak: streakData } = useStreakStatus();

  // Streaks derived from useStreakStatus
  const currentStreak = streakData?.current_streak ?? 0;
  const bestStreak = streakData?.longest_streak ?? 0;

  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Stats
  const [postsCount, setPostsCount] = useState(0);
  const [followersCount, setFollowersCount] = useState<number | null>(0);
  const [followingCount, setFollowingCount] = useState<number | null>(0);

  // Consistency score (30-day)
  const [consistencyScore, setConsistencyScore] = useState<number | null>(null);

  // Posts feed
  const [posts, setPosts] = useState<any[]>([]);
  const [postsState, setPostsState]=useState<'loading'|'ready'|'unavailable'>('loading');
  const [commentsPost, setCommentsPost] = useState<any>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const postActionLocks = useRef(new Set<string>());
  const postActionUncertain = useRef(new Set<string>());

  // Follow modal
  const [followerActionTarget, setFollowerActionTarget] = useState<{ id: string; name: string } | null>(null);
  const followerActionNavigation = useRef(false);
  const followerCountRefresh = useRef(0);
  const [followModalType, setFollowModalType] = useState<FollowModalType>(null);
  const [followModalUsers, setFollowModalUsers] = useState<FollowUser[]>([]);
  const [followModalLoading, setFollowModalLoading] = useState(false);

  // Nutrition card
  const [nutritionTotals, setNutritionTotals] = useState<ProfileNutritionTotals | null>(null);
  const [goal, setGoal] = useState<ActiveGoal | null>(null);
  const profileRead = useRef(0);
  const nutritionRead = useRef(0);
  const scoreRead = useRef(0);
  const actorRef = useRef<string | null>(null);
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

  // Fetch nutrition data for a given date range
  const loadNutritionData = async (
    userId: string,
    range: NutritionRange,
    customStart?: Date,
    customEnd?: Date,
  ) => {
    const revision = ++nutritionRead.current;
    setNutritionTotals(null);
    return withCommunityPrivacyScope(async scope => {
    scope.assertActor(userId);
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
      .eq('user_id', userId)
      .gte('date', startDateStr)
      .lte('date', endDateStr);

    const { data: mealsData, error: mealsError } = await scope.request(query);
    scope.assertCurrent();
    if (!profileFocused.current || revision !== nutritionRead.current || actorRef.current !== userId) return;
    if (mealsError) throw new Error('Nutrition unavailable');
    console.log('[Profile] loadNutritionData — meals query:', `${mealsData?.length ?? 0} meals`);

    setNutritionTotals(profileNutritionAverage(mealsData, dayCount));
    setRangeDayCount(dayCount);
  
    }, activation.scopeKey);
  };

  const loadConsistencyScore = async (userId: string) => {
    const revision = ++scoreRead.current;
    return withCommunityPrivacyScope(async scope => {
    scope.assertActor(userId);
    console.log('[Profile] loadConsistencyScore — starting 30-day calculation for user:', userId);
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
          .eq('user_id', userId)
          .gte('date', startStr)
          .lte('date', endStr)),
        scope.request(supabase
          .from('goals')
          .select('daily_calories, protein_g')
          .eq('user_id', userId)
          .eq('is_active', true)
          .maybeSingle()),
      ]);
    scope.assertCurrent();

      if (!profileFocused.current || revision !== scoreRead.current || actorRef.current !== userId) return;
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
      if (profileFocused.current && revision === scoreRead.current && actorRef.current === userId) setConsistencyScore(null);
      console.error('[Profile] loadConsistencyScore — error:', err);
    }
  
    }, activation.scopeKey);
  };

  const loadData = async () => {
    const revision = ++profileRead.current;
    ++nutritionRead.current; ++scoreRead.current;
    setGoal(null); setConsistencyScore(null); setNutritionTotals(null); setPosts([]); setPostsState('loading');
    const isCurrent = () => profileFocused.current && revision === profileRead.current;
    const followerCountSequence = privacyProtected ? ++followerCountRefresh.current : 0;
    return withCommunityPrivacyScope(async scope => {
    console.log('[Profile] loadData — starting');
    try {
      setLoading(true);
      const { data: { user: authUser } } = await supabase.auth.getUser();
      scope.assertCurrent();
      if (!isCurrent()) return;
      scope.assertActor(authUser?.id);
      if (!authUser) {
        console.log('[Profile] loadData — no authenticated user');
        setLoading(false);
        return;
      }
      if (actorRef.current && actorRef.current !== authUser.id) return;
      actorRef.current = authUser.id;
      setCurrentUserId(authUser.id);
      console.log('[Profile] loadData — fetching data for user:', authUser.id);

      // The account is already verified. Draw the personal header and Settings
      // independently of post/follow reads, which can time out separately.
      setUser(authUser);
      setLoading(false);
      const [userResult,goalsResult]=await Promise.all([
        scope.request(supabase.from('users').select('*').eq('id', authUser.id).maybeSingle()),
        scope.request(supabase.from('goals').select('*').eq('user_id', authUser.id).eq('is_active', true).maybeSingle()),
      ]);
      scope.assertCurrent();
      if (!isCurrent()) return;

      if (!userResult.error && userResult.data?.id === authUser.id) {
        setUser({ ...authUser, ...userResult.data });
      } else {
        setUser(authUser);
      }

      let verifiedGoal: ActiveGoal | null = null;
      if (!goalsResult.error && goalsResult.data?.user_id === authUser.id && goalsResult.data.is_active === true) {
        try { acceptedGoalSnapshot(goalsResult.data); verifiedGoal = goalsResult.data; } catch { /* Missing or invalid target stays unavailable. */ }
      }
      setGoal(verifiedGoal);

      void Promise.allSettled([
        loadNutritionData(authUser.id, nutritionRange, customStartDate, customEndDate),
        loadConsistencyScore(authUser.id),
      ]);

      const [postsResult,followersResult,followingResult]=await Promise.all([
        scope.request(supabase.from('social_posts').select('id', { count: 'exact', head: true }).eq('user_id', authUser.id)),
        privacyProtected ? scopedAcceptedConnectionCount(scope, authUser.id, 'followers') : scope.request(supabase.from('social_follows').select('id', { count: 'exact', head: true }).eq('following_id', authUser.id)),
        privacyProtected ? scopedAcceptedConnectionCount(scope, authUser.id, 'following') : scope.request(supabase.from('social_follows').select('id', { count: 'exact', head: true }).eq('follower_id', authUser.id)),
      ]);
      scope.assertCurrent();
      if (!isCurrent()) return;

      setPostsCount(postsResult.count ?? 0);
      if (!privacyProtected || followerCountSequence === followerCountRefresh.current) {
        setFollowersCount(privacyProtected ? followersResult.count : (followersResult.error ? 0 : (followersResult.count ?? 0)));
      }
      setFollowingCount(privacyProtected ? followingResult.count : (followingResult.error ? 0 : (followingResult.count ?? 0)));

      // Load posts feed
      const { data: postsData, error: postsError } = await scope.request(supabase
        .from('social_posts')
        .select('id, user_id, content, image_url, created_at, likes_count, comments_count, is_public, post_type, post_type_v2, meal_photo_url, meal_calories, meal_protein, meal_carbs, meal_fat, meal_servings, meal_recipe_id, meal_recipe_data, question_title, progress_stats, is_pinned, is_founder_post, saves_count, auto_post_type, streak_days, weekly_recap_score, weekly_recap_days_tracked, weekly_recap_week_start, weekly_recap_day_flags, weight_goal_pct, edu_headline, edu_body, edu_example, edu_week, author:users!user_id(id, username, full_name, avatar_url)')
        .eq('user_id', authUser.id)
        .order('created_at', { ascending: false })
        .limit(50));
      scope.assertCurrent();
      if (!isCurrent()) return;

      console.log('[Profile] loadData — posts feed:', postsError ? postsError.message : `${postsData?.length ?? 0} posts`);
      if (postsError) throw postsError;
      const ownPosts = (postsData ?? []).filter(post => post.user_id === authUser.id);
      const ids = ownPosts.map(post => post.id);
      const [likes, saves] = ids.length ? await Promise.all([
        scope.request(supabase.from('social_post_likes').select('post_id').eq('user_id', authUser.id).in('post_id', ids)),
        scope.request(supabase.from('social_post_saves').select('post_id').eq('user_id', authUser.id).in('post_id', ids)),
      ]) : [{ data: [], error: null }, { data: [], error: null }];
      scope.assertCurrent();
      if (!isCurrent() || actorRef.current !== authUser.id) return;
      if (likes.error || saves.error) throw new Error('Post action status unavailable');
      const likedIds = new Set(likes.data?.map(row => row.post_id));
      const savedIds = new Set(saves.data?.map(row => row.post_id));
      setPosts(ownPosts.map(post => ({ ...post, liked_by_me: likedIds.has(post.id), saved_by_me: savedIds.has(post.id) })));
      setPostsState('ready');
      postActionUncertain.current.clear();
    } catch (err) {
      if (isCurrent()) setPostsState('unavailable');
      console.error('[Profile] loadData — unexpected error:', err);
    } finally {
      if (isCurrent()) { setLoading(false); setRefreshing(false); }
    }
  
    }, activation.scopeKey).catch(() => {});
  };

  latestProfileLoad.current = loadData;

  useFocusEffect(
    useCallback(() => {
      console.log('[Profile] screen focused — loading data');
      loadData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [nutritionRange, customStartDate, customEndDate])
  );

  useEffect(() => {
    let active = true;
    const profileCounter = profileRead, nutritionCounter = nutritionRead, scoreCounter = scoreRead;
    let eventRevision = 0;
    const applyActor = (id: string | null) => {
      if (!active) return;
      if (actorRef.current === id) { setCurrentUserId(id); return; }
      if (actorRef.current !== id) {
        ++profileRead.current; ++nutritionRead.current; ++scoreRead.current;
        setGoal(null); setConsistencyScore(null); setNutritionTotals(null); setPosts([]); setPostsState('loading'); setUser(null);
      }
      actorRef.current = id; setCurrentUserId(id);
      if (id && profileFocused.current) void latestProfileLoad.current?.();
    };
    const subscription = supabase.auth.onAuthStateChange((_event, session) => { ++eventRevision; applyActor(session?.user.id ?? null); });
    const started = eventRevision;
    supabase.auth.getSession().then(({data, error}) => { if (eventRevision === started) applyActor(error ? null : data.session?.user.id ?? null); });
    return () => { active = false; subscription.data.subscription.unsubscribe(); ++profileCounter.current; ++nutritionCounter.current; ++scoreCounter.current; };
  }, []);

  const handleOwnPostAction = async (postId: string, currentValue: boolean, kind: 'like' | 'save') => {
    const owner = currentUserId, revision = profileRead.current;
    if (!owner || actorRef.current !== owner || !profileFocused.current || !posts.some(post => post.id === postId && post.user_id === owner)) return;
    const key = `${owner}:${postId}`;
    if (postActionLocks.current.has(key) || postActionUncertain.current.has(key)) return;
    postActionLocks.current.add(key);
    const current = () => profileFocused.current && actorRef.current === owner && profileRead.current === revision;
    try {
      if (kind === 'like') {
        const result = await toggleLike(postId, currentValue, owner);
        if (current()) setPosts(previous => previous.map(post => post.id === postId ? { ...post, liked_by_me: result.liked, likes_count: result.likes_count } : post));
      } else {
        const result = await (currentValue ? unsavePost(postId, owner) : savePost(postId, owner));
        if (current()) setPosts(previous => previous.map(post => post.id === postId ? { ...post, saved_by_me: result.saved, saves_count: result.saves_count } : post));
      }
    } catch {
      postActionUncertain.current.add(key);
      if (current()) Alert.alert(t('common.error'), 'The result could not be verified. Refresh before trying again.');
    } finally { postActionLocks.current.delete(key); }
  };

  const onRefresh = () => {
    console.log('[Profile] pull-to-refresh triggered');
    setRefreshing(true);
    loadData();
  };

  const handleRangeChange = async (range: NutritionRange) => {
    return withCommunityPrivacyScope(async scope => {
    console.log('[Profile] handleRangeChange — range pill pressed:', range);
    if (range === 'custom') {
      setShowRangePicker(true);
      return;
    }
    setNutritionRange(range);
    const { data: { user: authUser } } = await supabase.auth.getUser();
    scope.assertActor(authUser?.id);
    scope.assertCurrent();
    if (!authUser) return;
    await loadNutritionData(authUser.id, range);
    scope.assertCurrent();
  
    }, activation.scopeKey);
  };

  const handleCustomRangeSelect = async (startDate: Date, endDate: Date) => {
    return withCommunityPrivacyScope(async scope => {
    console.log('[Profile] handleCustomRangeSelect — start:', toLocalDateString(startDate), 'end:', toLocalDateString(endDate));
    setCustomStartDate(startDate);
    setCustomEndDate(endDate);
    setNutritionRange('custom');
    const { data: { user: authUser } } = await supabase.auth.getUser();
    scope.assertActor(authUser?.id);
    scope.assertCurrent();
    if (!authUser) return;
    await loadNutritionData(authUser.id, 'custom', startDate, endDate);
    scope.assertCurrent();
  
    }, activation.scopeKey);
  };

  const [followReadError, setFollowReadError] = useState(false);
  const followReadSequence = useRef(0);
  const followReadAbort = useRef<AbortController | null>(null);
  React.useEffect(() => {
    if (!privacyProtected) return;
  // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { ++followReadSequence.current; followReadAbort.current?.abort(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openFollowModal = async (type: FollowModalType) => {
    return withCommunityPrivacyScope(async scope => {
    if (!user || !type || !profileFocused.current) return;
    connectionNavigation.current = false;
    console.log('[Profile] openFollowModal — type:', type, 'user_id:', user.id);
    setFollowModalType(type);
    setFollowModalLoading(true);
    setFollowModalUsers([]);
    try {
      if (privacyProtected) {
        setFollowReadError(false);
        followReadAbort.current?.abort();
        const request = new AbortController();
        scope.signal.addEventListener('abort', () => request.abort(), { once: true });
        followReadAbort.current = request;
        const sequence = ++followReadSequence.current;
        try {
          const identities = await remainingCommunityReads.connections(user.id, type, request.signal);
      scope.assertCurrent();
          if (!request.signal.aborted && sequence === followReadSequence.current) { setFollowModalUsers(identities); if (type === 'followers') { ++followerCountRefresh.current; setFollowersCount(identities.length); } }
        } catch {
          if (!request.signal.aborted && sequence === followReadSequence.current) { setFollowModalUsers([]); setFollowReadError(true); }
        } finally {
          if (sequence === followReadSequence.current) setFollowModalLoading(false);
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
      setFollowModalUsers(usersData ?? []);
    } catch (err) {
      console.error('[Profile] openFollowModal — error:', err);
    } finally {
      if (!privacyProtected) setFollowModalLoading(false);
    }
  
    }, activation.scopeKey).catch(() => {});
  };

  const closeFollowModal = () => {
    connectionNavigation.current = true;
    if (privacyProtected) { ++followReadSequence.current; followReadAbort.current?.abort(); setFollowModalLoading(false); }
    console.log('[Profile] closeFollowModal');
    setFollowModalType(null);
    setFollowModalUsers([]);
  };

  useFocusEffect(useCallback(() => {
    profileFocused.current = true;
    connectionNavigation.current = false;
    return () => {
      profileFocused.current = false;
      ++profileRead.current; ++nutritionRead.current; ++scoreRead.current;
      followerActionNavigation.current = true;
      ++followerCountRefresh.current;
      setFollowerActionTarget(null);
      connectionNavigation.current = true;
      ++followReadSequence.current;
      followReadAbort.current?.abort();
      setFollowModalType(null);
      setFollowModalUsers([]);
      setFollowModalLoading(false);
    };
  }, []));

  const openConnectionProfile = (id: string) => {
    if (!profileFocused.current || connectionNavigation.current || followModalLoading || followReadError ||
      !followModalType || !followModalUsers.some(person => person.id === id)) return;
    connectionNavigation.current = true;
    void withCommunityPrivacyScope(async scope => {
      scope.assertCurrent();
      if (!profileFocused.current) return;
      closeFollowModal();
      router.push({ pathname: '/social-profile-view', params: { userId: id } });
    }, activation.scopeKey).catch(() => { connectionNavigation.current = false; });
  };

  const openFollowerActions = (person: FollowUser) => {
    if (!privacyProtected || activation.rollout !== 'general' || !profileFocused.current ||
      connectionNavigation.current || followModalLoading || followReadError || followModalType !== 'followers' ||
      !user?.id || activation.actorId !== user.id || !followModalUsers.some(row => row.id === person.id)) return;
    connectionNavigation.current = true;
    followerActionNavigation.current = false;
    closeFollowModal();
    setFollowerActionTarget({ id: person.id, name: person.full_name || person.username || '' });
  };

  const refreshFollowerCount = () => {
    const actorId = user?.id;
    if (!actorId || !privacyProtected || !profileFocused.current) return;
    const sequence = ++followerCountRefresh.current;
    setFollowersCount(null);
    void withCommunityPrivacyScope(async scope => {
      scope.assertActor(actorId);
      const result = await scopedAcceptedConnectionCount(scope, actorId, 'followers');
      scope.assertCurrent();
      if (profileFocused.current && sequence === followerCountRefresh.current) setFollowersCount(result.count);
    }, activation.scopeKey).catch(() => {});
  };

  const invalidateFollowerSummary = () => {
    const actorId = user?.id;
    if (!actorId || !privacyProtected || !profileFocused.current) return;
    void withCommunityPrivacyScope(async scope => {
      scope.assertActor(actorId); scope.assertCurrent();
      if (!profileFocused.current) return;
      ++followerCountRefresh.current;
      setFollowersCount(null);
      ++followReadSequence.current;
      followReadAbort.current?.abort();
      setFollowModalUsers([]);
      setFollowModalLoading(false);
    }, activation.scopeKey).catch(() => {});
  };

  const closeFollowerActions = (pendingMutation = false) => {
    setFollowerActionTarget(null);
    if (!pendingMutation && profileFocused.current) void openFollowModal('followers');
  };

  const viewFollowerActionProfile = () => {
    if (!profileFocused.current || followerActionNavigation.current || !followerActionTarget) return;
    followerActionNavigation.current = true;
    const id = followerActionTarget.id;
    setFollowerActionTarget(null);
    void withCommunityPrivacyScope(async scope => {
      scope.assertCurrent();
      if (!profileFocused.current) return;
      router.push({ pathname: '/social-profile-view', params: { userId: id } });
    }, activation.scopeKey).catch(() => { followerActionNavigation.current = false; });
  };

  const handleSettingsPress = () => {
    console.log('[Profile] settings gear icon pressed');
    router.push('/settings');
  };

  const handleDeletePost = async (postId: string) => {
    console.log('[Profile] handleDeletePost — trash button pressed, postId:', postId);
    Alert.alert(
      t('localization.profileUi.deletePost'),
      t('localization.profileUi.deleteConfirm'),
      [
        { text: t('localization.profileUi.cancel'), style: 'cancel', onPress: () => console.log('[Profile] handleDeletePost — cancelled') },
        {
          text: t('localization.profileUi.delete'),
          style: 'destructive',
          onPress: async () => {
            console.log('[Profile] handleDeletePost — confirmed, deleting postId:', postId);
            const { data: { user: authUser } } = await supabase.auth.getUser();
            if (!authUser) return;
            const { error } = await supabase
              .from('social_posts')
              .delete()
              .eq('id', postId)
              .eq('user_id', authUser.id);
            if (error) {
              console.error('[Profile] handleDeletePost — error:', error.message);
              Alert.alert(t('localization.profileUi.error'), t('localization.profileUi.deleteFailed'));
            } else {
              console.log('[Profile] handleDeletePost — deleted successfully, postId:', postId);
              setPosts(prev => prev.filter(p => p.id !== postId));
              setPostsCount(prev => prev - 1);
            }
          },
        },
      ]
    );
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
    if (!user?.id) return;
    console.log('[Profile iOS] uploadAvatarFromProfile — starting upload for user:', user.id);
    setAvatarUploading(true);
    try {
      const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
      const binaryString = atob(base64);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
      const path = `${user.id}/avatar.jpg`;
      const { error: uploadError } = await supabase.storage.from('avatars').upload(path, bytes, { contentType: 'image/jpeg', upsert: true });
      if (uploadError) throw uploadError;
      const { data: urlData } = supabase.storage.from('avatars').getPublicUrl(path);
      const { error: updateError } = await supabase.from('users').update({ avatar_url: urlData.publicUrl, updated_at: new Date().toISOString() }).eq('id', user.id);
      if (updateError) throw updateError;
      console.log('[Profile iOS] uploadAvatarFromProfile — upload successful, reloading user data');
      await loadData();
    } catch (error: any) {
      console.error('[Profile iOS] uploadAvatarFromProfile — error:', error);
      Alert.alert(t('localization.profileUi.error'), t('localization.profileUi.uploadFailed'));
    } finally {
      setAvatarUploading(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: bgColor }]} edges={['top']}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      </SafeAreaView>
    );
  }

  if (!user) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: bgColor }]} edges={['top']}>
        <View style={styles.loadingContainer}>
          <Text style={[typography.body, { color: secondaryText }]}>{t('localization.profileUi.notSignedIn')}</Text>
        </View>
      </SafeAreaView>
    );
  }

  const displayName = user.full_name || user.name || t('localization.profileUi.user');
  const initials = displayName.charAt(0).toUpperCase();
  const isPremiumUser = user.user_type === 'premium' || isPremium;
  const bioText = user.bio || '';

  const currentStreakDisplay = String(currentStreak);
  const bestStreakDisplay = String(bestStreak);
  const consistencyScoreDisplay = consistencyScore === null ? '—' : String(consistencyScore);
  const postsCountDisplay = String(postsCount);
  const followersCountDisplay = privacyProtected && followersCount === null ? t('localization.profileUi.unavailable') : String(followersCount);
  const followingCountDisplay = privacyProtected && followingCount === null ? t('localization.profileUi.unavailable') : String(followingCount);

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
                  <Text style={[styles.igStatLabel, { color: secondaryText }]}>{t('localization.profileUi.postsLabel', { count: postsCount })}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    console.log('[Profile] Followers stat tapped');
                    openFollowModal('followers');
                  }}
                  activeOpacity={0.7}
                  style={styles.igStatItem}
                >
                  <Text style={[styles.igStatNumber, { color: textColor }]}>{followersCountDisplay}</Text>
                  <Text style={[styles.igStatLabel, { color: secondaryText }]}>{t('localization.profileUi.followersLabel', { count: followersCount ?? 0 })}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    console.log('[Profile] Following stat tapped');
                    openFollowModal('following');
                  }}
                  activeOpacity={0.7}
                  style={styles.igStatItem}
                >
                  <Text style={[styles.igStatNumber, { color: textColor }]}>{followingCountDisplay}</Text>
                  <Text style={[styles.igStatLabel, { color: secondaryText }]}>{t('localization.profileUi.followingLabel', { count: followingCount ?? 0 })}</Text>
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
        <View style={styles.feedSection}>
          <Text style={[styles.feedSectionTitle, { color: textColor }]}>{t('localization.profileUi.posts')}</Text>

          {posts.length === 0 ? (
            <View style={[styles.emptyState, { backgroundColor: cardBg, borderColor: cardBorderColor }]}>
              <IconSymbol ios_icon_name="star.fill" android_material_icon_name="star" size={40} color={colors.textSecondary} />
              <Text style={[styles.emptyStateText, { color: secondaryText }]}>
                {postsState==='ready' ? t('localization.profileUi.emptyAchievements')
                 : postsState==='loading' ? (getAppLocale().startsWith('es')?'Cargando publicaciones…':'Loading posts…')
                 : (getAppLocale().startsWith('es')?'Tus ajustes siguen disponibles.':'Your settings are still available.')}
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
                onOpenComments={(p) => setCommentsPost(p)}
              />
            ))
          )}
        </View>
      </ScrollView>

      {/* ── Follow Modal ────────────────────────────────────────────────────── */}
      <Modal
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
      </Modal>

      {privacyProtected && user?.id && followerActionTarget &&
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

