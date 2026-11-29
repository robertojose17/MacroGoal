#!/usr/bin/env node
// Run on an offline iOS Expo export before a paid build, and on the JS bundle extracted from the signed IPA before submit.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const [bundlePath, ...rest] = process.argv.slice(2);
assert.ok(bundlePath && rest.length === 0, 'Usage: node scripts/check-ios-scanner-tdee-bundle.cjs <iOS Hermes bundle>');
const bundle = readFileSync(bundlePath);
assert.equal(bundle.readBigUInt64LE(0), 0x1f1903c103bc1fc6n, 'Not Hermes bytecode');
assert.equal(bundle.readUInt32LE(8), 96, 'Unexpected Hermes version for the current Expo SDK');
const contains = token => bundle.includes(Buffer.from(token)) || bundle.includes(Buffer.from(token, 'utf16le'));
const scanner = [
  "package_picker_v1",
  "choose_product",
  "package_options",
  "Which one is yours?",
  "None of these",
  "Ninguno de estos",
  "Optional startup failed",
  "auth_entry_timeout",
  "front_verify_barcode",
  "recovery_package_capabilities",
  "recovery_package_front",
  "recovery_package_label",
  "barcode-package-photo",
  "barcode-wrong-product-photo",
  "package-recovery-private",
  "This is my product",
  "Este es mi producto",
  "Photo taken. Looking up your product",
  "openFrontCamera",
  "Close barcode scanner",
  "Search by food name",
  "Fluid ounce (fl oz)",
  "Ounce by weight (oz)",
  "Foto tomada",
  "scanDiaryKey",
  "scan_diary_preview_invalid",
  "exact_product_and_nutrition_v1",
  "can_confirm_catalog",
  "confirm_catalog_v1",
  "front_diary_only",
  "No verified barcode match was found. No data was added to the shared library.",
  "Confirming saves this exact product to the barcode library, not to your diary."
];
const prohibited = [
  "View product source",
  "Ver fuente del producto",
  "Amazon inventory label detected"
];
const profileAndTdee = [
  "save_accepted_nutrition_goal_v1",
  "goal_response_unverified",
  "profile_goal_weight_mismatch",
  "Enter a valid positive value",
  "save_profile_goal_weight_v1",
  "dashboard-attention-v1",
  "adaptive-review-v1",
  "tdee_accept_rules14_proposal_v1",
  "observation-v1"
];

for (const [feature, required] of [['Scanner/startup', scanner], ['Profile/TDEE', profileAndTdee]]) {
  const missing = required.filter(token => !contains(token));
  assert.equal(missing.length, 0, `${feature} missing from the iOS bundle: ${missing.join(', ')}`);
}
const exposed = prohibited.filter(contains);
assert.equal(exposed.length, 0, `Obsolete scanner copy: ${exposed.join(', ')}`);
console.log('Verified scanner/startup and Profile/TDEE markers in iOS Hermes bundle.');
console.log('Bundle SHA-256:', createHash('sha256').update(bundle).digest('hex'));
