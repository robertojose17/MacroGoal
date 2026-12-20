
import { supabase } from '@/lib/supabase/client';
import { getAppLocale } from '@/lib/localization';

export interface TemplatePlan {
  id: string;
  name: string;
  description: string | null;
  emoji: string;
  goal_type: 'cut' | 'bulk' | 'maintain' | string;
  diet_type: string;
  is_published: boolean;
  created_at: string;
}

export interface ProteinOption {
  id: string;
  protein_name: string;
  emoji: string;
}

export type ProteinOptionsByMeal = Record<string, ProteinOption[]>;
export type SelectedProteins = Record<string, string[]>;

export interface TemplateMealItem {
  id: string;
  food_name: string;
  grams: number | null;
  image_url?: string;
  image_illustrative?: boolean;
  multiplier?: number;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fats_g: number;
  fiber_g?: number | null;
  protein_role: string | null;
  food_item_id?: string | null;
}

// Legacy alias kept for createMealPlanFromTemplate compatibility
export type TemplateItem = TemplateMealItem;

export interface TemplatePlanDetail {
  reviewed_template_contract?: 1;
  preview_id?: string;
  ready_to_save?: boolean;
  selected_protein_option_ids?: SelectedProteins;
  id: string;
  name: string;
  description: string;
  emoji: string;
  goal_type: string;
  selected_protein: string;
  protein_options: { id: string; protein_name: string; emoji: string }[];
  protein_options_by_meal?: ProteinOptionsByMeal;
  selected_proteins?: SelectedProteins;
  user_calories_goal: number;
  user_protein_goal: number;
  user_carbs_goal: number;
  user_fats_goal: number;
  day: {
    id: string;
    day_number: number;
    meals: {
      breakfast: TemplateMealItem[];
      lunch: TemplateMealItem[];
      dinner: TemplateMealItem[];
      snack: TemplateMealItem[];
    };
  };
}

export async function listTemplatePlans(): Promise<TemplatePlan[]> {
  console.log('[templatePlansApi] Fetching published template plans');
  const { data, error } = await supabase
    .from('template_meal_plans')
    .select('*')
    .eq('is_published', true)
    .order('created_at', { ascending: true });
  if (error) {
    console.error('[templatePlansApi] Error fetching template plans:', error.message);
    throw new Error(error.message);
  }
  console.log('[templatePlansApi] Template plans loaded:', data?.length ?? 0);
  return data || [];
}

export async function getTemplatePlanDetail(
  templateId: string,
  userId: string,
  preferredProtein?: string,
  preferredProteins?: Record<string, string | string[]>,
  reviewed = false,
): Promise<TemplatePlanDetail | null> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const token = session?.access_token;

    console.log('[templatePlansApi] Invoking get-template-plan:', templateId);
    const { data, error } = await supabase.functions.invoke('get-template-plan', {
      body: {
        template_id: templateId,
        ...(reviewed ? {reviewed_template_contract:1, protein_option_ids:preferredProteins??{}} :
          {user_id:userId,preferred_protein:preferredProtein,preferred_proteins:preferredProteins}),
      },
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        'Accept-Language': /^es(?:-|$)/i.test(getAppLocale()) ? 'es' : 'en',
      },
    });

    if (error) {
      console.error('[templatePlansApi] get-template-plan error:', error);
      return null;
    }

    console.log('[templatePlansApi] raw response:', JSON.stringify(data).slice(0, 200));
    console.log('[templatePlansApi] Template plan detail loaded:', data?.name, 'selected_proteins:', data?.selected_proteins);
    if(reviewed&&(data?.reviewed_template_contract!==1||data?.id!==templateId||!data?.selected_protein_option_ids))return null;
    return data as TemplatePlanDetail;
  } catch (e) {
    console.error('[templatePlansApi] getTemplatePlanDetail exception:', e);
    return null;
  }
}
