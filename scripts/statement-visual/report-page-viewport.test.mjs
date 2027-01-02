import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";

import {
  reportPageViewportExpression,
  reportSelectedFilterFitExpression,
  cashFlowTableMoneyFitExpression,
} from "./report-page-viewport.mjs";

function element(clientWidth, scrollWidth = clientWidth, overflowX = "clip") {
  return {
    clientWidth,
    scrollWidth,
    overflowX,
    className: "report-trend",
    getBoundingClientRect: () => ({ left: 0, right: clientWidth }),
  };
}

function evaluateMock(changes = {}) {
  const elements = {
    body: element(375),
    ".app-shell": element(375),
    ".main-area": element(375),
    main: element(375),
    ".currency-report-list": element(347),
    ".report-trend": element(332, 1728, "auto"),
  };
  for (const [selector, patch] of Object.entries(changes)) {
    Object.assign(elements[selector], patch);
  }
  const document = {
    documentElement: { clientWidth: 375, scrollWidth: 1611 },
    querySelector: (selector) => elements[selector],
    querySelectorAll: () => [elements[".report-trend"]],
  };
  return runInNewContext(reportPageViewportExpression(), {
    document,
    innerWidth: 375,
    getComputedStyle: (item) => ({ overflowX: item.overflowX }),
  });
}

test("accepts a contained viewport with independently scrollable financial charts", () => {
  const result = evaluateMock();
  assert.equal(result.rootScrollWidth, 1611);
  assert.equal(result.fits, true);
  assert.equal(result.localScrollers[0].scrolls, true);
});

test("rejects a genuine out-of-viewport layout, not just local scrolling", () => {
  assert.equal(evaluateMock({ main: { scrollWidth: 439 } }).fits, false);
  assert.equal(evaluateMock({ body: { scrollWidth: 450 } }).fits, false);
  const outside = { getBoundingClientRect: () => ({ left: 0, right: 450 }) };
  assert.equal(evaluateMock({ ".main-area": outside }).fits, false);
});

test("rejects hidden or clipped local charts and charts outside their viewport", () => {
  assert.equal(evaluateMock({ ".report-trend": { overflowX: "hidden" } }).fits, false);
  assert.equal(evaluateMock({ ".report-trend": { overflowX: "clip" } }).fits, false);
  const outside = { getBoundingClientRect: () => ({ left: 0, right: 500 }) };
  assert.equal(evaluateMock({ ".report-trend": outside }).fits, false);
});

test("fails closed if the report boundary is absent", () => {
  const elements = {
    body: element(375),
    ".app-shell": element(375),
    ".main-area": element(375),
    main: element(375),
  };
  const document = {
    documentElement: { clientWidth: 375, scrollWidth: 375 },
    querySelector: (selector) => elements[selector] ?? null,
    querySelectorAll: () => [],
  };
  const measured = runInNewContext(reportPageViewportExpression(), {
    document,
    innerWidth: 375,
    getComputedStyle: (item) => ({ overflowX: item.overflowX }),
  });
  assert.equal(measured.fits, false);
});

test("supports an explicit viewport boundary for cash-flow and SSR error states", () => {
  const elements = {
    body: element(375),
    ".app-shell": element(375),
    ".main-area": element(375),
    main: element(375),
    ".cash-flow-report-list": element(347),
  };
  const document = {
    documentElement: { clientWidth: 375, scrollWidth: 375 },
    querySelector: (selector) => elements[selector] ?? null,
    querySelectorAll: () => [],
  };
  const context = {
    document,
    innerWidth: 375,
    getComputedStyle: (item) => ({ overflowX: item.overflowX }),
  };
  assert.equal(
    runInNewContext(reportPageViewportExpression(".cash-flow-report-list"), context).fits,
    true,
  );
  assert.equal(
    runInNewContext(reportPageViewportExpression(".report-analysis-state"), context).fits,
    false,
  );
  elements[".report-analysis-state"] = element(347);
  assert.equal(
    runInNewContext(reportPageViewportExpression(".report-analysis-state"), context).fits,
    true,
  );
  elements[".report-analysis-state"].scrollWidth = 450;
  assert.equal(
    runInNewContext(reportPageViewportExpression(".report-analysis-state"), context).fits,
    false,
  );
});

function evaluateSelectedFilters(monthWidth, categoryWidth, collapsed = false, canOpen = true) {
  const fields = [
    { name: "month", tagName: "INPUT", type: "month", value: "2026-10", width: monthWidth },
    {
      name: "categoryId",
      tagName: "SELECT",
      selectedOptions: [{ textContent: "Todas as categorias" }],
      width: categoryWidth,
    },
  ];
  const details = collapsed ? { open: false, querySelector: () => trigger } : null;
  const trigger = {
    getBoundingClientRect: () => ({ height: 44 }),
    click: () => {
      if (canOpen) details.open = !details.open;
    },
  };
  for (const field of fields)
    field.getBoundingClientRect = () => ({ width: !details || details.open ? field.width : 0 });
  const form = { querySelectorAll: () => fields, closest: () => details };
  const context = {
    document: {
      querySelector: () => form,
      createElement: () => ({
        getContext: () => ({ measureText: (text) => ({ width: text.length * 7 }) }),
      }),
    },
    getComputedStyle: (node) =>
      node === form
        ? { gridTemplateColumns: "280px 280px 280px" }
        : { font: "14px Arial", visibility: "visible", paddingLeft: "12px", paddingRight: "12px" },
  };
  return runInNewContext(reportSelectedFilterFitExpression(".installment-filters"), context);
}

test("A718-05: catches visually clipped selected values even without global overflow", () => {
  const clipped = evaluateSelectedFilters(150, 155);
  assert.equal(clipped.fits, false);
  assert.equal(clipped.controls[0].name, "month");
  assert.equal(clipped.controls[0].label, "outubro de 2026");
  assert.equal(clipped.controls[0].fits, false);
  assert.equal(clipped.controls[1].fits, false);
  assert.equal(evaluateSelectedFilters(280, 280).fits, true);
});

test("A718-05: opens progressive filters for real width measurement and restores them", () => {
  const proof = evaluateSelectedFilters(280, 280, true);
  assert.equal(proof.fits, true);
  for (const field of ["wasClosed", "triggerVisible", "opened", "restored"])
    assert.equal(proof.disclosure[field], true);
  assert.equal(evaluateSelectedFilters(280, 280, true, false).fits, false);
  assert.equal(evaluateSelectedFilters(150, 155, true).fits, false);
});

test("A718-05: rejects missing filter form instead of silently accepting an empty set", () => {
  const result = runInNewContext(reportSelectedFilterFitExpression(".missing"), {
    document: { querySelector: () => null },
  });
  assert.equal(result.fits, false);
});

function evaluateDailyMoney(rects, missingBalance = false, missingTable = false) {
  const values = [{ rects: rects[0] }, { rects: rects[1] }];
  const cells = [
    {},
    { querySelector: () => values[0], getBoundingClientRect: () => ({ left: 100, right: 300 }) },
    {
      querySelector: () => (missingBalance ? null : values[1]),
      getBoundingClientRect: () => ({ left: 300, right: 500 }),
    },
    {},
  ];
  const table = { querySelectorAll: () => [{ children: cells }] };
  return runInNewContext(cashFlowTableMoneyFitExpression(), {
    document: {
      querySelectorAll: () => (missingTable ? [] : [table]),
      createRange: () => {
        let value;
        return {
          selectNodeContents: (node) => {
            value = node;
          },
          getClientRects: () => value.rects,
        };
      },
    },
  });
}

test("daily-table money checks actual padded text bounds, not the neighboring trend", () => {
  const good = [[{ left: 120, right: 290, width: 170 }], [{ left: 310, right: 490, width: 180 }]];
  assert.equal(evaluateDailyMoney(good).fits, true);
  assert.equal(evaluateDailyMoney(good).checked, 2);
  assert.equal(evaluateDailyMoney([good[0], [{ left: 310, right: 498, width: 188 }]]).fits, false);
  assert.equal(evaluateDailyMoney([good[0], [{ left: 298, right: 490, width: 192 }]]).fits, false);
  assert.equal(evaluateDailyMoney([good[0], []]).fits, false);
  assert.equal(evaluateDailyMoney(good, true).fits, false);
  assert.equal(evaluateDailyMoney(good, false, true).fits, false);
});
