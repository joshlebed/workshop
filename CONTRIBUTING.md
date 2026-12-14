# Contributing

Thanks for poking around. This is a personal playground, so the bar for merging is "does it work
and does Josh like it." Small, focused PRs preferred.

## Getting started

```bash
pnpm install --frozen-lockfile
pnpm dev
```

See [the quickstart](README.md#quickstart) for both apps and local sign-in.

## Before opening a PR

```bash
pnpm run typecheck
pnpm run lint
pnpm run test
pnpm run knip
node scripts/check-architecture.mjs
```

CI runs the same. PRs from forks do **not** get deploy credentials — don't expect `deploy-*`
workflows to run on your PR.

## Architectural guidelines

Read [the decisions](docs/decisions.md) before proposing changes to workspace
boundaries. Keep shared contracts in `packages/shared`. Add passing and failing
cases in [the architecture tests](scripts/check-architecture.test.mjs) when
changing an enforced rule.

CI annotates added suppressions, double assertions and retired imports in the
PR patches GitHub supplies. These notices are advisory. Every 20 merged PRs,
run `node scripts/review-changes.mjs --recent` with an authenticated GitHub CLI.
Check repeat findings and false alarms against the diffs. Review unexpected
test skips and time to the first useful failure in CI. Promote a recurring
problem to a check only when a fixture demonstrates it and the diagnostic
explains how to fix it. Remove any instructions the check replaces.
