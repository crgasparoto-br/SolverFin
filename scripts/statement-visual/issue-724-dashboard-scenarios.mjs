import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { evaluate, launchChrome, navigate, screenshot, setViewport, sleep } from "./cdp.mjs";
import { loginExpression } from "./fixtures.mjs";
import { renderScenario } from "./issue-724-dashboard-fixtures.mjs";
import {
  expandLongEvidence,
  focusEvidence,
  focusFirstAction,
  inspectDashboard,
  inspectEvidence,
  intrusivePanelProbe,
  navigationStretchProbe,
} from "./issue-724-dashboard-inspect.mjs";

const baseUrl = process.env.SOLVERFIN_WEB_URL ?? "http://127.0.0.1:5173";
const outputDir = process.env.STATEMENT_VISUAL_OUTPUT ?? "artifacts/statement-visual";
const state = process.env.STATEMENT_VISUAL_STATE;
const states = new Set([
  "multi-currency",
  "multi-currency-partial",
  "partial",
  "error",
  "long-content",
]);
if (!states.has(state)) throw new Error("Unknown dashboard visual state: " + state);
if (!process.env.CHROME_BIN) throw new Error("CHROME_BIN is required.");
await mkdir(outputDir, { recursive: true });

const report = {
  commit: process.env.STATEMENT_VISUAL_CANDIDATE_SHA ?? process.env.GITHUB_SHA ?? "local",
  route: "/dashboard",
  mockupReference: "Issue #811 — item 4, Proposta de reorganização visual, 19/11/2026",
  state,
  provenance:
    "real dashboard SSR renderer with controlled API responses; authenticated browser session",
  viewports: [],
  failures: [],
};
let browser;
try {
  const html = await renderScenario(state);
  report.htmlSha256 = createHash("sha256").update(html).digest("hex");
  browser = await launchChrome({ baseUrl, chromePath: process.env.CHROME_BIN });
  report.browser = browser.version;
  await setViewport(browser.cdp, 1366, 768);
  await navigate(browser.cdp, baseUrl + "/login");
  const login = await evaluate(browser.cdp, loginExpression());
  assert.equal(login.ok, true, "Demo login failed");
  for (const [width, height] of [
    [1366, 768],
    [390, 844],
    [320, 740],
  ]) {
    await setViewport(browser.cdp, width, height);
    // Start from a fresh, script-free document. The live Dashboard can return a
    // loading shell whose pending 250ms retry would replace the injected SSR
    // scenario before Chrome measures it, producing false state/count failures.
    await navigate(browser.cdp, "about:blank");
    const tree = await browser.cdp.send("Page.getFrameTree");
    await browser.cdp.send("Page.setDocumentContent", { frameId: tree.frameTree.frame.id, html });
    await sleep(300);
    const measurements = await evaluate(browser.cdp, "(" + inspectDashboard.toString() + ")()");
    assert.equal(measurements.documentUrl, "about:blank", "Synthetic SSR scenario was replaced");
    assert.equal(measurements.viewportWidth, width, "Viewport identity mismatch");
    assert.equal(measurements.noHorizontalOverflow, true, state + " overflow at " + width);
    assert.equal(measurements.mainPresent, true, "Dashboard main region missing");
    if (width <= 390) {
      assert.ok(
        measurements.navigationHeight > 0 && measurements.navigationHeight <= 80,
        state + " mobile navigation stretches beyond its contents at " + width,
      );
    }
    if (state === "error") {
      assert.equal(measurements.hasError, true, "Error panel was not rendered");
      assert.equal(measurements.currencyCount, 0, "Error state leaked totals");
    } else {
      assert.equal(measurements.hasNextActions, true, "Next actions missing");
      assert.equal(measurements.primaryCount, state.startsWith("multi-currency") ? 12 : 6);
      assert.equal(
        measurements.supportingAfterActions,
        true,
        "Secondary indicators precede next action",
      );
      assert.equal(measurements.amountsSeparatedByCurrency, true, "Mixed currencies in a summary");
      assert.equal(measurements.mockupOrderValid, true, "Approved mockup region order drifted");
      assert.equal(
        measurements.operationalRowsOrdered,
        true,
        "Approved bill/card/analysis pairing drifted",
      );
      assert.equal(measurements.hasWideProjection, true, "Full-width cash-flow region missing");
      if (state !== "partial") {
        assert.equal(
          measurements.widgetRowPairing,
          true,
          "Widgets must pair on desktop and stack on mobile",
        );
        assert.equal(
          measurements.hasDashboardCharts,
          true,
          "Cash-flow and consumption charts must render",
        );
      }
      if (width <= 390) {
        assert.equal(
          measurements.visiblePrimaryCount,
          state.startsWith("multi-currency") ? 4 : 2,
          "Only balance and free-to-spend may appear before actions on mobile",
        );
      } else if (width === 1366) {
        assert.equal(measurements.desktopKpiColumns, 3, "Desktop mockup requires 3 KPI columns");
      }
      if (state.startsWith("multi-currency")) {
        assert.deepEqual(measurements.currencies, ["BRL", "USD"]);
        if (state === "multi-currency") {
          assert.equal(measurements.hasPartial, false, "Complete multi-currency state is partial");
          const cardRecommendations = await evaluate(
            browser.cdp,
            `Array.from(document.querySelectorAll("#dashboard-best-card .dashboard-recommendation"), (group) => ({
              label: group.querySelector(".eyebrow")?.textContent?.trim(),
              names: group.querySelector(".dashboard-recommendation-name")?.textContent?.trim(),
              days: group.querySelector(".dashboard-recommendation-days")?.textContent?.trim(),
              fits: group.scrollWidth <= group.clientWidth,
            }))`,
          );
          assert.deepEqual(
            cardRecommendations,
            [
              {
                label: "Cartões empatados no maior prazo · BRL",
                names: "Cartão Principal BRL, Cartão Empate BRL",
                days: "48 dias até o vencimento",
                fits: true,
              },
              {
                label: "Cartão recomendado · USD",
                names: "Cartão Principal USD",
                days: "48 dias até o vencimento",
                fits: true,
              },
            ],
            "Equal payment terms must not create a cross-currency tie",
          );
          measurements.cardRecommendations = cardRecommendations;
        }
      }
      if (state === "partial" || state === "multi-currency-partial") {
        assert.equal(measurements.hasPartial, true, "Partial data warning missing");
      }
      if (state === "long-content") {
        assert.equal(measurements.longItemVisible, true, "Long content fixture missing");
      }
    }
    if (state !== "error" && width <= 390) {
      assert.equal(
        measurements.actionVisibleInFirstViewport,
        true,
        state + " first action title and link must both fit the first fold at " + width,
      );
      assert.equal(
        measurements.firstActionLinkHasDestination,
        true,
        state + " first action must link to an actionable route at " + width,
      );
      assert.equal(
        measurements.primaryValuesOnOneLine,
        true,
        state + " wraps a primary amount at " + width,
      );
      assert.equal(
        measurements.allPrimaryBeforeActions,
        true,
        state + " has a primary indicator after next action",
      );
    }
    const stem = "issue-724-dashboard-" + state + "-" + width;
    await screenshot(browser.cdp, join(outputDir, stem + ".png"));
    const item = { width, height, screenshot: stem + ".png", measurements };
    if (state === "multi-currency" || state === "long-content") {
      const mockupStem = "issue-811-approved-mockup-" + state + "-" + width;
      await screenshot(browser.cdp, join(outputDir, mockupStem + ".png"));
      item.mockupViewportScreenshot = mockupStem + ".png";
      item.fullMockupHeight = await captureApprovedMockupFullPage(
        browser.cdp,
        join(outputDir, mockupStem + "-full.png"),
        width,
      );
      item.fullMockupScreenshot = mockupStem + "-full.png";
    }
    if (state === "error" && width <= 390) {
      const negative = await evaluate(browser.cdp, "(" + navigationStretchProbe.toString() + ")()");
      assert.equal(
        negative.stretchedHeight > 80,
        true,
        "Stretched grid must fail compact navigation",
      );
      assert.equal(negative.restoredHeight <= 80, true, "Compact navigation must recover");
      item.navigationStretchProbe = negative;
    }
    if (state !== "error" && width <= 390) {
      const intrusivePanel = await evaluate(
        browser.cdp,
        "(" + intrusivePanelProbe.toString() + ")()",
      );
      assert.equal(
        intrusivePanel.actionVisibleAfterIntrusion,
        false,
        "Intrusive panel must fail first-fold gate",
      );
      assert.equal(
        intrusivePanel.actionVisibleAfterRemoval,
        true,
        "Removing panel must restore first-fold gate",
      );
      item.intrusivePanel = intrusivePanel;
    }
    if (state !== "error") {
      const actionFocused = await evaluate(browser.cdp, "(" + focusFirstAction.toString() + ")()");
      assert.equal(actionFocused, true, "First action link must accept keyboard focus");
      item.firstActionKeyboardFocused = actionFocused;
      const focused = await evaluate(browser.cdp, "(" + focusEvidence.toString() + ")()");
      assert.equal(focused, true, "Evidence link cannot receive focus");
      await browser.cdp.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
      });
      await browser.cdp.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
      });
      await sleep(150);
      const keyboard = await evaluate(browser.cdp, "(" + inspectEvidence.toString() + ")()");
      assert.equal(keyboard.open, true, "Enter did not open the linked evidence");
      item.keyboard = keyboard;
      if (state === "long-content") {
        const expanded = await evaluate(browser.cdp, "(" + expandLongEvidence.toString() + ")()");
        assert.equal(expanded, true, "Long account evidence missing");
        await screenshot(browser.cdp, join(outputDir, stem + "-expanded.png"));
        item.expandedScreenshot = stem + "-expanded.png";
      }
    }
    report.viewports.push(item);
  }
} catch (error) {
  report.failures.push({
    message: error instanceof Error ? (error.stack ?? error.message) : String(error),
  });
} finally {
  if (browser) await browser.close(outputDir);
}
await writeFile(
  join(outputDir, "issue-724-dashboard-" + state + ".json"),
  JSON.stringify(report, null, 2) + "\n",
);
if (report.failures.length > 0) {
  report.failures.forEach((x) => console.error(x.message));
  process.exitCode = 1;
} else {
  console.log("Dashboard visual state " + state + " passed in all three viewports.");
}

async function captureApprovedMockupFullPage(cdp, path, viewportWidth) {
  const layout = await cdp.send("Page.getLayoutMetrics");
  const bounds = layout.cssContentSize ?? layout.contentSize;
  const pageHeight = Math.ceil(bounds?.height ?? 0);
  assert.ok(
    pageHeight > 0 && pageHeight <= 16000,
    "Full Dashboard mockup must fit Chrome's 16000px screenshot safety bound",
  );
  const screenshotResult = await cdp.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: viewportWidth, height: pageHeight, scale: 1 },
  });
  await writeFile(path, Buffer.from(screenshotResult.data, "base64"));
  return pageHeight;
}
