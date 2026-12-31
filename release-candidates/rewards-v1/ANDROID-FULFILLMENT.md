# Android fulfillment candidate (disabled, no migration applied)

This is source-only work on the verified Android build-47 Rewards branch. The device,
Google Cloud credential, real store purchase/renewal and production capacity gates
remain open. No cron or deployed function is created. Never activate the pilot before
all gates are verified; do not use a real customer token for testing.

## Contract and eventual runbook

- Apply the prior foundation/pilot/paid ingress and worker candidates, then the
  award preflight candidate and ANDROID-FULFILLMENT candidate, only following a
  reviewed migration, storage budget proof and explicit production authorization.
- The private endpoint requires a separate high-entropy worker Bearer secret; both
  REWARDS_ANDROID_FULFILLMENT_ENABLED and REWARDS_ANDROID_FULFILLMENT_APPLY default
  off. No user input, purchase token, receipt or owner identifier leaves the worker.
- Dry mode may issue the exact Google validateOnly request but never reserves, ticks,
  enrolls, starts free time or performs validateOnly=false. Never test validateOnly
  against a real customer.
- Eventual scheduler should invoke the private endpoint without a body, no more than
  once per minute, to catch the existing local-midnight snapshot window. It must
  honor the three-minute lease, time budget and kill switches. A tick is capped at
  20 opened and 20 closed days, paid intake at 3, awards at 1. Snapshot selection
  filters partial or out-of-window days before the limit and prioritizes valid
  unique targets; missing targets cannot starve healthy members. Corrected targets
  retry only before their local cutoff. The service endpoint returns coverage
  counters: dueDays (distinct unopened eligible cycle-days at tick start),
  missingTargets (unavailable/ambiguous target subset), opened and readyRemaining.
  Treat these as gauges per tick, never a sum of missing-target retry events.
  A busy or invalid tick is unavailable, not successful. While ready snapshots
  remain, release the lease without provider I/O so the next minute can drain
  them. Missing goals alone never starve unrelated already-earned awards.
  Alert on unresolved
  coverage at the end of a local window, missed ticks, or growing backlog; pause
  enrollment rather than backdate a day. A 50-member pilot at most needs three
  successful 20-write ticks per window; never enlarge the pilot without measured
  capacity and margin for missed ticks. No pg_cron entry is part of this candidate.
- Exact order ID, positive processed order, SKU, package, owner, active subscription,
  lineage hash, ETag and expiry are reread. A successful validateOnly must match the
  intended expiry. Following the lease/erasure-fenced reservation, at most one
  apply call is permitted. Unknown outcome is never replayed. A durable provider
  response is necessary before receipt reconciliation; fresh Google and RevenueCat
  readback must match; generic extension notices do not grant an award.
- When the paid/free target period actually ends, the existing exact confirmed
  award and matching current entitlement can start a unique linked free period.
  No fake zero-dollar order is manufactured. The candidate webhook zero-price
  patch and its nine fixtures already prevent zero/invalid/promotional revenue
  being passed to referral/affiliate commission handling. The actual production
  webhook and settlement behavior still require end-to-end verification.
- SQL transaction fences cannot lock the external provider during a network call.
  A concurrent erasure/transfer or revoked credentials can still require manual
  review; fail closed rather than promise a zero-risk mutation.

## Storage gate -- no destructive changes

Production had only ~12.7 MB decimal headroom at the last read. A 50-member pilot
with 20 confirmed raw entries per day could produce 30,000 ledger rows per
30-day cycle, before indexes, TOAST, WAL, receipts and daily rows. Do not infer
bytes per row or retention safety; measure relation/index sizes on realistic
synthetic data and project 95th-percentile logging volume. The 100-user upper
bound is not a safe capacity guarantee. Do not install this pilot near the cap.

Before launch, design a closed-day immutable aggregate (calories, protein, active
item count, exact targets, score, closing timestamp, integrity hash and version),
verify aggregate equivalence with raw ledger and preserve the earned-day/award audit.
Only after settlement/dispute retention is approved, use a bounded, service-only,
idempotent cleanup for raw rows whose closed aggregate is confirmed and whose
period is settled, preserving erasure handling and all proof/award records.
Never broadly delete source cycles to save storage: their linked free cycles and
proof/earned records can cascade away. No raw entries are deleted by this
candidate. A DELETE alone does not shrink
Postgres allocated disk; assess autovacuum/dead tuple pressure and growth
before any retention plan or maintenance. Reconcile the storage budget or delay
enrollment; do not upgrade billing without Roberto's approval.
