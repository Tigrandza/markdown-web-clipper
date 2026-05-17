#!/usr/bin/env bash
# scripts/detect-flaky-e2e.sh
#
# Run the e2e suite N times in a row (default 5) and report any test
# that didn't pass on EVERY run. Pair with PWTEST_SERIAL=1 so cross-
# spec interference (parallel-only flakes) doesn't pollute the signal —
# the goal is to surface tests that ARE flaky in their own right.
#
# Usage:
#   pnpm e2e:flake-detect            # 5 runs, all specs
#   N=10 pnpm e2e:flake-detect       # 10 runs
#   GREP="@smoke" pnpm e2e:flake-detect  # only smoke subset
#
# Output: per-run pass/fail summary + a final list of test ids that
# flaked. Exit 0 only when every run is fully green.

set -euo pipefail

N="${N:-5}"
GREP="${GREP:-}"
WORKERS="${PWTEST_WORKERS:-4}"
RESULTS_DIR="$(mktemp -d -t clipper-flake-XXXXXX)"
echo "Detect-flaky: N=$N runs, workers=$WORKERS, grep='$GREP', results=$RESULTS_DIR"

GREP_ARG=()
if [[ -n "$GREP" ]]; then
  GREP_ARG=(--grep "$GREP")
fi

declare -a FAILED_RUNS=()

for i in $(seq 1 "$N"); do
  echo ""
  echo "===== Run $i / $N ====="
  REPORT="$RESULTS_DIR/run-$i.json"
  if PWTEST_WORKERS="$WORKERS" pnpm exec playwright test "${GREP_ARG[@]}" \
       --reporter=json > "$REPORT" 2> "$RESULTS_DIR/run-$i.stderr"; then
    echo "Run $i: PASS"
  else
    echo "Run $i: FAIL (see $RESULTS_DIR/run-$i.stderr)"
    FAILED_RUNS+=("$i")
  fi
done

echo ""
echo "===== Flake summary ====="
if [[ ${#FAILED_RUNS[@]} -eq 0 ]]; then
  echo "All $N runs passed cleanly. No flake detected."
  exit 0
fi

echo "Failed runs: ${FAILED_RUNS[*]}"
echo ""
echo "Tests that failed in at least one run:"
node - <<JS
const fs = require('fs');
const path = require('path');
const dir = "$RESULTS_DIR";
const failedTests = new Map(); // testId → count
for (const f of fs.readdirSync(dir)) {
  if (!f.endsWith('.json')) continue;
  let report;
  try {
    report = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  } catch { continue; }
  const walk = (suite) => {
    for (const s of suite.suites ?? []) walk(s);
    for (const t of suite.specs ?? []) {
      const failures = (t.tests ?? []).flatMap((x) =>
        (x.results ?? []).filter((r) => r.status !== 'passed' && r.status !== 'skipped'),
      );
      if (failures.length > 0) {
        const id = \`\${t.file ?? ''}::\${t.title}\`;
        failedTests.set(id, (failedTests.get(id) ?? 0) + 1);
      }
    }
  };
  for (const s of report.suites ?? []) walk(s);
}
const sorted = [...failedTests.entries()].sort((a, b) => b[1] - a[1]);
if (sorted.length === 0) {
  console.log('  (no test-level failures parsed; check stderr)');
} else {
  for (const [id, n] of sorted) {
    console.log(\`  [\${n}/\${"$N"}] \${id}\`);
  }
}
JS

exit 1
