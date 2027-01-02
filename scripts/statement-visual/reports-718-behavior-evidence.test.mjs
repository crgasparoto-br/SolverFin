import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { collectReport718Evidence } from "./reports-718-behavior-evidence.mjs";
import { analysisLayerOrderExpression, trendAXProof } from "./reports-718-visual-predicates.mjs";

function analysisNegative() {
  return {
    currency: { baseline: true, observed: true, restored: true },
    occlusion: { baseline: true, observed: true, restored: true },
    order: { baseline: true, observed: true, restored: true },
  };
}

function firstScreenFixture(viewport, surface) {
  if (!["390x844", "320x740"].includes(viewport)) return {};
  return {
    firstScreen: {
      fits: true,
      collapsed: true,
      contextFits: true,
      visible: true,
      metricText: "Resultado R$ 10,00",
      metricBottom: 600,
      viewportHeight: Number(viewport.split("x")[1]),
      screenshot: `first-${surface}-${viewport}.png`,
    },
    densityNegative:
      viewport === "320x740" ? { baseline: true, observed: true, restored: true } : null,
  };
}
const filterDisclosure = { wasClosed: true, triggerVisible: true, opened: true, restored: true };

function axFixture(kind) {
  return ["BRL", "USD"].map((currency) => ({
    currency,
    listName:
      kind === "cash-flow"
        ? `Saldo projetado em ${currency} por data selecionada`
        : "Resultado por período",
    pointCount: 3,
    accessiblePointCount: 3,
    legendAccessible: true,
    fits: true,
  }));
}

function fixture() {
  const sections = ["1366x768", "1024x768", "390x844", "320x740"].flatMap((viewport) =>
    ["BRL", "USD"].flatMap((currency) =>
      ["summary", "visualization", "detail"].map((layer) => ({
        viewport,
        currency,
        layer,
        screenshot: `reports-${viewport}-${currency}-${layer}.png`,
        measurements: { visible: true, correctCurrency: true, hasContent: true },
      })),
    ),
  );
  const cashFlow = ["1366x768", "1024x768", "390x844", "320x740"].map((viewport) => ({
    viewport,
    route: "/relatorios?view=cash-flow&horizonDays=30",
    ...firstScreenFixture(viewport, "cash-flow"),
    measurements: {
      pageFitsViewport: true,
      filterFit: { fits: true, disclosure: filterDisclosure },
      trendMoney: { fits: true, checked: 6, violations: [] },
      tableMoney: { fits: true, checked: 120, violations: [] },
      analysisOrder: true,
      blockCurrencies: ["BRL", "USD"],
      expectedBlockCurrencies: ["BRL", "USD"],
      currencyBlocksScoped: true,
      tableScrollLocal: true,
      trendScrollLocal: true,
    },
    moneyNegativeControl:
      viewport === "320x740" ? { baseline: true, observed: true, restored: true } : null,
    analysisNegativeControl: viewport === "1024x768" ? analysisNegative() : null,
    trendAX: axFixture("cash-flow"),
    trendAXNegative:
      viewport === "1024x768"
        ? {
            baseline: true,
            observed: true,
            restored: true,
            legend: { baseline: true, observed: true, restored: true },
          }
        : null,
    tableMoneyNegativeControl:
      viewport === "1024x768" ? { baseline: true, observed: true, restored: true } : null,
    capturedSections: ["BRL", "USD"].flatMap((currency) =>
      ["summary", "visualization", "detail"].map((layer) => ({
        currency,
        layer,
        screenshot: `cash-${viewport}-${currency}-${layer}.png`,
        measurements: { visible: true, correctCurrency: true, hasContent: true },
      })),
    ),
  }));
  const mobileStates = ["390x844", "320x740"].flatMap((viewport) =>
    ["empty", "filter-error", "api-error"].map((state) => ({
      viewport,
      state,
      route: `/relatorios?state=${state}`,
      screenshot: `state-${viewport}-${state}.png`,
      ...(state === "api-error"
        ? {
            recoveries: ["BRL", "USD"].map((currency) => ({
              currency,
              month: "2027-01",
              before: true,
              state: "ready",
              currencies: [currency],
              selectedCurrency: currency,
              pageFitsViewport: true,
              errorGone: true,
              screenshot: `recovered-${viewport}-${currency}.png`,
              route: `/relatorios?start=2027-01&currency=${currency}`,
            })),
          }
        : {}),
      measurements: {
        state,
        visible: true,
        pageFitsViewport: true,
        hasReadyReport: false,
        invalidControls: 3,
        retryHref: state === "api-error" ? `/relatorios?state=${state}` : null,
      },
    })),
  );
  return {
    screenshots: [
      ...sections.map((section) => section.screenshot),
      ...["390x844", "320x740"].flatMap((viewport) =>
        ["cash-flow", "evolution"].map((surface) => `first-${surface}-${viewport}.png`),
      ),
      "reports-category-evolution-empty.png",
      "reports-category-evolution-filter-error.png",
      ...cashFlow.flatMap((scenario) =>
        scenario.capturedSections.map((section) => section.screenshot),
      ),
      ...mobileStates.map((scenario) => scenario.screenshot),
      ...mobileStates.flatMap((scenario) =>
        (scenario.recoveries ?? []).map((item) => item.screenshot),
      ),
    ],
    cashFlow,
    mobileStates,
    failures: [],
    desktop: { measurements: { pageFitsViewport: true } },
    empty: {
      viewport: "1024x700",
      measurements: { pageFitsViewport: true },
      screenshot: "reports-category-evolution-empty.png",
    },
    filterError: {
      viewport: "1024x700",
      measurements: { pageFitsViewport: true },
      screenshot: "reports-category-evolution-filter-error.png",
    },
    mobile: {
      measurements: {
        pageFitsViewport: true,
        tableScrollable: true,
        scrollerFocused: true,
      },
    },
    multiCurrency: ["1366x768", "1024x768", "390x844", "320x740"].map((viewport) => ({
      viewport,
      capturedSections: sections.filter((section) => section.viewport === viewport),
      ...firstScreenFixture(viewport, "evolution"),
      filterNegativeControl: viewport === "1366x768" ? { rejected: true, restored: true } : null,
      analysisNegativeControl: viewport === "1366x768" ? analysisNegative() : null,
      trendAX: axFixture("evolution"),
      trendAXNegative:
        viewport === "1366x768"
          ? {
              baseline: true,
              observed: true,
              restored: true,
              legend: { baseline: true, observed: true, restored: true },
            }
          : null,
      measurements: {
        filterFit: { fits: true, disclosure: filterDisclosure },
        currencies: ["BRL", "USD"],
        currenciesComplete: true,
        analysisOrder: true,
        globalOverflow: false,
        longLabelsReadable: true,
        trendFitsWithoutScroll: true,
        matrixRowsCompact: true,
        highlightsGrouped: true,
        tableScrollLocal: true,
      },
    })),
    negativeControl: { observed: true, restored: true },
    viewportNegativeControl: { observed: true, restored: true },
  };
}

test("#718 adapter validates original Chrome evidence and full viewport coverage", async () => {
  const proof = await collectReport718Evidence(async () => fixture());
  assert.deepEqual(proof.assertions, ["behavior:layout:desktop", "behavior:layout:mobile"]);
  assert.deepEqual(proof.files, ["reports-category-evolution.json"]);
});

test("#718 adapter rejects obscured conclusion or inaccessible progressive filter", async () => {
  for (const surface of ["cashFlow", "multiCurrency"]) {
    for (const field of ["visible", "contextFits", "collapsed"]) {
      const evidence = fixture();
      evidence[surface][2].firstScreen[field] = false;
      await assert.rejects(collectReport718Evidence(async () => evidence));
    }
    const evidence = fixture();
    evidence[surface][3].densityNegative.observed = false;
    await assert.rejects(collectReport718Evidence(async () => evidence));
  }
});

test("#718 adapter rejects category trend scrollbar, tall matrix rows or detached review alerts", async () => {
  for (const field of ["trendFitsWithoutScroll", "matrixRowsCompact", "highlightsGrouped"]) {
    const evidence = fixture();
    evidence.multiCurrency[1].measurements[field] = false;
    await assert.rejects(
      collectReport718Evidence(async () => evidence),
      { name: "AssertionError" },
    );
  }
});

test("#718 adapter rejects incomplete currency coverage or mobile overflow", async () => {
  const missingCurrency = fixture();
  missingCurrency.multiCurrency[1].measurements.currenciesComplete = false;
  await assert.rejects(collectReport718Evidence(async () => missingCurrency));
  const overflowing = fixture();
  overflowing.multiCurrency[2].measurements.globalOverflow = true;
  await assert.rejects(collectReport718Evidence(async () => overflowing));
});

test("#718 adapter rejects untested or un-restored negative controls", async () => {
  const missing = fixture();
  missing.viewportNegativeControl = undefined;
  await assert.rejects(collectReport718Evidence(async () => missing));
  const stale = fixture();
  stale.negativeControl.restored = false;
  await assert.rejects(collectReport718Evidence(async () => stale));
});

test("#718 adapter does not accept an omitted small mobile viewport", async () => {
  const partial = fixture();
  partial.multiCurrency.pop();
  await assert.rejects(collectReport718Evidence(async () => partial));
});

test("#718 adapter rejects opening-only screenshot evidence with no offscreen captures", async () => {
  const missing = fixture();
  missing.multiCurrency[0].capturedSections = [];
  await assert.rejects(
    collectReport718Evidence(async () => missing),
    /visual capture/,
  );
});

test("#718 adapter rejects a capture without visible monetary content or currency context", async () => {
  const obscured = fixture();
  obscured.multiCurrency[1].capturedSections[2].measurements.visible = false;
  await assert.rejects(
    collectReport718Evidence(async () => obscured),
    /outside the viewport/,
  );
  const wrongCurrency = fixture();
  wrongCurrency.multiCurrency[2].capturedSections[3].measurements.correctCurrency = false;
  await assert.rejects(
    collectReport718Evidence(async () => wrongCurrency),
    /currency context/,
  );
});

test("#718 rejects missing cash-flow currency/layer and mobile state evidence", async () => {
  const missingCash = fixture();
  missingCash.cashFlow[1].capturedSections.pop();
  await assert.rejects(
    collectReport718Evidence(async () => missingCash),
    /cash-flow lacks/,
  );
  const missingState = fixture();
  missingState.mobileStates.pop();
  await assert.rejects(
    collectReport718Evidence(async () => missingState),
    /mobile screenshot/,
  );
});

test("#718 rejects cash-flow money mix, mobile overflow and broken recovery link", async () => {
  const mixed = fixture();
  mixed.cashFlow[0].capturedSections[2].measurements.correctCurrency = false;
  await assert.rejects(collectReport718Evidence(async () => mixed));
  const overflow = fixture();
  overflow.mobileStates[0].measurements.pageFitsViewport = false;
  await assert.rejects(collectReport718Evidence(async () => overflow));
  for (const bad of [
    (recovery) => {
      recovery.state = "api-error";
    },
    (recovery) => {
      recovery.currencies = ["EUR"];
    },
    (recovery) => {
      recovery.route += "&cardId=wrong";
    },
  ]) {
    const evidence = fixture();
    bad(evidence.mobileStates[2].recoveries[0]);
    await assert.rejects(collectReport718Evidence(async () => evidence));
  }
  const brokenRetry = fixture();
  brokenRetry.mobileStates[2].measurements.retryHref = "/relatorios";
  await assert.rejects(
    collectReport718Evidence(async () => brokenRetry),
    /Retry must preserve/,
  );
});

test("#718 rejects overlapping trend currency text and an ineffective negative control", async () => {
  const overlapping = fixture();
  overlapping.cashFlow[1].measurements.trendMoney.fits = false;
  await assert.rejects(
    collectReport718Evidence(async () => overlapping),
    /overlapping money/,
  );
  const weakNegative = fixture();
  weakNegative.cashFlow[3].moneyNegativeControl.observed = false;
  await assert.rejects(collectReport718Evidence(async () => weakNegative));
});

test("A718-05 adapter rejects clipped desktop selections despite no page overflow", async () => {
  const installments = fixture();
  installments.multiCurrency[0].measurements.filterFit.fits = false;
  await assert.rejects(
    collectReport718Evidence(async () => installments),
    /cuts selected evolution filter/,
  );
  const cashFlow = fixture();
  cashFlow.cashFlow[1].measurements.filterFit.fits = false;
  await assert.rejects(
    collectReport718Evidence(async () => cashFlow),
    /cuts cash-flow filters/,
  );
  const weakControl = fixture();
  weakControl.multiCurrency[0].filterNegativeControl.rejected = false;
  await assert.rejects(collectReport718Evidence(async () => weakControl));
});

test("A718-05 adapter requires real tablet coverage", async () => {
  const missing = fixture();
  missing.multiCurrency.splice(1, 1);
  await assert.rejects(
    collectReport718Evidence(async () => missing),
    /1024x768/,
  );
});

test("#718 adapter rejects missing or overflowing daily-table monetary evidence and ineffective negatives", async () => {
  for (const change of [
    (proof) => {
      delete proof.cashFlow[1].measurements.tableMoney;
    },
    (proof) => {
      proof.cashFlow[1].measurements.tableMoney.fits = false;
    },
    (proof) => {
      proof.cashFlow[1].measurements.tableMoney.checked = 0;
    },
    (proof) => {
      proof.cashFlow[1].measurements.tableMoney.checked = "120";
    },
    (proof) => {
      proof.cashFlow[1].measurements.tableMoney.violations = "";
    },
    (proof) => {
      proof.cashFlow[1].measurements.tableMoney.violations = [{ columnIndex: 2 }];
    },
    (proof) => {
      proof.cashFlow[1].tableMoneyNegativeControl.observed = false;
    },
    (proof) => {
      proof.cashFlow[1].tableMoneyNegativeControl.restored = false;
    },
  ]) {
    const proof = fixture();
    change(proof);
    await assert.rejects(collectReport718Evidence(async () => proof));
  }
});

test("#718 adapter rejects unmeasured or overflowing desktop empty and error states", async () => {
  for (const state of ["empty", "filterError"]) {
    const missing = fixture();
    delete missing[state];
    await assert.rejects(collectReport718Evidence(async () => missing));
    const overflowing = fixture();
    overflowing[state].measurements.pageFitsViewport = false;
    await assert.rejects(collectReport718Evidence(async () => overflowing));
  }
});

test("#718 rejects missing genuine currency-heading and visual-order observations", async () => {
  await collectReport718Evidence(async () => fixture());
  for (const [surface, index] of [
    ["multiCurrency", 0],
    ["cashFlow", 1],
  ]) {
    for (const key of ["currency", "order", "occlusion"]) {
      for (const phase of ["baseline", "observed", "restored"]) {
        const invalid = fixture();
        invalid[surface][index].analysisNegativeControl[key][phase] = false;
        await assert.rejects(collectReport718Evidence(async () => invalid));
      }
    }
    const reordered = fixture();
    reordered[surface][index].measurements.analysisOrder = false;
    await assert.rejects(collectReport718Evidence(async () => reordered));
    const absent = fixture();
    delete absent[surface][index].analysisNegativeControl;
    await assert.rejects(collectReport718Evidence(async () => absent));
  }
});

test("#718 actual AX legend proof discriminates inaccessible currency chart and point text", async () => {
  const node = (id, role, name, childIds = []) => ({
    nodeId: id,
    role: { value: role },
    name: { value: name },
    childIds,
    ignored: false,
  });
  const nodes = [
    node("region", "region", "Visualização em BRL", ["legend", "list"]),
    node("legend", "StaticText", "Amostra de saldos diários"),
    node("list", "list", "Saldo projetado em BRL por data selecionada", ["item"]),
    node("item", "listitem", "", ["date", "amount"]),
    node("date", "StaticText", "01/01/2027"),
    node("amount", "StaticText", "R$ 10,00"),
  ];
  const contract = {
    currency: "BRL",
    listName: "Saldo projetado em BRL por data selecionada",
    points: [{ label: "01/01/2027", amount: "R$ 10,00" }],
    legend: "Amostra de saldos diários",
  };
  assert.equal(trendAXProof(nodes, contract).fits, true);
  for (const legend of [undefined, "", "   "]) {
    assert.equal(trendAXProof(nodes, { ...contract, legend }).fits, false);
  }
  for (const id of ["region", "legend", "list", "item", "date", "amount"]) {
    const mutated = structuredClone(nodes);
    mutated.find((entry) => entry.nodeId === id).ignored = true;
    assert.equal(trendAXProof(mutated, contract).fits, false, id);
  }
  const otherCurrency = structuredClone(nodes);
  otherCurrency[0].name.value = "Visualização em USD";
  assert.equal(trendAXProof(otherCurrency, contract).fits, false);
  for (const surface of ["multiCurrency", "cashFlow"]) {
    for (const field of [
      "fits",
      "legendAccessible",
      "accessiblePointCount",
      "listName",
      "pointCount",
    ]) {
      const evidence = fixture();
      evidence[surface][2].trendAX[1][field] = false;
      await assert.rejects(
        collectReport718Evidence(async () => evidence),
        { name: "AssertionError" },
      );
    }
  }
  const hidden = fixture();
  hidden.cashFlow[1].trendAXNegative.restored = false;
  await assert.rejects(
    collectReport718Evidence(async () => hidden),
    { name: "AssertionError" },
  );
  const missing = fixture();
  delete missing.multiCurrency[0].trendAX;
  await assert.rejects(
    collectReport718Evidence(async () => missing),
    { name: "AssertionError" },
  );
});

test("layer predicate takes the caller's block, without a shadowed binding", () => {
  const makeLayer = (name, top) => ({
    dataset: { analysisLayer: name },
    getBoundingClientRect: () => ({ top, bottom: top + 20, height: 20 }),
  });
  const layers = [makeLayer("summary", 0), makeLayer("detail", 20)];
  const block = { querySelectorAll: () => layers };
  const expression = analysisLayerOrderExpression("block", ["summary", "detail"]);
  const sandbox = {
    blocks: [block],
    getComputedStyle: () => ({ visibility: "visible", opacity: 1 }),
  };
  const evaluate = () => runInNewContext(`blocks.every((block) => ${expression})`, sandbox);
  assert.equal(evaluate(), true);
  layers.reverse();
  assert.equal(evaluate(), false);
  layers.reverse();
  assert.equal(evaluate(), true);
});

test("cash-flow adapter validates every projected currency, not a fixed count", async () => {
  const expanded = fixture();
  for (const { measurements } of expanded.cashFlow) {
    measurements.blockCurrencies.push("EUR");
    measurements.expectedBlockCurrencies.push("EUR");
  }
  await collectReport718Evidence(async () => expanded);
  for (const change of [
    (m) => m.blockCurrencies.pop(),
    (m) => m.blockCurrencies.push("JPY"),
    (m) => m.blockCurrencies.push("EUR"),
    (m) => {
      m.currencyBlocksScoped = false;
    },
    (m) => {
      delete m.expectedBlockCurrencies;
    },
    (m) => {
      m.analysisOrder = false;
    },
  ]) {
    const invalid = structuredClone(expanded);
    change(invalid.cashFlow[0].measurements);
    await assert.rejects(collectReport718Evidence(async () => invalid));
  }
});

test("#718 requires a legend-only negative in both report scenarios", async () => {
  for (const [surface, index] of [
    ["multiCurrency", 0],
    ["cashFlow", 1],
  ]) {
    const evidence = fixture();
    delete evidence[surface][index].trendAXNegative.legend;
    await assert.rejects(collectReport718Evidence(async () => evidence));
  }
});
