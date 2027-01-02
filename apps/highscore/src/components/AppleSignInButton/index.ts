// Platform-split shim (see apps/workshop/CLAUDE.md → "Platform files"):
// relative imports get `.web.tsx` resolution, package `exports` don't.
export * from "./impl";
