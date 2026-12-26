import type { Database, Json } from './types';
// pg-meta cannot represent nullable RPC arguments. These exact installed RPCs
// explicitly accept null CAS timestamps/absent initial goal; all args stay required.
type Save = Database['public']['Functions']['save_accepted_nutrition_goal_v1'];
type Restart = Database['public']['Functions']['restart_accepted_nutrition_journey_v1'];
type FoodReminderPreferenceRow = {
  user_id: string;
  enabled: boolean;
  local_minute: number;
  time_zone: string;
  updated_at: string;
};

export type AppDatabase = Omit<Database, 'public'> & { public: Omit<Database['public'], 'Functions' | 'Tables'> & {
  Tables: Database['public']['Tables'] & {
    food_reminder_preferences: {
      Row: FoodReminderPreferenceRow;
      Insert: Omit<FoodReminderPreferenceRow, 'updated_at'> & { updated_at?: string };
      Update: Partial<FoodReminderPreferenceRow>;
      Relationships: [];
    };
  };
  Functions: Omit<Database['public']['Functions'], 'save_accepted_nutrition_goal_v1' | 'restart_accepted_nutrition_journey_v1'> & {
    partners_install_enabled_v1: { Args: Record<PropertyKey, never>; Returns: boolean };
    partners_claim_install_v1: { Args: { p_slug: string; p_click: string; p_platform: string; p_expected_owner: string }; Returns: Json };
    confirm_food_reminder_copy_v1: { Args: { p_target_date: string; p_items: Json }; Returns: number };
    diary_day_review_v1: { Args: {
      p_expected_owner: string; p_action: string;
      p_day: string | null; p_content_hash: string | null;
    }; Returns: Json };
    save_profile_goal_weight_v1: { Args: {
      p_expected_user_id: string; p_expected_profile_updated_at: string | null;
      p_expected_goal_id: string; p_expected_goal_updated_at: string | null;
      p_target_weight: number;
    }; Returns: boolean };
    save_accepted_nutrition_goal_v1: Omit<Save, 'Args'> & { Args: Omit<Save['Args'], 'p_expected_goal_id' | 'p_expected_updated_at' | 'p_expected_profile_updated_at' | 'p_operation'> & {
      p_expected_goal_id: string | null; p_expected_updated_at: string | null; p_expected_profile_updated_at: string | null;
      p_operation: 'initial_onboarding' | 'manual_goal';
    }};
    restart_accepted_nutrition_journey_v1: Omit<Restart, 'Args'> & { Args: Omit<Restart['Args'], 'p_expected_goal_updated_at' | 'p_expected_profile_updated_at'> & {
      p_expected_goal_updated_at: string | null; p_expected_profile_updated_at: string | null;
    }};
  };
}};
