import { getAppLocale } from '@/lib/localization';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  Modal,
  Pressable,
  Platform,
} from 'react-native';
import { colors, spacing, borderRadius, typography } from '@/styles/commonStyles';
import { toLocalDateString } from '@/utils/dateUtils';
import { supabase } from '@/lib/supabase/client';
import { IconSymbol } from '@/components/IconSymbol';
import CalendarDateRangePicker from '@/components/CalendarDateRangePicker';
import {
  getLabel,
  getLabelColor,
  type ScoreLabel,
} from '@/utils/consistencyMath';
import { useTranslation } from 'react-i18next';
import {useFocusEffect} from 'expo-router';
import {asCalendarDate,consistencyHistory,type DiaryMeal} from '@/utils/dashboardNutrition';
import {subscribeGoalChanged} from '@/utils/goalChangeEvents';
import i18n from '@/lib/i18n';

interface ConsistencyScoreProps {
  userId: string;
  isDark: boolean;
  initialExpanded?: boolean;
}

interface ScoreBreakdown {
  score: number | null;
  label: ScoreLabel;
  totalDays: number;
  trackedDays: number;
  avgCalorieAccuracy: number;
  avgProteinAccuracy: number;
  scoredDays: number;
  trackedWithTargets: number;
  calorieOnTargetDays: number;
  proteinOnTargetDays: number;
  trackedToday: boolean;
}

function buildInsight(
  label: ScoreLabel,
  trackedDays: number,
  totalDays: number,
  avgCalPct: number,
  avgProtPct: number,
): string {
  if (trackedDays === 0) return i18n.t('consistency.insightStart');
  if (label === 'Locked In') return i18n.t('consistency.insightLockedIn');
  if (label === 'On Track') {
    if (avgCalPct < 70) return i18n.t('consistency.insightMoreCalories');
    if (avgProtPct < 70) return i18n.t('consistency.insightMoreProtein');
    return i18n.t('consistency.insightTracked', { tracked: trackedDays, total: totalDays });
  }
  if (trackedDays < totalDays / 2) return i18n.t('consistency.insightMissingDays');
  if (avgCalPct < 50) return i18n.t('consistency.insightLowCalories');
  return i18n.t('consistency.insightStayConsistent');
}

// ─── Stat tooltip modal ───────────────────────────────────────────────────────

interface StatTooltipModalProps {
  visible: boolean;
  title: string;
  explanation: string;
  isDark: boolean;
  onClose: () => void;
}

function StatTooltipModal({ visible, title, explanation, isDark, onClose }: StatTooltipModalProps) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <Pressable
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.45)',
          justifyContent: 'center',
          alignItems: 'center',
          padding: 32,
        }}
        onPress={onClose}
      >
        <Pressable
          style={{
            backgroundColor: isDark ? '#1C1C1E' : '#FFFFFF',
            borderRadius: 20,
            padding: 24,
            width: '100%',
            maxWidth: 340,
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 8 },
            shadowOpacity: 0.25,
            shadowRadius: 20,
            elevation: 10,
          }}
          onPress={() => {}}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
            <Text
              style={{
                fontSize: 11,
                fontWeight: '700',
                color: isDark ? '#888' : '#999',
                letterSpacing: 1,
                textTransform: 'uppercase',
              }}
            >
              {title}
            </Text>
            <TouchableOpacity
              onPress={onClose}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={{
                width: 26,
                height: 26,
                borderRadius: 13,
                backgroundColor: isDark ? '#2C2C2E' : '#F2F2F7',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontSize: 14, color: isDark ? '#AAA' : '#666', lineHeight: 16 }}>✕</Text>
            </TouchableOpacity>
          </View>
          <Text
            style={{
              fontSize: 15,
              color: isDark ? '#E5E5EA' : '#1C1C1E',
              lineHeight: 22,
              fontWeight: '400',
            }}
          >
            {explanation}
          </Text>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function ConsistencyScore({ userId, isDark, initialExpanded = false }: ConsistencyScoreProps) {
  const { t } = useTranslation();

  const [loading, setLoading] = useState(true);
  const [scoreData, setScoreData] = useState<ScoreBreakdown | null>(null);
  const [showDetails, setShowDetails] = useState(initialExpanded);
  const [showCalendarPicker, setShowCalendarPicker] = useState(false);
  const [tooltipKey, setTooltipKey] = useState<string | null>(null);

  const [journeyStartDate, setJourneyStartDate] = useState<string | null>(null);
  const [rangeStartDate, setRangeStartDate] = useState<string | null>(null);
  const [rangeEndDate, setRangeEndDate] = useState<string | null>(null);

  const [scope,setScope]=useState<{owner:string;timezone:string;today:string}|null>(null);
  const [failure,setFailure]=useState<'journey'|'source'|null>(null);
  const profileRevision=useRef(0);
  const lastDefault=useRef<{start:string;today:string}|null>(null);

  useFocusEffect(useCallback(()=>{
    let current=true;
    const load=async()=>{
      const revision=++profileRevision.current;
      const latest=()=>current&&revision===profileRevision.current;
      if(!userId){setLoading(false);return;}
      setLoading(true);setScoreData(null);setScope(null);setFailure(null);
      try{
        const {data:profile,error}=await supabase.from('users')
          .select('journey_start_date,timezone').eq('id',userId).maybeSingle();
        if(!latest())return;
        if(error)throw error;
        const zone=profile?.timezone;
        if(!zone)throw Error('timezone_unverified');
        const parts=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
        const at=(type:string)=>parts.find(p=>p.type===type)?.value;
        const today=[at('year'),at('month'),at('day')].join('-');
        const start=asCalendarDate(profile?.journey_start_date);
        if(!start||start>today){setFailure('journey');setLoading(false);return;}
        const previous=lastDefault.current;
        if(previous?.start!==start){setRangeStartDate(start);setRangeEndDate(today);}
        else if(previous?.today!==today)setRangeEndDate(end=>end===previous?.today?today:end);
        lastDefault.current={start,today};
        setJourneyStartDate(start);
        setScope({owner:userId,timezone:zone,today});
      }catch{if(latest()){setLoading(false);setFailure('source');}}
    };
    void load();
    const stop=subscribeGoalChanged(owner=>{if(!owner||owner===userId)void load();});
    return()=>{current=false;stop();};
  },[userId]));

  useEffect(()=>{
    let current=true;
    if(!scope||scope.owner!==userId||!rangeStartDate||!rangeEndDate)return;
    const end=rangeEndDate>scope.today?scope.today:rangeEndDate;
    if(rangeStartDate>end){setLoading(false);setFailure('source');return;}
    const queryPages=async <T,>(page:(first:number,last:number)=>PromiseLike<{data:T[]|null;error:unknown}>)=>{
      const rows:T[]=[];
      for(let first=0;first<50_000;first+=500){
        const {data,error}=await page(first,first+499);
        if(!current)throw Error('stale_nutrition_scope');
        if(error||!data)throw error??Error('nutrition_unavailable');
        rows.push(...data);
        if(data.length<500)return rows;
      }
      throw Error('nutrition_limit');
    };
    setLoading(true);setScoreData(null);setFailure(null);
    (async()=>{
      try{
        const now=new Date().toISOString();
        const [meals,goals,adjustments]=await Promise.all([
          queryPages<DiaryMeal>((a,b)=>supabase.from('meals')
            .select('date,meal_items(calories,protein,is_scheduled)')
            .eq('user_id',userId).gte('date',rangeStartDate).lte('date',end).order('id').range(a,b)),
          queryPages((a,b)=>supabase.from('goals')
            .select('id,daily_calories,protein_g,base_daily_calories,created_at,is_active,last_adaptive_update')
            .eq('user_id',userId).lte('created_at',now).order('id').range(a,b)),
          queryPages((a,b)=>supabase.from('tdee_estimates')
            .select('id,week_start,created_at,prescribed_calories,adjustment_amount,adjustment_applied,skip_reason')
            .eq('user_id',userId).eq('adjustment_applied',true).lte('created_at',now).order('id').range(a,b)),
        ]);
        const timestamp=(value:string|null)=>{
          if(!value||!Number.isFinite(Date.parse(value)))throw Error('nutrition_history_timestamp_unverified');
          return value;
        };
        const value=consistencyHistory({meals,
          goals:goals.map(goal=>({...goal,created_at:timestamp(goal.created_at),is_active:goal.is_active===true})),
          adjustments:adjustments.map(adjustment=>({...adjustment,created_at:timestamp(adjustment.created_at),adjustment_applied:adjustment.adjustment_applied===true})),
          start:rangeStartDate,end,today:scope.today,timezone:scope.timezone});
        if(current){setScoreData({...value,label:getLabel(value.score??0)});setLoading(false);}
      }catch{if(current){setFailure('source');setLoading(false);}}
    })();
    return()=>{current=false;};
  },[userId,scope,rangeStartDate,rangeEndDate]);

  const handleDateRangeSelect = (startDate: Date, endDate: Date) => {
    const startStr = toLocalDateString(startDate);
    const endStr = toLocalDateString(endDate);
    console.log('[ConsistencyScore] Date range changed:', startStr, '→', endStr);
    setRangeStartDate(startStr);
    setRangeEndDate(endStr);
  };

  const handleResetToJourneyStart = () => {
    if (journeyStartDate) {
      const today = scope?.today ?? toLocalDateString();
      console.log('[ConsistencyScore] Reset to journey start:', journeyStartDate, '→', today);
      setRangeStartDate(journeyStartDate);
      setRangeEndDate(today);
    }
  };

  const handleToggleDetails = () => {
    const next = !showDetails;
    console.log('[ConsistencyScore] Toggle details:', next ? 'open' : 'closed');
    setShowDetails(next);
  };

  const handleOpenCalendar = () => {
    console.log('[ConsistencyScore] Open calendar picker');
    setShowCalendarPicker(true);
  };

  const getDateRangeText = () => {
    if (!rangeStartDate || !rangeEndDate) return t('consistency.loading');
    const isDefault =
      rangeStartDate === journeyStartDate &&
      rangeEndDate === toLocalDateString();
    const start = new Date(rangeStartDate + 'T00:00:00').toLocaleDateString(getAppLocale(), {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    if (isDefault) return `${start} - ${t('consistency.today')}`;
    const end = new Date(rangeEndDate + 'T00:00:00').toLocaleDateString(getAppLocale(), {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    return `${start} - ${end}`;
  };

  const isCustomRange = () => {
    if (!rangeStartDate || !rangeEndDate || !journeyStartDate) return false;
    const today = scope?.today ?? toLocalDateString();
    return rangeStartDate !== journeyStartDate || rangeEndDate !== today;
  };

  // ─── Render ────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <View
        style={[
          styles.card,
          { backgroundColor: isDark ? colors.cardDark : '#FFFFFF', borderColor: isDark ? colors.cardBorderDark : colors.cardBorder },
        ]}
      >
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      </View>
    );
  }

  const es=i18n.language.startsWith('es');
  if (!scoreData) return <View style={[styles.card,{backgroundColor:isDark?colors.cardDark:'#FFFFFF'}]}>
    <Text style={[styles.cardTitle,{color:isDark?colors.textDark:colors.text}]}>{t('consistency.title')}</Text>
    <Text style={[styles.subtitle,{color:isDark?colors.textSecondaryDark:colors.textSecondary}]}>
      {failure==='journey' ? (es?'Falta confirmar la fecha de inicio de tu journey.':'Your journey start date is not verified.') : (es?'No se pudieron verificar el diario y las metas.':'Your diary and targets could not be verified.')}
    </Text>
  </View>;

  const labelColor = scoreData.score===null ? colors.textSecondary : getLabelColor(scoreData.label);
  const dateRangeText = getDateRangeText();
  const customRange = isCustomRange();
  const todayStatusText = scoreData.trackedToday ? t('consistency.logged') : t('consistency.noTrackingYet');
  const todayStatusColor = scoreData.trackedToday
    ? colors.success
    : (isDark ? colors.textSecondaryDark : colors.textSecondary);

  const handleInfoPress = (key: string) => {
    console.log('[ConsistencyScore] Info button tapped:', key);
    setTooltipKey(key);
  };

  const handleTooltipClose = () => {
    console.log('[ConsistencyScore] Tooltip dismissed:', tooltipKey);
    setTooltipKey(null);
  };

  const tooltips: Record<string, { title: string; explanation: string }> = {
    score: {
      title: t('consistency.tooltipScoreTitle'),
      explanation: t('consistency.tooltipScoreExplanation') + (es?' Los días sin registro valen cero. Los días registrados sin metas históricas verificadas no se puntúan.':' Days without food logs score zero. Logged days without verified historical targets are not scored.'),
    },
    today: {
      title: t('consistency.tooltipTodayTitle'),
      explanation: t('consistency.tooltipTodayExplanation'),
    },
    consistency: {
      title: t('consistency.tooltipConsistencyTitle'),
      explanation: t('consistency.tooltipConsistencyExplanation'),
    },
    calories: {
      title: t('consistency.tooltipCaloriesTitle'),
      explanation: t('consistency.tooltipCaloriesExplanation'),
    },
    protein: {
      title: t('consistency.tooltipProteinTitle'),
      explanation: t('consistency.tooltipProteinExplanation'),
    },
  };

  const activeTooltip = tooltipKey ? tooltips[tooltipKey] : null;

  return (
    <React.Fragment>
      {activeTooltip && (
        <StatTooltipModal
          visible={!!tooltipKey}
          title={activeTooltip.title}
          explanation={activeTooltip.explanation}
          isDark={isDark}
          onClose={handleTooltipClose}
        />
      )}

      <View
        style={[
          styles.card,
          { backgroundColor: isDark ? colors.cardDark : '#FFFFFF', borderColor: isDark ? colors.cardBorderDark : colors.cardBorder },
        ]}
      >
        {/* Main Score Row */}
        <TouchableOpacity
          activeOpacity={initialExpanded ? 1 : 0.7}
          onPress={initialExpanded ? undefined : handleToggleDetails}
          style={styles.mainScoreContainer}
        >
          <View style={[styles.scoreCircle, { borderColor: labelColor + '40' }]}>
            <Text style={[styles.scoreValue, { color: labelColor }]}>
              {scoreData.score ?? "—"}
            </Text>
            <Text style={[styles.scoreLabelText, { color: labelColor }]}>
              {scoreData.score===null ? (es?'Sin datos':'No data') : t(scoreData.label === 'Locked In' ? 'localization.shared.lockedIn' : scoreData.label === 'On Track' ? 'localization.shared.onTrack' : 'localization.shared.slipping')}
            </Text>
          </View>
          <View style={styles.titleContainer}>
            <View style={styles.titleRow}>
              <Text style={[styles.cardTitle, { color: isDark ? colors.textDark : colors.text }]}>
                {t('consistency.title')}
              </Text>
              <TouchableOpacity
                onPress={(e) => { e.stopPropagation(); handleInfoPress('score'); }}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={{ fontSize: 14, color: isDark ? '#555' : '#C0C0C0' }}>ⓘ</Text>
              </TouchableOpacity>
            </View>
            <Text style={[styles.subtitle, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
              {scoreData.scoredDays<scoreData.totalDays
                ? (es?`${scoreData.scoredDays}/${scoreData.totalDays} días puntuados; faltan metas históricas verificadas.`:`${scoreData.scoredDays}/${scoreData.totalDays} days scored; some historical targets could not be verified.`)
                : buildInsight(scoreData.label, scoreData.trackedDays, scoreData.totalDays, scoreData.avgCalorieAccuracy, scoreData.avgProteinAccuracy)}
            </Text>
          </View>
          {!initialExpanded && (
            <IconSymbol
              ios_icon_name={showDetails ? 'chevron.up' : 'chevron.down'}
              android_material_icon_name={showDetails ? 'expand-less' : 'expand-more'}
              size={24}
              color={isDark ? colors.textSecondaryDark : colors.textSecondary}
            />
          )}
        </TouchableOpacity>

        {/* Breakdown */}
        {showDetails && (
          <View style={styles.breakdownContainer}>

            {/* Stats grid */}
            <View style={styles.statsGrid}>
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => handleInfoPress('today')}
                style={[styles.statCell, { backgroundColor: isDark ? '#1E2035' : '#F7F8FC' }]}
              >
                <View style={styles.statCellHeader}>
                  <Text style={[styles.statValue, { color: todayStatusColor, fontSize: 13 }]}>
                    {todayStatusText}
                  </Text>
                  <Text style={{ fontSize: 12, color: isDark ? '#555' : '#C0C0C0' }}>ⓘ</Text>
                </View>
                <Text style={[styles.statLabel, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                  {t('consistency.today')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => handleInfoPress('consistency')}
                style={[styles.statCell, { backgroundColor: isDark ? '#1E2035' : '#F7F8FC' }]}
              >
                <View style={styles.statCellHeader}>
                  <Text style={[styles.statValue, { color: isDark ? colors.textDark : colors.text }]}>
                    {`${scoreData.trackedDays} / ${scoreData.totalDays} ${t('consistency.days')}`}
                  </Text>
                  <Text style={{ fontSize: 12, color: isDark ? '#555' : '#C0C0C0' }}>ⓘ</Text>
                </View>
                <Text style={[styles.statLabel, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                  {t('consistency.consistency')}
                </Text>
                <Text style={[styles.statLabel, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                  {t('consistency.daysCompleted')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => handleInfoPress('calories')}
                style={[styles.statCell, { backgroundColor: isDark ? '#1E2035' : '#F7F8FC' }]}
              >
                <View style={styles.statCellHeader}>
                  <Text style={[styles.statValue, { color: colors.calories }]}>
                    {`${scoreData.calorieOnTargetDays} / ${scoreData.trackedWithTargets} ${t('consistency.days')}`}
                  </Text>
                  <Text style={{ fontSize: 12, color: isDark ? '#555' : '#C0C0C0' }}>ⓘ</Text>
                </View>
                <Text style={[styles.statLabel, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                  {t('consistency.calories')}
                </Text>
                <Text style={[styles.statLabel, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                  {t('consistency.onTarget')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => handleInfoPress('protein')}
                style={[styles.statCell, { backgroundColor: isDark ? '#1E2035' : '#F7F8FC' }]}
              >
                <View style={styles.statCellHeader}>
                  <Text style={[styles.statValue, { color: colors.protein }]}>
                    {`${scoreData.proteinOnTargetDays} / ${scoreData.trackedWithTargets} ${t('consistency.days')}`}
                  </Text>
                  <Text style={{ fontSize: 12, color: isDark ? '#555' : '#C0C0C0' }}>ⓘ</Text>
                </View>
                <Text style={[styles.statLabel, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                  {t('consistency.protein')}
                </Text>
                <Text style={[styles.statLabel, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                  {t('consistency.onTarget')}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Date Range Control */}
            <View style={[styles.dateRangeSection, { borderTopColor: isDark ? '#3A3C52' : '#E5E7EB' }]}>
              <View style={styles.dateRangeHeader}>
                <Text style={[styles.dateRangeLabel, { color: isDark ? colors.textDark : colors.text }]}>
                  {t('consistency.dateRange')}
                </Text>
                <TouchableOpacity
                  style={[
                    styles.changeDateButton,
                    { backgroundColor: isDark ? colors.backgroundDark : colors.background, borderColor: isDark ? colors.borderDark : colors.border },
                  ]}
                  onPress={handleOpenCalendar}
                >
                  <IconSymbol
                    ios_icon_name="calendar"
                    android_material_icon_name="calendar-today"
                    size={14}
                    color={colors.primary}
                  />
                  <Text style={[styles.changeDateButtonText, { color: colors.primary }]}>
                    {t('consistency.change')}
                  </Text>
                </TouchableOpacity>
              </View>
              <Text style={[styles.dateRangeText, { color: isDark ? colors.textSecondaryDark : colors.textSecondary }]}>
                {dateRangeText}
              </Text>
              {customRange && (
                <TouchableOpacity style={styles.resetButton} onPress={handleResetToJourneyStart}>
                  <Text style={[styles.resetButtonText, { color: colors.primary }]}>
                    {t('consistency.resetToJourneyStart')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}
      </View>

      {journeyStartDate && rangeStartDate && rangeEndDate && (
        <CalendarDateRangePicker
          visible={showCalendarPicker}
          onClose={() => setShowCalendarPicker(false)}
          onSelectRange={handleDateRangeSelect}
          initialStartDate={new Date(rangeStartDate + 'T00:00:00')}
          initialEndDate={new Date(rangeEndDate + 'T00:00:00')}
          maxDate={new Date()}
          minDate={new Date(journeyStartDate + 'T00:00:00')}
          title={t('consistency.selectDateRange')}
        />
      )}
    </React.Fragment>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: borderRadius.lg,
    padding: spacing.md,
    marginBottom: 12,
    borderWidth: 1,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.06,
        shadowRadius: 8,
      },
      android: { elevation: 2 },
    }),
  },
  loadingContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.md,
  },
  mainScoreContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  scoreCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    backgroundColor: 'transparent',
  },
  scoreValue: {
    fontSize: 28,
    fontWeight: '700',
    lineHeight: 32,
  },
  scoreLabelText: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.3,
    marginTop: 1,
    textTransform: 'uppercase',
  },
  titleContainer: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginBottom: spacing.xs,
  },
  statCellHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    marginBottom: 2,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 24,
    marginBottom: spacing.xs,
  },
  subtitle: {
    ...typography.caption,
    fontSize: 12,
    lineHeight: 16,
  },
  breakdownContainer: {
    gap: spacing.md,
    marginTop: spacing.lg,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  statCell: {
    flex: 1,
    minWidth: '44%',
    borderRadius: borderRadius.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
  },
  statValue: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  statLabel: {
    fontSize: 10,
    fontWeight: '500',
    marginTop: 2,
    textAlign: 'center',
  },
  scoreBarSection: {
    gap: spacing.xs,
  },
  scoreBarHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  scoreBarLabel: {
    ...typography.caption,
    fontSize: 12,
    fontWeight: '600',
  },
  scoreBarValue: {
    fontSize: 16,
    fontWeight: '700',
  },
  scoreBarMax: {
    fontSize: 12,
    fontWeight: '400',
  },
  progressBar: {
    height: 8,
    borderRadius: 8,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    borderRadius: 8,
  },
  dateRangeSection: {
    marginTop: spacing.xs,
    paddingTop: spacing.md,
    borderTopWidth: 1,
  },
  dateRangeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  dateRangeLabel: {
    ...typography.bodyBold,
    fontSize: 13,
  },
  changeDateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: borderRadius.sm,
    borderWidth: 1,
  },
  changeDateButtonText: {
    fontSize: 12,
    fontWeight: '600',
  },
  dateRangeText: {
    ...typography.caption,
    fontSize: 12,
    marginBottom: spacing.xs,
  },
  resetButton: {
    alignSelf: 'flex-start',
    marginTop: spacing.xs,
  },
  resetButtonText: {
    fontSize: 12,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
});
