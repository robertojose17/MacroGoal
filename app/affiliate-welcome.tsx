import { Redirect } from 'expo-router';

// Compatibility for bookmarks from releases that exposed the old affiliate program.
export default function RetiredAffiliateRoute() {
  return <Redirect href="/(tabs)/check-ins" />;
}
