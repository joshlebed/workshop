// Old deep link: the users web now lives in the Users section of /admin.
import { Redirect } from "expo-router";

export default function AdminGraphRedirect() {
  return <Redirect href="/admin?tab=users" />;
}
