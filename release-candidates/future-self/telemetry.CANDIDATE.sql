-- Exact existing checked list plus the new source; keep legacy apps compatible.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE macrogoal_checkpoints_private.checkpoint_events DROP CONSTRAINT checkpoint_events_source_check;
ALTER TABLE macrogoal_checkpoints_private.checkpoint_events ADD CONSTRAINT checkpoint_events_source_check
CHECK (source IN ('unknown','onboarding_complete','settings_upgrade','home_recipe_limit','home_ai_plan','coach_preview','chatbot_upgrade','ai_meal_estimator','ai_meal_planner','community_club','template_plan','feature_gate','floating_badge','coach_daily_saved','coach_daily_preview','coach_meal_saved','coach_meal_preview','coach_conversation','future_self_preview'));
COMMIT;
