// Side-effect import: the root layout's first line, so the crash recorder is in
// place before any other module of the app is evaluated. See `index.ts`.
import { installCrashReporter } from "./index";

installCrashReporter();
