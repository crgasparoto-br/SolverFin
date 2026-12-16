import assert from "node:assert/strict";
import { evaluate, sleep } from "./cdp.mjs";

export const DASHBOARD_TAB_CLAIM = "behavior:keyboard:dashboard-tab-focus";
const widths = new Map([
  [320, 740],
  [390, 844],
  [1366, 768],
]);

export async function observeDashboardTab(cdp) {
  const baseline = await measure(cdp, false);
  assert.equal(baseline.activeIsTarget, true, "Dashboard Tab did not reach first KPI");
  assert.equal(baseline.outlineVisible, true, "Dashboard KPI focus outline not visible after Tab");
  const negative = await measure(cdp, true);
  assert.equal(negative.activeIsTarget, false, "Dashboard Tab reached a KPI excluded by tabindex");
  return { baseline, negative, restored: true };
}

async function measure(cdp, excludeTarget) {
  const prepared = await evaluate(
    cdp,
    `(() => {
    const target = document.querySelector('.metric-drilldown');
    if (!target) return {found:false};
    const sentinel = document.createElement('button');
    sentinel.type = 'button';
    sentinel.dataset.dashboardTabSentinel = 'true';
    sentinel.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;padding:0;border:0';
    const originalTabIndex = target.getAttribute('tabindex');
    if (${excludeTarget}) target.setAttribute('tabindex','-1');
    target.before(sentinel);
    sentinel.focus();
    return {found:true,ready:document.activeElement === sentinel, originalTabIndex};
  })()`,
  );
  assert.ok(prepared?.found, "Dashboard Tab probe could not find the first KPI");
  try {
    assert.ok(prepared.ready, "Dashboard Tab probe could not prepare focus");
    const key = {
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
      nativeVirtualKeyCode: 9,
    };
    await cdp.send("Input.dispatchKeyEvent", { ...key, type: "rawKeyDown" });
    await cdp.send("Input.dispatchKeyEvent", { ...key, type: "keyUp" });
    await sleep(80);
    return await evaluate(
      cdp,
      `(() => {
      const target = document.querySelector('.metric-drilldown');
      const style = target ? getComputedStyle(target) : null;
      const activeIsTarget = document.activeElement === target;
      return {
        activeIsTarget,
        outlineVisible: Boolean(activeIsTarget && style && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0),
        activeLabel: document.activeElement?.getAttribute('aria-label') ?? null,
      };
    })()`,
    );
  } finally {
    const restored = await evaluate(
      cdp,
      `(() => {
      const target = document.querySelector('.metric-drilldown');
      const original = ${JSON.stringify(prepared.originalTabIndex)};
      if (original === null) target?.removeAttribute('tabindex');
      else target?.setAttribute('tabindex', original);
      document.querySelector('[data-dashboard-tab-sentinel="true"]')?.remove();
      return !!target && target.getAttribute('tabindex') === original;
    })()`,
    );
    assert.ok(restored, "Dashboard Tab probe did not restore tabindex");
  }
}

export function readDashboardTabProof(pages) {
  assert.equal(pages?.length, widths.size, "Dashboard Tab proof requires three viewports");
  return [...widths].map(([width, height]) => {
    const row = pages.find((page) => page.width === width && page.height === height);
    const proof = row?.measurements?.dashboardTab;
    assert.ok(
      proof?.baseline?.activeIsTarget === true &&
        proof.baseline.outlineVisible === true &&
        proof?.negative?.activeIsTarget === false &&
        proof.restored === true,
      `Dashboard Tab proof incomplete at ${width}x${height}`,
    );
    return { width, height, ...proof };
  });
}
