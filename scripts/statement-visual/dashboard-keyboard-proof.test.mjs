import assert from "node:assert/strict";
import { test } from "node:test";
import { DASHBOARD_TAB_CLAIM, readDashboardTabProof } from "./dashboard-keyboard-proof.mjs";
import {
  buildVisualScenarioExecutions,
  getVisualScenarioModules,
} from "./issue-606-remediation-contract.mjs";

function observations() {
  return [
    [320, 740],
    [390, 844],
    [1366, 768],
  ].map(([width, height]) => ({
    width,
    height,
    measurements: {
      dashboardTab: {
        baseline: { activeIsTarget: true, outlineVisible: true },
        negative: { activeIsTarget: false },
        restored: true,
      },
    },
  }));
}

test("registered Chrome gate requires dashboard-specific Tab evidence from the effective executor", () => {
  const executions = buildVisualScenarioExecutions(
    getVisualScenarioModules([
      {
        id: "core-pages",
        module: "main",
        coverage: ["/lancamentos", "/dashboard", "/cartoes", "/contas"].map((route) => ({
          route,
          state: "normal",
          layout: "desktop-mobile",
        })),
      },
    ]),
  );
  const matched = executions.filter((entry) =>
    entry.requiredAssertions.includes(DASHBOARD_TAB_CLAIM),
  );
  assert.equal(matched.length, 1);
  assert.equal(matched[0].id, "core-pages::1-dashboard-normal");
  assert.match(matched[0].module, /issue-606-core-pages-execution\.mjs$/);
});

test("Tab proof rejects each missing, unfocused, invisible, non-discriminating or un-restored observation", () => {
  assert.equal(readDashboardTabProof(observations()).length, 3);
  const variants = [
    (rows) => void delete rows[0].measurements.dashboardTab,
    (rows) => (rows[0].measurements.dashboardTab.baseline.activeIsTarget = false),
    (rows) => (rows[0].measurements.dashboardTab.baseline.outlineVisible = false),
    (rows) => (rows[1].measurements.dashboardTab.negative.activeIsTarget = true),
    (rows) => (rows[2].measurements.dashboardTab.restored = false),
    (rows) => (rows[2].width = 390),
  ];
  for (const mutate of variants) {
    const rows = observations();
    mutate(rows);
    assert.throws(() => readDashboardTabProof(rows), /Dashboard Tab proof incomplete/);
  }
});
