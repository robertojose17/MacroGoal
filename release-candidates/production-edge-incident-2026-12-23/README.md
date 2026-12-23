# Production incident recovery — 2026-12-23

Exact deployed Edge Function sources, including all dependencies. Use only the matching manifest entrypoint and JWT settings in a future authorized redeploy; this archive does not itself deploy anything. Existing canonical barcode and meal-planner source files on main were older/different than the actual live bundle; do not redeploy those outdated versions over the verified production versions. Their exact live replacements are preserved here, with their full dependencies.

- Track onboarding 28: missing profile is expected race; return pending and preserve temporary-session telemetry without a fake profile. No private premium checkpoint change.
- Sync subscription 48: confirm already-Free only with complete official V2 negative, absent mirror rechecked, unchanged profile and no protected sandbox scope. No write in this path; uncertainty remains 503.
- Progress intelligence 47: retry a single entire read on explicit context conflict, all validation intact.
- Lookup barcode 63: one exact-code retry for transient gateway errors within bounded budget, preserve identity and nutritional evidence.
- Generate meal plan 90: typed async errors handled by existing guard; only allowlisted categorical 409 diagnostics. No changes to catalog, macro targets or preferences.

83 backend fixture/regression tests passed. Production read-back verified active versions and protected endpoint auth (401 unauthenticated) plus a non-writing 202 onboarding pending probe. Real authenticated post-deploy traffic and physical device test still required; no claim of zero future errors.

Native Planning recovery branches: release/incident-planning-ios-676-20261223 and release/incident-planning-android-38-20261223. Both build from exact released platform commits; 10 native source/contract regressions passed. No native build or store submission from this commit.
