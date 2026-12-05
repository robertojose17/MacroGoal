import { readShareGoalWeight } from '@/utils/shareCanonicalGoalWeight';
import { readDashboardCheckIn } from '@/utils/dashboardCheckIn';
import { PremiumCheckpointScrollView } from '@/components/PremiumCheckpointViewport';
import { PremiumCheckpointInline } from '@/components/PremiumCheckpointInline';
import { premiumEntry } from '@/utils/premiumCheckpoints';
import { createCommunityLikeCoordinator, requireCommunityLikedIds } from '@/utils/communityLikeState';
import { formatCommunityRelativeTime, communityRelativeTimeAccessibilityLabel } from '@/utils/communityRelativeTime';
import {progressMediaCopy} from '@/utils/progressMediaCopy';
import {PrivateProgressCapture} from '@/components/PrivateProgressCapture';
import {publishProgress,type PublicationCheckpoint,type CapturedPhoto} from '@/utils/publication';
import {freshPublicationKey,publicationActor,uploadProgressDerivative,bindProgressDerivatives} from '@/utils/progressMediaClient';
import {PrivatePhotoImage} from '@/components/PrivatePhotoImage';
import {sharedReference} from '@/utils/resolveShared';
import { getAppLocale } from '@/lib/localization';
/**
 * Community Tab — Feed / Friends / Premium Club
 * 3 sub-tabs rendered as pill selector (state-based, not router tabs)
 */

import React, {
  useState,
  useCallback,
  useEffect,
  useRef,
  useLayoutEffect,
} from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  RefreshControl,
  Pressable,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Modal,
  Alert,
  TouchableOpacity,
  Image,
  Switch,
  Share,
  ImageSourcePropType,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import {
  Search,
  SquarePen,
  Crown,
  Heart,
  MessageCircle,
  MoreHorizontal,
  X,
  Plus,
  Users,
  Lock,
  ChevronRight,
  Check,
  Settings,
  MessageSquare,
  UtensilsCrossed,
  TrendingUp,
  Bookmark,
  Trash2,
  Flag,
  UserX,
  Pencil,
  Flame,
  CalendarDays,
  Target,
  Footprints,
  Dumbbell,
} from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { useColorScheme } from '@/hooks/useColorScheme';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { usePremium } from '@/hooks/usePremium';
import { supabase, SUPABASE_PROJECT_URL } from '@/lib/supabase/client';
import { useTranslation } from 'react-i18next';
import { IconSymbol } from '@/components/IconSymbol';
import { CommunityPrivacyRolloutBoundary } from '@/features/communityPrivacyV2/CommunityPrivacyRolloutBoundary';
import { CommunityFollowRequestEntry } from '@/features/communityPrivacyV2Integration/CommunityFollowRequestEntry';
import { CommunityReadProvider, useCommunityReadEnvironment } from '@/features/communityPrivacyV2Community/CommunityReadEnvironment';
import { communityReadStrings } from '@/features/communityPrivacyV2Community/communityReadStrings';
import type { OutboundRow } from '@/features/communityPrivacyV2Community/communityReaderContracts';

import { calcDailyScore } from '@/utils/consistencyMath';
import { toLocalDateString } from '@/utils/dateUtils';
import { createPost, savePost, unsavePost, addComment, fetchComments, updateComment, deleteComment, toggleLike } from '@/utils/socialApi';
import type { Database, Json } from '@/lib/supabase/types';
import type { SocialPost, Comment } from '@/utils/socialApi';
import { syncPremiumMembership } from '@/utils/premiumSync';

// eslint-disable-next-line @typescript-eslint/no-require-imports
let ViewShot: any = null;
try { ViewShot = require('react-native-view-shot').default; } catch {}

const FRIEND_INVITE_BASE_URL = 'https://macro-goal--invite.expo.app/invite';

const COACH_AVATAR = require('@/assets/images/ff4ef6e4-805c-4f79-a014-9784ebe735d9.jpeg');

// ─── Types ────────────────────────────────────────────────────────────────────

type CommunityTab = 'feed' | 'friends' | 'club';
type PostCategory = 'general' | 'small_win' | 'meal_idea' | 'question' | 'progress';
type PostSection = 'feed' | 'club';
type ComposerType = 'post' | 'meal' | 'progress';


interface PostAuthor {
  id: string;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
  user_type: string | null;
}

interface CommunityPost {
  id: string;
  user_id: string;
  section: PostSection;
  category: PostCategory;
  content: string | null;
  image_url: string | null;
  food_name: string | null;
  food_calories: number | null;
  is_pinned: boolean | null;
  is_founder_post: boolean | null;
  likes_count: number;
  comments_count: number;
  saves_count?: number | null;
  created_at: string | null;
  author: PostAuthor | null;
  liked_by_me: boolean;
  saved_by_me?: boolean;
  top_comment?: TopComment | null;
  // v2 fields
  post_type_v2?: string | null;
  question_title?: string | null;
  question_details?: string | null;
  meal_photo_url?: string | null;
  meal_calories?: number | null;
  meal_protein?: number | null;
  meal_carbs?: number | null;
  meal_fat?: number | null;
  meal_recipe_id?: string | null;
  meal_recipe_data?: any | null;
  meal_servings?: number | null;
  progress_stats?: {
    streak_days?: number | null;
    consistency_score?: number | null;
    weight_value?: number | null;
    weight_unit?: string | null;
    weight_goal_pct?: number | null;
    steps_today?: number | null;
    steps_goal?: number | null;
    gym_checked_in?: boolean | null;
  } | Record<string, unknown> | null;
  auto_post_type?: string | null;
  streak_days?: number | null;
  weekly_recap_score?: number | null;
  weekly_recap_days_tracked?: number | null;
  weekly_recap_week_start?: string | null;
  weekly_recap_day_flags?: boolean[] | null;
  weight_goal_pct?: number | null;
  featured_recipe_id?: string | null;
  featured_recipe_week?: string | null;
  edu_headline?: string | null;
  edu_body?: string | null;
  edu_example?: string | null;
  edu_week?: string | null;
}

interface TopComment {
  id: string;
  content: string | null;
  author: PostAuthor | null;
}

interface SearchUserResult {
  id: string;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
}

interface FollowingUser {
  id: string;
  username: string | null;
  name: string | null;
  avatar_url: string | null;
}

interface Commitment {
  id: string;
  user_id: string;
  partner_id: string;
  target_days: number;
  week_start: string;
  status: 'active' | 'pending' | 'completed';
  partner?: FollowingUser | null;
  requester?: FollowingUser | null;
}

interface ProgressStat {
  key: string;
  label: string;
  emoji: string;
  value: string | number;
  selected: boolean;
  meta?: Record<string, unknown>;
}

interface RecipeResult {
  id: string;
  name: string;
  description?: string | null;
  image_url?: string | null;
  source_name?: string | null;
  source_url?: string | null;
  prep_time_minutes?: number | null;
  servings?: number | null;
  calories_per_serving?: number | null;
  protein_per_serving?: number | null;
  carbs_per_serving?: number | null;
  fat_per_serving?: number | null;
  fiber_per_serving?: number | null;
  ingredients?: string[] | null;
  instructions?: string[] | null;
  reviews?: unknown[] | null;
  tags?: string[] | null;
  is_saved?: boolean;
}

function parseSavedRecipe(value: Json): RecipeResult | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  const recipe: RecipeResult = {id: value.id, name: value.name};
  for (const key of ['description', 'image_url', 'source_name', 'source_url'] as const) {
    const field = value[key];
    if (field !== undefined && field !== null && typeof field !== 'string') return null;
    recipe[key] = field;
  }
  for (const key of ['prep_time_minutes', 'servings', 'calories_per_serving', 'protein_per_serving', 'carbs_per_serving', 'fat_per_serving', 'fiber_per_serving'] as const) {
    const field = value[key];
    if (field !== undefined && field !== null && (typeof field !== 'number' || !Number.isFinite(field))) return null;
    recipe[key] = field;
  }
  for (const key of ['ingredients', 'instructions', 'tags'] as const) {
    const field = value[key];
    if (field == null) { recipe[key] = field; continue; }
    if (!Array.isArray(field) || !field.every(item => typeof item === 'string')) return null;
    recipe[key] = field;
  }
  if (Array.isArray(value.reviews)) recipe.reviews = value.reviews;
  if (typeof value.is_saved === 'boolean') recipe.is_saved = value.is_saved;
  return recipe;
}
function parseProgressStats(value: Json | null): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}
function parseDayFlags(value: Json | null): boolean[] | null {
  return Array.isArray(value) && value.every(item => typeof item === 'boolean') ? value : null;
}

interface SavedRecipeRow {
  id: string;
  recipe_data: RecipeResult;
  created_at: string | null;
}

type CheckInPhoto = {
  id: string;
  user_id: string;
  photo_url: string;       // signed URL — for display in picker only
  media_id?: string; storage_path?: string;   // raw storage path — save this to DB
  created_at: string;
  weight?: number | null;
  weight_unit?: string | null;
  date?: string | null;
  cropData?: { scale: number; translateX: number; translateY: number };
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function resolveImageSource(source: string | number | ImageSourcePropType | undefined): ImageSourcePropType {
  if (!source) return { uri: '' };
  if (typeof source === 'string') return { uri: source };
  return source as ImageSourcePropType;
}

function formatPercent(value: number): string {
  return (value / 100).toLocaleString(getAppLocale(), { style: 'percent', maximumFractionDigits: 1 });
}

function getRelativeTime(dateStr: string | null): string {
  return dateStr ? formatCommunityRelativeTime(dateStr, getAppLocale()) : '';
}

function getInitials(name: string | null, username: string | null): string {
  if (name && name.trim()) {
    const parts = name.trim().split(' ');
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return parts[0].slice(0, 2).toUpperCase();
  }
  if (username && username.trim()) return username.slice(0, 2).toUpperCase();
  return '?';
}

function getAvatarColor(username: string | null): string {
  const palette = ['#5B9AA8', '#5CB97B', '#FF8A5B', '#8B5CF6', '#3B82F6', '#EF4444', '#F59E0B'];
  let hash = 0;
  for (let i = 0; i < (username?.length ?? 0); i++) {
    hash = (username?.charCodeAt(i) ?? 0) + ((hash << 5) - hash);
  }
  return palette[Math.abs(hash) % palette.length];
}

function getMondayOfWeek(date: Date): string {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diff);
  return d.toISOString().split('T')[0];
}

const CATEGORY_COLORS: Record<PostCategory, string> = {
  small_win: '#5CB97B',
  meal_idea: '#FF8A5B',
  question: '#3B82F6',
  progress: '#8B5CF6',
  general: '#6B7280',
};

const CATEGORY_LABELS: Record<PostCategory, string> = {
  small_win: 'localization.checkins.smallWin',
  meal_idea: 'localization.checkins.mealIdea',
  question: 'localization.checkins.question',
  progress: 'localization.checkins.progress',
  general: 'localization.checkins.general',
};

// ─── Avatar Component ─────────────────────────────────────────────────────────

interface AvatarProps {
  url: string | null;
  name: string | null;
  username: string | null;
  size?: number;
}

function UserAvatar({ url, name, username, size = 40 }: AvatarProps) {
  const [hasError, setHasError] = useState(false);
  useEffect(() => {
    setHasError(false);
  }, [url]);
  const isEmpty = (!name || !name.trim()) && (!username || !username.trim());
  const initials = getInitials(name, username);
  const bgColor = name ? '#5B9AA8' : getAvatarColor(username);
  if (url && !hasError) {
    return (
      <Image
        source={{ uri: url }}
        key={url}
        style={{ width: size, height: size, borderRadius: size / 2 }}
        onError={() => setHasError(true)}
      />
    );
  }
  if (isEmpty) {
    return (
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#9CA3AF', alignItems: 'center', justifyContent: 'center' }}>
        <IconSymbol ios_icon_name="person.fill" android_material_icon_name="person" size={size * 0.5} color="#fff" />
      </View>
    );
  }
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bgColor, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontSize: size * 0.35, fontWeight: '700' }}>{initials}</Text>
    </View>
  );
}

// ─── MealPostCardBody sub-component ──────────────────────────────────────────

interface MealPostCardBodyProps {
  post: CommunityPost;
  isDark: boolean;
  textColor: string;
  secondaryColor: string;
  mealPhotoUrl: string | null;
  recipeName: string | null;
  captionDiffersFromName: boolean;
  calDisplay: string | null;
  protDisplay: string | null;
  carbDisplay: string | null;
  fatDisplay: string | null;
  servingsDisplay: string | null;
  router: ReturnType<typeof useRouter>;
}

function MealPostCardBody({
  post,
  isDark,
  textColor,
  secondaryColor,
  mealPhotoUrl,
  recipeName,
  captionDiffersFromName,
  calDisplay,
  protDisplay,
  carbDisplay,
  fatDisplay,
  servingsDisplay,
  router,
}: MealPostCardBodyProps) {
  const { t } = useTranslation();
  const [recipeSaved, setRecipeSaved] = useState(false);
  const [savingRecipe, setSavingRecipe] = useState(false);

  const handleViewRecipe = () => {
    console.log('[Community] View Recipe pressed — post_id:', post.id, 'recipe_id:', post.meal_recipe_id);
    if (post.meal_recipe_id) {
      router.push(`/recipe-finder-detail?recipe_id=${post.meal_recipe_id}`);
    }
  };

  const handleSaveToFavorites = async () => {
    const recipeData = post.meal_recipe_data;
    if (!recipeData) {
      console.log('[Community] Save to Favorites — no recipe_data on post:', post.id);
      return;
    }
    console.log('[Community] Save to Favorites pressed — post_id:', post.id, 'recipe_id:', recipeData.id);
    setSavingRecipe(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { error } = await supabase.from('saved_recipes').upsert({
        id: recipeData.id,
        user_id: user.id,
        recipe_data: recipeData,
        created_at: new Date().toISOString(),
      });
      if (error) {
        console.error('[Community] Save to Favorites error:', error.message);
        Alert.alert(t('localization.checkins.error'), t('localization.checkins.saveRecipeError'));
      } else {
        console.log('[Community] Recipe saved to favorites — recipe_id:', recipeData.id);
        setRecipeSaved(true);
      }
    } catch (e) {
      console.error('[Community] Save to Favorites exception:', e);
    } finally {
      setSavingRecipe(false);
    }
  };

  const hasMacros = calDisplay || protDisplay || carbDisplay || fatDisplay;

  return (
    <View>
      {mealPhotoUrl ? (
        <Image
          source={resolveImageSource(mealPhotoUrl)}
          style={{ width: '100%', height: 200, borderTopLeftRadius: 12, borderTopRightRadius: 12 }}
          resizeMode="cover"
        />
      ) : null}
      {recipeName ? (
        <Text style={{ fontSize: 15, fontWeight: '600', color: textColor, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: 4 }}>
          {recipeName}
        </Text>
      ) : null}
      {hasMacros ? (
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', paddingHorizontal: spacing.md, paddingVertical: spacing.sm }}>
          {calDisplay ? (
            <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, backgroundColor: colors.calories + '18' }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: colors.calories }}>{'🔥 '}{calDisplay}{' kcal'}</Text>
            </View>
          ) : null}
          {protDisplay ? (
            <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, backgroundColor: colors.protein + '18' }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: colors.protein }}>{'💪 '}{protDisplay}{'g'}</Text>
            </View>
          ) : null}
          {carbDisplay ? (
            <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, backgroundColor: colors.carbs + '18' }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: colors.carbs }}>{'🍞 '}{carbDisplay}{'g'}</Text>
            </View>
          ) : null}
          {fatDisplay ? (
            <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, backgroundColor: colors.fats + '18' }}>
              <Text style={{ fontSize: 12, fontWeight: '700', color: colors.fats }}>{'🥑 '}{fatDisplay}{'g'}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
      {servingsDisplay ? (
        <Text style={{ fontSize: 12, color: secondaryColor, paddingHorizontal: spacing.md, paddingBottom: 4 }}>
          {servingsDisplay}{t('localization.checkins.servingSuffix')}
        </Text>
      ) : null}
      {captionDiffersFromName && post.content ? (
        <Text style={{ fontSize: 13, color: textColor, paddingHorizontal: spacing.md, paddingBottom: 4, lineHeight: 18 }}>
          {post.content}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: spacing.md, paddingBottom: spacing.sm, flexWrap: 'wrap' }}>
        {post.meal_recipe_id ? (
          <TouchableOpacity
            style={[styles.mealActionBtn, { borderColor: colors.primary }]}
            onPress={handleViewRecipe}
          >
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.primary }}>{t('localization.checkins.viewRecipe')}</Text>
          </TouchableOpacity>
        ) : null}
        {post.meal_recipe_data ? (
          <TouchableOpacity
            style={[styles.mealActionBtn, { borderColor: recipeSaved ? colors.success : secondaryColor, opacity: savingRecipe ? 0.6 : 1 }]}
            onPress={handleSaveToFavorites}
            disabled={savingRecipe || recipeSaved}
          >
            <Text style={{ fontSize: 12, fontWeight: '600', color: recipeSaved ? colors.success : secondaryColor }}>
              {recipeSaved ? t('localization.checkins.saved') : t('localization.checkins.saveFavorites')}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

// ─── Streak Milestone Card ────────────────────────────────────────────────────

interface StreakMilestoneCardProps {
  streakDays: number;
  isDark: boolean;
}

function StreakMilestoneCard({ streakDays, isDark }: StreakMilestoneCardProps) {
  const { t } = useTranslation();
  const bgColor = isDark ? '#1A2A1A' : '#F0FDF4';
  const borderColor = isDark ? '#2A4A2A' : '#BBF7D0';
  const streakLabel = t('localization.checkins.streakDays', { days: streakDays.toLocaleString(getAppLocale()) });
  const streakSubtitle = t('localization.checkins.consecutiveDays', { days: streakDays.toLocaleString(getAppLocale()) });
  return (
    <View style={{
      marginHorizontal: 0,
      backgroundColor: bgColor,
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor,
      paddingVertical: 24,
      paddingHorizontal: 20,
      alignItems: 'center',
      gap: 6,
    }}>
      <Text style={{ fontSize: 40 }}>🔥</Text>
      <Text style={{ fontSize: 28, fontWeight: '800', color: '#5CB97B', letterSpacing: -0.5 }}>
        {streakLabel}
      </Text>
      <Text style={{ fontSize: 14, color: isDark ? '#86EFAC' : '#166534', fontWeight: '500' }}>
        {streakSubtitle}
      </Text>
    </View>
  );
}

// ─── Weekly Recap Card ────────────────────────────────────────────────────────

interface WeeklyRecapCardProps {
  score: number;
  daysTracked: number;
  weekStart: string;
  dayFlags: boolean[] | null;
  isDark: boolean;
}

function WeeklyRecapCard({ score, daysTracked, weekStart, dayFlags, isDark }: WeeklyRecapCardProps) {
  const { t } = useTranslation();
  const bgColor = isDark ? '#0F1A2A' : '#F0F7FF';
  const borderColor = isDark ? '#1E3A5A' : '#BFDBFE';
  const scoreColor = score >= 80 ? '#5CB97B' : score >= 70 ? '#F59E0B' : '#EF4444';

  const monday = new Date(weekStart + 'T00:00:00');
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const fmtMonday = monday.toLocaleDateString(getAppLocale(), { month: 'short', day: 'numeric' });
  const fmtSunday = sunday.toLocaleDateString(getAppLocale(), { month: 'short', day: 'numeric' });
  const weekLabel = `${fmtMonday} – ${fmtSunday}`;

  const dayLabels = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(monday); day.setDate(monday.getDate() + i);
    return day.toLocaleDateString(getAppLocale(), { weekday: 'narrow' });
  });
  const flags = dayFlags && dayFlags.length === 7 ? dayFlags : Array(7).fill(false) as boolean[];

  const scoreDisplay = formatPercent(Number(score));
  const daysDisplay = `${daysTracked.toLocaleString(getAppLocale())}/7`;

  return (
    <View style={{
      marginHorizontal: 0,
      backgroundColor: bgColor,
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor,
      paddingVertical: 20,
      paddingHorizontal: 20,
      gap: 12,
    }}>
      <Text style={{ fontSize: 18, fontWeight: '800', color: isDark ? '#E0F2FE' : '#1E3A5A' }}>
        {t('localization.checkins.myWeek')}</Text>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ gap: 4 }}>
          <Text style={{ fontSize: 13, color: isDark ? '#94A3B8' : '#64748B', fontWeight: '500' }}>{t('localization.checkins.consistency')}</Text>
          <Text style={{ fontSize: 26, fontWeight: '800', color: scoreColor }}>{scoreDisplay}</Text>
        </View>
        <View style={{ gap: 4, alignItems: 'flex-end' }}>
          <Text style={{ fontSize: 13, color: isDark ? '#94A3B8' : '#64748B', fontWeight: '500' }}>{t('localization.checkins.daysTracked')}</Text>
          <Text style={{ fontSize: 26, fontWeight: '800', color: isDark ? '#E0F2FE' : '#1E3A5A' }}>{daysDisplay}</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 6, justifyContent: 'center' }}>
        {flags.map((tracked, i) => {
          const dotBg = tracked ? '#5CB97B' : (isDark ? '#1E2A3A' : '#E2E8F0');
          const label = dayLabels[i];
          return (
            <View key={i} style={{ alignItems: 'center', gap: 3 }}>
              <View style={{
                width: 32,
                height: 32,
                borderRadius: 16,
                backgroundColor: dotBg,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
                {tracked ? <Text style={{ fontSize: 14 }}>✓</Text> : null}
              </View>
              <Text style={{ fontSize: 10, color: isDark ? '#64748B' : '#94A3B8', fontWeight: '600' }}>
                {label}
              </Text>
            </View>
          );
        })}
      </View>
      <Text style={{ fontSize: 11, color: isDark ? '#475569' : '#94A3B8', textAlign: 'center' }}>
        {weekLabel}
      </Text>
    </View>
  );
}

// ─── Weight Goal Card ─────────────────────────────────────────────────────────

interface WeightGoalCardProps {
  progressPct: number;
  isDark: boolean;
}

function WeightGoalCard({ progressPct, isDark }: WeightGoalCardProps) {
  const { t } = useTranslation();
  const bgColor = isDark ? '#1A1A2A' : '#F5F3FF';
  const borderColor = isDark ? '#2A2A4A' : '#DDD6FE';
  const fillColor = '#5B9AA8';
  const trackBg = isDark ? 'rgba(255,255,255,0.08)' : '#E5E7EB';

  const milestoneLabel: Record<number, string> = {
    25: t('localization.checkins.quarterComplete'),
    50: t('localization.checkins.halfComplete'),
    75: t('localization.checkins.threeQuartersComplete'),
    100: t('localization.checkins.fullyComplete'),
  };
  const headlineLabel: Record<number, string> = {
    25: t('localization.checkins.quarterGoal'),
    50: t('localization.checkins.halfGoal'),
    75: t('localization.checkins.almostGoal'),
    100: t('localization.checkins.reachedGoal'),
  };

  const headline = headlineLabel[progressPct] ?? t('localization.checkins.percentGoal', { percent: formatPercent(progressPct) });
  const subtitle = milestoneLabel[progressPct] ?? t('localization.checkins.percentComplete', { percent: formatPercent(progressPct) });
  const barWidth = `${progressPct}%` as `${number}%`;

  return (
    <View style={{
      marginHorizontal: 0,
      backgroundColor: bgColor,
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor,
      paddingVertical: 24,
      paddingHorizontal: 20,
      gap: 10,
    }}>
      <Text style={{ fontSize: 22, fontWeight: '800', color: isDark ? '#E0E7FF' : '#3730A3', letterSpacing: -0.3 }}>
        {headline}
      </Text>
      <Text style={{ fontSize: 14, color: isDark ? '#A5B4FC' : '#6366F1', fontWeight: '600' }}>
        {subtitle}
      </Text>
      {/* Progress bar */}
      <View style={{ height: 8, borderRadius: 8, backgroundColor: trackBg, overflow: 'hidden', marginTop: 4 }}>
        <View style={{
          height: '100%',
          width: barWidth,
          backgroundColor: fillColor,
          borderRadius: 8,
        }} />
      </View>
    </View>
  );
}

// ─── Educational Card ─────────────────────────────────────────────────────────

interface EducationalCardProps {
  headline: string;
  body: string;
  example?: string | null;
  isDark: boolean;
}

function EducationalCard({ headline, body, example, isDark }: EducationalCardProps) {
  const bgColor = isDark ? '#0A1A1A' : '#F0FDFA';
  const borderColor = isDark ? '#134E4A' : '#99F6E4';
  const headlineColor = isDark ? '#5EEAD4' : '#0F766E';
  const bodyColor = isDark ? '#CCFBF1' : '#134E4A';
  const exampleBg = isDark ? 'rgba(20,184,166,0.12)' : 'rgba(20,184,166,0.08)';

  return (
    <View style={{
      marginHorizontal: 0,
      backgroundColor: bgColor,
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor,
      paddingVertical: 20,
      paddingHorizontal: 20,
      gap: 10,
    }}>
      <View style={{ width: 32, height: 3, borderRadius: 2, backgroundColor: '#14B8A6' }} />
      <Text style={{
        fontSize: 20,
        fontWeight: '800',
        color: headlineColor,
        lineHeight: 26,
        letterSpacing: -0.3,
      }}>
        {headline}
      </Text>
      <Text style={{
        fontSize: 14,
        color: bodyColor,
        lineHeight: 21,
        fontWeight: '400',
      }}>
        {body}
      </Text>
      {example ? (
        <View style={{
          backgroundColor: exampleBg,
          borderRadius: 10,
          padding: 12,
          borderLeftWidth: 3,
          borderLeftColor: '#14B8A6',
        }}>
          <Text style={{ fontSize: 13, color: isDark ? '#99F6E4' : '#0F766E', lineHeight: 19, fontStyle: 'italic' }}>
            {example}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

// ─── Post Card ────────────────────────────────────────────────────────────────

interface PostCardProps {
  post: CommunityPost;
  isDark: boolean;
  currentUserId: string;
  onLike: (postId: string, liked: boolean) => void;
  onSave: (postId: string, savedByMe: boolean) => void;
  onReport: (postId: string) => void;
  onBlock: (userId: string) => void;
  onDelete: (postId: string) => void;
  onOpenComments: (post: CommunityPost) => void;
  onSaveMeal?: (post: CommunityPost) => void;
  showSaveMeal?: boolean;
  showTopReply?: boolean;
}

function PostCard({
  post,
  isDark,
  currentUserId,
  onLike,
  onSave,
  onReport,
  onBlock,
  onDelete,
  onOpenComments,
  onSaveMeal,
  showSaveMeal = false,
}: PostCardProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [menuVisible, setMenuVisible] = useState(false);
  const cardBg = isDark ? '#1C1C1E' : '#FFFFFF';
  const textColor = isDark ? colors.textDark : colors.primaryText;
  const secondaryColor = isDark ? colors.textSecondaryDark : colors.textSecondary;
  const authorUsername = post.author?.username || t('localization.checkins.unknown');
  const authorAvatarUri = post.author?.avatar_url ?? null;
  const relTime = getRelativeTime(post.created_at);
  const isOwn = post.user_id === currentUserId;
  const isAutoPost = post.post_type_v2 === 'auto';

  // Educational posts always display as "Coach" with the Coach avatar
  const isEduPost = post.auto_post_type === 'educational';
  const displayName = isEduPost ? t('localization.checkins.coach') : (authorUsername ?? t('localization.checkins.user'));
  const displayAvatar = isEduPost ? COACH_AVATAR : authorAvatarUri;

  const handleMenuPress = () => {
    console.log('[Community] Three-dot menu opened for post:', post.id, 'isOwn:', isOwn);
    setMenuVisible(true);
  };

  const handleLike = () => {
    console.log('[Community] Like button pressed for post:', post.id, 'currently liked:', post.liked_by_me);
    onLike(post.id, post.liked_by_me);
  };

  const handleSave = () => {
    console.log('[Community] Bookmark button pressed for post:', post.id, 'currently saved:', post.saved_by_me);
    onSave(post.id, post.saved_by_me ?? false);
  };

  const handleCommentPress = () => {
    console.log('[Community] Comment button pressed for post:', post.id);
    onOpenComments(post);
  };

  const handleViewAllComments = () => {
    console.log('[Community] View all comments pressed for post:', post.id, 'count:', post.comments_count);
    onOpenComments(post);
  };

  const handleReport = () => {
    console.log('[Community] Report pressed for post:', post.id);
    setMenuVisible(false);
    onReport(post.id);
  };

  const handleBlock = () => {
    console.log('[Community] Block pressed for user:', post.user_id);
    setMenuVisible(false);
    if (post.user_id) onBlock(post.user_id);
  };

  const handleDelete = () => {
    console.log('[Community] Delete pressed for post:', post.id);
    setMenuVisible(false);
    onDelete(post.id);
  };

  const handleSaveMealPress = () => {
    console.log('[Community] Save meal pressed for post:', post.id, 'food:', post.food_name);
    if (onSaveMeal) onSaveMeal(post);
    else Alert.alert(t('localization.checkins.mealSaved'));
  };

  // ── Media zone ──
  const renderMedia = () => {
    // Streak milestone card
    if (post.auto_post_type === 'streak_milestone' && post.streak_days != null) {
      return <StreakMilestoneCard streakDays={post.streak_days} isDark={isDark} />;
    }

    // Weight goal milestone card
    if (post.auto_post_type === 'weight_milestone' && post.weight_goal_pct != null) {
      return <WeightGoalCard progressPct={post.weight_goal_pct} isDark={isDark} />;
    }

    // Educational / Coach post
    if (post.auto_post_type === 'educational') {
      return (
        <EducationalCard
          headline={post.edu_headline ?? t('localization.checkins.didYouKnow')}
          body={post.edu_body ?? post.content ?? ''}
          example={post.edu_example}
          isDark={isDark}
        />
      );
    }

    // Weekly recap card
    if (post.auto_post_type === 'weekly_recap') {
      const recapScore = post.weekly_recap_score ?? 0;
      const recapDays = post.weekly_recap_days_tracked ?? 0;
      const recapWeekStart = post.weekly_recap_week_start ?? new Date().toISOString().split('T')[0];
      const recapDayFlags = post.weekly_recap_day_flags ?? null;
      return (
        <WeeklyRecapCard
          score={recapScore}
          daysTracked={recapDays}
          weekStart={recapWeekStart}
          dayFlags={recapDayFlags}
          isDark={isDark}
        />
      );
    }

    if (post.post_type_v2 === 'meal') {
      const mealPhotoUrl = post.meal_photo_url ?? post.image_url;
      const calDisplay = post.meal_calories != null ? Math.round(Number(post.meal_calories)).toLocaleString(getAppLocale()) : null;
      const protDisplay = post.meal_protein != null ? Math.round(Number(post.meal_protein)).toLocaleString(getAppLocale()) : null;
      const carbDisplay = post.meal_carbs != null ? Math.round(Number(post.meal_carbs)).toLocaleString(getAppLocale()) : null;
      const fatDisplay = post.meal_fat != null ? Math.round(Number(post.meal_fat)).toLocaleString(getAppLocale()) : null;
      const recipeData = post.meal_recipe_data;
      const recipeName = recipeData?.name ?? post.content;
      const captionDiffersFromName = !!(post.content && recipeData?.name && post.content !== recipeData.name);
      return (
        <View>
          {mealPhotoUrl ? (
            <Image
              source={resolveImageSource(mealPhotoUrl)}
              style={{ width: '100%', aspectRatio: 1.2 }}
              resizeMode="cover"
            />
          ) : null}
          {recipeName ? (
            <Text style={{ fontSize: 15, fontWeight: '600', color: textColor, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 }}>
              {recipeName}
            </Text>
          ) : null}
          {(calDisplay || protDisplay || carbDisplay || fatDisplay) ? (
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', paddingHorizontal: 16, paddingBottom: 8 }}>
              {calDisplay ? (
                <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, backgroundColor: colors.calories + '18' }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colors.calories }}>{'🔥 '}{calDisplay}{' kcal'}</Text>
                </View>
              ) : null}
              {protDisplay ? (
                <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, backgroundColor: colors.protein + '18' }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colors.protein }}>{'💪 '}{protDisplay}{'g'}</Text>
                </View>
              ) : null}
              {carbDisplay ? (
                <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, backgroundColor: colors.carbs + '18' }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colors.carbs }}>{'🍞 '}{carbDisplay}{'g'}</Text>
                </View>
              ) : null}
              {fatDisplay ? (
                <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, backgroundColor: colors.fats + '18' }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colors.fats }}>{'🥑 '}{fatDisplay}{'g'}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
          {(calDisplay || protDisplay || carbDisplay || fatDisplay) ? (
            <Text style={{ fontSize: 12, color: secondaryColor, paddingHorizontal: 16, paddingBottom: 4 }}>
              {t('localization.checkins.perServing')}</Text>
          ) : null}
          {captionDiffersFromName && post.content ? (
            <Text style={{ fontSize: 13, color: textColor, paddingHorizontal: 16, paddingBottom: 4, lineHeight: 18 }}>
              {post.content}
            </Text>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingBottom: 8, flexWrap: 'wrap' }}>
            {post.meal_recipe_id ? (
              <TouchableOpacity
                style={[styles.mealActionBtn, { borderColor: colors.primary }]}
                onPress={() => {
                  console.log('[Community] View Recipe pressed — post_id:', post.id, 'recipe_id:', post.meal_recipe_id);
                  router.push(`/recipe-finder-detail?recipe_id=${post.meal_recipe_id}`);
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: '600', color: colors.primary }}>{t('localization.checkins.viewRecipe')}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      );
    }

    if (post.post_type_v2 === 'progress') {
      const stats = post.progress_stats as Record<string, unknown> | null | undefined;
      if (!stats) return null;

      // Photo progress
      const photoProgress = stats?.photo_progress as {
        media_id?: string; storage_path?: string;
        photo_url?: string;
        date: string;
        weight: number | null;
        weight_unit: string | null;
        cropData?: { scale: number; translateX: number; translateY: number };
      }[] | null | undefined;

      const photoProgressNode = photoProgress && photoProgress.length > 0 ? (
        <View style={{ marginHorizontal: 16, marginBottom: 8 }}>
          {photoProgress.length === 1 ? (
            <View style={{ borderRadius: 12, overflow: 'hidden', width: '100%', aspectRatio: 3/4 }}>
              <PrivatePhotoImage
                reference={sharedReference(photoProgress[0].media_id)}
                style={{
                  width: '100%',
                  height: '100%',
                  transform: [],
                }}
                resizeMode="cover"
              />
              <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.45)', padding: 10 }}>
                <Text style={{ color: '#fff', fontSize: 13, fontWeight: '600' }}>
                  {photoProgress[0].date ? new Date(photoProgress[0].date).toLocaleDateString(getAppLocale(), { month: 'short', day: 'numeric', year: 'numeric' }) : ''}
                </Text>
                {photoProgress[0].weight != null ? (
                  <Text style={{ color: '#fff', fontSize: 12 }}>{Number(photoProgress[0].weight).toLocaleString(getAppLocale())} {photoProgress[0].weight_unit ?? 'lbs'}</Text>
                ) : null}
              </View>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {photoProgress.map((photo, idx) => (
                <View key={idx} style={{ flex: 1, borderRadius: 12, overflow: 'hidden', aspectRatio: 3/4 }}>
                  <PrivatePhotoImage
                    reference={sharedReference(photo.media_id)}
                    style={{
                      width: '100%',
                      height: '100%',
                      transform: [],
                    }}
                    resizeMode="cover"
                  />
                  <View style={{ position: 'absolute', top: 8, left: 8, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 }}>
                    <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>{idx === 0 ? t('localization.checkins.before') : t('localization.checkins.after')}</Text>
                  </View>
                  <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.45)', padding: 8 }}>
                    <Text style={{ color: '#fff', fontSize: 11, fontWeight: '600' }}>
                      {photo.date ? new Date(photo.date).toLocaleDateString(getAppLocale(), { month: 'short', day: 'numeric', year: 'numeric' }) : ''}
                    </Text>
                    {photo.weight != null ? (
                      <Text style={{ color: '#fff', fontSize: 11 }}>{Number(photo.weight).toLocaleString(getAppLocale())} {photo.weight_unit ?? 'lbs'}</Text>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      ) : null;

      const TEAL = '#2A9D8F';
      const TEAL_BG = '#E8F5F5';
      const TRACK_BG = isDark ? 'rgba(255,255,255,0.10)' : '#E5E7EB';
      const pCardBg = isDark ? '#1C2A2A' : '#FFFFFF';
      const pCardBorder = isDark ? '#2A3A4A' : '#E5E7EB';

      type PCardDef = {
        key: string;
        Icon: React.ComponentType<{ size: number; color: string }>;
        value: string;
        label: string;
        barPct: number | null;
        gymDone?: boolean;
      };

      const progressCards: PCardDef[] = [
        stats.streak_days != null ? {
          key: 'streak',
          Icon: Flame,
          value: t('localization.checkins.numberDays', { days: Number(stats.streak_days).toLocaleString(getAppLocale()) }),
          label: t('localization.checkins.currentStreak'),
          barPct: Math.min(1, Number(stats.streak_days) / 100),
        } : null,
        stats.consistency_score != null ? {
          key: 'consistency',
          Icon: CalendarDays,
          value: formatPercent(Number(stats.consistency_score)),
          label: t('localization.checkins.weeklyConsistency'),
          barPct: Math.min(1, Number(stats.consistency_score) / 100),
        } : null,
        stats.weight_goal_pct != null ? {
          key: 'weight_goal',
          Icon: Target,
          value: formatPercent(Number(stats.weight_goal_pct)),
          label: t('localization.checkins.weightProgress'),
          barPct: Math.min(1, Number(stats.weight_goal_pct) / 100),
        } : null,
        stats.steps_today != null ? {
          key: 'steps',
          Icon: Footprints,
          value: Number(stats.steps_today).toLocaleString(getAppLocale()),
          label: t('localization.checkins.ofSteps', { steps: Number(stats.steps_goal ?? 10000).toLocaleString(getAppLocale()) }),
          barPct: Math.min(1, Number(stats.steps_today) / Number(stats.steps_goal ?? 10000)),
        } : null,
        stats.gym_checked_in != null ? {
          key: 'gym',
          Icon: Dumbbell,
          value: stats.gym_checked_in ? t('localization.checkins.workoutComplete') : t('localization.checkins.notYet'),
          label: t('localization.checkins.todayGym'),
          barPct: null,
          gymDone: Boolean(stats.gym_checked_in),
        } : null,
        stats.weight_value != null && stats.weight_goal_pct == null ? {
          key: 'weight',
          Icon: Target,
          value: `${Number(stats.weight_value).toLocaleString(getAppLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${String(stats.weight_unit ?? 'lbs')}`,
          label: t('localization.checkins.currentWeight'),
          barPct: null,
        } : null,
      ].filter(Boolean) as PCardDef[];

      if (progressCards.length === 0 && !photoProgressNode) return null;
      if (progressCards.length === 0) return photoProgressNode;

      const renderPCard = (card: PCardDef, valueFontSize: number, labelFontSize: number) => {
        const barFill = card.barPct != null ? `${Math.round(card.barPct * 100)}%` as `${number}%` : '0%';
        return (
          <View key={card.key} style={{ backgroundColor: pCardBg, borderRadius: 12, borderWidth: 1, borderColor: pCardBorder, padding: 14, shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 4, shadowOffset: { width: 0, height: 1 } }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: TEAL_BG, alignItems: 'center', justifyContent: 'center' }}>
                <card.Icon size={20} color={TEAL} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: valueFontSize, fontWeight: '800', color: isDark ? '#E8F5F5' : '#1A2A2A', lineHeight: valueFontSize * 1.15 }}>{card.value}</Text>
                <Text style={{ fontSize: labelFontSize, color: isDark ? '#94A3B8' : '#6B7280', marginTop: 1 }}>{card.label}</Text>
              </View>
              {card.key === 'gym' && card.gymDone ? (
                <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: TEAL, alignItems: 'center', justifyContent: 'center' }}>
                  <Check size={14} color="#fff" />
                </View>
              ) : null}
            </View>
            {card.barPct != null ? (
              <View style={{ height: 4, borderRadius: 2, backgroundColor: TRACK_BG, overflow: 'hidden', marginTop: 8 }}>
                <View style={{ height: '100%', width: barFill, backgroundColor: TEAL, borderRadius: 2 }} />
              </View>
            ) : null}
          </View>
        );
      };

      const count = progressCards.length;
      const outerBg = isDark ? '#111A1A' : '#F8FAFA';
      const outerBorder = isDark ? '#2A3A4A' : '#E5E7EB';

      if (count === 1) {
        return (
          <View style={{ marginHorizontal: 16, marginBottom: 8, backgroundColor: outerBg, borderRadius: 12, borderWidth: 1, borderColor: outerBorder, padding: 12 }}>
            {photoProgressNode}
            {renderPCard(progressCards[0], 36, 14)}
          </View>
        );
      }
      if (count === 2) {
        return (
          <View style={{ marginHorizontal: 16, marginBottom: 8, backgroundColor: outerBg, borderRadius: 12, borderWidth: 1, borderColor: outerBorder, padding: 12, gap: 8 }}>
            {photoProgressNode}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>{renderPCard(progressCards[0], 28, 12)}</View>
              <View style={{ flex: 1 }}>{renderPCard(progressCards[1], 28, 12)}</View>
            </View>
          </View>
        );
      }
      if (count === 3) {
        return (
          <View style={{ marginHorizontal: 16, marginBottom: 8, backgroundColor: outerBg, borderRadius: 12, borderWidth: 1, borderColor: outerBorder, padding: 12, gap: 8 }}>
            {photoProgressNode}
            {renderPCard(progressCards[0], 28, 12)}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>{renderPCard(progressCards[1], 24, 11)}</View>
              <View style={{ flex: 1 }}>{renderPCard(progressCards[2], 24, 11)}</View>
            </View>
          </View>
        );
      }
      if (count === 4) {
        return (
          <View style={{ marginHorizontal: 16, marginBottom: 8, backgroundColor: outerBg, borderRadius: 12, borderWidth: 1, borderColor: outerBorder, padding: 12, gap: 8 }}>
            {photoProgressNode}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ width: '48%' }}>{renderPCard(progressCards[0], 24, 11)}</View>
              <View style={{ width: '48%' }}>{renderPCard(progressCards[1], 24, 11)}</View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ width: '48%' }}>{renderPCard(progressCards[2], 24, 11)}</View>
              <View style={{ width: '48%' }}>{renderPCard(progressCards[3], 24, 11)}</View>
            </View>
          </View>
        );
      }
      // 5 cards: first full, then 2x2
      return (
        <View style={{ marginHorizontal: 16, marginBottom: 8, backgroundColor: outerBg, borderRadius: 12, borderWidth: 1, borderColor: outerBorder, padding: 12, gap: 8 }}>
          {photoProgressNode}
          {renderPCard(progressCards[0], 28, 12)}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ width: '48%' }}>{renderPCard(progressCards[1], 22, 11)}</View>
            <View style={{ width: '48%' }}>{renderPCard(progressCards[2], 22, 11)}</View>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ width: '48%' }}>{renderPCard(progressCards[3], 22, 11)}</View>
            <View style={{ width: '48%' }}>{renderPCard(progressCards[4], 22, 11)}</View>
          </View>
        </View>
      );
    }

    if (post.image_url) {
      return (
        <Image
          source={resolveImageSource(post.image_url)}
          style={{ width: '100%', aspectRatio: 1.2 }}
          resizeMode="cover"
        />
      );
    }

    return null;
  };

  // ── Caption text ──
  const captionUsername = authorUsername;
  const captionOpacity = isAutoPost ? 0.8 : 1;

  const renderCaption = () => {
    if (post.post_type_v2 === 'question') {
      return (
        <View style={{ paddingHorizontal: 16, paddingTop: 4 }}>
          {post.question_title ? (
            <Text style={{ fontSize: 14, color: textColor, lineHeight: 20, opacity: captionOpacity }}>
              <Text style={{ fontWeight: '700' }}>{captionUsername}</Text>
              {'  '}
              <Text style={{ fontWeight: '700' }}>{post.question_title}</Text>
            </Text>
          ) : null}
          {post.question_details ? (
            <Text style={{ fontSize: 13, color: secondaryColor, lineHeight: 18, marginTop: 2 }} numberOfLines={3}>
              {post.question_details}
            </Text>
          ) : null}
        </View>
      );
    }

    if (post.post_type_v2 === 'meal') {
      // Caption already rendered inside renderMedia for meal posts
      return null;
    }

    if (post.auto_post_type === 'streak_milestone') {
      const streakMsgs: Record<number, string> = {
        7: t('localization.checkins.streak7'),
        14: t('localization.checkins.streak14'),
        30: t('localization.checkins.streak30'),
        60: t('localization.checkins.streak60'),
        100: t('localization.checkins.streak100'),
      };
      const streakCaption = streakMsgs[post.streak_days ?? 0] ?? t('localization.checkins.stayingConsistent');
      return (
        <View style={{ paddingHorizontal: 16, paddingTop: 4 }}>
          <Text style={{ fontSize: 14, color: textColor, lineHeight: 20 }}>
            <Text style={{ fontWeight: '700' }}>{authorUsername}</Text>
            {'  '}{streakCaption}
          </Text>
        </View>
      );
    }

    if (post.auto_post_type === 'weekly_recap') {
      const weeklyCaption = t('localization.checkins.anotherWeek');
      return (
        <View style={{ paddingHorizontal: 16, paddingTop: 4 }}>
          <Text style={{ fontSize: 14, color: textColor, lineHeight: 20 }}>
            <Text style={{ fontWeight: '700' }}>{authorUsername}</Text>
            {'  '}{weeklyCaption}
          </Text>
        </View>
      );
    }

    if (post.auto_post_type === 'weight_milestone' && post.weight_goal_pct != null) {
      const captions: Record<number, string> = {
        25: t('localization.checkins.milestoneCloser'),
        50: t('localization.checkins.milestoneCloser'),
        75: t('localization.checkins.almostMomentum'),
        100: t('localization.checkins.goalAchieved'),
      };
      const caption = captions[post.weight_goal_pct] ?? t('localization.checkins.milestoneCloser');
      return (
        <View style={{ paddingHorizontal: 16, paddingTop: 4 }}>
          <Text style={{ fontSize: 14, color: textColor, lineHeight: 20 }}>
            <Text style={{ fontWeight: '700' }}>{authorUsername}</Text>
            {'  '}{caption}
          </Text>
        </View>
      );
    }

    if (post.auto_post_type === 'featured_recipe') {
      const recipeName = post.meal_recipe_data?.name ?? post.content ?? t('localization.checkins.featuredRecipe');
      const cal = post.meal_calories != null ? Math.round(Number(post.meal_calories)) : null;
      const prot = post.meal_protein != null ? Math.round(Number(post.meal_protein)) : null;
      const macroLine = cal != null && prot != null ? t('localization.checkins.recipeMacros', { cal: Number(cal).toLocaleString(getAppLocale()), protein: Number(prot).toLocaleString(getAppLocale()) }) : null;
      return (
        <View style={{ paddingHorizontal: 16, paddingTop: 4, gap: 2 }}>
          <Text style={{ fontSize: 14, color: textColor, lineHeight: 20 }}>
            <Text style={{ fontWeight: '700' }}>Macro Goal</Text>
            {'  '}
            {t('localization.checkins.weeklyRecipe', { recipe: recipeName })}
          </Text>
          {macroLine ? (
            <Text style={{ fontSize: 13, color: isDark ? '#94A3B8' : '#64748B', lineHeight: 18 }}>
              {macroLine}
            </Text>
          ) : null}
        </View>
      );
    }

    if (post.auto_post_type === 'educational') {
      // No separate caption — the card body IS the content.
      return null;
    }

    if (post.content) {
      return (
        <View style={{ paddingHorizontal: 16, paddingTop: 4 }}>
          <Text style={{ fontSize: 14, color: textColor, lineHeight: 20, opacity: captionOpacity }}>
            <Text style={{ fontWeight: '700' }}>{captionUsername}</Text>
            {'  '}
            {post.content}
          </Text>
        </View>
      );
    }

    if (post.food_name) {
      return (
        <View style={{ paddingHorizontal: 16, paddingTop: 4 }}>
          <View style={styles.foodChip}>
            <Check size={12} color="#fff" />
            <Text style={styles.foodChipText}>
              {post.food_name}
              {post.food_calories ? ` · ${Number(post.food_calories).toLocaleString(getAppLocale())} kcal` : ''}
            </Text>
          </View>
        </View>
      );
    }

    return null;
  };

  const commentsCountDisplay = post.comments_count > 0 ? Number(post.comments_count).toLocaleString(getAppLocale()) : '';
  const likesCountDisplay = post.likes_count > 0 ? Number(post.likes_count).toLocaleString(getAppLocale()) : '';
  const savesCountDisplay = (post.saves_count ?? 0) > 0 ? Number(post.saves_count).toLocaleString(getAppLocale()) : '';

  return (
    <View style={[styles.postCard, { backgroundColor: cardBg }]}>
      {/* ── Header ── */}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10 }}>
        <TouchableOpacity
          onPress={() => {
            if (!isEduPost && post.user_id && post.user_id !== currentUserId) {
              console.log('[Community] Post avatar tapped, navigating to profile:', post.user_id);
              router.push({ pathname: '/social-profile-view', params: { userId: post.user_id } });
            }
          }}
          disabled={isEduPost || !post.user_id || post.user_id === currentUserId}
        >
          {isEduPost ? (
            <Image
              source={typeof displayAvatar === 'number' ? displayAvatar : { uri: displayAvatar as string }}
              style={{ width: 40, height: 40, borderRadius: 20 }}
            />
          ) : (
            <UserAvatar url={authorAvatarUri} name={post.author?.full_name ?? null} username={post.author?.username ?? 'u'} size={40} />
          )}
        </TouchableOpacity>
        <View style={{ flex: 1, marginLeft: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <TouchableOpacity
              onPress={() => {
                if (!isEduPost && post.user_id && post.user_id !== currentUserId) {
                  console.log('[Community] Post username tapped, navigating to profile:', post.user_id);
                  router.push({ pathname: '/social-profile-view', params: { userId: post.user_id } });
                }
              }}
              disabled={isEduPost || !post.user_id || post.user_id === currentUserId}
            >
              <Text style={{ fontSize: 14, fontWeight: '700', color: textColor }}>{displayName}</Text>
            </TouchableOpacity>
            {post.is_founder_post ? (
              <View style={[styles.founderBadge, { backgroundColor: '#0D9488' }]}>
                <Text style={styles.founderBadgeText}>{t('localization.checkins.founder')}</Text>
              </View>
            ) : null}
            {post.is_pinned ? (
              <Text style={{ fontSize: 11, fontWeight: '500', color: colors.primary }}>{t('localization.checkins.pinned')}</Text>
            ) : null}
          </View>
        </View>
        <TouchableOpacity accessibilityLabel={t('localization.checkins.moreOptions')} onPress={handleMenuPress} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <MoreHorizontal size={20} color={secondaryColor} />
        </TouchableOpacity>
      </View>

      {/* ── Media zone ── */}
      {renderMedia()}

      {/* ── Caption area ── */}
      {renderCaption()}

      {/* ── Action row ── */}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12 }}>
        <TouchableOpacity accessibilityLabel={t('localization.checkins.like')} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginRight: 16 }} onPress={handleLike}>
          <Heart size={22} color={post.liked_by_me ? '#EF4444' : textColor} fill={post.liked_by_me ? '#EF4444' : 'transparent'} />
          {likesCountDisplay ? (
            <Text style={{ fontSize: 14, fontWeight: '600', color: post.liked_by_me ? '#EF4444' : textColor }}>{likesCountDisplay}</Text>
          ) : null}
        </TouchableOpacity>
        <TouchableOpacity accessibilityLabel={t('localization.checkins.comments')} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginRight: 16 }} onPress={handleCommentPress}>
          <MessageCircle size={22} color={textColor} />
          {commentsCountDisplay ? (
            <Text style={{ fontSize: 14, fontWeight: '600', color: textColor }}>{commentsCountDisplay}</Text>
          ) : null}
        </TouchableOpacity>
        <TouchableOpacity accessibilityLabel={t('localization.checkins.savePost')} style={{ marginLeft: 'auto' }} onPress={handleSave}>
          <Bookmark size={22} color={post.saved_by_me ? colors.primary : textColor} fill={post.saved_by_me ? colors.primary : 'transparent'} />
        </TouchableOpacity>
      </View>

      {/* ── Comment preview ── */}
      {post.comments_count > 0 ? (
        <TouchableOpacity onPress={handleViewAllComments} style={{ paddingHorizontal: 16, paddingTop: 4 }}>
          <Text style={{ fontSize: 13, color: secondaryColor }}>
            {t('localization.checkins.viewAll')}
            {commentsCountDisplay}
            {t('localization.checkins.commentsSuffix')}
          </Text>
        </TouchableOpacity>
      ) : null}

      {/* ── Timestamp ── */}
      <Text accessibilityLabel={post.created_at ? communityRelativeTimeAccessibilityLabel(post.created_at, getAppLocale()) : undefined} style={{ fontSize: 11, color: secondaryColor, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 12 }}>
        {relTime}
      </Text>

      {/* ── Save meal button (club only) ── */}
      {showSaveMeal && post.category === 'meal_idea' && post.post_type_v2 !== 'meal' ? (
        <TouchableOpacity style={styles.saveMealBtn} onPress={handleSaveMealPress}>
          <Text style={[styles.saveMealBtnText, { color: colors.primary }]}>{t('localization.checkins.saveMeal')}</Text>
        </TouchableOpacity>
      ) : null}

      {/* ── Three-dot menu modal ── */}
      <Modal visible={menuVisible} transparent animationType="fade" onRequestClose={() => setMenuVisible(false)}>
        <Pressable style={styles.menuOverlay} onPress={() => setMenuVisible(false)}>
          <View style={[styles.menuSheet, { backgroundColor: isDark ? colors.cardDark : '#fff' }]}>
            {isOwn ? (
              <>
                <TouchableOpacity style={styles.menuItem} onPress={() => {
                  console.log('[Community] Edit post pressed:', post.id);
                  setMenuVisible(false);
                }}>
                  <Pencil size={18} color={textColor} />
                  <Text style={[styles.menuItemText, { color: textColor }]}>{t('localization.checkins.edit')}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.menuItem} onPress={handleDelete}>
                  <Trash2 size={18} color={colors.error} />
                  <Text style={[styles.menuItemText, { color: colors.error }]}>{t('localization.checkins.delete')}</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <TouchableOpacity style={styles.menuItem} onPress={handleReport}>
                  <Flag size={18} color={textColor} />
                  <Text style={[styles.menuItemText, { color: textColor }]}>{t('localization.checkins.report')}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.menuItem} onPress={handleBlock}>
                  <UserX size={18} color={textColor} />
                  <Text style={[styles.menuItemText, { color: textColor }]}>{t('localization.checkins.blockUser')}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

// ─── Comments Modal ───────────────────────────────────────────────────────────

interface CommentsModalProps {
  visible: boolean;
  post: CommunityPost | null;
  currentUserId: string;
  currentUserAvatar: string | null;
  currentUserName: string;
  isDark: boolean;
  onClose: () => void;
  onCommentAdded: (postId: string) => void;
  communityClubAllowed?: boolean;
  communityUnavailableLabel?: string;
}

function CommentsModal({
  visible,
  post,
  currentUserId,
  currentUserAvatar,
  currentUserName,
  isDark,
  onClose,
  onCommentAdded,
  communityClubAllowed = false,
  communityUnavailableLabel,
}: CommentsModalProps) {
  const { t } = useTranslation();
  const { runtime: commentPrivacy, state: commentPrivacyState } = useCommunityReadEnvironment();
  const communityPrivacyEnabled = commentPrivacy !== null;
  const [commentPrivacyView, setCommentPrivacyView] = useState('');
  const [commentPrivacyError, setCommentPrivacyError] = useState(false);
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [sending, setSending] = useState(false);
  const submittingRef = useRef(false);
  const flatListRef = useRef<FlatList<Comment>>(null);
  const inputRef = useRef<TextInput>(null);
  const insets = useSafeAreaInsets();
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [menuCommentId, setMenuCommentId] = useState<string | null>(null);

  const textColor = isDark ? colors.textDark : colors.primaryText;
  const secondaryColor = isDark ? colors.textSecondaryDark : colors.textSecondary;
  const bgColor = isDark ? colors.backgroundDark : colors.primaryBackground;
  const cardBg = isDark ? colors.cardDark : '#fff';
  const borderColor = isDark ? colors.borderDark : colors.border;

  useEffect(() => {
    if (communityPrivacyEnabled) return;
    if (visible && post) {
      console.log('[Community] CommentsModal opened for post:', post.id);
      loadComments();
    } else {
      setComments([]);
      setCommentText('');
  // eslint-disable-next-line react-hooks/exhaustive-deps
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, post?.id]);

  useEffect(() => {
    if (!communityPrivacyEnabled) return;
    setComments([]); setCommentText(''); setEditingCommentId(null); setMenuCommentId(null);
    setCommentPrivacyView(commentPrivacyState.viewKey); setCommentPrivacyError(false);
    if (visible && post && commentPrivacyState.scopeKey) void loadComments();
  // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => commentPrivacy?.cancel('comments');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, post?.id, commentPrivacy, commentPrivacyState.viewKey]);

  const loadComments = async () => {
    if (communityPrivacyEnabled) {
      const ticket = commentPrivacy?.begin('comments');
      setComments([]); setLoading(true);
      if (!ticket || !commentPrivacy || !visible || !post) { ticket?.finish(); setLoading(false); return; }
      try {
        const result = await commentPrivacy.readers.comments(ticket.session, ticket.signal, post.id, post.section, communityClubAllowed);
        if (!ticket.current()) return;
        setComments(result.ok ? result.value : []); setCommentPrivacyError(!result.ok);
      } finally { if (ticket.alive()) { setLoading(false); if (ticket.signal.aborted) setCommentPrivacyError(true); } ticket.finish(); }
      return;
    }
    if (!post) return;
    console.log('[Community] Network request: fetchComments for post:', post.id);
    setLoading(true);
    try {
      const data = await fetchComments(post.id);
      setComments(data);
      console.log('[Community] Comments loaded:', data.length);
    } catch (e) {
      console.warn('[Community] fetchComments error:', e);
    } finally {
      setLoading(false);
    }
  };

  const handleSend = async () => {
    if (!post || !commentText.trim()) return;
    // Duplicate prevention
    if (submittingRef.current || sending) return;
    submittingRef.current = true;
    console.log('[Community] Send comment pressed for post:', post.id, 'text length:', commentText.trim().length);
    setSending(true);
    const textToSend = commentText.trim();
    try {
      const newComment = await addComment(post.id, textToSend);
      console.log('[Community] Comment added, id:', newComment.id);
      if (communityPrivacyEnabled) await loadComments();
      else setComments(prev => [...prev, newComment]);
      setCommentText('');
      onCommentAdded(post.id);
      inputRef.current?.blur();
      // Scroll to bottom after adding
      setTimeout(() => {
        flatListRef.current?.scrollToEnd({ animated: true });
      }, 100);
    } catch (e) {
      console.warn('[Community] addComment error:', e);
      // Preserve text on failure
      Alert.alert(t('localization.checkins.error'), t('localization.checkins.commentPostError'));
    } finally {
      setSending(false);
      submittingRef.current = false;
    }
  };

  const handleEditComment = (comment: Comment) => {
    setMenuCommentId(null);
    setEditingCommentId(comment.id);
    setCommentText(comment.content);
    setTimeout(() => inputRef.current?.focus(), 100);
  };

  const handleSaveEdit = async () => {
    if (!editingCommentId || !commentText.trim()) return;
    if (submittingRef.current || sending) return;
    submittingRef.current = true;
    setSending(true);
    const textToSave = commentText.trim();
    try {
      await updateComment(editingCommentId, textToSave);
      setComments(prev => prev.map(c => c.id === editingCommentId ? { ...c, content: textToSave } : c));
      setCommentText('');
      setEditingCommentId(null);
      inputRef.current?.blur();
    } catch (e) {
      console.warn('[Community] updateComment error:', e);
      Alert.alert(t('localization.checkins.error'), t('localization.checkins.commentUpdateError'));
    } finally {
      setSending(false);
      submittingRef.current = false;
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!post) return;
    setMenuCommentId(null);
    Alert.alert(t('localization.checkins.deleteComment'), t('localization.checkins.cannotUndo'), [
      { text: t('localization.checkins.cancel'), style: 'cancel' },
      {
        text: t('localization.checkins.delete'), style: 'destructive',
        onPress: async () => {
          try {
            await deleteComment(commentId, post.id);
            setComments(prev => prev.filter(c => c.id !== commentId));
            onCommentAdded(post.id);
          } catch (e) {
            console.warn('[Community] deleteComment error:', e);
            Alert.alert(t('localization.checkins.error'), t('localization.checkins.commentDeleteError'));
          }
        },
      },
    ]);
  };

  const renderComment = ({ item }: { item: Comment }) => {
    const commentUsername = item.author?.username || t('localization.checkins.unknown');
    const commentTime = getRelativeTime(item.created_at);
    const isOwn = item.user_id === currentUserId;
    return (
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 16, paddingVertical: 10, gap: 10 }}>
        <UserAvatar
          url={item.author?.avatar_url ?? null}
          name={item.author?.full_name ?? null}
          username={commentUsername}
          size={32}
        />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 14, color: textColor, lineHeight: 20 }}>
            <Text style={{ fontWeight: '700' }}>{commentUsername}</Text>
            {'  '}
            {item.content}
          </Text>
          <Text accessibilityLabel={communityRelativeTimeAccessibilityLabel(item.created_at, getAppLocale())} style={{ fontSize: 11, color: secondaryColor, marginTop: 3 }}>{commentTime}</Text>
        </View>
        {isOwn ? (
          <TouchableOpacity accessibilityLabel={t('localization.checkins.moreOptions')}
            onPress={() => {
              console.log('[Community] Comment menu toggled for comment:', item.id);
              setMenuCommentId(menuCommentId === item.id ? null : item.id);
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <MoreHorizontal size={16} color={secondaryColor} />
          </TouchableOpacity>
        ) : null}
        {menuCommentId === item.id ? (
          <View style={{
            position: 'absolute', right: 16, top: 32,
            backgroundColor: isDark ? '#2C2C2E' : '#fff',
            borderRadius: 10, shadowColor: '#000', shadowOpacity: 0.15,
            shadowRadius: 8, shadowOffset: { width: 0, height: 2 },
            elevation: 8, zIndex: 100, minWidth: 130,
          }}>
            <TouchableOpacity
              style={{ paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}
              onPress={() => handleEditComment(item)}
            >
              <Pencil size={15} color={textColor} />
              <Text style={{ fontSize: 14, color: textColor }}>{t('localization.checkins.edit')}</Text>
            </TouchableOpacity>
            <View style={{ height: 1, backgroundColor: isDark ? '#3A3A3C' : '#F3F4F6' }} />
            <TouchableOpacity
              style={{ paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}
              onPress={() => handleDeleteComment(item.id)}
            >
              <Trash2 size={15} color="#EF4444" />
              <Text style={{ fontSize: 14, color: '#EF4444' }}>{t('localization.checkins.delete')}</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: bgColor }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 10 : 0}
      >
        {/* Header — fixed */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: borderColor }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: textColor }}>{t('localization.checkins.comments')}</Text>
          <TouchableOpacity accessibilityLabel={t('localization.checkins.close')}
            onPress={() => {
              console.log('[Community] CommentsModal close button pressed');
              onClose();
            }}
            style={{ position: 'absolute', right: 16 }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <X size={22} color={secondaryColor} />
          </TouchableOpacity>
        </View>

        {/* Comments list — flex: 1 so it shrinks when keyboard appears */}
        {loading ? (
          <ActivityIndicator color={colors.primary} style={{ marginTop: 40, flex: 1 }} />
        ) : (
          <Pressable style={{ flex: 1 }} onPress={() => { if (menuCommentId) setMenuCommentId(null); }}>
            <FlatList
              ref={flatListRef}
              style={{ flex: 1 }}
              data={communityPrivacyEnabled && (!visible || commentPrivacyView !== commentPrivacyState.viewKey) ? [] : comments}
              keyExtractor={(item) => item.id}
              renderItem={renderComment}
              ListEmptyComponent={
                <View style={{ alignItems: 'center', paddingVertical: 48 }}>
                  <Text style={{ fontSize: 14, color: secondaryColor }}>{communityPrivacyEnabled && commentPrivacyError ? communityUnavailableLabel : t('localization.checkins.noComments')}</Text>
                </View>
              }
              contentContainerStyle={{ paddingBottom: 8 }}
              keyboardShouldPersistTaps="handled"
            />
          </Pressable>
        )}

        {/* Input bar — sits above keyboard, respects home indicator */}
        <View style={{ paddingBottom: insets.bottom, borderTopWidth: 1, borderTopColor: borderColor, backgroundColor: cardBg }}>
          {editingCommentId ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 6, gap: 6 }}>
              <Text style={{ fontSize: 12, color: colors.primary, fontWeight: '600', flex: 1 }}>{t('localization.checkins.editingComment')}</Text>
              <TouchableOpacity accessibilityLabel={t('localization.checkins.close')}
                onPress={() => {
                  console.log('[Community] Cancel edit pressed');
                  setEditingCommentId(null);
                  setCommentText('');
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <X size={16} color={secondaryColor} />
              </TouchableOpacity>
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, gap: 10 }}>
            {currentUserAvatar ? (
              <Image source={{ uri: currentUserAvatar }} style={{ width: 32, height: 32, borderRadius: 16 }} resizeMode="cover" />
            ) : (
              <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: '#5B9AA8', alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>{currentUserName ? currentUserName.charAt(0).toUpperCase() : 'U'}</Text>
              </View>
            )}
            <TextInput
              ref={inputRef}
              style={{ flex: 1, fontSize: 14, color: textColor, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 20, backgroundColor: isDark ? '#2C2C2E' : '#F3F4F6', maxHeight: 80 }}
              placeholder={editingCommentId ? t('localization.checkins.editComment') : t('localization.checkins.addComment')}
              placeholderTextColor={secondaryColor}
              value={commentText}
              onChangeText={setCommentText}
              multiline
              returnKeyType="send"
              onSubmitEditing={editingCommentId ? handleSaveEdit : handleSend}
            />
            <TouchableOpacity accessibilityLabel={t(editingCommentId ? 'localization.checkins.save' : 'localization.checkins.sendComment')}
              onPress={() => {
                if (editingCommentId) {
                  console.log('[Community] Save edit button tapped');
                  handleSaveEdit();
                } else {
                  console.log('[Community] Send comment button tapped');
                  handleSend();
                }
              }}
              disabled={!commentText.trim() || sending}
              style={{ opacity: commentText.trim() && !sending ? 1 : 0.4 }}
            >
              {sending ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <IconSymbol ios_icon_name="arrow.up.circle.fill" android_material_icon_name="send" size={32} color={colors.primary} />
              )}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ─── New Composer Sheet ───────────────────────────────────────────────────────

interface ComposerSheetProps {
  visible: boolean;
  onClose: () => void;
  onPosted: (newPost?: CommunityPost) => void;
  section: PostSection;
  isDark: boolean;
  currentUserId: string;
  currentUserName: string;
  currentUserFirstName: string;
  currentUserAvatar: string | null;
}

function ComposerSheet({
  visible,
  onClose,
  onPosted,
  section,
  isDark,
  currentUserId,
  currentUserName,
  currentUserFirstName,
  currentUserAvatar,
}: ComposerSheetProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [composerType, setComposerType] = useState<ComposerType>('post');
  // Post fields (merged update + question)
  const [postText, setPostText] = useState('');
  const [postImageUri, setPostImageUri] = useState<string | null>(null);
  // Meal fields — recipe picker
  const [savedRecipes, setSavedRecipes] = useState<SavedRecipeRow[]>([]);
  const [savedRecipesLoading, setSavedRecipesLoading] = useState(false);
  const [selectedRecipe, setSelectedRecipe] = useState<RecipeResult | null>(null);
  const [mealCaption, setMealCaption] = useState('');
  // Progress fields
  const [progressStats, setProgressStats] = useState<ProgressStat[]>([]);
  const [progressText, setProgressText] = useState('');
  const [progressLoading, setProgressLoading] = useState(false);
  // Photo progress fields
  const [photoPickerVisible, setPhotoPickerVisible] = useState(false);
  const [checkInPhotos, setCheckInPhotos] = useState<CheckInPhoto[]>([]);
  const [photosLoading, setPhotosLoading] = useState(false);
  const [selectedPhotos, setSelectedPhotos] = useState<CheckInPhoto[]>([]);
  const photoViewShotRefs = useRef<Record<string, any>>({});
  const publication = useRef<PublicationCheckpoint<Awaited<ReturnType<typeof createPost>>>|null>(null);
  const publishLock = useRef(false);
  const composerActive = useRef(visible);
  composerActive.current = visible;

  const [posting, setPosting] = useState(false);

  const bgColor = isDark ? colors.backgroundDark : colors.primaryBackground;
  const cardBg = isDark ? colors.cardDark : '#fff';
  const textColor = isDark ? colors.textDark : colors.primaryText;
  const secondaryColor = isDark ? colors.textSecondaryDark : colors.textSecondary;
  const borderColor = isDark ? colors.borderDark : colors.border;

  // Load data when switching composer tabs
  useEffect(() => {
    if (composerType === 'progress' && progressStats.length === 0) {
      loadProgressStats();
    }
    if (composerType === 'meal' && savedRecipes.length === 0 && !savedRecipesLoading) {
      loadSavedRecipes();
  // eslint-disable-next-line react-hooks/exhaustive-deps
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composerType]);

  const loadSavedRecipes = async () => {
    console.log('[Community] Loading saved recipes for meal composer, user:', currentUserId);
    setSavedRecipesLoading(true);
    try {
      const { data, error } = await supabase
        .from('saved_recipes')
        .select('id, recipe_data, created_at')
        .eq('user_id', currentUserId)
        .order('created_at', { ascending: false });
      if (error) {
        console.error('[Community] loadSavedRecipes error:', error.message);
      } else {
        console.log('[Community] Saved recipes loaded:', data?.length ?? 0);
        setSavedRecipes((data ?? []).flatMap(row => {
          const recipe = parseSavedRecipe(row.recipe_data);
          return recipe ? [{...row, recipe_data: recipe}] : [];
        }));
      }
    } catch (e) {
      console.error('[Community] loadSavedRecipes exception:', e);
    } finally {
      setSavedRecipesLoading(false);
    }
  };

  const loadProgressStats = async () => {
    console.log('[Community] Loading progress stats for composer');
    setProgressLoading(true);
    try {
      const today = new Date();
      const dayOfWeek = today.getDay();
      const daysFromMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
      const monday = new Date(today);
      monday.setDate(today.getDate() - daysFromMonday);
      const mondayStr = toLocalDateString(monday);
      const todayStr = toLocalDateString(today);

      const [xpRes, mealsRes] = await Promise.all([
        supabase.from('user_xp').select('current_streak, longest_streak').eq('user_id', currentUserId).maybeSingle(),
        supabase.from('meals').select('date').eq('user_id', currentUserId).gte('date', mondayStr).lte('date', todayStr),
      ]);

      // Streak — use user_xp, fallback to computing from check_ins
      let streak = xpRes.data?.current_streak ?? null;
      if (streak == null) {
        try {
          const recentCheckIns = await supabase
            .from('check_ins')
            .select('created_at')
            .eq('user_id', currentUserId)
            .order('created_at', { ascending: false })
            .limit(30);
          if (recentCheckIns.data && recentCheckIns.data.length > 0) {
            const dates = recentCheckIns.data.flatMap(r => r.created_at && Number.isFinite(Date.parse(r.created_at)) ? [toLocalDateString(new Date(r.created_at))] : []);
            const uniqueDates = Array.from(new Set(dates)).sort().reverse();
            let computedStreak = 0;
            const todayDateStr = toLocalDateString(new Date());
            for (let i = 0; i < uniqueDates.length; i++) {
              const expected = new Date();
              expected.setDate(expected.getDate() - i);
              const expectedStr = toLocalDateString(expected);
              if (uniqueDates[i] === expectedStr || (i === 0 && uniqueDates[0] === todayDateStr)) {
                computedStreak++;
              } else {
                break;
              }
            }
            streak = computedStreak;
          }
        } catch (streakFallbackErr) {
          console.log('[Community] Streak fallback error (non-fatal):', streakFallbackErr);
        }
      }
      const finalStreak = streak ?? 0;

      const trackedDays = new Set((mealsRes.data || []).map((m: { date: string }) => m.date)).size;
      const daysElapsed = daysFromMonday + 1;
      const consistencyScore = Math.round((trackedDays / daysElapsed) * 100);

      const stats: ProgressStat[] = [];
      if (finalStreak > 0) {
        stats.push({ key: 'streak_days', label: 'localization.checkins.currentStreak', emoji: '🔥', value: finalStreak, selected: false });
      }
      stats.push({ key: 'consistency_score', label: 'localization.checkins.weeklyConsistency', emoji: '📊', value: consistencyScore, selected: false });

      // Match the same check-in interpretation as Dashboard and Share My Progress.
      try {
        const {data:profile,error}=await supabase.from('users').select('id,timezone,journey_start_date,goal_weight').eq('id',currentUserId).maybeSingle();
        if(error)throw error;
        const {weightGoalProgress}=await readShareGoalWeight(supabase,currentUserId,profile,today);
        if(weightGoalProgress!==null)
          stats.push({key:'weight_goal_pct',label:'localization.checkins.weightProgress',emoji:'🎯',value:weightGoalProgress,selected:false});
      } catch (weightGoalErr) {
        console.warn('[Community] Weight progress data not available:',weightGoalErr);
      }

      // A weight-only or steps-only check-in is not a gym visit.
      try {
        const row=await readDashboardCheckIn(supabase,currentUserId,todayStr);
        const trained=row?.went_to_gym===true;
        stats.push({key:'gym_checked_in',label:'localization.checkins.todayGym',emoji:trained?'💪':'⏳',value:trained?'Trained':'Not yet',selected:false});
      } catch (gymErr) {
        console.warn('[Community] Gym data not available:',gymErr);
      }

      console.log('[Community] Progress stats loaded:', stats.length, 'items');
      setProgressStats(stats);
    } catch (e) {
      console.warn('[Community] Failed to load progress stats:', e);
    } finally {
      setProgressLoading(false);
    }
  };

  const loadCheckInPhotos = async () => {
    console.log('[Community] Loading check-in photos via edge function, user:', currentUserId);
    setPhotosLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        console.log('[Community] No session for photo fetch');
        setCheckInPhotos([]);
        return;
      }

      const response = await fetch(`${SUPABASE_PROJECT_URL}/functions/v1/check-in-photos`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (!response.ok) {
        console.error('[Community] check-in-photos edge fn failed:', response.status);
        setCheckInPhotos([]);
        return;
      }

      const data = await response.json();
      const photos: { id: string; user_id: string; check_in_id: string; photo_url: string; storage_path: string; created_at: string }[] = data.photos ?? [];
      console.log('[Community] Photos loaded from edge fn:', photos.length);

      // Sort newest first for the picker
      const sorted = [...photos].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      // Fetch weights and dates for each check-in
      const checkInIds = photos.map(p => p.check_in_id).filter(Boolean);
      let weightMap: Record<string, { weight: number | null; date: string | null }> = {};
      if (checkInIds.length > 0) {
        const { data: checkIns } = await supabase
          .from('check_ins')
          .select('id, weight, date')
          .in('id', checkInIds);
        if (checkIns) {
          checkIns.forEach((ci: any) => {
            weightMap[ci.id] = {
              weight: ci.weight != null ? Math.round(Number(ci.weight) * 2.20462) : null,
              date: ci.date ?? null,
            };
          });
        }
      }

      const mapped: CheckInPhoto[] = sorted.map(p => ({
        id: p.id,
        user_id: p.user_id,
        photo_url: p.photo_url,           // keep for picker display
        storage_path: p.storage_path,     // raw path — saved to DB
        created_at: p.created_at,
        date: weightMap[p.check_in_id]?.date ?? null,
        weight: weightMap[p.check_in_id]?.weight ?? null,
        weight_unit: 'lbs',
      }));

      setCheckInPhotos(mapped);
    } catch (e) {
      console.warn('[Community] loadCheckInPhotos error:', e);
      setCheckInPhotos([]);
    } finally {
      setPhotosLoading(false);
    }
  };

  const handlePickImage = async () => {
    console.log('[Community] Image picker opened');
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.8,
    });
    if (!result.canceled && result.assets[0]) {
      console.log('[Community] Image selected:', result.assets[0].uri);
      setPostImageUri(result.assets[0].uri);
    }
  };

  const toggleProgressStat = (key: string) => {
    console.log('[Community] Progress stat toggled:', key);
    setProgressStats(prev => prev.map(s => s.key === key ? { ...s, selected: !s.selected } : s));
  };

  const canPost = () => {
    if (composerType === 'post') return postText.trim().length > 0;
    if (composerType === 'meal') return selectedRecipe !== null;
    if (composerType === 'progress') return progressStats.some(s => s.selected) || selectedPhotos.length > 0;
    return false;
  };

  const handlePost = async () => {
    if (!canPost() || publishLock.current) return;
    publishLock.current = true;
    console.log('[Community] Posting — type:', composerType, 'section:', section);
    setPosting(true);
    const captured: CapturedPhoto[] = [];
    try {
      let postData: Parameters<typeof createPost>[0];

      if (composerType === 'post') {
        console.log('[Community] Network request: createPost type=post, text length:', postText.trim().length, 'hasImage:', !!postImageUri);
        postData = {
          post_type: 'text',
          post_type_v2: 'update',
          content: postText.trim(),
          image_url: postImageUri ?? undefined,
          is_public: true,
        };
      } else if (composerType === 'meal') {
        if (!selectedRecipe) throw new Error('No recipe selected');
        console.log('[Community] Posting meal with recipe:', selectedRecipe.id, selectedRecipe.name);
        postData = {
          post_type: 'meal',
          post_type_v2: 'meal',
          content: mealCaption.trim() || selectedRecipe.name,
          meal_photo_url: selectedRecipe.image_url ?? undefined,
          meal_servings: selectedRecipe.servings ?? undefined,
          meal_calories: selectedRecipe.calories_per_serving ?? undefined,
          meal_protein: selectedRecipe.protein_per_serving ?? undefined,
          meal_carbs: selectedRecipe.carbs_per_serving ?? undefined,
          meal_fat: selectedRecipe.fat_per_serving ?? undefined,
          meal_recipe_id: selectedRecipe.id,
          meal_recipe_data: selectedRecipe,
          is_public: true,
        };
      } else {
        // progress
        const selectedStats = progressStats.filter(s => s.selected);
        const statsObj: Record<string, unknown> = {};
        selectedStats.forEach(s => {
          statsObj[s.key] = s.value;
          if (s.key === 'steps_today' && s.meta?.steps_goal) {
            statsObj['steps_goal'] = s.meta.steps_goal;
          }
        });
        // Explicit Publish is the only upload trigger. No capture fallback.
        if (selectedPhotos.length > 0 && (!publication.current || publication.current.slots.length < publication.current.sources.length)) {
          for (const p of selectedPhotos) {
            const ref = photoViewShotRefs.current[p.id];
            if (!composerActive.current || !ref?.capture) throw Error('Photo not ready');
            const uri = await ref.capture();
            captured.push({sourceId:p.id,uri,date:p.date ?? p.created_at.split('T')[0],weight:p.weight ?? null,weight_unit:p.weight_unit ?? null});
          }
        }
        const statLabels = selectedStats.map(s => `${s.emoji} ${s.key === 'gym_checked_in' ? t(s.value === 'Trained' ? 'localization.checkins.workoutComplete' : 'localization.checkins.notYet') : Number(s.value).toLocaleString(getAppLocale())} ${t(s.label)}`).join(', ');
        postData = {
          post_type: 'stats',
          post_type_v2: 'progress',
          content: progressText.trim() || statLabels || (selectedPhotos.length > 0 ? t('localization.checkins.photoProgressCaption') : ''),
          progress_stats: statsObj,
          is_public: true,
        };
      }

      console.log('[Community] Network request: createPost, type:', postData.post_type_v2, 'section:', section);
      const result = (captured.length || publication.current) ? await publishProgress(captured,{
        intent:JSON.stringify({section,postData,selected:selectedPhotos.map(p=>({id:p.id,date:p.date,weight:p.weight,unit:p.weight_unit,crop:p.cropData}))}),
        actor:async()=>{if(!composerActive.current)throw Error('Composer closed');const a=await publicationActor();if(a.id!==currentUserId)throw Error('Session changed');return a;},
        correlationKey:freshPublicationKey,upload:uploadProgressDerivative,
        create:(id,slots)=>createPost({...postData,section,progress_stats:{...postData.progress_stats,photo_progress:slots}},id),
        bind:bindProgressDerivatives,
      },publication) : await createPost({ ...postData, section });
      postData = {...postData,content:result.content ?? undefined,progress_stats:result.progress_stats as Record<string,unknown>};
      publication.current = null;
      console.log('[Community] Post created successfully, id:', result?.id);

      // Build optimistic post for immediate prepend
      const optimisticPost: CommunityPost = {
        id: result?.id ?? `temp_${Date.now()}`,
        user_id: currentUserId,
        section,
        category: 'general',
        content: postData.content ?? '',
        image_url: postData.image_url ?? null,
        food_name: null,
        food_calories: null,
        is_pinned: false,
        is_founder_post: false,
        likes_count: 0,
        comments_count: 0,
        saves_count: 0,
        created_at: new Date().toISOString(),
        author: null,
        liked_by_me: false,
        saved_by_me: false,
        post_type_v2: postData.post_type_v2 ?? null,
        question_title: null,
        question_details: null,
        meal_photo_url: postData.meal_photo_url ?? null,
        meal_calories: postData.meal_calories ?? null,
        meal_protein: postData.meal_protein ?? null,
        meal_carbs: postData.meal_carbs ?? null,
        meal_fat: postData.meal_fat ?? null,
        meal_recipe_id: (postData as any).meal_recipe_id ?? null,
        meal_recipe_data: (postData as any).meal_recipe_data ?? null,
        progress_stats: (postData.progress_stats as Record<string, unknown>) ?? null,
      };

      // Reset form
      setPostText('');
      setPostImageUri(null);
      setSelectedRecipe(null);
      setMealCaption('');
      setProgressText('');
      setProgressStats(prev => prev.map(s => ({ ...s, selected: false })));
      setSelectedPhotos([]);

      onPosted(optimisticPost);
      onClose();
    } catch (e) {
      console.error('[Community] Post failed');
      Alert.alert(t('localization.checkins.error'), publication.current ? progressMediaCopy(getAppLocale()).failed : t('localization.checkins.postError'));
    } finally {
      for(const p of captured){try{if(p.uri.startsWith('file:'))require('react-native-view-shot').releaseCapture(p.uri);}catch{}}
      publishLock.current = false;
      setPosting(false);
    }
  };

  const composerTypes: { key: ComposerType; icon: React.ReactNode; label: string }[] = [
    { key: 'post', icon: <MessageSquare size={20} color={composerType === 'post' ? '#fff' : colors.primary} />, label: t('localization.checkins.post') },
    { key: 'meal', icon: <UtensilsCrossed size={20} color={composerType === 'meal' ? '#fff' : '#FF8A5B'} />, label: t('localization.checkins.recipe') },
    { key: 'progress', icon: <TrendingUp size={20} color={composerType === 'progress' ? '#fff' : '#8B5CF6'} />, label: t('localization.checkins.progress') },
  ];

  const typeColors: Record<ComposerType, string> = {
    post: colors.primary,
    meal: '#FF8A5B',
    progress: '#8B5CF6',
  };

  const activeColor = typeColors[composerType];

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: bgColor }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {/* Sheet header */}
        <View style={[styles.sheetHeader, { borderBottomColor: borderColor }]}>
          <TouchableOpacity accessibilityLabel={t('localization.checkins.close')} onPress={() => {
            console.log('[Community] Composer close button pressed');
            onClose();
          }}>
            <X size={22} color={secondaryColor} />
          </TouchableOpacity>
          <Text style={[styles.sheetTitle, { color: textColor }]}>{t('localization.checkins.newPost')}</Text>
          <TouchableOpacity
            style={[styles.postBtn, { backgroundColor: activeColor, opacity: canPost() ? 1 : 0.5 }]}
            onPress={handlePost}
            disabled={posting || !canPost()}
          >
            {posting ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Text style={styles.postBtnText}>{publication.current ? progressMediaCopy(getAppLocale()).retry : t('localization.checkins.post')}</Text>
            )}
          </TouchableOpacity>
        </View>

        {publication.current ? <Text style={{padding:spacing.md,color:secondaryColor}} accessibilityLiveRegion="polite">{progressMediaCopy(getAppLocale()).pending}</Text> : null}
        {/* Type selector toolbar */}
        <View pointerEvents={posting || publication.current ? 'none' : 'auto'} style={[styles.composerToolbar, { borderBottomColor: borderColor }]}>
          {composerTypes.map(({ key, icon, label }) => {
            const isActive = composerType === key;
            const tColor = typeColors[key];
            return (
              <TouchableOpacity
                key={key}
                onPress={() => {
                  console.log('[Community] Composer type selected:', key);
                  setComposerType(key);
                }}
                style={[styles.composerTypeBtn, isActive && { backgroundColor: tColor }]}
              >
                {icon}
                <Text style={[styles.composerTypeBtnText, { color: isActive ? '#fff' : secondaryColor }]}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Photo Picker Modal */}
        <Modal
          visible={photoPickerVisible}
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={() => setPhotoPickerVisible(false)}
        >
          <View style={{ flex: 1, backgroundColor: bgColor }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: borderColor }}>
              <TouchableOpacity accessibilityLabel={t('localization.checkins.close')} onPress={() => {
                console.log('[Community] Photo picker closed');
                setPhotoPickerVisible(false);
              }}>
                <X size={22} color={secondaryColor} />
              </TouchableOpacity>
              <Text style={{ fontSize: 16, fontWeight: '700', color: textColor }}>{t('localization.checkins.selectPhotos')}</Text>
              <TouchableOpacity
                onPress={() => {
                  console.log('[Community] Photo picker done pressed, selected:', selectedPhotos.length);
                  setPhotoPickerVisible(false);
                }}
                style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: 20, backgroundColor: colors.primary }}
              >
                <Text style={{ color: '#fff', fontWeight: '700', fontSize: 14 }}>{t('localization.checkins.done')}</Text>
              </TouchableOpacity>
            </View>
            <Text style={{ fontSize: 13, color: secondaryColor, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 }}>
              {t('localization.checkins.selectPhotosHelp')}</Text>
            {photosLoading ? (
              <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
            ) : checkInPhotos.length === 0 ? (
              <View style={{ alignItems: 'center', paddingVertical: 60, gap: 12 }}>
                <Text style={{ fontSize: 22 }}>📸</Text>
                <Text style={{ fontSize: 15, fontWeight: '600', color: textColor }}>{t('localization.checkins.noProgressPhotos')}</Text>
                <Text style={{ fontSize: 13, color: secondaryColor, textAlign: 'center', paddingHorizontal: 32 }}>
                  {t('localization.checkins.addCheckinPhotos')}</Text>
              </View>
            ) : (
              <FlatList
                data={checkInPhotos}
                keyExtractor={(item) => item.id}
                numColumns={2}
                contentContainerStyle={{ padding: 12, gap: 8 }}
                columnWrapperStyle={{ gap: 8 }}
                renderItem={({ item }) => {
                  const isSelected = selectedPhotos.some(p => p.id === item.id);
                  const selIdx = selectedPhotos.findIndex(p => p.id === item.id);
                  const canSelect = isSelected || selectedPhotos.length < 2;
                  const itemDateDisplay = item.date
                    ? new Date(item.date).toLocaleDateString(getAppLocale(), { month: 'short', day: 'numeric', year: 'numeric' })
                    : new Date(item.created_at).toLocaleDateString(getAppLocale(), { month: 'short', day: 'numeric', year: 'numeric' });
                  return (
                    <TouchableOpacity
                      style={{ flex: 1, opacity: canSelect ? 1 : 0.4 }}
                      onPress={() => {
                        if (!canSelect && !isSelected) return;
                        if (isSelected) {
                          console.log('[Community] Photo deselected:', item.id);
                          setSelectedPhotos(prev => prev.filter(p => p.id !== item.id));
                        } else {
                          console.log('[Community] Photo selected:', item.id);
                          setSelectedPhotos(prev => [...prev, item]);
                        }
                      }}
                      activeOpacity={0.8}
                    >
                      <View style={{ position: 'relative' }}>
                        <PrivatePhotoImage
                          reference={`macrogoal-private-photo:original/${item.id}`}
                          style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: 10, borderWidth: isSelected ? 3 : 0, borderColor: colors.primary }}
                          resizeMode="cover"
                        />
                        {isSelected ? (
                          <View style={{ position: 'absolute', top: 8, right: 8, width: 26, height: 26, borderRadius: 13, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
                            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>{selIdx + 1}</Text>
                          </View>
                        ) : null}
                        <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.45)', borderBottomLeftRadius: 10, borderBottomRightRadius: 10, padding: 6 }}>
                          <Text style={{ color: '#fff', fontSize: 11, fontWeight: '600' }}>{itemDateDisplay}</Text>
                          {item.weight != null ? (
                            <Text style={{ color: '#fff', fontSize: 11 }}>{Number(item.weight).toLocaleString(getAppLocale())} {item.weight_unit ?? 'lbs'}</Text>
                          ) : null}
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                }}
              />
            )}


          </View>
        </Modal>

        <View style={{flex:1}} pointerEvents={posting || publication.current ? 'none' : 'auto'}>
        <PremiumCheckpointScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: spacing.md }} keyboardShouldPersistTaps="handled">
          {/* Author row */}
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, marginBottom: spacing.md }}>
            {currentUserAvatar ? (
              <Image key={currentUserAvatar} source={{ uri: currentUserAvatar }} style={{ width: 40, height: 40, borderRadius: 20 }} resizeMode="cover" />
            ) : (
              <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: '#5B9AA8', alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: '#fff', fontWeight: '700', fontSize: 16 }}>{currentUserFirstName ? currentUserFirstName.charAt(0).toUpperCase() : 'U'}</Text>
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '700', color: textColor }}>{currentUserName || t('localization.checkins.you')}</Text>
              <Text style={{ fontSize: 12, color: secondaryColor }}>{t('localization.checkins.public')}</Text>
            </View>
          </View>

          {/* ── POST ── */}
          {composerType === 'post' && (
            <View>
              <TextInput editable={!posting && !publication.current}
                style={[styles.composeInput, { color: textColor, borderColor }]}
                placeholder={t('localization.checkins.mindPlaceholder')}
                placeholderTextColor={secondaryColor}
                multiline
                value={postText}
                onChangeText={setPostText}
                autoFocus
              />
              {postImageUri ? (
                <View style={{ marginTop: spacing.sm, position: 'relative' }}>
                  <Image source={resolveImageSource(postImageUri)} style={{ width: '100%', height: 180, borderRadius: borderRadius.md }} resizeMode="cover" />
                  <TouchableOpacity accessibilityLabel={t('localization.checkins.close')} style={styles.removeImageBtn} onPress={() => {
                    console.log('[Community] Post image removed');
                    setPostImageUri(null);
                  }}>
                    <X size={14} color="#fff" />
                  </TouchableOpacity>
                </View>
              ) : null}
              <TouchableOpacity style={[styles.imagePickerBtn, { borderColor }]} onPress={() => handlePickImage()}>
                <Plus size={16} color={colors.primary} />
                <Text style={[styles.imagePickerText, { color: colors.primary }]}>{t('localization.checkins.addPhoto')}</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* ── MEAL ── */}
          {composerType === 'meal' && (
            <View style={{ gap: spacing.sm }}>
              <Text style={{ fontSize: 14, color: secondaryColor, lineHeight: 20 }}>
                {t('localization.checkins.pickRecipe')}</Text>
              {savedRecipesLoading ? (
                <ActivityIndicator color={colors.primary} style={{ marginVertical: 24 }} />
              ) : savedRecipes.length === 0 ? (
                <View style={{ alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl }}>
                  <UtensilsCrossed size={40} color={secondaryColor} />
                  <Text style={{ fontSize: 15, fontWeight: '600', color: textColor, textAlign: 'center' }}>{t('localization.checkins.noRecipes')}</Text>
                  <Text style={{ fontSize: 13, color: secondaryColor, textAlign: 'center' }}>{t('localization.checkins.saveRecipesHelp')}</Text>
                  <TouchableOpacity
                    style={[styles.browseRecipesBtn, { backgroundColor: colors.primary }]}
                    onPress={() => {
                      console.log('[Community] Browse Recipes button pressed — navigating to (home) tab');
                      onClose();
                      router.push('/(tabs)/(home)');
                    }}
                  >
                    <Text style={{ color: '#fff', fontWeight: '700', fontSize: 14 }}>{t('localization.checkins.browseRecipes')}</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  {savedRecipes.map((row) => {
                    const recipe = row.recipe_data;
                    const isSelected = selectedRecipe?.id === recipe.id;
                    const calDisplay = recipe.calories_per_serving != null ? Math.round(Number(recipe.calories_per_serving)).toLocaleString(getAppLocale()) : null;
                    const protDisplay = recipe.protein_per_serving != null ? Math.round(Number(recipe.protein_per_serving)).toLocaleString(getAppLocale()) : null;
                    const carbDisplay = recipe.carbs_per_serving != null ? Math.round(Number(recipe.carbs_per_serving)).toLocaleString(getAppLocale()) : null;
                    const fatDisplay = recipe.fat_per_serving != null ? Math.round(Number(recipe.fat_per_serving)).toLocaleString(getAppLocale()) : null;
                    return (
                      <TouchableOpacity
                        key={row.id}
                        onPress={() => {
                          console.log('[Community] Recipe card selected:', recipe.id, recipe.name);
                          setSelectedRecipe(isSelected ? null : recipe);
                        }}
                        style={[
                          styles.recipePickerCard,
                          {
                            borderColor: isSelected ? colors.primary : borderColor,
                            backgroundColor: isSelected ? colors.primary + '10' : cardBg,
                          },
                        ]}
                        activeOpacity={0.8}
                      >
                        <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' }}>
                          {recipe.image_url ? (
                            <Image
                              source={resolveImageSource(recipe.image_url)}
                              style={{ width: 72, height: 72, borderRadius: borderRadius.md }}
                              resizeMode="cover"
                            />
                          ) : (
                            <View style={{ width: 72, height: 72, borderRadius: borderRadius.md, backgroundColor: isDark ? '#2A2A2A' : '#F3F4F6', alignItems: 'center', justifyContent: 'center' }}>
                              <UtensilsCrossed size={28} color={secondaryColor} />
                            </View>
                          )}
                          <View style={{ flex: 1, gap: 4 }}>
                            <Text style={{ fontSize: 14, fontWeight: '700', color: textColor }} numberOfLines={2}>{recipe.name}</Text>
                            <View style={{ flexDirection: 'row', gap: 4, flexWrap: 'wrap' }}>
                              {calDisplay ? (
                                <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, backgroundColor: colors.calories + '18' }}>
                                  <Text style={{ fontSize: 11, fontWeight: '700', color: colors.calories }}>{calDisplay}{' kcal'}</Text>
                                </View>
                              ) : null}
                              {protDisplay ? (
                                <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, backgroundColor: colors.protein + '18' }}>
                                  <Text style={{ fontSize: 11, fontWeight: '700', color: colors.protein }}>{protDisplay}{t('localization.checkins.proteinUnit')}</Text>
                                </View>
                              ) : null}
                              {carbDisplay ? (
                                <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, backgroundColor: colors.carbs + '18' }}>
                                  <Text style={{ fontSize: 11, fontWeight: '700', color: colors.carbs }}>{carbDisplay}{t('localization.checkins.carbsUnit')}</Text>
                                </View>
                              ) : null}
                              {fatDisplay ? (
                                <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, backgroundColor: colors.fats + '18' }}>
                                  <Text style={{ fontSize: 11, fontWeight: '700', color: colors.fats }}>{fatDisplay}{t('localization.checkins.fatUnit')}</Text>
                                </View>
                              ) : null}
                            </View>
                            {(recipe.calories_per_serving != null || recipe.protein_per_serving != null) ? (
                              <Text style={{ fontSize: 11, color: secondaryColor }}>{t('localization.checkins.perServing')}</Text>
                            ) : null}
                          </View>
                          {isSelected ? (
                            <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
                              <Check size={13} color="#fff" />
                            </View>
                          ) : null}
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                  {selectedRecipe ? (
                    <TextInput editable={!posting && !publication.current}
                      style={[styles.composeInput, { color: textColor, borderColor, marginTop: spacing.sm }]}
                      placeholder={t('localization.checkins.caption')}
                      placeholderTextColor={secondaryColor}
                      multiline
                      value={mealCaption}
                      onChangeText={setMealCaption}
                    />
                  ) : null}
                </>
              )}
            </View>
          )}

          {/* ── PROGRESS ── */}
          {composerType === 'progress' && (
            <View style={{ gap: spacing.sm }}>
              <Text style={{ fontSize: 14, color: secondaryColor, lineHeight: 20 }}>
                {t('localization.checkins.shareRealData')}</Text>
              {progressLoading ? (
                <ActivityIndicator color={colors.primary} style={{ marginVertical: 16 }} />
              ) : progressStats.length === 0 ? (
                <Text style={{ color: secondaryColor, fontSize: 14 }}>{t('localization.checkins.noProgressData')}</Text>
              ) : (
                progressStats.map(stat => {
                  let statValueDisplay = String(stat.value);
                  let statSubLabel: string | null = null;
                  if (stat.key === 'streak_days') {
                    statValueDisplay = t('localization.checkins.numberDays', { days: Number(stat.value).toLocaleString(getAppLocale()) });
                  } else if (stat.key === 'consistency_score') {
                    statValueDisplay = formatPercent(Number(stat.value));
                  } else if (stat.key === 'weight_goal_pct') {
                    statValueDisplay = t('localization.checkins.towardGoal', { percent: formatPercent(Number(stat.value)) });
                  } else if (stat.key === 'steps_today') {
                    statValueDisplay = t('localization.checkins.numberSteps', { steps: Number(stat.value).toLocaleString(getAppLocale()) });
                    statSubLabel = t('localization.checkins.stepsGoal', { steps: Number(stat.meta?.steps_goal ?? 10000).toLocaleString(getAppLocale()) });
                  } else if (stat.key === 'gym_checked_in') {
                    statValueDisplay = stat.value === 'Trained' ? t('localization.checkins.trainedToday') : t('localization.checkins.notYetToday');
                  }
                  return (
                    <TouchableOpacity
                      key={stat.key}
                      onPress={() => {
                        console.log('[Community] Progress stat toggled:', stat.key, 'selected:', !stat.selected);
                        toggleProgressStat(stat.key);
                      }}
                      style={[
                        styles.progressStatRow,
                        { borderColor: stat.selected ? colors.primary : borderColor, backgroundColor: stat.selected ? colors.primary + '12' : cardBg },
                      ]}
                    >
                      <Text style={{ fontSize: 22 }}>{stat.emoji}</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 14, fontWeight: '600', color: textColor }}>{t(stat.label)}</Text>
                        <Text style={{ fontSize: 16, fontWeight: '800', color: stat.selected ? colors.primary : textColor }}>{statValueDisplay}</Text>
                        {statSubLabel ? <Text style={{ fontSize: 12, color: secondaryColor }}>{statSubLabel}</Text> : null}
                      </View>
                      <View style={[styles.checkCircle, { borderColor: stat.selected ? colors.primary : borderColor, backgroundColor: stat.selected ? colors.primary : 'transparent' }]}>
                        {stat.selected ? <Check size={14} color="#fff" /> : null}
                      </View>
                    </TouchableOpacity>
                  );
                })
              )}
              {/* Photo Progress option */}
              <TouchableOpacity
                onPress={() => {
                  console.log('[Community] Photo Progress picker opened');
                  loadCheckInPhotos();
                  setPhotoPickerVisible(true);
                }}
                style={[
                  styles.progressStatRow,
                  {
                    borderColor: selectedPhotos.length > 0 ? colors.primary : borderColor,
                    backgroundColor: selectedPhotos.length > 0 ? colors.primary + '12' : cardBg,
                  },
                ]}
              >
                <Text style={{ fontSize: 22 }}>📸</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: '600', color: textColor }}>{t('localization.checkins.photoProgress')}</Text>
                  <Text style={{ fontSize: 13, color: selectedPhotos.length > 0 ? colors.primary : secondaryColor, fontWeight: selectedPhotos.length > 0 ? '700' : '400' }}>
                    {selectedPhotos.length === 0
                      ? t('localization.checkins.shareBeforeAfter')
                      : selectedPhotos.length === 1
                      ? t('localization.checkins.onePhotoSelected')
                      : t('localization.checkins.photosSelected', { count: selectedPhotos.length })}
                  </Text>
                </View>
                {selectedPhotos.length > 0 ? (
                  <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
                    <Check size={13} color="#fff" />
                  </View>
                ) : null}
              </TouchableOpacity>

              {/* Selected photos preview — inline zoomable/pannable */}
              {selectedPhotos.length > 0 ? (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                  {selectedPhotos.map((photo) => {
                    const photoDateDisplay = photo.date
                      ? new Date(photo.date).toLocaleDateString(getAppLocale(), { month: 'short', day: 'numeric', year: 'numeric' })
                      : new Date(photo.created_at).toLocaleDateString(getAppLocale(), { month: 'short', day: 'numeric', year: 'numeric' });
                    const weightText = photo.weight != null ? `${Number(photo.weight).toLocaleString(getAppLocale())} ${photo.weight_unit ?? 'lbs'}` : null;
                    return (
                      <View key={photo.id} style={{ flex: 1, position: 'relative', aspectRatio: 3 / 4, borderRadius: 10, overflow: 'hidden' }}>
                        <PrivateProgressCapture photoId={photo.id} ref={(r) => {photoViewShotRefs.current[photo.id]=r;}} />
                        {/* Date/weight overlay */}
                        <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.45)', borderBottomLeftRadius: 10, borderBottomRightRadius: 10, padding: 6 }}>
                          <Text style={{ color: '#fff', fontSize: 11, fontWeight: '600' }}>{photoDateDisplay}</Text>
                          {weightText != null ? (
                            <Text style={{ color: '#fff', fontSize: 11 }}>{weightText}</Text>
                          ) : null}
                        </View>
                        {/* Remove button */}
                        <TouchableOpacity accessibilityLabel={t('localization.checkins.close')}
                          style={{ position: 'absolute', top: 6, right: 6, backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 12, width: 24, height: 24, alignItems: 'center', justifyContent: 'center' }}
                          onPress={() => {
                            console.log('[Community] Selected photo removed:', photo.id);
                            setSelectedPhotos(prev => prev.filter(p => p.id !== photo.id));
                          }}
                        >
                          <X size={14} color="#fff" />
                        </TouchableOpacity>
                      </View>
                    );
                  })}
                </View>
              ) : null}

              {/* Live preview of selected stats */}
              {progressStats.some(s => s.selected) ? (() => {
                const TEAL = '#2A9D8F';
                const TEAL_BG = '#E8F5F5';
                const TRACK_BG = isDark ? 'rgba(255,255,255,0.10)' : '#E5E7EB';
                const pvCardBg = isDark ? '#1C2A2A' : '#FFFFFF';
                const pvCardBorder = isDark ? '#2A3A4A' : '#E5E7EB';
                const pvOuterBg = isDark ? '#111A1A' : '#F8FAFA';
                const pvOuterBorder = isDark ? '#2A3A4A' : '#E5E7EB';

                type PvCard = {
                  key: string;
                  Icon: React.ComponentType<{ size: number; color: string }>;
                  value: string;
                  label: string;
                  barPct: number | null;
                  gymDone?: boolean;
                };

                const selectedForPreview = progressStats.filter(s => s.selected);
                const previewCards: PvCard[] = selectedForPreview.map(s => {
                  if (s.key === 'streak_days') return { key: s.key, Icon: Flame, value: t('localization.checkins.numberDays', { days: Number(s.value).toLocaleString(getAppLocale()) }), label: t('localization.checkins.currentStreak'), barPct: Math.min(1, Number(s.value) / 100) };
                  if (s.key === 'consistency_score') return { key: s.key, Icon: CalendarDays, value: formatPercent(Number(s.value)), label: t('localization.checkins.weeklyConsistency'), barPct: Math.min(1, Number(s.value) / 100) };
                  if (s.key === 'weight_goal_pct') return { key: s.key, Icon: Target, value: formatPercent(Number(s.value)), label: t('localization.checkins.weightProgress'), barPct: Math.min(1, Number(s.value) / 100) };
                  if (s.key === 'steps_today') return { key: s.key, Icon: Footprints, value: Number(s.value).toLocaleString(getAppLocale()), label: t('localization.checkins.ofSteps', { steps: Number(s.meta?.steps_goal ?? 10000).toLocaleString(getAppLocale()) }), barPct: Math.min(1, Number(s.value) / Number(s.meta?.steps_goal ?? 10000)) };
                  if (s.key === 'gym_checked_in') return { key: s.key, Icon: Dumbbell, value: s.value === 'Trained' ? t('localization.checkins.workoutComplete') : t('localization.checkins.notYet'), label: t('localization.checkins.todayGym'), barPct: null, gymDone: s.value === 'Trained' };
                  if (s.key === 'weight_value') return { key: s.key, Icon: Target, value: `${Number(s.value).toLocaleString(getAppLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} lbs`, label: t('localization.checkins.currentWeight'), barPct: null };
                  return null;
                }).filter(Boolean) as PvCard[];

                const renderPvCard = (card: PvCard, valueFontSize: number, labelFontSize: number) => {
                  const barFill = card.barPct != null ? `${Math.round(card.barPct * 100)}%` as `${number}%` : '0%';
                  return (
                    <View key={card.key} style={{ backgroundColor: pvCardBg, borderRadius: 10, borderWidth: 1, borderColor: pvCardBorder, padding: 10 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: TEAL_BG, alignItems: 'center', justifyContent: 'center' }}>
                          <card.Icon size={16} color={TEAL} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: valueFontSize, fontWeight: '800', color: isDark ? '#E8F5F5' : '#1A2A2A', lineHeight: valueFontSize * 1.15 }}>{card.value}</Text>
                          <Text style={{ fontSize: labelFontSize, color: isDark ? '#94A3B8' : '#6B7280', marginTop: 1 }}>{card.label}</Text>
                        </View>
                        {card.key === 'gym' && card.gymDone ? (
                          <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: TEAL, alignItems: 'center', justifyContent: 'center' }}>
                            <Check size={11} color="#fff" />
                          </View>
                        ) : null}
                      </View>
                      {card.barPct != null ? (
                        <View style={{ height: 4, borderRadius: 2, backgroundColor: TRACK_BG, overflow: 'hidden', marginTop: 6 }}>
                          <View style={{ height: '100%', width: barFill, backgroundColor: TEAL, borderRadius: 2 }} />
                        </View>
                      ) : null}
                    </View>
                  );
                };

                const pvCount = previewCards.length;
                return (
                  <View style={{ opacity: 0.95, marginTop: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '600', color: secondaryColor, marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 }}>{t('localization.checkins.preview')}</Text>
                    {pvCount === 1 ? (
                      <View style={{ backgroundColor: pvOuterBg, borderRadius: 12, borderWidth: 1, borderColor: pvOuterBorder, padding: 10 }}>
                        {renderPvCard(previewCards[0], 26, 12)}
                      </View>
                    ) : pvCount === 2 ? (
                      <View style={{ backgroundColor: pvOuterBg, borderRadius: 12, borderWidth: 1, borderColor: pvOuterBorder, padding: 10, flexDirection: 'row', gap: 6 }}>
                        <View style={{ flex: 1 }}>{renderPvCard(previewCards[0], 20, 11)}</View>
                        <View style={{ flex: 1 }}>{renderPvCard(previewCards[1], 20, 11)}</View>
                      </View>
                    ) : pvCount === 3 ? (
                      <View style={{ backgroundColor: pvOuterBg, borderRadius: 12, borderWidth: 1, borderColor: pvOuterBorder, padding: 10, gap: 6 }}>
                        {renderPvCard(previewCards[0], 20, 11)}
                        <View style={{ flexDirection: 'row', gap: 6 }}>
                          <View style={{ flex: 1 }}>{renderPvCard(previewCards[1], 18, 10)}</View>
                          <View style={{ flex: 1 }}>{renderPvCard(previewCards[2], 18, 10)}</View>
                        </View>
                      </View>
                    ) : pvCount === 4 ? (
                      <View style={{ backgroundColor: pvOuterBg, borderRadius: 12, borderWidth: 1, borderColor: pvOuterBorder, padding: 10, gap: 6 }}>
                        <View style={{ flexDirection: 'row', gap: 6 }}>
                          <View style={{ width: '48%' }}>{renderPvCard(previewCards[0], 18, 10)}</View>
                          <View style={{ width: '48%' }}>{renderPvCard(previewCards[1], 18, 10)}</View>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 6 }}>
                          <View style={{ width: '48%' }}>{renderPvCard(previewCards[2], 18, 10)}</View>
                          <View style={{ width: '48%' }}>{renderPvCard(previewCards[3], 18, 10)}</View>
                        </View>
                      </View>
                    ) : (
                      <View style={{ backgroundColor: pvOuterBg, borderRadius: 12, borderWidth: 1, borderColor: pvOuterBorder, padding: 10, gap: 6 }}>
                        {renderPvCard(previewCards[0], 20, 11)}
                        <View style={{ flexDirection: 'row', gap: 6 }}>
                          <View style={{ width: '48%' }}>{renderPvCard(previewCards[1], 16, 10)}</View>
                          <View style={{ width: '48%' }}>{renderPvCard(previewCards[2], 16, 10)}</View>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 6 }}>
                          <View style={{ width: '48%' }}>{renderPvCard(previewCards[3], 16, 10)}</View>
                          <View style={{ width: '48%' }}>{renderPvCard(previewCards[4], 16, 10)}</View>
                        </View>
                      </View>
                    )}
                  </View>
                );
              })() : null}
              <TextInput editable={!posting && !publication.current}
                style={[styles.composeInput, { color: textColor, borderColor, marginTop: spacing.sm }]}
                placeholder={t('localization.checkins.caption')}
                placeholderTextColor={secondaryColor}
                multiline
                value={progressText}
                onChangeText={setProgressText}
              />
            </View>
          )}
        </PremiumCheckpointScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ─── Report Modal ─────────────────────────────────────────────────────────────

interface ReportModalProps {
  visible: boolean;
  postId: string | null;
  onClose: () => void;
  isDark: boolean;
  currentUserId: string;
}

const REPORT_REASONS = ['Spam', 'Inappropriate', 'Other'];

function ReportModal({ visible, postId, onClose, isDark, currentUserId }: ReportModalProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const textColor = isDark ? colors.textDark : colors.primaryText;
  const cardBg = isDark ? colors.cardDark : '#fff';

  const handleSubmit = async () => {
    if (!reason || !postId) return;
    console.log('[Community] Submitting report for post:', postId, 'reason:', reason);
    setSubmitting(true);
    try {
      const { error } = await supabase.from('community_reports').insert({
        post_id: postId,
        reporter_id: currentUserId,
        reason,
      });
      if (error) {
        console.log('[Community] Report insert error:', error.message);
      } else {
        console.log('[Community] Report submitted successfully');
      }
    } catch (e) {
      console.log('[Community] Report exception:', e);
    } finally {
      setSubmitting(false);
      setReason('');
      onClose();
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.menuOverlay} onPress={onClose}>
        <View style={[styles.reportSheet, { backgroundColor: cardBg }]}>
          <Text style={[styles.reportTitle, { color: textColor }]}>{t('localization.checkins.reportPost')}</Text>
          {REPORT_REASONS.map((r) => (
            <TouchableOpacity
              key={r}
              style={[styles.reportOption, { borderColor: reason === r ? colors.primary : (isDark ? colors.borderDark : colors.border) }]}
              onPress={() => {
                console.log('[Community] Report reason selected:', r);
                setReason(r);
              }}
            >
              <Text style={[styles.reportOptionText, { color: reason === r ? colors.primary : textColor }]}>{t(`localization.checkins.reportReasons.${r}`)}</Text>
              {reason === r && <Check size={16} color={colors.primary} />}
            </TouchableOpacity>
          ))}
          <TouchableOpacity
            style={[styles.postBtn, { opacity: reason ? 1 : 0.5, marginTop: spacing.md }]}
            onPress={handleSubmit}
            disabled={!reason || submitting}
          >
            {submitting ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.postBtnText}>{t('localization.checkins.submitReport')}</Text>}
          </TouchableOpacity>
        </View>
      </Pressable>
    </Modal>
  );
}

// ─── Auto-Share Settings Modal ────────────────────────────────────────────────

interface AutoShareSettingsProps {
  visible: boolean;
  onClose: () => void;
  isDark: boolean;
  currentUserId: string;
}

function AutoShareSettingsModal({ visible, onClose, isDark, currentUserId }: AutoShareSettingsProps) {
  const { t } = useTranslation();
  const [autoShareAll, setAutoShareAll] = useState(true);
  const [autoShareStreaks, setAutoShareStreaks] = useState(true);
  const [autoShareWeekly, setAutoShareWeekly] = useState(true);
  const [autoShareWeight, setAutoShareWeight] = useState(true);
  const [audience, setAudience] = useState<'public' | 'followers'>('public');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const textColor = isDark ? colors.textDark : colors.primaryText;
  const secondaryColor = isDark ? colors.textSecondaryDark : colors.textSecondary;
  const cardBg = isDark ? colors.cardDark : '#fff';
  const borderColor = isDark ? colors.borderDark : colors.border;
  const bgColor = isDark ? colors.backgroundDark : colors.primaryBackground;

  useEffect(() => {
  // eslint-disable-next-line react-hooks/exhaustive-deps
    if (visible) loadSettings();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const loadSettings = async () => {
    console.log('[Community] Loading auto-share settings for user:', currentUserId);
    setLoading(true);
    try {
      const { data } = await supabase
        .from('users')
        .select('auto_share_achievements, auto_share_streaks, auto_share_weekly_recap, auto_share_weight_milestones, auto_share_audience')
        .eq('id', currentUserId)
        .single();
      if (data) {
        setAutoShareAll(data.auto_share_achievements !== false);
        setAutoShareStreaks(data.auto_share_streaks !== false);
        setAutoShareWeekly(data.auto_share_weekly_recap !== false);
        setAutoShareWeight(data.auto_share_weight_milestones !== false);
        setAudience(data.auto_share_audience === 'followers' ? 'followers' : 'public');
        console.log('[Community] Auto-share settings loaded:', data);
      }
    } catch (e) {
      console.warn('[Community] Failed to load auto-share settings:', e);
    } finally {
      setLoading(false);
    }
  };

  const saveSettings = async (updates: Pick<Database['public']['Tables']['users']['Update'], 'auto_share_achievements' | 'auto_share_streaks' | 'auto_share_weekly_recap' | 'auto_share_weight_milestones' | 'auto_share_audience'>) => {
    console.log('[Community] Saving auto-share settings:', updates);
    setSaving(true);
    try {
      const { error } = await supabase.from('users').update(updates).eq('id', currentUserId);
      if (error) console.warn('[Community] Failed to save auto-share settings:', error.message);
      else console.log('[Community] Auto-share settings saved');
    } catch (e) {
      console.warn('[Community] Save settings exception:', e);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAll = (val: boolean) => {
    console.log('[Community] Disable all auto-sharing toggled:', !val);
    setAutoShareAll(val);
    saveSettings({ auto_share_achievements: val });
  };

  const handleToggleStreaks = (val: boolean) => {
    console.log('[Community] Auto-share streaks toggled:', val);
    setAutoShareStreaks(val);
    saveSettings({ auto_share_streaks: val });
  };

  const handleToggleWeekly = (val: boolean) => {
    console.log('[Community] Auto-share weekly recap toggled:', val);
    setAutoShareWeekly(val);
    saveSettings({ auto_share_weekly_recap: val });
  };

  const handleToggleWeight = (val: boolean) => {
    console.log('[Community] Auto-share weight milestones toggled:', val);
    setAutoShareWeight(val);
    saveSettings({ auto_share_weight_milestones: val });
  };

  const handleAudienceChange = (val: 'public' | 'followers') => {
    console.log('[Community] Auto-share audience changed to:', val);
    setAudience(val);
    saveSettings({ auto_share_audience: val });
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: bgColor }}>
        {/* Header */}
        <View style={[styles.sheetHeader, { borderBottomColor: borderColor }]}>
          <TouchableOpacity accessibilityLabel={t('localization.checkins.close')} onPress={() => {
            console.log('[Community] Auto-share settings closed');
            onClose();
          }}>
            <X size={22} color={secondaryColor} />
          </TouchableOpacity>
          <Text style={[styles.sheetTitle, { color: textColor }]}>{t('localization.checkins.autoShareSettings')}</Text>
          <View style={{ width: 36 }} />
        </View>

        {loading ? (
          <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
        ) : (
          <PremiumCheckpointScrollView contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}>
            {/* Disable all */}
            <View style={[styles.settingsCard, { backgroundColor: cardBg, borderColor }]}>
              <View style={styles.settingsRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.settingsLabel, { color: textColor }]}>{t('localization.checkins.enableAutoShare')}</Text>
                  <Text style={[styles.settingsDesc, { color: secondaryColor }]}>{t('localization.checkins.autoShareHelp')}</Text>
                </View>
                <Switch
                  value={autoShareAll}
                  onValueChange={handleToggleAll}
                  trackColor={{ false: borderColor, true: colors.primary }}
                  thumbColor="#fff"
                />
              </View>
            </View>

            {/* Individual toggles */}
            <View style={[styles.settingsCard, { backgroundColor: cardBg, borderColor, opacity: autoShareAll ? 1 : 0.5 }]}>
              <View style={[styles.settingsRow, { borderBottomWidth: 1, borderBottomColor: borderColor, paddingBottom: spacing.md, marginBottom: spacing.md }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.settingsLabel, { color: textColor }]}>{t('localization.checkins.streakMilestones')}</Text>
                  <Text style={[styles.settingsDesc, { color: secondaryColor }]}>{t('localization.checkins.streakMilestonesHelp')}</Text>
                </View>
                <Switch
                  value={autoShareStreaks && autoShareAll}
                  onValueChange={handleToggleStreaks}
                  disabled={!autoShareAll}
                  trackColor={{ false: borderColor, true: colors.primary }}
                  thumbColor="#fff"
                />
              </View>
              <View style={[styles.settingsRow, { borderBottomWidth: 1, borderBottomColor: borderColor, paddingBottom: spacing.md, marginBottom: spacing.md }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.settingsLabel, { color: textColor }]}>{t('localization.checkins.weeklyRecap')}</Text>
                  <Text style={[styles.settingsDesc, { color: secondaryColor }]}>{t('localization.checkins.weeklyRecapHelp')}</Text>
                </View>
                <Switch
                  value={autoShareWeekly && autoShareAll}
                  onValueChange={handleToggleWeekly}
                  disabled={!autoShareAll}
                  trackColor={{ false: borderColor, true: colors.primary }}
                  thumbColor="#fff"
                />
              </View>
              <View style={[styles.settingsRow, { borderTopWidth: 0, paddingTop: 0, marginTop: 0 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.settingsLabel, { color: textColor }]}>{t('localization.checkins.weightMilestones')}</Text>
                  <Text style={[styles.settingsDesc, { color: secondaryColor }]}>{t('localization.checkins.weightMilestonesHelp')}</Text>
                </View>
                <Switch
                  value={autoShareWeight && autoShareAll}
                  onValueChange={handleToggleWeight}
                  disabled={!autoShareAll}
                  trackColor={{ false: borderColor, true: colors.primary }}
                  thumbColor="#fff"
                />
              </View>
            </View>

            {/* Audience */}
            <View style={[styles.settingsCard, { backgroundColor: cardBg, borderColor }]}>
              <Text style={[styles.settingsLabel, { color: textColor, marginBottom: spacing.sm }]}>{t('localization.checkins.audience')}</Text>
              {(['public', 'followers'] as const).map(opt => (
                <TouchableOpacity
                  key={opt}
                  onPress={() => handleAudienceChange(opt)}
                  style={[styles.audienceOption, { borderColor: audience === opt ? colors.primary : borderColor, backgroundColor: audience === opt ? colors.primary + '12' : 'transparent' }]}
                >
                  <Text style={{ fontSize: 14, fontWeight: '600', color: audience === opt ? colors.primary : textColor }}>
                    {opt === 'public' ? t('localization.checkins.public') : t('localization.checkins.followersOnly')}
                  </Text>
                  {audience === opt ? <Check size={16} color={colors.primary} /> : null}
                </TouchableOpacity>
              ))}
            </View>

            {saving ? (
              <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.sm }} />
            ) : null}
          </PremiumCheckpointScrollView>
        )}
      </View>
    </Modal>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function CommunityScreen() {
  // The boundary resolves server eligibility before either data-effect tree mounts.
  // With both compile-time switches off it is inert and renders the legacy tree.
  return <CommunityPrivacyRolloutBoundary unavailable={state => <CommunityShell preparing={state.status==='pending'} signedOut={state.status==='signed_out'} />}>{activation => activation.mode === 'protected'
    ? <CommunityReadProvider activation={activation}><CommunityScreenContent suppressAutomaticSharing={activation.rollout === 'pair'} /></CommunityReadProvider>
    : <CommunityScreenContent />}</CommunityPrivacyRolloutBoundary>;
}

/** Keep the Social tab open, but do not mount any readers while protection is unresolved. */
function CommunityShell({preparing,signedOut=false}:{preparing:boolean;signedOut?:boolean}) {
  const isDark=useColorScheme()==='dark';
  const insets=useSafeAreaInsets();
  const {t,i18n}=useTranslation();
  const es=(i18n.resolvedLanguage??i18n.language).startsWith('es');
  const fg=isDark?colors.textDark:colors.primaryText;
  const muted=isDark?colors.textSecondaryDark:colors.textSecondary;
  return <View style={[styles.root,{backgroundColor:isDark?colors.backgroundDark:colors.primaryBackground}]}>
    <View style={[styles.header,{paddingTop:Math.max(insets.top+8,24),borderBottomColor:isDark?colors.borderDark:colors.border}]}>
      <Text accessibilityRole="header" style={[styles.headerTitle,{color:fg}]}>{t('localization.checkins.community')}</Text>
    </View>
    <View style={styles.emptyState}>
      {preparing&&<ActivityIndicator color={colors.primary} />}
      <Text accessibilityLiveRegion="polite" style={[styles.emptyStateText,{color:muted}]}>{signedOut
        ?(es?'Inicia sesión para ver a tus amigos.':'Sign in to see your friends.')
        :preparing?(es?'Estamos preparando tu comunidad.':'Getting your community ready…')
        :(es?'Si perdiste la conexión, vuelve a abrir Social cuando estés en línea.':'If you lost your connection, reopen Social when you’re online.')}</Text>
    </View>
  </View>;
}

function CommunityScreenContent({ suppressAutomaticSharing = false }: { suppressAutomaticSharing?: boolean }) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const { isPremium, loading: premiumLoading } = usePremium();
  const { runtime: communityPrivacy, state: communityPrivacyState } = useCommunityReadEnvironment();
  const communityPrivacyEnabled = communityPrivacy !== null;
  const privacyCopy = communityReadStrings(i18n.resolvedLanguage ?? i18n.language ?? 'en');
  const socialSpanish=(i18n.resolvedLanguage??i18n.language).startsWith('es');
  const privacyPremiumRef = useRef(isPremium);
  privacyPremiumRef.current = isPremium;
  const [privacyViewKey, setPrivacyViewKey] = useState('');
  const privacyScopeRef = useRef<string | null>(null);
  const [privacyErrors, setPrivacyErrors] = useState<Record<string, boolean>>({});
  const [outboundRows, setOutboundRows] = useState<Record<string, OutboundRow>>({});
  const [outboundBusy, setOutboundBusy] = useState<Record<string, boolean>>({});

  const bgColor = isDark ? colors.backgroundDark : colors.primaryBackground;
  const cardBg = isDark ? colors.cardDark : '#FFFFFF';
  const textColor = isDark ? colors.textDark : colors.primaryText;
  const secondaryColor = isDark ? colors.textSecondaryDark : colors.textSecondary;
  const borderColor = isDark ? colors.borderDark : colors.border;

  // ── Auth state ──
  const [currentUserId, setCurrentUserId] = useState('');
  const [currentUserName, setCurrentUserName] = useState('');
  const [currentUserFirstName, setCurrentUserFirstName] = useState('');
  const [currentUserAvatar, setCurrentUserAvatar] = useState<string | null>(null);

  // ── Tab state ──
  const [activeTab, setActiveTab] = useState<CommunityTab>('feed');

  const [showFriendInviteText, setShowFriendInviteText] = useState(false);
  const friendInviteTitle = socialSpanish ? 'Invitar a un amigo' : 'Invite a friend';
  const friendInviteHeading = socialSpanish ? 'Únete a mí en Macro Goal' : 'Join me on Macro Goal';
  const friendInviteUrl = `${FRIEND_INVITE_BASE_URL}/${socialSpanish ? 'es' : 'en'}.html`;
  const friendInviteMessage = `${friendInviteHeading}\n${friendInviteUrl}`;

  const handleShareFriendInvite = async () => {
    try {
      if (Platform.OS === 'web') {
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
          await navigator.share({ title: friendInviteHeading, url: friendInviteUrl });
          return;
        }
      } else if (Platform.OS === 'ios') {
        // Share a URL item so iOS can fetch the branded preview instead of showing a text glyph.
        await Share.share({ url: friendInviteUrl }, { subject: friendInviteHeading });
        return;
      } else {
        await Share.share({ title: friendInviteHeading, message: friendInviteMessage });
        return;
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
    }
    setShowFriendInviteText(true);
  };

  // ── Community unlock counter ──
  const [activeUserCount, setActiveUserCount] = useState<number>(0);
  const [counterLoading, setCounterLoading] = useState(true);

  // ── Feed state ──
  const [feedPosts, setFeedPosts] = useState<CommunityPost[]>([]);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedRefreshing, setFeedRefreshing] = useState(false);
  const [showCreatePost, setShowCreatePost] = useState(false);
  const [reportPostId, setReportPostId] = useState<string | null>(null);
  const [showAutoShareSettings, setShowAutoShareSettings] = useState(false);
  const [commentsPost, setCommentsPost] = useState<CommunityPost | null>(null);

  // ── Friends state ──
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchUserResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [following, setFollowing] = useState<FollowingUser[]>([]);
  const [followingCount, setFollowingCount] = useState<number | null>(0);
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [friendsRefreshing, setFriendsRefreshing] = useState(false);
  const [commitment, setCommitment] = useState<Commitment | null>(null);
  const [myMealDays, setMyMealDays] = useState<number | null>(0);
  const [partnerMealDays, setPartnerMealDays] = useState<number | null>(0);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Leaderboard state ──
  interface LeaderboardEntry {
    userId: string;
    name: string | null;
    username: string | null;
    avatarUrl: string | null;
    score: number;
    rank: number;
    isMe: boolean;
    noActivity: boolean;
  }
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [showAllLeaderboard, setShowAllLeaderboard] = useState(false);

  // ── Club state ──
  const [clubPosts, setClubPosts] = useState<CommunityPost[]>([]);
  const [clubLoading, setClubLoading] = useState(false);
  const [clubRefreshing, setClubRefreshing] = useState(false);
  const [clubMemberCount, setClubMemberCount] = useState<number | null>(null);
  const [clubMembers, setClubMembers] = useState<{id: string; username: string; full_name: string | null; avatar_url: string | null}[]>([]);
  const [showMemberList, setShowMemberList] = useState(false);
  const [memberListLoading, setMemberListLoading] = useState(false);

  const likeCoordinator = useRef(createCommunityLikeCoordinator()).current;
  likeCoordinator.setScope(
    JSON.stringify([currentUserId, communityPrivacyState.viewKey, isPremium]),
    JSON.stringify([currentUserId, communityPrivacyState.viewKey]),
  );
  const likeActorRef = useRef(currentUserId);
  likeActorRef.current = currentUserId;
  const likePostsRef = useRef({ feed: feedPosts, club: clubPosts });
  likePostsRef.current = { feed: feedPosts, club: clubPosts };
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if ((session?.user?.id ?? '') !== likeActorRef.current) likeCoordinator.invalidate();
    });
    return () => { subscription.unsubscribe(); likeCoordinator.invalidate(); };
  }, [likeCoordinator]);


  useLayoutEffect(() => {
    if (!communityPrivacyEnabled) return;
    setPrivacyViewKey(communityPrivacyState.viewKey);
    if (privacyScopeRef.current === communityPrivacyState.scopeKey) return;
    privacyScopeRef.current = communityPrivacyState.scopeKey;
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = null;
    setFeedPosts([]); setClubPosts([]); setCommentsPost(null);
    setSearchQuery(''); setSearchResults([]); setSearchLoading(false);
    setFollowing([]); setFollowingIds(new Set()); setFollowingCount(null);
    setCommitment(null); setMyMealDays(null); setPartnerMealDays(null); setLeaderboard([]);
    setOutboundRows({}); setOutboundBusy({}); setPrivacyErrors({});
    setCurrentUserId(communityPrivacyState.userId ?? '');
    setCurrentUserName(''); setCurrentUserFirstName(''); setCurrentUserAvatar(null);
    setIsFounder(false); setClubMemberCount(null); setClubMembers([]);
    setPrivacyViewKey(communityPrivacyState.viewKey);
    if (!communityPrivacyState.userId || !communityPrivacy) return;
    const ticket = communityPrivacy.begin('owner');
    if (!ticket) return;
    void Promise.all([
      communityPrivacy.readers.ownIdentity(ticket.session, ticket.signal),
      communityPrivacy.readers.founder(ticket.session, ticket.signal),
    ]).then(([owner, founder]) => {
      if (!ticket.current()) return;
      if (owner.ok) {
        setCurrentUserName(owner.value.username);
        setCurrentUserFirstName(owner.value.full_name?.split(' ')[0] || owner.value.username);
        const avatar = owner.value.avatar_url;
        if (avatar) setCurrentUserAvatar(avatar.startsWith('http') ? avatar : supabase.storage.from('avatars').getPublicUrl(avatar).data.publicUrl);
      }
      setIsFounder(founder.ok && founder.value === true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
    }).finally(ticket.finish);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [communityPrivacy, communityPrivacyState.viewKey]);

  // ── Load current user (run once on mount) ──
  useEffect(() => {
    if (communityPrivacyEnabled) return;
    const loadUser = async () => {
      console.log('[Community] Loading current user session');
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) {
        console.log('[Community] No session found');
        return;
      }
      const uid = session.user.id;
      setCurrentUserId(uid);
      console.log('[Community] Session user id:', uid);

      // Check founder status via server-side RPC
      const { data: founderData } = await supabase.rpc('is_founder_user');
      setIsFounder(founderData === true);
      console.log('[Community] isFounder:', founderData);

      const { data: profile } = await supabase
        .from('users')
        .select('username, full_name, avatar_url')
        .eq('id', uid)
        .single();
      if (profile) {
        const uname = profile.username || session.user.email?.split('@')[0] || 'user';
        const fname = profile.full_name?.split(' ')[0] || uname;
        setCurrentUserName(uname);
        setCurrentUserFirstName(fname);
        if (profile.avatar_url) {
          if (String(profile.avatar_url).startsWith('http')) {
            setCurrentUserAvatar(`${profile.avatar_url.split('?')[0]}?t=${Date.now()}`);
          } else {
            const { data: urlData } = supabase.storage.from('avatars').getPublicUrl(profile.avatar_url);
            setCurrentUserAvatar(`${urlData.publicUrl}?t=${Date.now()}`);
          }
        }
        console.log('[Community] User profile loaded:', uname);
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
    loadUser();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Reload avatar on every tab focus ──
  const reloadAvatar = useCallback(async () => {
    if (communityPrivacyEnabled) {
      const ticket = communityPrivacy?.begin('avatar');
      if (!ticket || !communityPrivacy) return;
      try {
        const owner = await communityPrivacy.readers.ownIdentity(ticket.session, ticket.signal);
        if (ticket.current()) setCurrentUserAvatar(owner.ok ? owner.value.avatar_url : null);
      } finally { ticket.finish(); }
      return;
    }
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) return;
    const uid = session.user.id;
    const { data: profile } = await supabase.from('users').select('avatar_url').eq('id', uid).single();
    if (profile?.avatar_url) {
      if (String(profile.avatar_url).startsWith('http')) {
        setCurrentUserAvatar(`${profile.avatar_url.split('?')[0]}?t=${Date.now()}`);
      } else {
        const { data: urlData } = supabase.storage.from('avatars').getPublicUrl(profile.avatar_url);
        setCurrentUserAvatar(`${urlData.publicUrl}?t=${Date.now()}`);
      }
  // eslint-disable-next-line react-hooks/exhaustive-deps
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useFocusEffect(
    useCallback(() => {
      reloadAvatar();
    }, [reloadAvatar])
  );

  // Refresh community unlock counter on every tab focus
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      console.log('[Community] Fetching community_unlock_counter');
      supabase
        .from('community_unlock_counter')
        .select('active_user_count')
        .eq('id', 1)
        .single()
        .then(({ data }) => {
          if (!cancelled) {
            console.log('[Community] active_user_count:', data?.active_user_count);
            setActiveUserCount(data?.active_user_count ?? 0);
            setCounterLoading(false);
          }
        }, () => {
          if (!cancelled) setCounterLoading(false);
        });
      return () => { cancelled = true; };
    }, [])
  );

  // ── Trigger initial data load once currentUserId is set ──
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!currentUserId) return;
    console.log('[Community] currentUserId set, loading all tabs data:', currentUserId);
    setFeedLoading(true);
    fetchFeedPosts(currentUserId).finally(() => setFeedLoading(false));
    setFriendsLoading(true);
    fetchFriendsData(currentUserId).finally(() => setFriendsLoading(false));
    setClubLoading(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
    fetchClubPosts(currentUserId).finally(() => setClubLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUserId]);

  // ── Fetch feed posts (reads from social_posts — same table the composer writes to) ──
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fetchFeedPosts = useCallback(async (overrideUserId?: string) => {
    const read = likeCoordinator.beginRead('feed');
    if (!read) return;
    if (communityPrivacyEnabled) {
      const ticket = communityPrivacy?.begin('feed');
      setFeedPosts([]);
      if (!ticket || !communityPrivacy) return;
      try {
        const result = await communityPrivacy.readers.posts(ticket.session, ticket.signal, 'feed', false);
        if (!ticket.current() || !read.current()) return;
        setFeedPosts(prev => read.current() && ticket.alive() ? (result.ok ? result.value as unknown as CommunityPost[] : []) : prev);
        setPrivacyErrors(prev => ({ ...prev, feed: !result.ok }));
      } finally { ticket.finish(); }
      return;
    }
    const uid = overrideUserId || currentUserId;
    if (!uid) return;
    console.log('[Community] Fetching feed posts from social_posts for user:', uid);
    try {
      const postsRes = await supabase
        .from('social_posts')
        .select(`
          id, user_id, content, image_url, created_at, likes_count, comments_count,
          is_public, post_type, post_type_v2, meal_photo_url, meal_calories,
          meal_protein, meal_carbs, meal_fat, meal_servings, meal_recipe_id,
          meal_recipe_data, question_title, question_details, progress_stats,
          is_pinned, is_founder_post, saves_count, auto_post_type, auto_post_date,
          streak_days, milestone_type, weight_value, weight_unit,
          weekly_recap_score, weekly_recap_days_tracked, weekly_recap_week_start, weekly_recap_day_flags,
          weight_goal_pct, featured_recipe_id, featured_recipe_week,
          edu_headline, edu_body, edu_example, edu_week,
          author:users!user_id(id, username, full_name, avatar_url, user_type)
        `)
        .eq('is_public', true)
        .eq('section', 'feed')
        .order('is_pinned', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(50);
      console.log('[Community] Feed posts fetched from social_posts:', postsRes.data?.length ?? 0, 'error:', postsRes.error?.message ?? 'none');

      if (postsRes.error) throw postsRes.error;
      // A failed likes read must not reset an existing heart to unliked.
      const [likesRes, savesRes] = await Promise.all([
        supabase.from('community_likes').select('post_id').eq('user_id', uid),
        supabase.from('social_post_saves').select('post_id').eq('user_id', uid),
      ]);
      const likedIds = requireCommunityLikedIds(likesRes);
      const savedIds = new Set((savesRes.data || []).map((row: { post_id: string }) => row.post_id));

      const posts: CommunityPost[] = (postsRes.data || []).map(p => ({
        ...p,
        progress_stats: parseProgressStats(p.progress_stats),
        weekly_recap_day_flags: parseDayFlags(p.weekly_recap_day_flags),
        section: 'feed' as PostSection,
        category: 'general' as PostCategory,
        food_name: null,
        food_calories: null,
        liked_by_me: likedIds.has(p.id),
        saved_by_me: savedIds.has(p.id),
      }));
      setFeedPosts(prev => read.current() ? posts : prev);
    } catch (e) {
      console.log('[Community] fetchFeedPosts error:', e);
  // eslint-disable-next-line react-hooks/exhaustive-deps
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Fetch club posts ──
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fetchClubPosts = useCallback(async (overrideUserId?: string) => {
    const read = likeCoordinator.beginRead('club');
    if (!read) return;
    if (communityPrivacyEnabled) {
      const ticket = communityPrivacy?.begin('club');
      setClubPosts([]);
      if (!ticket || !communityPrivacy || !privacyPremiumRef.current) { ticket?.finish(); return; }
      try {
        const result = await communityPrivacy.readers.posts(ticket.session, ticket.signal, 'club', privacyPremiumRef.current);
        if (!ticket.current() || !privacyPremiumRef.current || !read.current()) return;
        setClubPosts(prev => read.current() && ticket.alive() && privacyPremiumRef.current ? (result.ok ? result.value as unknown as CommunityPost[] : []) : prev);
        setPrivacyErrors(prev => ({ ...prev, club: !result.ok }));
      } finally { ticket.finish(); }
      return;
    }
    const uid = overrideUserId || currentUserId;
    if (!uid) return;
    console.log('[Community] Fetching club posts for user:', uid);
    try {
      const [postsRes, likesRes, commentsRes, savesRes] = await Promise.all([
        supabase
          .from('social_posts')
          .select('id, user_id, content, image_url, created_at, likes_count, comments_count, saves_count, is_public, is_pinned, is_founder_post, post_type, post_type_v2, meal_photo_url, meal_calories, meal_protein, meal_carbs, meal_fat, meal_servings, meal_recipe_id, meal_recipe_data, question_title, progress_stats, auto_post_type, streak_days, weekly_recap_score, weekly_recap_days_tracked, weekly_recap_week_start, weekly_recap_day_flags, weight_goal_pct, edu_headline, edu_body, edu_example, edu_week, section, author:users!user_id(id, username, full_name, avatar_url, user_type)')
          .eq('section', 'club')
          .order('is_pinned', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(30),
        supabase.from('community_likes').select('post_id').eq('user_id', uid),
        supabase
          .from('community_comments')
          .select('id, post_id, content, author:users!user_id(id, username, full_name, avatar_url, user_type)')
          .order('created_at', { ascending: true }),
        supabase.from('social_post_saves').select('post_id').eq('user_id', uid),
      ]);
      console.log('[Community] Club posts fetched:', postsRes.data?.length ?? 0);
      if (postsRes.error) throw postsRes.error;
      const likedIds = requireCommunityLikedIds(likesRes);
      const savedIds = new Set((savesRes.data || []).map((s: { post_id: string }) => s.post_id));
      const commentsByPost: Record<string, TopComment> = {};
      for (const c of (commentsRes.data || [])) {
        if (!commentsByPost[c.post_id]) {
          commentsByPost[c.post_id] = { id: c.id, content: c.content, author: c.author };
        }
      }
      const posts: CommunityPost[] = (postsRes.data || []).map(p => ({
        ...p,
        progress_stats: parseProgressStats(p.progress_stats),
        weekly_recap_day_flags: parseDayFlags(p.weekly_recap_day_flags),
        liked_by_me: likedIds.has(p.id),
        saved_by_me: savedIds.has(p.id),
        section: 'club',
        category: 'general',
        food_name: null,
        food_calories: null,
        top_comment: commentsByPost[p.id] || null,
      }));
      setClubPosts(prev => read.current() ? posts : prev);
    } catch (e) {
      console.log('[Community] fetchClubPosts error:', e);
  // eslint-disable-next-line react-hooks/exhaustive-deps
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Replace reads invalidated when asynchronous Premium eligibility resolves.
  const previousLikePremiumRef = useRef(isPremium);
  useEffect(() => {
    if (previousLikePremiumRef.current === isPremium) return;
    previousLikePremiumRef.current = isPremium;
    if (!currentUserId) return; // Initial user load will read the resolved scope.
    setFeedLoading(true);
    void fetchFeedPosts(currentUserId).finally(() => setFeedLoading(false));
    if (isPremium) {
      setClubLoading(true);
      void fetchClubPosts(currentUserId).finally(() => setClubLoading(false));
    } else {
      setClubPosts([]);
      setClubLoading(false);
    }
  }, [isPremium, currentUserId, fetchFeedPosts, fetchClubPosts]);

  // ── Founder check (server-side RPC) ──
  const [isFounder, setIsFounder] = useState(false);

  // ── Fetch club member count (founder only) ──
  const fetchClubMemberCount = useCallback(async () => {
    if (communityPrivacyEnabled) {
      if (!isFounder) return;
      const ticket = communityPrivacy?.begin('members');
      setClubMemberCount(null); setClubMembers([]);
      if (!ticket || !communityPrivacy) return;
      try {
        const result = await communityPrivacy.readers.premiumMembers(ticket.session, ticket.signal);
        if (!ticket.current()) return;
        if (result.ok) { setClubMemberCount(result.value.count); setClubMembers(result.value.members); }
      } finally { ticket.finish(); }
      return;
    }
    if (!isFounder) return;
    try {
      const { data: countData, error: countError } = await supabase.rpc('get_premium_member_count');
      if (countError) {
        console.warn('[Community] get_premium_member_count error (expected for non-founders):', countError.message);
        setClubMemberCount(null);
        return;
      }
      setClubMemberCount(countData as number ?? null);
      console.log('[Community] Premium member count:', countData);

      const { data: membersData, error: membersError } = await supabase.rpc('get_premium_members');
      if (membersError) {
        console.warn('[Community] get_premium_members error:', membersError.message);
        return;
      }
      setClubMembers((membersData as any[]) ?? []);
    } catch (e) {
      console.warn('[Community] fetchClubMemberCount unexpected error:', e);
      setClubMemberCount(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFounder]);

  // ── Fetch friends data ──
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fetchFriendsData = useCallback(async (overrideUserId?: string) => {
    if (communityPrivacyEnabled) {
      const ticket = communityPrivacy?.begin('friends');
      setFollowing([]); setFollowingIds(new Set()); setFollowingCount(null);
      setCommitment(null); setMyMealDays(null); setPartnerMealDays(null);
      if (!ticket || !communityPrivacy) return;
      try {
        const result = await communityPrivacy.readers.connections(ticket.session, ticket.signal);
        if (!ticket.current()) return;
        setPrivacyErrors(prev => ({ ...prev, friends: !result.ok }));
        if (result.ok) {
          const accepted = result.value.items.map(row => ({ id: row.id, username: row.username ?? '', name: row.name, avatar_url: row.avatar_url }));
          setFollowing(accepted); setFollowingIds(new Set(accepted.map(row => row.id))); setFollowingCount(accepted.length);
          void fetchWeeklyConsistency(ticket.session.userId, accepted);
        } else { setLeaderboard([]); setPrivacyErrors(prev => ({ ...prev, weekly: true })); }
        const weekStart = getMondayOfWeek(new Date());
        const commitmentResult = await communityPrivacy.readers.commitment(ticket.session, ticket.signal, weekStart);
        if (!ticket.current()) return;
        if (!commitmentResult.ok || !commitmentResult.value) return;
        const value = commitmentResult.value;
        setCommitment(value);
        const partnerId = value.user_id === ticket.session.userId ? value.partner_id : value.user_id;
        const toDate = toLocalDateString(new Date());
        const [own, partner] = await Promise.all([
          communityPrivacy.readers.weekly(ticket.session, ticket.signal, ticket.session.userId, weekStart, toDate),
          communityPrivacy.readers.weekly(ticket.session, ticket.signal, partnerId, weekStart, toDate),
        ]);
        if (!ticket.current()) return;
        setMyMealDays(own.ok && own.value.tracking.status === 'available' ? own.value.tracking.mealDays : null);
        setPartnerMealDays(partner.ok && partner.value.tracking.status === 'available' ? partner.value.tracking.mealDays : null);
      } finally { ticket.finish(); }
      return;
    }
    const uid = overrideUserId || currentUserId;
    if (!uid) return;
    console.log('[Community] Fetching friends data for user:', uid);
    try {
      const weekStart = getMondayOfWeek(new Date());
      const { count: rawFollowCount } = await supabase
        .from('social_follows')
        .select('id', { count: 'exact', head: true })
        .eq('follower_id', uid);
      setFollowingCount(rawFollowCount ?? 0);

      const { data: followData, error: followDataError } = await supabase
        .from('social_follows')
        .select('following_id')
        .eq('follower_id', uid);
      console.log('[Community] followData result:', JSON.stringify(followData), 'error:', followDataError?.message, 'uid used:', uid);

      let finalFollowData = followData;
      if ((!followData || followData.length === 0) && (rawFollowCount ?? 0) > 0) {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user?.id && session.user.id !== uid) {
          const { data: fallbackData } = await supabase
            .from('social_follows')
            .select('following_id')
            .eq('follower_id', session.user.id);
          console.log('[Community] fallback followData:', JSON.stringify(fallbackData));
          finalFollowData = fallbackData;
        }
      }

      const followingIdList = (finalFollowData || []).map((f: { following_id: string }) => f.following_id);
      console.log('[Community] Following IDs count:', followingIdList.length);

      let followingList: FollowingUser[] = [];
      if (followingIdList.length > 0) {
        const { data: usersData, error: usersError } = await supabase
          .from('users')
          .select('id, username, name, avatar_url')
          .in('id', followingIdList);
        console.log('[Community] usersData:', JSON.stringify(usersData), 'error:', usersError?.message);
        followingList = (usersData || []).map((u: any) => ({
          id: u.id,
          username: u.username,
          name: u.name ?? null,
          avatar_url: u.avatar_url,
        }));
      }
      setFollowing(followingList);
      setFollowingIds(new Set(followingList.map((u) => u.id)));

      fetchWeeklyConsistency(uid, followingList);

      const [commitRes] = await Promise.all([
        supabase
          .from('community_commitments')
          .select('*, partner:users!community_commitments_partner_id_fkey(id, username, full_name, avatar_url), requester:users!community_commitments_user_id_fkey(id, username, full_name, avatar_url)')
          .or(`user_id.eq.${uid},partner_id.eq.${uid}`)
          .eq('week_start', weekStart)
          .in('status', ['active', 'pending'])
          .limit(1),
      ]);

      if (commitRes.data && commitRes.data.length > 0) {
        const row = commitRes.data[0];
        if (row.status !== 'active' && row.status !== 'pending' && row.status !== 'completed') throw new Error('Invalid commitment status');
        const c: Commitment = {...row, status: row.status,
          partner: row.partner ? {...row.partner, name: row.partner.full_name} : null,
          requester: row.requester ? {...row.requester, name: row.requester.full_name} : null};
        setCommitment(c);
        console.log('[Community] Commitment found:', c.id, 'status:', c.status);
        const partnerId = c.user_id === uid ? c.partner_id : c.user_id;
        const [myMeals, partnerMeals] = await Promise.all([
          supabase.from('meals').select('date').eq('user_id', uid).gte('date', weekStart),
          supabase.from('meals').select('date').eq('user_id', partnerId).gte('date', weekStart),
        ]);
        const myDays = new Set((myMeals.data || []).map((m: { date: string }) => m.date)).size;
        const partnerDays = new Set((partnerMeals.data || []).map((m: { date: string }) => m.date)).size;
        setMyMealDays(myDays);
        setPartnerMealDays(partnerDays);
        console.log('[Community] Meal days — me:', myDays, 'partner:', partnerDays);
      } else {
        setCommitment(null);
      }
    } catch (e) {
      console.log('[Community] fetchFriendsData error:', e);
  // eslint-disable-next-line react-hooks/exhaustive-deps
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Fetch weekly consistency leaderboard ──
  const fetchWeeklyConsistency = useCallback(async (uid: string, followedUsers: FollowingUser[]) => {
    if (communityPrivacyEnabled) {
      const ticket = communityPrivacy?.begin('weekly');
      setLeaderboard([]); setLeaderboardLoading(true);
      if (!ticket || !communityPrivacy) { setLeaderboardLoading(false); return; }
      try {
        const today = new Date(), mondayStr = getMondayOfWeek(today), todayStr = toLocalDateString(today);
        const targets = [{ id: ticket.session.userId, name: currentUserFirstName || 'You', username: '', avatarUrl: currentUserAvatar, isMe: true },
          ...followedUsers.map(row => ({ id: row.id, name: row.name || row.username, username: row.username, avatarUrl: row.avatar_url, isMe: false }))];
        const results = await Promise.all(targets.map(async target => ({ target,
          result: await communityPrivacy.readers.weekly(ticket.session, ticket.signal, target.id, mondayStr, todayStr) })));
        if (!ticket.current()) return;
        const available = results.flatMap(({ target, result }) => result.ok && result.value.consistency.status === 'available'
          ? [{ userId: target.id, name: target.name, username: target.username, avatarUrl: target.avatarUrl,
              score: result.value.consistency.score, noActivity: result.value.consistency.noActivity, isMe: target.isMe }] : []);
        available.sort((a, b) => b.score - a.score);
        let rank = 1;
        const ranked = available.map((row, index) => { if (index && row.score < available[index - 1].score) rank = index + 1; return { ...row, rank }; });
        setLeaderboard(ranked);
        setPrivacyErrors(prev => ({ ...prev, weekly: results.some(value => !value.result.ok) }));
        // Pair rollout is observation-only for automatic snapshots and recap posts.
        // General rollout keeps the existing current-owner aggregate behavior.
        const own = results.find(value => value.target.isMe)?.result;
        const myScore = ranked.find(value => value.isMe);
        if (!suppressAutomaticSharing && today.getDay() === 0 && myScore && own?.ok && own.value.tracking.status === 'available' && ticket.current()) {
          await communityPrivacy.readers.saveOwnWeekly(ticket.session, ticket.signal, mondayStr, myScore.score);
          if (myScore.score >= 70 && ticket.current()) {
            const { autoShareWeeklyRecap } = await import('@/utils/autoShareAchievements');
            if (ticket.current()) autoShareWeeklyRecap(myScore.score, own.value.tracking.mealDays, mondayStr, own.value.tracking.dayFlags).catch(() => {});
          }
        }
      } finally { if (ticket.alive()) { setLeaderboardLoading(false); if (ticket.signal.aborted) setPrivacyErrors(prev => ({ ...prev, weekly: true })); } ticket.finish(); }
      return;
    }
    setLeaderboardLoading(true);
    console.log('[Community] fetchWeeklyConsistency: starting for uid:', uid, 'followed:', followedUsers.length);
    try {
      const today = new Date();
      const dayOfWeek = today.getDay();
      const daysFromMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
      const monday = new Date(today);
      monday.setDate(today.getDate() - daysFromMonday);
      const mondayStr = toLocalDateString(monday);
      const todayStr = toLocalDateString(today);
      const daysElapsed = daysFromMonday + 1;

      const allUsers = [
        { id: uid, name: currentUserFirstName || 'You', username: '', avatarUrl: currentUserAvatar, isMe: true },
        ...followedUsers.map(u => ({ id: u.id, name: u.name || u.username, username: u.username, avatarUrl: u.avatar_url, isMe: false })),
      ];

      const userIds = allUsers.map(u => u.id);
      const { data: privacyData } = await supabase
        .from('users')
        .select('id, show_consistency_score')
        .in('id', userIds);
      const privacyMap = new Map((privacyData || []).map((r: any) => [r.id, r.show_consistency_score !== false]));

      const { data: blockData } = await supabase
        .from('blocked_users')
        .select('blocker_id, blocked_id')
        .or(`blocker_id.eq.${uid},blocked_id.eq.${uid}`);
      const blockedIds = new Set((blockData || []).flatMap((b: any) => [b.blocker_id, b.blocked_id]).filter((id: string) => id !== uid));

      const visibleUsers = allUsers.filter(u => u.isMe || (privacyMap.get(u.id) !== false && !blockedIds.has(u.id)));
      console.log('[Community] fetchWeeklyConsistency: visible users:', visibleUsers.length, 'week:', mondayStr, '-', todayStr);

      // Compute current user's weekly data separately for auto-share
      let myByDate: Record<string, boolean> = {};
      try {
        const myMealsRes = await supabase
          .from('meals')
          .select('date')
          .eq('user_id', uid)
          .gte('date', mondayStr)
          .lte('date', todayStr);
        (myMealsRes.data || []).forEach((m: any) => { myByDate[m.date] = true; });
        console.log('[Community] fetchWeeklyConsistency: myByDate days:', Object.keys(myByDate).length);
      } catch (e) {
        console.warn('[Community] fetchWeeklyConsistency: myByDate fetch failed (non-fatal):', e);
      }

      const scores = await Promise.all(visibleUsers.map(async (u) => {
        try {
          const [mealsRes, goalsRes] = await Promise.all([
            supabase.from('meals').select('date, meal_items(calories, protein, is_scheduled)').eq('user_id', u.id).gte('date', mondayStr).lte('date', todayStr),
            supabase.from('goals').select('daily_calories, protein_g').eq('user_id', u.id).eq('is_active', true).maybeSingle(),
          ]);

          const calorieTarget = goalsRes.data?.daily_calories;
          const proteinTarget = goalsRes.data?.protein_g;
          if (mealsRes.error || goalsRes.error || typeof calorieTarget !== 'number' || !Number.isFinite(calorieTarget) || calorieTarget <= 0 || typeof proteinTarget !== 'number' || !Number.isFinite(proteinTarget) || proteinTarget < 0) return null;

          const byDate: Record<string, { calories: number; protein: number }> = {};
          mealsRes.data?.forEach((meal: any) => {
            const d = meal.date;
            if (!byDate[d]) byDate[d] = { calories: 0, protein: 0 };
            meal.meal_items?.forEach((item: any) => {
              if (!item.is_scheduled) {
                byDate[d].calories += item.calories ?? 0;
                byDate[d].protein += item.protein ?? 0;
              }
            });
          });

          let totalScore = 0;
          for (let i = 0; i < daysElapsed; i++) {
            const d = new Date(monday);
            d.setDate(monday.getDate() + i);
            const key = toLocalDateString(d);
            const dayData = byDate[key];
            const hasTracking = !!dayData;
            const dayCals = dayData?.calories ?? 0;
            const dayProt = dayData?.protein ?? 0;
            totalScore += calcDailyScore(hasTracking, dayCals, calorieTarget, dayProt, proteinTarget);
          }

          const avgScore = Math.round(totalScore / daysElapsed);
          const noActivity = Object.keys(byDate).length === 0;
          return { userId: u.id, name: u.name, username: u.username, avatarUrl: u.avatarUrl, score: avgScore, isMe: u.isMe, noActivity };
        } catch {
          return null;
        }
      }));

      const sorted = scores.filter(entry => entry !== null).sort((a, b) => b.score - a.score);
      let rank = 1;
      const ranked: LeaderboardEntry[] = sorted.map((entry, idx) => {
        if (idx > 0 && entry.score < sorted[idx - 1].score) rank = idx + 1;
        return { ...entry, rank };
      });
      console.log('[Community] fetchWeeklyConsistency: ranked entries:', ranked.length);
      setLeaderboard(ranked);

      const isSunday = today.getDay() === 0;
      if (isSunday) {
        const myScore = ranked.find(e => e.isMe);
        if (myScore) {
          await supabase.from('weekly_consistency_scores').upsert({
            user_id: uid,
            week_start: mondayStr,
            score: myScore.score,
          }, { onConflict: 'user_id,week_start' });
          console.log('[Community] fetchWeeklyConsistency: Sunday snapshot saved, score:', myScore.score);

          // Auto-share weekly recap if score >= 70%
          if (myScore.score >= 70) {
            const dayFlags: boolean[] = [];
            for (let i = 0; i < 7; i++) {
              const d = new Date(monday);
              d.setDate(monday.getDate() + i);
              dayFlags.push(!!myByDate[toLocalDateString(d)]);
            }
            const daysTracked = dayFlags.filter(Boolean).length;
            console.log('[Community] fetchWeeklyConsistency: triggering autoShareWeeklyRecap, score:', myScore.score, 'daysTracked:', daysTracked);
            const { autoShareWeeklyRecap } = await import('@/utils/autoShareAchievements');
            autoShareWeeklyRecap(myScore.score, daysTracked, mondayStr, dayFlags).catch(console.warn);
          }
        }
      }
    } catch (e) {
      console.warn('[Community] fetchWeeklyConsistency error:', e);
    } finally {
      setLeaderboardLoading(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUserFirstName, currentUserAvatar]);

  // ── Focus effect: always refresh feed on focus (fixes profile→feed sync) ──
  useFocusEffect(
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useCallback(() => {
      if (!currentUserId) return;
      console.log('[Community] Screen focused, refreshing tab:', activeTab);
      fetchFriendsData(currentUserId);
      if (activeTab === 'feed') {
        setFeedLoading(true);
        fetchFeedPosts(currentUserId).finally(() => setFeedLoading(false));
      } else if (activeTab === 'friends') {
        setFriendsLoading(true);
        fetchFriendsData(currentUserId).finally(() => setFriendsLoading(false));
      } else if (activeTab === 'club') {
        setClubLoading(true);
        fetchClubPosts(currentUserId).finally(() => setClubLoading(false));
        // Always re-sync premium on club tab focus so cancelled subscribers are gated correctly
        syncPremiumMembership().catch(console.warn);
        // Fetch member count for founder
        fetchClubMemberCount();
  // eslint-disable-next-line react-hooks/exhaustive-deps
      }
  // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, currentUserId, fetchClubMemberCount])
  );

  // ── Tab switch: reload data ──
  const handleTabSwitch = (tab: CommunityTab) => {
    console.log('[Community] Tab switched to:', tab);
    setActiveTab(tab);
    if (!currentUserId) return;
    if (tab === 'feed') {
      setFeedLoading(true);
      fetchFeedPosts(currentUserId).finally(() => setFeedLoading(false));
    } else if (tab === 'friends') {
      setFriendsLoading(true);
      fetchFriendsData(currentUserId).finally(() => setFriendsLoading(false));
    } else if (tab === 'club') {
      setClubLoading(true);
      fetchClubPosts(currentUserId).finally(() => setClubLoading(false));
    }
  };

  // ── Like toggle ──
  const handleLike = useCallback(async (postId: string, _liked: boolean) => {
    const section = activeTab === 'club' ? 'club' : activeTab === 'feed' ? 'feed' : null;
    if (!section || !currentUserId) return;
    const before = likePostsRef.current[section].find(post => post.id === postId);
    if (!before || before.section !== section) return;
    const mutation = likeCoordinator.beginLike(section, postId);
    if (!mutation) return;
    const setPosts = section === 'feed' ? setFeedPosts : setClubPosts;
    const update = (liked_by_me: boolean, likes_count: number) => {
      setPosts(prev => mutation.current() ? prev.map(post => post.id === postId
        ? { ...post, liked_by_me, likes_count } : post) : prev);
    };
    update(!before.liked_by_me, Math.max(0, before.likes_count + (before.liked_by_me ? -1 : 1)));
    try {
      const result = await toggleLike(postId, before.liked_by_me, currentUserId);
      update(result.liked, result.likes_count);
    } catch (error) {
      console.warn('[Community] Like toggle failed, restoring previous state:', error);
      update(before.liked_by_me, before.likes_count);
    } finally {
      mutation.finish();
    }
  }, [activeTab, currentUserId, likeCoordinator]);

  // ── Save toggle ──
  const handleSave = useCallback(async (postId: string, savedByMe: boolean) => {
    console.log('[Community] Network request: toggle save, postId:', postId, 'savedByMe:', savedByMe);
    const updatePosts = (posts: CommunityPost[]) =>
      posts.map((p) =>
        p.id === postId
          ? { ...p, saved_by_me: !savedByMe, saves_count: savedByMe ? (p.saves_count ?? 1) - 1 : (p.saves_count ?? 0) + 1 }
          : p
      );
    if (activeTab === 'feed') setFeedPosts((prev) => updatePosts(prev));
    else setClubPosts((prev) => updatePosts(prev));

    try {
      if (savedByMe) {
        await unsavePost(postId);
      } else {
        await savePost(postId);
      }
    } catch (e) {
      console.warn('[Community] Save toggle failed (non-fatal):', e);
      // Revert optimistic update on error
      const revert = (posts: CommunityPost[]) =>
        posts.map((p) =>
          p.id === postId
            ? { ...p, saved_by_me: savedByMe, saves_count: savedByMe ? (p.saves_count ?? 0) + 1 : (p.saves_count ?? 1) - 1 }
            : p
        );
      if (activeTab === 'feed') setFeedPosts((prev) => revert(prev));
      else setClubPosts((prev) => revert(prev));
    }
  }, [activeTab]);

  // ── Report ──
  const handleReport = (postId: string) => {
    console.log('[Community] Report modal opened for post:', postId);
    setReportPostId(postId);
  };

  // ── Block ──
  const handleBlock = async (userId: string) => {
    if (communityPrivacyEnabled) {
      Alert.alert(privacyCopy.blockTitle, privacyCopy.blockBody, [
        { text: privacyCopy.cancel, style: 'cancel' },
        { text: privacyCopy.block, style: 'destructive', onPress: async () => {
          const ticket = communityPrivacy?.begin('block');
          if (!ticket || !communityPrivacy) return;
          setFeedPosts([]); setClubPosts([]); setCommentsPost(null); setSearchQuery(''); setSearchResults([]);
          setFollowing([]); setFollowingIds(new Set()); setFollowingCount(null); setLeaderboard([]);
          setCommitment(null); setMyMealDays(null); setPartnerMealDays(null); setOutboundRows({});
          if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
          searchDebounceRef.current = null;
          communityPrivacy.clear('block');
          try {
            const confirmed = await communityPrivacy.block(ticket.session, ticket.signal, userId);
            if (!ticket.current()) return;
            communityPrivacy.releaseExclusive('block');
            Alert.alert(confirmed ? privacyCopy.blocked : privacyCopy.actionFailed);
            if (confirmed) await Promise.all([fetchFeedPosts(ticket.session.userId), fetchFriendsData(ticket.session.userId),
              privacyPremiumRef.current ? fetchClubPosts(ticket.session.userId) : Promise.resolve()]);
          } finally { ticket.finish(); }
        } },
      ]);
      return;
    }
    console.log('[Community] Network request: block user:', userId);
    const { error } = await supabase.from('community_blocks').upsert({ blocker_id: currentUserId, blocked_id: userId });
    console.log('[Community] Block result, error:', error?.message ?? 'none');
    Alert.alert(t('localization.checkins.blocked'));
  };

  // ── Delete post ──
  const handleDelete = async (postId: string) => {
    console.log('[Community] Delete post pressed:', postId);
    Alert.alert(t('localization.checkins.deletePost'), t('localization.checkins.cannotUndo'), [
      { text: t('localization.checkins.cancel'), style: 'cancel' },
      {
        text: t('localization.checkins.delete'),
        style: 'destructive',
        onPress: async () => {
          console.log('[Community] Network request: delete post from social_posts:', postId);
          const { error: deleteError } = await supabase
            .from('social_posts')
            .delete()
            .eq('id', postId)
            .eq('user_id', currentUserId);
          console.log('[Community] Delete result — social_posts:', deleteError?.message ?? 'ok');
          setFeedPosts((prev) => prev.filter((p) => p.id !== postId));
          setClubPosts((prev) => prev.filter((p) => p.id !== postId));
        },
      },
    ]);
  };

  // ── Comments ──
  const handleOpenComments = useCallback((post: CommunityPost) => {
    console.log('[Community] Opening comments for post:', post.id);
    setCommentsPost(post);
  }, []);

  const handleCommentAdded = useCallback((postId: string) => {
    console.log('[Community] Comment added, incrementing count for post:', postId);
    const increment = (posts: CommunityPost[]) =>
      posts.map(p => p.id === postId ? { ...p, comments_count: p.comments_count + 1 } : p);
    setFeedPosts(prev => increment(prev));
    setClubPosts(prev => increment(prev));
  }, []);

  // ── Search users ──
  const handleSearchChange = (q: string) => {
    if (communityPrivacyEnabled) {
      setSearchQuery(q); setSearchResults([]); setOutboundRows({}); setSearchLoading(false); setPrivacyErrors(prev => ({ ...prev, search: false }));
      communityPrivacy?.cancel('search'); communityPrivacy?.outbound.invalidate();
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
      if (q.trim().length < 2 || q.length > 64 || !communityPrivacy) return;
      searchDebounceRef.current = setTimeout(async () => {
        const ticket = communityPrivacy.begin('search');
        if (!ticket) return;
        setSearchLoading(true);
        try {
          const result = await communityPrivacy.readers.search(ticket.session, ticket.signal, q);
          if (!ticket.current()) return;
          setPrivacyErrors(prev => ({ ...prev, search: !result.ok }));
          if (!result.ok) return;
          const users = result.value.items.filter(row => row.id !== ticket.session.userId);
          setSearchResults(users.map(row => ({ id: row.id, username: row.username ?? '', full_name: row.full_name, avatar_url: row.avatar_url })));
          const states = await communityPrivacy.outbound.read(ticket.session, ticket.signal, users.map(row => row.id));
          if (!ticket.current()) return;
          setOutboundRows(states.ok ? Object.fromEntries(states.value.map(row => [row.targetId, row])) : {});
          setSearchResults(prev => states.ok ? prev.filter(user => states.value.some(row => row.targetId === user.id)) : []);
          setPrivacyErrors(prev => ({ ...prev, search: !states.ok }));
        } finally { if (ticket.alive()) { setSearchLoading(false); if (ticket.signal.aborted) setPrivacyErrors(prev => ({ ...prev, search: true })); } ticket.finish(); }
      }, 400);
      return;
    }
    setSearchQuery(q);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    if (!q.trim()) {
      setSearchResults([]);
      return;
    }
    searchDebounceRef.current = setTimeout(async () => {
      console.log('[Community] Network request: search users, query:', q);
      setSearchLoading(true);
      const { data, error } = await supabase
        .from('users')
        .select('id, username, full_name, avatar_url')
        .ilike('username', `%${q}%`)
        .limit(10);
      console.log('[Community] Search results:', data?.length ?? 0, 'error:', error?.message ?? 'none');
      setSearchResults((data as SearchUserResult[]) || []);
      setSearchLoading(false);
    }, 400);
  };

  // ── Follow / Unfollow ──
  const handleFollow = async (userId: string) => {
    if (communityPrivacyEnabled) {
      const row = outboundRows[userId];
      if (!row || outboundBusy[userId] || !communityPrivacy) return;
      const ticket = communityPrivacy.begin('outbound');
      if (!ticket) return;
      setOutboundBusy(prev => ({ ...prev, [userId]: true }));
      const change = communityPrivacy.outbound.change(ticket.session, ticket.signal, row);
      setFeedPosts([]); setClubPosts([]); setCommentsPost(null); setSearchQuery(''); setSearchResults([]);
      setFollowing([]); setFollowingIds(new Set()); setFollowingCount(null); setLeaderboard([]);
      setCommitment(null); setMyMealDays(null); setPartnerMealDays(null); setOutboundRows({});
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
      communityPrivacy.clear('outbound');
      try {
        const result = await change;
        if (!ticket.current()) return;
        setOutboundRows(result.row ? { [userId]: result.row } : {});
        communityPrivacy.releaseExclusive('outbound');
        if (!result.confirmed) Alert.alert(privacyCopy.actionFailed);
        else await fetchFriendsData(ticket.session.userId);
      } finally { if (ticket.current()) setOutboundBusy({}); ticket.finish(); }
      return;
    }
    const isFollowing = followingIds.has(userId);
    console.log('[Community] Network request:', isFollowing ? 'unfollow' : 'follow', 'user:', userId);
    if (isFollowing) {
      const { error } = await supabase.from('social_follows').delete().eq('follower_id', currentUserId).eq('following_id', userId);
      console.log('[Community] Unfollow result, error:', error?.message ?? 'none');
      setFollowingIds((prev) => { const s = new Set(prev); s.delete(userId); return s; });
      setFollowing((prev) => prev.filter((u) => u.id !== userId));
    } else {
      const { error } = await supabase.from('social_follows').insert({ follower_id: currentUserId, following_id: userId });
      console.log('[Community] Follow result, error:', error?.message ?? 'none');
      setFollowingIds((prev) => new Set([...prev, userId]));
      const found = searchResults.find((u) => u.id === userId);
      if (found) setFollowing((prev) => [...prev, {...found, name: found.full_name}]);
    }
  };

  // ── Accept / Decline commitment ──
  const handleAcceptCommitment = async () => {
    if (!commitment) return;
    console.log('[Community] Network request: accept commitment:', commitment.id);
    const { error } = await supabase.from('community_commitments').update({ status: 'active' }).eq('id', commitment.id);
    console.log('[Community] Accept commitment result, error:', error?.message ?? 'none');
    if (!error) setCommitment({ ...commitment, status: 'active' });
  };

  const handleDeclineCommitment = async () => {
    if (!commitment) return;
    console.log('[Community] Network request: decline commitment:', commitment.id);
    const { error } = await supabase.from('community_commitments').delete().eq('id', commitment.id);
    console.log('[Community] Decline commitment result, error:', error?.message ?? 'none');
    if (!error) setCommitment(null);
  };

  // ── Refresh handlers ──
  const handleFeedRefresh = async () => {
    console.log('[Community] Feed pull-to-refresh triggered');
    setFeedRefreshing(true);
    await fetchFeedPosts(currentUserId);
    setFeedRefreshing(false);
  };

  const handleFriendsRefresh = async () => {
    console.log('[Community] Friends pull-to-refresh triggered');
    setFriendsRefreshing(true);
    await fetchFriendsData(currentUserId);
    setFriendsRefreshing(false);
  };

  const handleClubRefresh = async () => {
    console.log('[Community] Club pull-to-refresh triggered');
    setClubRefreshing(true);
    await fetchClubPosts(currentUserId);
    setClubRefreshing(false);
  };

  // ── Post created callback — optimistic prepend + delayed server refresh ──
  const handlePosted = useCallback((newPost?: CommunityPost) => {
    const postedSection = newPost?.section ?? activeTab;
    console.log('[Community] Post created callback, optimistic prepend:', newPost?.id, 'tab:', activeTab);
    if (newPost) {
      if (postedSection === 'feed') {
        setFeedPosts(prev => [newPost, ...prev]);
      } else if (postedSection === 'club') {
        setClubPosts(prev => [newPost, ...prev]);
      }
    }
    // Refresh from server after a short delay to get the real post with correct data
    setTimeout(() => {
      console.log('[Community] Delayed server refresh after post, tab:', activeTab);
      if (postedSection === 'feed') {
        fetchFeedPosts(currentUserId);
      } else if (postedSection === 'club') {
        fetchClubPosts(currentUserId);
      }
    }, 1500);
  }, [activeTab, currentUserId, fetchFeedPosts, fetchClubPosts]);

  // ── Pill selector ──
  const tabLabels: { key: CommunityTab; label: string }[] = [
    { key: 'feed', label: t('localization.checkins.feed') },
    { key: 'friends', label: t('localization.checkins.friends') },
    { key: 'club', label: t('localization.checkins.premiumClub') },
  ];

  // ─────────────────────────────────────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────────────────────────────────────

  if (communityPrivacyEnabled && (!communityPrivacyState.scopeKey || privacyViewKey !== communityPrivacyState.viewKey)) {
    return <CommunityShell preparing={communityPrivacyState.status==='loading'||privacyViewKey!==communityPrivacyState.viewKey} />;
  }

  return (
    <View style={[styles.root, { backgroundColor: bgColor }]}>
      {/* Header */}
      <View style={[styles.header, { borderBottomColor: borderColor }]}>
        <Text style={[styles.headerTitle, { color: textColor }]}>{t('localization.checkins.community')}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <TouchableOpacity accessibilityLabel={t('localization.checkins.reportBug')}
            onPress={() => {
              console.log('[Community] Bug report icon pressed');
              router.push('/bug-report?tab_source=community');
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <IconSymbol
              ios_icon_name="ladybug"
              android_material_icon_name="bug_report"
              size={22}
              color={secondaryColor}
            />
          </TouchableOpacity>
          {communityPrivacyEnabled && (
            <CommunityFollowRequestEntry theme={{
              background: bgColor, card: cardBg, text: textColor, secondary: secondaryColor,
              border: borderColor, primary: colors.primary, onPrimary: '#FFFFFF',
              danger: isDark ? '#FDA4AF' : '#B91C1C',
            }} />
          )}
          <TouchableOpacity accessibilityLabel={t('localization.checkins.autoShareSettings')}
            onPress={() => {
              console.log('[Community] Auto-share settings button pressed');
              setShowAutoShareSettings(true);
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Settings size={20} color={secondaryColor} />
          </TouchableOpacity>
          <TouchableOpacity accessibilityLabel={t('localization.checkins.newPost')}
            onPress={() => {
              console.log('[Community] Compose button pressed');
              setShowCreatePost(true);
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <SquarePen size={22} color={colors.primary} />
          </TouchableOpacity>
        </View>
      </View>

      {communityPrivacyEnabled && ((activeTab === 'feed' && privacyErrors.feed) || (activeTab === 'club' && privacyErrors.club)) &&
        <Text style={{ color: secondaryColor, padding: spacing.md }}>{privacyCopy.unavailable}</Text>}
      {/* Pill selector */}
      <View style={[styles.pillContainer, { borderColor }]}>
        {tabLabels.map(({ key, label }) => {
          const isActive = activeTab === key;
          return (
            <TouchableOpacity
              key={key}
              style={[styles.pill, isActive && { backgroundColor: colors.primary }]}
              onPress={() => handleTabSwitch(key)}
            >
              {key === 'club' && (
                <Crown size={13} color={isActive ? '#fff' : '#F59E0B'} style={{ marginRight: 4 }} />
              )}
              <Text style={[styles.pillText, { color: isActive ? '#fff' : secondaryColor }]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* ── FEED TAB ── */}
      {activeTab === 'feed' && (
        counterLoading ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : activeUserCount < 1000 ? (
          <PremiumCheckpointScrollView
            contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl, paddingVertical: 60, paddingBottom: 120 }}
            showsVerticalScrollIndicator={false}
          >
            {/* Lock icon */}
            <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: colors.primary + '15', alignItems: 'center', justifyContent: 'center', marginBottom: 28 }}>
              <Lock size={40} color={colors.primary} />
            </View>

            {/* Title */}
            <Text style={{ fontSize: 24, fontWeight: '800', color: isDark ? colors.textDark : colors.primaryText, textAlign: 'center', marginBottom: 14, letterSpacing: -0.3 }}>
              {t('localization.checkins.buildCommunity')}</Text>

            {/* Description */}
            <Text style={{ fontSize: 15, color: isDark ? colors.textSecondaryDark : colors.textSecondary, textAlign: 'center', lineHeight: 23, marginBottom: 36, maxWidth: 300 }}>
              {t('localization.checkins.unlockCommunity')}</Text>

            {/* Progress bar */}
            <View style={{ width: '100%', marginBottom: 10 }}>
              <View style={{ height: 12, borderRadius: 6, backgroundColor: isDark ? colors.borderDark : '#E5E7EB', overflow: 'hidden' }}>
                <View style={{
                  height: 12,
                  borderRadius: 6,
                  backgroundColor: colors.primary,
                  width: `${Math.min(Math.max((activeUserCount / 1000) * 100, 2), 100)}%`,
                }} />
              </View>
            </View>

            {/* Counter */}
            <Text style={{ fontSize: 17, fontWeight: '700', color: isDark ? colors.textDark : colors.primaryText, marginBottom: 40 }}>
              {activeUserCount.toLocaleString(getAppLocale())} {t('localization.checkins.activeMembersSuffix')}</Text>

            {/* CTA button */}
            <TouchableOpacity
              style={{
                backgroundColor: colors.primary,
                borderRadius: 50,
                paddingVertical: 16,
                paddingHorizontal: 32,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                shadowColor: colors.primary,
                shadowOffset: { width: 0, height: 4 },
                shadowOpacity: 0.3,
                shadowRadius: 8,
                elevation: 4,
              }}
              accessibilityRole="button"
              onPress={handleShareFriendInvite}
              activeOpacity={0.85}
            >
              <Text style={{ fontSize: 16 }}>🎉</Text>
              <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>{t('localization.checkins.inviteFriend')}</Text>
            </TouchableOpacity>
          </PremiumCheckpointScrollView>
        ) : (
          <FlatList
            data={feedPosts}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ padding: spacing.md, paddingBottom: 100 }}
            refreshControl={
              <RefreshControl refreshing={feedRefreshing} onRefresh={handleFeedRefresh} tintColor={colors.primary} />
            }
            ListEmptyComponent={
              feedLoading ? (
                <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
              ) : (
                <View style={styles.emptyState}>
                  <Text style={[styles.emptyStateText, { color: secondaryColor }]}>
                    {t('localization.checkins.noPosts')}</Text>
                </View>
              )
            }
            renderItem={({ item }) => (
              <PostCard
                post={item}
                isDark={isDark}
                currentUserId={currentUserId}
                onLike={handleLike}
                onSave={handleSave}
                onReport={handleReport}
                onBlock={handleBlock}
                onDelete={handleDelete}
                onOpenComments={handleOpenComments}
              />
            )}
            ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
          />
        )
      )}

      {/* ── FRIENDS TAB ── */}
      {activeTab === 'friends' && (
        <PremiumCheckpointScrollView
          contentContainerStyle={{ padding: spacing.md, paddingBottom: 100 }}
          refreshControl={
            <RefreshControl refreshing={friendsRefreshing} onRefresh={handleFriendsRefresh} tintColor={colors.primary} />
          }
        >
          {/* Invite Friends button */}
          <TouchableOpacity
            style={[styles.inviteBtn, { marginBottom: spacing.md }]}
            accessibilityRole="button"
            onPress={handleShareFriendInvite}
          >
            <Text style={styles.inviteBtnText}>{friendInviteTitle}</Text>
          </TouchableOpacity>

          {/* Search bar */}
          <View style={[styles.searchBar, { backgroundColor: cardBg, borderColor }]}>
            <Search size={18} color={secondaryColor} />
            <TextInput
              style={[styles.searchInput, { color: textColor }]}
              placeholder={t('localization.checkins.searchUsername')}
              placeholderTextColor={secondaryColor}
              value={searchQuery}
              onChangeText={handleSearchChange}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {searchLoading && <ActivityIndicator size="small" color={colors.primary} />}
          </View>

          {communityPrivacyEnabled && privacyErrors.search && <Text style={{ color: secondaryColor }}>{privacyCopy.unavailable}</Text>}
          {/* Search results */}
          {searchResults.length > 0 && (
            <View style={[styles.searchResultsCard, { backgroundColor: cardBg, borderColor }]}>
              {searchResults.map((user) => {
                const isFollowing = followingIds.has(user.id);
                const requestState = outboundRows[user.id];
                const requestLabel = !requestState ? privacyCopy.checking : requestState.state === 'pending' ? privacyCopy.pending
                  : requestState.state === 'accepted' ? privacyCopy.following : privacyCopy.request;
                return (
                  <View key={user.id} style={[styles.searchResultRow, { borderBottomColor: borderColor }]}>
                    <UserAvatar url={user.avatar_url} name={user.full_name} username={user.username} size={40} />
                    <View style={{ flex: 1, marginLeft: spacing.sm }}>
                      <Text style={[styles.searchResultName, { color: textColor }]}>{user.full_name || user.username}</Text>
                      <Text style={[styles.searchResultHandle, { color: secondaryColor }]}>@{user.username}</Text>
                    </View>
                    <TouchableOpacity
                      style={[styles.followBtn, isFollowing && { backgroundColor: 'transparent', borderColor: colors.primary }]}
                      onPress={() => handleFollow(user.id)}
                      disabled={communityPrivacyEnabled ? !requestState || !!outboundBusy[user.id] : undefined}
                    >
                      <Text style={[styles.followBtnText, isFollowing && { color: colors.primary }]}>
                        {communityPrivacyEnabled ? requestLabel : isFollowing ? t('localization.checkins.following') : t('localization.checkins.follow')}
                      </Text>
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
          )}

          {/* Weekly Consistency Leaderboard */}
          <View style={{ marginTop: spacing.lg }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm }}>
              <Text style={[styles.sectionTitle, { color: textColor }]}>{t('localization.checkins.weeklyConsistency')}</Text>
              <Text style={{ fontSize: 11, color: secondaryColor }}>{t('localization.checkins.monToday')}</Text>
            </View>

            {leaderboardLoading ? (
              <ActivityIndicator color={colors.primary} style={{ marginVertical: 16 }} />
            ) : leaderboard.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={[styles.emptyStateText, { color: secondaryColor }]}>{communityPrivacyEnabled && privacyErrors.weekly ? privacyCopy.unavailable : t('localization.checkins.followLeaderboard')}</Text>
              </View>
            ) : (
              <View style={{ backgroundColor: cardBg, borderRadius: 16, borderWidth: 1, borderColor, overflow: 'hidden' }}>
                {(showAllLeaderboard ? leaderboard : leaderboard.slice(0, 5)).map((entry, idx) => {
                  const visibleCount = showAllLeaderboard ? leaderboard.length : Math.min(5, leaderboard.length);
                  const isLast = idx === visibleCount - 1;
                  const initial = (entry.name || entry.username || '?').charAt(0).toUpperCase();
                  const rankColor = entry.rank <= 3 ? colors.primary : secondaryColor;
                  const nameWeight = entry.isMe ? '700' : '500';
                  const scoreColor = entry.rank === 1 ? colors.primary : textColor;
                  const rowBg = entry.isMe ? colors.primary + '18' : 'transparent';
                  return (
                    <TouchableOpacity
                      key={entry.userId}
                      onPress={() => {
                        if (entry.isMe) return;
                        console.log('[Community] Leaderboard entry tapped:', entry.username);
                        router.push({ pathname: '/social-profile-view', params: { userId: entry.userId } });
                      }}
                      activeOpacity={entry.isMe ? 1 : 0.7}
                      style={[
                        { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, backgroundColor: rowBg },
                        !isLast && { borderBottomWidth: 1, borderBottomColor: borderColor },
                      ]}
                    >
                      <Text style={{ width: 28, fontSize: 13, fontWeight: '700', color: rankColor }}>#{Number(entry.rank).toLocaleString(getAppLocale())}</Text>
                      {entry.avatarUrl ? (
                        <Image source={{ uri: entry.avatarUrl }} style={{ width: 36, height: 36, borderRadius: 18, marginRight: 10 }} resizeMode="cover" />
                      ) : (
                        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: entry.isMe ? colors.primary : '#6B7280', alignItems: 'center', justifyContent: 'center', marginRight: 10 }}>
                          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 14 }}>{initial}</Text>
                        </View>
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 14, fontWeight: nameWeight, color: textColor }} numberOfLines={1}>
                          {entry.isMe ? t('localization.checkins.you') : entry.name}
                        </Text>
                        {!entry.isMe && entry.username ? (
                          <Text style={{ fontSize: 11, color: secondaryColor }}>@{entry.username}</Text>
                        ) : null}
                      </View>
                      {entry.noActivity ? (
                        <Text style={{ fontSize: 12, color: secondaryColor, fontStyle: 'italic' }}>{t('localization.checkins.noActivity')}</Text>
                      ) : (
                        <Text style={{ fontSize: 15, fontWeight: '700', color: scoreColor }}>{Number(entry.score).toLocaleString(getAppLocale())}</Text>
                      )}
                    </TouchableOpacity>
                  );
                })}

                {leaderboard.length > 5 && (
                  <TouchableOpacity
                    onPress={() => {
                      console.log('[Community] Leaderboard show all toggled:', !showAllLeaderboard);
                      setShowAllLeaderboard(v => !v);
                    }}
                    style={{ paddingVertical: 12, alignItems: 'center', borderTopWidth: 1, borderTopColor: borderColor }}
                    activeOpacity={0.7}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '600', color: colors.primary }}>
                      {showAllLeaderboard ? t('localization.checkins.showLess') : t('localization.checkins.viewAllCount', { count: leaderboard.length.toLocaleString(getAppLocale()) })}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>

          {/* Following list */}
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, marginTop: spacing.lg }}>
            <Text style={[styles.sectionTitle, { color: textColor }]}>{t('localization.checkins.following')}</Text>
            <Text style={[styles.sectionSubtitle, { color: secondaryColor }]}>{communityPrivacyEnabled && followingCount === null ? privacyCopy.unavailable : <>{Number(followingCount).toLocaleString(getAppLocale())} {t('localization.checkins.peopleSuffix')}</>}</Text>
          </View>

          {following.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={[styles.emptyStateText, { color: secondaryColor }]}>
                {communityPrivacyEnabled && privacyErrors.friends ? privacyCopy.unavailable
                  : followingCount === null ? (socialSpanish?'Cargando amigos…':'Loading friends…')
                  : socialSpanish?'Busca a tu primer amigo por nombre de usuario.':'Find your first friend by username.'}
              </Text>
            </View>
          ) : (
            <View style={[styles.followingCard, { backgroundColor: cardBg, borderColor }]}>
              {following.map((user, idx) => (
                <TouchableOpacity
                  key={user.id}
                  style={[styles.followingRow, idx < following.length - 1 && { borderBottomWidth: 1, borderBottomColor: borderColor }]}
                  onPress={() => {
                    console.log('[Community] Following user tapped:', user.username);
                    router.push({ pathname: '/social-profile-view', params: { userId: user.id } });
                  }}
                >
                  <UserAvatar url={user.avatar_url} name={user.name} username={user.username} size={44} />
                  <View style={{ flex: 1, marginLeft: spacing.sm }}>
                    <Text style={[styles.followingName, { color: textColor }]}>{user.name || user.username}</Text>
                    <Text style={[styles.followingHandle, { color: secondaryColor }]}>@{user.username}</Text>
                    <Text style={[styles.followingActivity, { color: secondaryColor }]}>{t('localization.checkins.activeRecently')}</Text>
                  </View>
                  <ChevronRight size={18} color={secondaryColor} />
                </TouchableOpacity>
              ))}
            </View>
          )}

          <Text style={[styles.privacyNote, { color: secondaryColor }]}>
            {t('localization.checkins.privacyNote')}</Text>
        </PremiumCheckpointScrollView>
      )}

      {/* ── PREMIUM CLUB TAB ── */}
      {activeTab === 'club' && premiumLoading && (
        <View style={[styles.gateContainer, { backgroundColor: bgColor }]}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      )}

      {activeTab === 'club' && !premiumLoading && !isPremium && (
        <View style={[styles.gateContainer, { backgroundColor: bgColor }]}>
          <Lock size={48} color={colors.primary} />
          <Text style={[styles.gateTitle, { color: textColor }]}>{t('localization.checkins.brandPremiumClub')}</Text>
          <Text style={[styles.gateBadge, { color: secondaryColor }]}>{t('localization.checkins.privateIncluded')}</Text>
          <Text style={[styles.gateDesc, { color: secondaryColor }]}>
            {t('localization.checkins.clubSupport')}</Text>
          <PremiumCheckpointInline source="community_club">{premiumFlow => (<TouchableOpacity
            style={[styles.inviteBtn, { marginTop: spacing.lg, paddingHorizontal: spacing.xl }]}
            onPress={() => {
              console.log('[Community] Unlock Premium Club button pressed');
              router.push(premiumEntry('community_club', false, premiumFlow));
            }}
          >
            <Text style={styles.inviteBtnText}>{t('localization.checkins.unlockClub')}</Text>
          </TouchableOpacity>)}</PremiumCheckpointInline>
        </View>
      )}

      {activeTab === 'club' && isPremium && (
        <FlatList
          data={clubPosts}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: spacing.md, paddingBottom: 100 }}
          refreshControl={
            <RefreshControl refreshing={clubRefreshing} onRefresh={handleClubRefresh} tintColor={colors.primary} />
          }
          ListHeaderComponent={
            <View>
              <View style={[styles.clubHeader, { backgroundColor: cardBg, borderColor, borderWidth: 1, borderRadius: 16, padding: spacing.lg, marginBottom: spacing.md }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm }}>
                  <Lock size={18} color={colors.primary} />
                  <Text style={[styles.clubTitle, { color: textColor }]}>{t('localization.checkins.premiumClub')}</Text>
                </View>
                <Text style={{ fontSize: 14, color: secondaryColor, lineHeight: 20 }}>
                  {t('localization.checkins.clubWelcome')}</Text>
              </View>

              {isFounder && clubMemberCount !== null && (
                <TouchableOpacity
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    backgroundColor: isDark ? '#1A2A1A' : '#F0FDF4',
                    borderRadius: 12,
                    padding: 14,
                    marginBottom: spacing.md,
                    borderWidth: 1,
                    borderColor: isDark ? '#2A4A2A' : '#BBF7D0',
                  }}
                  onPress={() => {
                    console.log('[Community] Member list button pressed, count:', clubMemberCount);
                    setShowMemberList(true);
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Users size={18} color="#16A34A" />
                    <Text style={{ fontSize: 15, fontWeight: '700', color: isDark ? '#4ADE80' : '#16A34A' }}>
                      {Number(clubMemberCount).toLocaleString(getAppLocale())}
                    </Text>
                    <Text style={{ fontSize: 15, fontWeight: '700', color: isDark ? '#4ADE80' : '#16A34A' }}>
                      {t('localization.checkins.premiumMembers')}</Text>
                  </View>
                  <ChevronRight size={16} color="#16A34A" />
                </TouchableOpacity>
              )}


            </View>
          }
          ListEmptyComponent={
            clubLoading ? (
              <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
            ) : (
              <View style={styles.emptyState}>
                <Text style={[styles.emptyStateText, { color: secondaryColor }]}>{t('localization.checkins.noClubPosts')}</Text>
              </View>
            )
          }
          renderItem={({ item }) => (
            <PostCard
              post={item}
              isDark={isDark}
              currentUserId={currentUserId}
              onLike={handleLike}
              onSave={handleSave}
              onReport={handleReport}
              onBlock={handleBlock}
              onDelete={handleDelete}
              onOpenComments={handleOpenComments}
              showSaveMeal
              showTopReply
            />
          )}
          ItemSeparatorComponent={() => <View style={{ height: spacing.sm }} />}
        />
      )}

      {/* Composer sheet */}
      <ComposerSheet
        visible={showCreatePost}
        onClose={() => setShowCreatePost(false)}
        onPosted={handlePosted}
        section={activeTab === 'club' ? 'club' : 'feed'}
        isDark={isDark}
        currentUserId={currentUserId}
        currentUserName={currentUserName}
        currentUserFirstName={currentUserFirstName}
        currentUserAvatar={currentUserAvatar}
      />

      {/* Report modal */}
      <ReportModal
        visible={reportPostId !== null}
        postId={reportPostId}
        onClose={() => setReportPostId(null)}
        isDark={isDark}
        currentUserId={currentUserId}
      />

      <Modal
        transparent
        visible={showFriendInviteText}
        animationType="fade"
        onRequestClose={() => setShowFriendInviteText(false)}
      >
        <View style={styles.friendInviteOverlay}>
          <View accessibilityViewIsModal style={[styles.friendInviteDialog, { backgroundColor: cardBg }]}>
            <Text accessibilityRole="header" style={[styles.sheetTitle, { color: textColor }]}>{friendInviteTitle}</Text>
            <Text style={{ color: secondaryColor }}>
              {socialSpanish ? 'Copia este mensaje y envíaselo a tu amigo.' : 'Copy this message and send it to your friend.'}
            </Text>
            <Text selectable style={{ color: textColor }}>{friendInviteMessage}</Text>
            <TouchableOpacity accessibilityRole="button" style={styles.inviteBtn} onPress={() => setShowFriendInviteText(false)}>
              <Text style={styles.inviteBtnText}>{socialSpanish ? 'Cerrar' : 'Close'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Auto-share settings modal */}
      <AutoShareSettingsModal
        visible={showAutoShareSettings}
        onClose={() => setShowAutoShareSettings(false)}
        isDark={isDark}
        currentUserId={currentUserId}
      />

      {/* Comments modal */}
      <CommentsModal
        visible={commentsPost !== null}
        post={commentsPost}
        currentUserId={currentUserId}
        currentUserAvatar={currentUserAvatar}
        currentUserName={currentUserName}
        isDark={isDark}
        onClose={() => {
          console.log('[Community] CommentsModal closed');
          setCommentsPost(null);
        }}
        onCommentAdded={handleCommentAdded}
        communityClubAllowed={isPremium}
        communityUnavailableLabel={privacyCopy.unavailable}
      />

      {/* Premium member list modal (founder only) */}
      <Modal
        visible={showMemberList}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowMemberList(false)}
      >
        <View style={{ flex: 1, backgroundColor: isDark ? colors.backgroundDark : colors.primaryBackground }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1, borderBottomColor: isDark ? colors.borderDark : colors.border }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: isDark ? colors.textDark : colors.primaryText }}>
              {t('localization.checkins.premiumMembers')}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={{ fontSize: 18, fontWeight: '700', color: isDark ? colors.textDark : colors.primaryText }}>
                ({Number(clubMemberCount ?? 0).toLocaleString(getAppLocale())})
              </Text>
              <TouchableOpacity accessibilityLabel={t('localization.checkins.close')}
                onPress={() => {
                  console.log('[Community] Member list modal closed');
                  setShowMemberList(false);
                }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <X size={22} color={isDark ? colors.textSecondaryDark : colors.textSecondary} />
              </TouchableOpacity>
            </View>
          </View>
          {memberListLoading ? (
            <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
          ) : (
            <FlatList
              data={clubMembers}
              keyExtractor={(item) => item.id}
              contentContainerStyle={{ padding: 16 }}
              renderItem={({ item }) => (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
                  <UserAvatar url={item.avatar_url} name={item.full_name} username={item.username} size={40} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 15, fontWeight: '600', color: isDark ? colors.textDark : colors.primaryText }}>
                      {item.full_name || item.username}
                    </Text>
                    <Text style={{ fontSize: 13, color: isDark ? colors.textSecondaryDark : colors.textSecondary }}>
                      @{item.username}
                    </Text>
                  </View>
                  <Crown size={16} color="#F59E0B" />
                </View>
              )}
              ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: isDark ? colors.borderDark : colors.border }} />}
            />
          )}
        </View>
      </Modal>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingTop: 56,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '700',
  },
  pillContainer: {
    flexDirection: 'row',
    marginHorizontal: spacing.md,
    marginVertical: spacing.sm,
    borderRadius: borderRadius.full,
    borderWidth: 1,
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  pill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    paddingHorizontal: spacing.sm,
    borderRadius: borderRadius.full,
  },
  pillText: {
    fontSize: 13,
    fontWeight: '600',
  },
  friendInviteOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    padding: spacing.lg,
  },
  friendInviteDialog: {
    width: '100%',
    maxWidth: 460,
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  inviteBtn: {
    backgroundColor: colors.primary,
    borderRadius: borderRadius.md,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inviteBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  composeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    padding: spacing.sm,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  composePlaceholder: {
    flex: 1,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: spacing.sm,
  },
  composePlaceholderText: {
    fontSize: 14,
  },
  postCard: {
    borderRadius: borderRadius.lg,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
    overflow: 'hidden',
    marginBottom: 8,
  },
  postHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: spacing.md,
    paddingBottom: spacing.sm,
  },
  postAuthorName: {
    fontSize: 15,
    fontWeight: '700',
  },
  founderBadge: {
    borderRadius: borderRadius.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  founderBadgeText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '600',
  },
  pinnedLabel: {
    fontSize: 12,
    fontWeight: '500',
    marginTop: 2,
  },
  postMeta: {
    fontSize: 13,
  },
  postContent: {
    fontSize: 15,
    lineHeight: 22,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  foodChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    borderRadius: borderRadius.full,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignSelf: 'flex-start',
    gap: 4,
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  foodChipText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
  },
  postImage: {
    width: '100%',
    height: 180,
    marginBottom: spacing.sm,
  },
  saveMealBtn: {
    borderWidth: 1,
    borderRadius: borderRadius.full,
    paddingVertical: 6,
    paddingHorizontal: spacing.md,
    alignSelf: 'flex-start',
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  saveMealBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  topReplyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  topReplyAuthor: {
    fontSize: 12,
    fontWeight: '600',
  },
  topReplyContent: {
    fontSize: 12,
  },
  postFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    gap: spacing.lg,
  },
  postAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  postActionText: {
    fontSize: 14,
  },
  menuOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'flex-end',
  },
  menuSheet: {
    borderTopLeftRadius: borderRadius.lg,
    borderTopRightRadius: borderRadius.lg,
    padding: spacing.md,
    paddingBottom: 32,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  menuItemText: {
    fontSize: 16,
  },
  reportSheet: {
    borderTopLeftRadius: borderRadius.lg,
    borderTopRightRadius: borderRadius.lg,
    padding: spacing.md,
    paddingBottom: 32,
  },
  reportTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginBottom: spacing.md,
  },
  reportOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    marginBottom: spacing.sm,
  },
  reportOptionText: {
    fontSize: 15,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.md,
    borderBottomWidth: 1,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  postBtn: {
    backgroundColor: colors.primary,
    borderRadius: borderRadius.full,
    paddingVertical: 7,
    paddingHorizontal: spacing.md,
  },
  postBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  // Composer
  composerToolbar: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  composerTypeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 8,
    borderRadius: borderRadius.md,
  },
  composerTypeBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  composeInput: {
    fontSize: 16,
    minHeight: 80,
    textAlignVertical: 'top',
    borderWidth: 1,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
  },
  fieldInput: {
    fontSize: 14,
    borderWidth: 1,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
  },
  mealPhotoPicker: {
    borderWidth: 2,
    borderStyle: 'dashed',
    borderRadius: borderRadius.md,
    overflow: 'hidden',
  },
  recipePickerCard: {
    borderWidth: 1.5,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    overflow: 'hidden',
  },
  browseRecipesBtn: {
    paddingVertical: 10,
    paddingHorizontal: spacing.lg,
    borderRadius: borderRadius.full,
    alignSelf: 'center',
  },
  mealActionBtn: {
    borderWidth: 1,
    borderRadius: borderRadius.full,
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  progressStatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: borderRadius.md,
    padding: spacing.md,
  },
  checkCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeImageBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: 12,
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imagePickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    marginTop: spacing.md,
    alignSelf: 'flex-start',
  },
  imagePickerText: {
    fontSize: 14,
    fontWeight: '600',
  },
  // Settings
  settingsCard: {
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  settingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  settingsLabel: {
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 2,
  },
  settingsDesc: {
    fontSize: 13,
    lineHeight: 18,
  },
  audienceOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    marginBottom: spacing.sm,
  },
  // Search
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
  },
  searchResultsCard: {
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    marginBottom: spacing.sm,
    overflow: 'hidden',
  },
  searchResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchResultName: {
    fontSize: 15,
    fontWeight: '600',
  },
  searchResultHandle: {
    fontSize: 13,
  },
  followBtn: {
    backgroundColor: colors.primary,
    borderRadius: borderRadius.full,
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  followBtnText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 2,
  },
  sectionSubtitle: {
    fontSize: 14,
  },
  followingCard: {
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    overflow: 'hidden',
    marginTop: spacing.sm,
  },
  followingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
  },
  followingName: {
    fontSize: 15,
    fontWeight: '600',
  },
  followingHandle: {
    fontSize: 13,
  },
  followingActivity: {
    fontSize: 12,
    marginTop: 1,
  },
  privacyNote: {
    fontSize: 12,
    textAlign: 'center',
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: spacing.xl,
  },
  emptyStateText: {
    fontSize: 14,
    textAlign: 'center',
  },
  gateContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  gateTitle: {
    fontSize: 22,
    fontWeight: '700',
    marginTop: spacing.md,
    textAlign: 'center',
  },
  gateBadge: {
    fontSize: 14,
    marginTop: 4,
    textAlign: 'center',
  },
  gateDesc: {
    fontSize: 15,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  clubHeader: {
    marginBottom: spacing.md,
  },
  clubTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
});
