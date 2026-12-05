# Search Library TestFlight candidate, 23.0.6

Internal testing only. Do not change the App Store review or automatic release for 23.0.5 (661). Verify the current iOS version/train and Expo cost before starting a paid build. Let EAS assign the remote build number. Use the existing Macro Goal project and production iOS profile; do not auto-submit to App Review.

## What to Test

- Food → Search Library starts in Generic. Try banana, cooked rice, and raw rice. A verified measure shows as Medium or Cup, not the product name again. If only weight is supported, enter grams manually.
- Switch to Barcode Products, search Hawaiian keto bread or enter 024126018312, and check 1 slice (28 g). Log half and two slices. Check the same item in Food Details and Food → Show More Nutrition; use the package in hand as the label reference.
- Switch to Restaurants & Fast Food and search McDonald's french fries. Generic results shouldn't appear in this tab.
- Copy a diary entry to another date, reopen it and check the saved serving and nutrients. An unreported nutrient must not appear as a measured zero.
