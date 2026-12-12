import { usePokesV2 } from "../src/lib/pokesV2";
import EditProfile from "../src/screens/EditProfile";
import YouPage from "../src/screens/YouPage";

/** Pokes v2 viewers get the redesigned Profile page; everyone else today's (until the switch). */
export default function ProfileRoute() {
  return usePokesV2() ? <YouPage /> : <EditProfile />;
}
