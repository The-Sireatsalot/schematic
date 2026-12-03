#!/usr/bin/env bash
# Run the Playwright suite locally, including in rootless sandboxes.
#
#   bash scripts/setup-e2e.sh    # once per machine/checkout (installs Chromium)
#   bun run e2e:local            # sources the staged env, then runs Playwright
#
# On CI the workflow installs the browser with --with-deps and runs
# `bunx playwright test` directly; this script is for local runs.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -d node_modules ]; then
  echo "Dependencies are missing. Run: bun install --frozen-lockfile" >&2
  exit 1
fi

if [ ! -f .tools/e2e/env.sh ]; then
  echo "==> Staging the browser environment first"
  bash scripts/setup-e2e.sh
fi

# shellcheck disable=SC1091
. .tools/e2e/env.sh
exec bunx playwright test "$@"
