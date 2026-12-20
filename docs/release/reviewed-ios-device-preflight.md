# Reviewed Planning iPhone QA: no-build preflight

Do not trigger EAS, OTA, TestFlight, an install, a deploy, a paid build, or a
production write to run this check. The current iPhone build 672 is unchanged.

1. Record the exact source SHA and named build profile. Run
   `node scripts/check-reviewed-ios-profile.mjs PROFILE`. Checked-in
   `development` and `preview` do not opt into the six reviewed flows. The
   production profile does. No default internal profile is a device parity check.
2. Independently capture the actual environment for the intended iOS bundling
   context, including EAS environment overrides. Pass JSON containing only the
   six public reviewed flags and final public Supabase URL as the second
   argument. Don't attach keys, full environment exports or credentials. A pass
   is config-only; it does not validate what is in an existing binary.
   [EAS profile configuration](https://docs.expo.dev/eas/json/) ·
   [Expo env substitution](https://docs.expo.dev/guides/environment-variables/).
3. Confirm with read-only evidence that the production generator is compatible
   with the candidate: new reviewed weekly assignment read, Spanish exclusion
   normalization, and selected-style reservation refresh. v83 does not include
   the branch changes. Verify active function versions, source and feature gates,
   including Pro Templates. Neither an enabled UI flag nor a newer version number
   alone is proof of the matching routes.
4. Before any authorized device pass, verify the exact build/commit, effective
   runtime switches and host. Use approved disposable Free and production-Premium
   accounts as appropriate; keep real users and billing unchanged. Run new
   Vegetarian preview, exclusion edit/retry, the same reserved plan in Planning
   with no days preselected, style on/off, weekly remove, Grocery List, and
   preservation of logged Food rows. If no suitable device path exists, mark it
   unverified. Do not ask Roberto to retest 672 as proof of the fixes.

No change to existing EAS profiles or distribution. If a separate internal QA
profile is ever approved, keep its internal distribution and explicit opt-in;
do not inherit production's store distribution or auto-increment by accident.
