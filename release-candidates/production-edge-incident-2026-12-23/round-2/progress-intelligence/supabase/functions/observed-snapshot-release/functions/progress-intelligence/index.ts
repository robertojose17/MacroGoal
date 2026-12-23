import {createRules14PreviewDispatcher} from '../rules14-preview/dispatcher.ts';
import {createSessionSimulationDispatcher} from '../session-simulation/dispatcher.ts';
import { createDashboardAttentionDispatcher } from '../dashboard-attention/dispatcher.ts';
import { createAdaptiveReviewDispatcher } from '../adaptive-review/dispatcher.ts';
import { createObservationDispatcher } from '../observed-program/dispatcher.ts';
import { createObservedProgressDispatcher } from '../observed-progress/dispatcher.ts';
import { legacyHandler } from './legacy-handler.ts';
import { createPreviewDispatcher } from './dispatcher.ts';
import { createProgressDispatcher } from '../preview-progress/dispatcher.ts';

// Preserve the complete v10 dispatcher as the default, including its preview route.
const v10 = createPreviewDispatcher(legacyHandler, () => import('../preview-program/runtime.ts'));
const progress = createProgressDispatcher(v10, () => import('../preview-progress/runtime.ts'));
const observation = createObservationDispatcher(progress, () => import('../observed-program/runtime.ts'));
const existing = createObservedProgressDispatcher(observation, () => import('../observed-progress/runtime.ts'));
const adaptive = createAdaptiveReviewDispatcher(existing, () => import('../adaptive-review/runtime.ts'));
const dashboard = createDashboardAttentionDispatcher(adaptive, () => import('../dashboard-attention/runtime.ts'));
const preview = createRules14PreviewDispatcher(dashboard, () => import('../rules14-preview/runtime.ts'));
Deno.serve(createSessionSimulationDispatcher(preview, () => import('../../isolated-session-simulation/supabase/functions/tdee-session-simulation/runtime.ts')));
