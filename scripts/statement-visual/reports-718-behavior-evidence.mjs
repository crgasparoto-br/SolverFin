import assert from "node:assert/strict";
import { cashFlowCurrencyPopulationMatches } from "./reports-718-visual-predicates.mjs";

/** Validate the actual Chrome capture emitted by the #718 scenario, not a sibling's proof. */
export async function collectReport718Evidence(readEvidence) {
  const fileName = "reports-category-evolution.json";
  const report = await readEvidence(fileName);
  assert.equal(report.failures?.length, 0, `${fileName} has unresolved visual failures.`);
  assert.equal(report.desktop?.measurements?.pageFitsViewport, true);
  assert.equal(report.mobile?.measurements?.pageFitsViewport, true);
  assert.equal(report.mobile?.measurements?.tableScrollable, true);
  assert.equal(report.mobile?.measurements?.scrollerFocused, true);

  for (const state of ["empty", "filterError"]) {
    const proof = report[state];
    assert.equal(proof?.viewport, "1024x700");
    assert.equal(proof?.measurements?.pageFitsViewport, true, `Desktop ${state} expands viewport`);
    assert.ok(report.screenshots?.includes(proof?.screenshot));
  }

  const expectedViewports = ["1366x768", "1024x768", "390x844", "320x740"];
  const scenarios = report.multiCurrency ?? [];
  for (const viewport of expectedViewports) {
    const scenario = scenarios.find((candidate) => candidate.viewport === viewport);
    assert.ok(scenario, `${fileName} lacks multi-currency evidence for ${viewport}.`);
    const { measurements } = scenario;
    // Each block must be photographed in the actual browser *after scrolling to
    // its content*. An opening-viewport capture cannot prove offscreen sections.
    for (const currency of ["BRL", "USD"]) {
      for (const layer of ["summary", "visualization", "detail"]) {
        const capture = scenario.capturedSections?.find(
          (item) => item.currency === currency && item.layer === layer,
        );
        assert.ok(capture, `${viewport} has no ${currency} ${layer} visual capture.`);
        assert.ok(
          report.screenshots?.includes(capture.screenshot),
          `${capture.screenshot} not registered.`,
        );
        assert.equal(
          capture.measurements?.visible,
          true,
          `${capture.screenshot} is outside the viewport.`,
        );
        assert.equal(
          capture.measurements?.correctCurrency,
          true,
          `${capture.screenshot} lost currency context.`,
        );
        assert.equal(
          capture.measurements?.hasContent,
          true,
          `${capture.screenshot} has no financial content.`,
        );
      }
    }
    assert.ok(measurements.currencies?.includes("BRL"));
    assert.ok(measurements.currencies?.includes("USD"));
    assert.equal(measurements.currenciesComplete, true);
    assert.equal(measurements.analysisOrder, true);
    if (viewport === "1366x768") assertAnalysisNegative(scenario.analysisNegativeControl);
    assertFirstScreen(scenario, report.screenshots);
    assertTrendAX(scenario.trendAX, "evolution");
    if (viewport === "1366x768") {
      assertAXNegative(scenario.trendAXNegative);
      assertAXNegative(scenario.trendAXNegative?.legend);
    }
    assert.equal(measurements.globalOverflow, false);
    assert.equal(
      measurements.filterFit?.fits,
      true,
      `${viewport} cuts selected evolution filter values`,
    );
    if (viewport === "1366x768") {
      assert.equal(scenario.filterNegativeControl?.rejected, true);
      assert.equal(scenario.filterNegativeControl?.restored, true);
    }
    assert.equal(measurements.longLabelsReadable, true);
    assert.equal(measurements.trendFitsWithoutScroll, true);
    assert.equal(measurements.matrixRowsCompact, true);
    assert.equal(measurements.highlightsGrouped, true);
    if (viewport === "390x844" || viewport === "320x740") {
      assert.equal(measurements.tableScrollLocal, true);
    }
  }

  const cashFlow = report.cashFlow ?? [];
  for (const viewport of expectedViewports) {
    const proof = cashFlow.find((item) => item.viewport === viewport);
    assert.ok(proof, `${fileName} lacks real cash-flow evidence for ${viewport}.`);
    assert.match(proof.route, /view=cash-flow/);
    assert.equal(proof.measurements?.pageFitsViewport, true);
    assert.equal(proof.measurements?.analysisOrder, true);
    if (viewport === "1024x768") assertAnalysisNegative(proof.analysisNegativeControl);
    assertFirstScreen(proof, report.screenshots);
    assertTrendAX(proof.trendAX, "cash-flow");
    if (viewport === "1024x768") {
      assertAXNegative(proof.trendAXNegative);
      assertAXNegative(proof.trendAXNegative?.legend);
    }
    assert.equal(proof.measurements?.filterFit?.fits, true, `${viewport} cuts cash-flow filters`);
    assert.equal(proof.measurements?.trendMoney?.fits, true, `${viewport} has overlapping money`);
    assert.equal(
      proof.measurements?.tableMoney?.fits,
      true,
      `${viewport} has clipped daily table money`,
    );
    assert.ok(Number.isInteger(proof.measurements?.tableMoney?.checked));
    assert.ok(proof.measurements.tableMoney.checked > 0);
    assert.deepEqual(proof.measurements.tableMoney.violations, []);
    assert.ok(
      cashFlowCurrencyPopulationMatches(
        proof.measurements?.expectedBlockCurrencies,
        proof.measurements?.blockCurrencies,
      ),
      `${viewport} cash-flow currency population mismatch`,
    );
    assert.equal(
      proof.measurements?.currencyBlocksScoped,
      true,
      `${viewport} cash-flow currency scope mismatch`,
    );
    if (viewport === "390x844" || viewport === "320x740") {
      assert.equal(proof.measurements?.tableScrollLocal, true);
      assert.equal(proof.measurements?.trendScrollLocal, true);
    }
    for (const currency of ["BRL", "USD"]) {
      for (const layer of ["summary", "visualization", "detail"]) {
        const capture = proof.capturedSections?.find(
          (section) => section.currency === currency && section.layer === layer,
        );
        assert.ok(capture, `${viewport} cash-flow lacks ${currency} ${layer}.`);
        assert.ok(report.screenshots?.includes(capture.screenshot));
        assert.equal(capture.measurements?.visible, true);
        assert.equal(capture.measurements?.correctCurrency, true);
        assert.equal(capture.measurements?.hasContent, true);
      }
    }
  }

  const moneyNegativeControl = cashFlow.find(
    (item) => item.viewport === "320x740",
  )?.moneyNegativeControl;
  assert.equal(moneyNegativeControl?.baseline, true);
  assert.equal(moneyNegativeControl?.observed, true);
  assert.equal(moneyNegativeControl?.restored, true);

  const tableMoneyNegativeControl = cashFlow.find(
    (item) => item.viewport === "1024x768",
  )?.tableMoneyNegativeControl;
  assert.equal(tableMoneyNegativeControl?.baseline, true);
  assert.equal(tableMoneyNegativeControl?.observed, true);
  assert.equal(tableMoneyNegativeControl?.restored, true);

  const mobileStates = report.mobileStates ?? [];
  for (const viewport of ["390x844", "320x740"]) {
    for (const state of ["empty", "filter-error", "api-error"]) {
      const proof = mobileStates.find((item) => item.viewport === viewport && item.state === state);
      assert.ok(proof, `${fileName} lacks ${state} mobile screenshot at ${viewport}.`);
      assert.ok(report.screenshots?.includes(proof.screenshot));
      assert.equal(proof.measurements?.state, state);
      assert.equal(proof.measurements?.pageFitsViewport, true);
      assert.equal(proof.measurements?.visible, true);
      assert.equal(proof.measurements?.hasReadyReport, false);
      if (state === "api-error") {
        assert.equal(proof.measurements?.retryHref, proof.route, "Retry must preserve filters.");
        assert.equal(proof.recoveries?.length, 2, "Both mobile currency recoveries are required.");
        for (const currency of ["BRL", "USD"]) {
          const recovery = proof.recoveries.find((item) => item.currency === currency);
          assert.ok(recovery && report.screenshots?.includes(recovery.screenshot));
          assert.equal(recovery.before, true);
          assert.equal(recovery.state, "ready");
          assert.deepEqual(recovery.currencies, [currency]);
          assert.equal(recovery.selectedCurrency, currency);
          assert.equal(recovery.pageFitsViewport, true);
          assert.equal(recovery.errorGone, true);
          assert.match(recovery.month, /^\d{4}-\d{2}$/u);
          const params = new URL(recovery.route, "https://example.invalid").searchParams;
          assert.equal(params.get("start"), recovery.month);
          assert.equal(params.get("currency"), currency);
          assert.equal(params.has("cardId"), false);
          assert.ok(!params.get("origin"));
        }
      }
      if (state === "filter-error") {
        assert.ok(proof.measurements?.invalidControls >= 3);
      }
    }
  }

  for (const [name, proof] of [
    ["clipped-category", report.negativeControl],
    ["uncontained-viewport", report.viewportNegativeControl],
  ]) {
    assert.equal(proof?.observed, true, `${name} negative control was not observed.`);
    assert.equal(proof?.restored, true, `${name} negative control was not restored.`);
  }

  return {
    files: [fileName],
    assertions: ["behavior:layout:desktop", "behavior:layout:mobile"],
    observations: {
      viewports: expectedViewports,
      currencies: ["BRL", "USD"],
      visualSectionCaptures: expectedViewports.length * 2 * 3 * 2,
      mobileStateCaptures: 10,
      negativeControls: [
        "clipped-category",
        "uncontained-viewport",
        "overlapping-money",
        "compressed-daily-table-money",
        "hidden-currency-heading",
        "occluded-analysis-heading",
        "inverted-analysis-layer-order",
      ],
    },
  };
}

function assertFirstScreen(scenario, screenshots) {
  if (!["390x844", "320x740"].includes(scenario.viewport)) return;
  const proof = scenario.firstScreen;
  for (const field of ["fits", "collapsed", "contextFits", "visible"])
    assert.equal(proof?.[field], true, field);
  assert.ok(
    proof.metricText && proof.metricBottom > 0 && proof.metricBottom <= proof.viewportHeight,
  );
  assert.ok(screenshots?.includes(proof.screenshot), "First screen capture is required");
  for (const field of ["wasClosed", "triggerVisible", "opened", "restored"])
    assert.equal(scenario.measurements.filterFit?.disclosure?.[field], true, field);
  if (scenario.viewport === "320x740") assertAXNegative(scenario.densityNegative);
}

function assertAnalysisNegative(control) {
  for (const key of ["currency", "order", "occlusion"]) {
    for (const phase of ["baseline", "observed", "restored"])
      assert.equal(control?.[key]?.[phase], true, `${key} ${phase} not proved`);
  }
}

function assertTrendAX(proofs, kind) {
  assert.equal(proofs?.length, 2, `${kind} AX proof must cover both currencies`);
  for (const currency of ["BRL", "USD"]) {
    const matches = proofs.filter((proof) => proof.currency === currency);
    assert.equal(matches.length, 1);
    const proof = matches[0];
    assert.equal(
      proof.listName,
      kind === "cash-flow"
        ? `Saldo projetado em ${currency} por data selecionada`
        : "Resultado por período",
    );
    assert.ok(Number.isInteger(proof.pointCount) && proof.pointCount > 0);
    assert.equal(proof.accessiblePointCount, proof.pointCount);
    assert.equal(proof.legendAccessible, true);
    assert.equal(proof.fits, true);
  }
}

function assertAXNegative(proof) {
  assert.equal(proof?.baseline, true);
  assert.equal(proof?.observed, true);
  assert.equal(proof?.restored, true);
}
