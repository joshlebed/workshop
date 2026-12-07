// Old deep link: the analytics now live in the Activity section of /admin.
import { Redirect } from "expo-router";

export default function AdminAnalyticsRedirect() {
  return <Redirect href="/admin?tab=overview" />;
}
