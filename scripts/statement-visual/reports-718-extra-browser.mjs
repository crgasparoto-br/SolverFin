import { join } from "node:path";
import { evaluate, screenshot, setViewport } from "./cdp.mjs";
import {
  reportFirstScreenExpression,
  reportFirstScreenNegativeExpression,
} from "./reports-718-first-screen.mjs";
import { recoverMobileReport } from "./reports-718-mobile-recovery.mjs";
import {
  cashFlowTableMoneyFitExpression,
  reportPageViewportExpression,
  reportSelectedFilterFitExpression,
  trendMoneyTextFitExpression,
} from "./report-page-viewport.mjs";
import {
  analysisLayerOrderExpression,
  analysisNegativeControlExpression,
  cashFlowCurrencyPopulationMatches,
  headingCurrencyVisibleExpression,
  readTrendAX,
  trendAXNegativeControl,
} from "./reports-718-visual-predicates.mjs";

/** Evidence from the real SSR cash-flow view, not category-evolution markup. */
export async function validateCashFlow(cdp, context) {
  const { baseUrl, outputDir, screenshots, check, navigateWithRetry, waitForState } = context;
  const referenceDate = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const route = `/relatorios?view=cash-flow&referenceDate=${referenceDate}&horizonDays=30&currency=all`;
  const snapshots = [];
  for (const [width, height] of [
    [1366, 768],
    [1024, 768],
    [390, 844],
    [320, 740],
  ]) {
    const viewport = `${width}x${height}`;
    await setViewport(cdp, width, height);
    await navigateWithRetry(cdp, `${baseUrl}${route}`, `cash flow ${viewport}`);
    await waitForState(cdp, "ready");
    const firstScreen =
      width <= 390
        ? await evaluate(
            cdp,
            reportFirstScreenExpression(
              '.cash-flow-report-list [data-analysis-layer="summary"] .report-summary-metric',
            ),
          )
        : null;
    const densityNegative =
      width === 320
        ? await evaluate(
            cdp,
            reportFirstScreenNegativeExpression(
              '.cash-flow-report-list [data-analysis-layer="summary"] .report-summary-metric',
            ),
          )
        : null;
    if (firstScreen)
      check(firstScreen.fits, "Mobile decision must be visible with applied filters", firstScreen);
    if (firstScreen) {
      firstScreen.screenshot = `reports-cash-flow-first-screen-${viewport}.png`;
      await screenshot(cdp, join(outputDir, firstScreen.screenshot));
      screenshots.push(firstScreen.screenshot);
    }
    if (densityNegative)
      check(
        densityNegative.baseline && densityNegative.observed && densityNegative.restored,
        "Mobile density negative must discriminate",
        densityNegative,
      );
    // The backend projection is the source for the all-currencies UI population;
    // earlier registered scenarios legitimately create additional active currencies.
    const expectedBlockCurrencies = await evaluate(
      cdp,
      `(async () => {
      const response = await fetch(${JSON.stringify(`/api/cash-flow-projection?referenceDate=${referenceDate}&horizonDays=30`)}, { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error('Cash flow projection oracle HTTP ' + response.status);
      const projection = await response.json();
      if (projection.referenceDate !== ${JSON.stringify(referenceDate)} || projection.horizonDays !== 30 || !Array.isArray(projection.currencyBlocks))
        throw new Error('Cash flow projection oracle returned the wrong window or shape');
      return projection.currencyBlocks.map((block) => block.currency);
    })()`,
    );
    const measurements = await evaluate(
      cdp,
      `(() => {
      const blocks = Array.from(document.querySelectorAll('.cash-flow-block'));
      const viewport = ${reportPageViewportExpression(".cash-flow-report-list")};
      return {
        analysisOrder: blocks.every((block) => ${analysisLayerOrderExpression("block", ["summary", "visualization", "detail"])}),
        currencyBlocksScoped: blocks.every((block) => {
          const currency = block.querySelector('.report-layer-topline h2')?.textContent?.trim()?.split(' - ').at(-1);
          const monetaryNodes = Array.from(block.querySelectorAll('.sf-money[data-currency]'));
          return currency && block.id === 'cash-flow-' + currency.toLowerCase() && monetaryNodes.length > 0 &&
            monetaryNodes.every((node) => node.getAttribute('data-currency') === currency);
        }),
        pageFitsViewport: viewport.fits,
        filterFit: ${reportSelectedFilterFitExpression(".cash-flow-filters")},
        trendMoney: ${trendMoneyTextFitExpression()},
        tableMoney: ${cashFlowTableMoneyFitExpression()},
        blockCurrencies: blocks.map((block) => block.querySelector('.report-layer-topline h2')?.textContent?.trim()?.split(' - ').at(-1)),
        dailyTable: blocks.map((block) => {
          const table = block.querySelector('.cash-flow-table');
          const headers = Array.from(table?.querySelectorAll('thead th') ?? []);
          const rows = Array.from(table?.querySelectorAll('tbody tr.cash-flow-day-row') ?? []);
          const idle = rows.filter((row) => row.dataset.movementCount === '0');
          const evidence = Array.from(table?.querySelectorAll('.cash-flow-evidence') ?? []);
          const firstCells = rows[0] ? Array.from(rows[0].children) : [];
          return {
            currency: block.id,
            columnCount: headers.length,
            rowCount: rows.length,
            idleCount: idle.length,
            maxIdleHeight: Math.max(0, ...idle.map((row) => row.getBoundingClientRect().height)),
            compact: idle.length > 0 && idle.every((row) => row.getBoundingClientRect().height <= 36),
            aligned: headers.length === 4 && firstCells.length === 4
              && headers.every((header, index) => {
                const head = header.getBoundingClientRect();
                const cell = firstCells[index].getBoundingClientRect();
                return Math.abs(head.left - cell.left) <= 1 && Math.abs(head.width - cell.width) <= 1;
              }),
            evidenceInline: evidence.every((item) => getComputedStyle(item).display === 'flex'),
          };
        }),
        tableScrollLocal: blocks.every((block) => {
          const table = block.querySelector('.evolution-table-scroll');
          return table?.tabIndex === 0 && (innerWidth > 390 || table.scrollWidth > table.clientWidth + 1);
        }),
        trendScrollLocal: blocks.every((block) => {
          const trend = block.querySelector('.report-trend');
          return trend?.tabIndex === 0 && (innerWidth > 390 || trend.scrollWidth > trend.clientWidth + 1);
        }),
      };
    })()`,
    );
    measurements.expectedBlockCurrencies = expectedBlockCurrencies;
    check(
      cashFlowCurrencyPopulationMatches(expectedBlockCurrencies, measurements.blockCurrencies) &&
        measurements.currencyBlocksScoped,
      `Cash flow ${viewport} currency population or monetary scope differs from projection`,
      measurements,
    );
    check(measurements.pageFitsViewport, `Cash flow ${viewport} expands the page`, measurements);
    check(
      measurements.filterFit.fits,
      `Cash flow ${viewport} clips selected filter values`,
      measurements.filterFit,
    );
    check(
      measurements.trendMoney.fits,
      `Cash flow ${viewport} trend values overlap adjacent columns`,
      measurements.trendMoney,
    );
    check(
      measurements.tableMoney.fits,
      `Cash flow ${viewport} daily table monetary values bleed into adjacent cells`,
      measurements.tableMoney,
    );
    check(
      ["BRL", "USD"].every((currency) => measurements.blockCurrencies.includes(currency)),
      `Cash flow ${viewport} does not isolate BRL and USD`,
      measurements,
    );
    check(
      measurements.dailyTable.length >= 2 &&
        measurements.dailyTable.every(
          (table) => table.compact && table.aligned && table.evidenceInline,
        ),
      `Cash flow ${viewport} daily table rows are tall or its columns misaligned`,
      measurements.dailyTable,
    );
    if (width <= 390) {
      check(
        measurements.tableScrollLocal,
        `Cash flow ${viewport} table cannot scroll locally`,
        measurements,
      );
      check(
        measurements.trendScrollLocal,
        `Cash flow ${viewport} trend cannot scroll locally`,
        measurements,
      );
    }
    const capturedSections = [];
    for (const currency of ["BRL", "USD"]) {
      for (const layer of ["summary", "visualization", "detail"]) {
        const section = await evaluate(
          cdp,
          `(() => {
          const block = document.getElementById(${JSON.stringify(`cash-flow-${currency.toLowerCase()}`)});
          const target = block?.querySelector('[data-analysis-layer="${layer}"]');
          if (!target) return { visible:false, correctCurrency:false, hasContent:false };
          target.scrollIntoView({ behavior:'instant', block:'start', inline:'nearest' });
          const bounds = target.getBoundingClientRect();
          const visibleHeight = Math.max(0, Math.min(bounds.bottom, innerHeight) - Math.max(bounds.top, 0));
          const money = Array.from(target.querySelectorAll('.sf-money[data-currency]'));
          const heading = target.querySelector('.report-layer-heading h2, .report-layer-heading h3');
          const correctCurrency = ${headingCurrencyVisibleExpression("heading", currency)}
            && money.every((item) => item.getAttribute('data-currency') === '${currency}')
            && Array.from(target.querySelectorAll('.sf-money-currency'))
              .every((item) => getComputedStyle(item).display === 'none');
          const hasContent = '${layer}' === 'visualization'
            ? Boolean(target.querySelector('.report-trend .report-trend-point'))
            : '${layer}' === 'detail'
              ? Boolean(target.querySelector('table.cash-flow-table tbody tr')) && money.length > 0
              : money.length >= 2;
          return { visible: bounds.top >= -2 && bounds.top < innerHeight - 80 && visibleHeight >= 80,
            correctCurrency, hasContent, monetaryNodes: money.length };
        })()`,
        );
        const screenshotName = `reports-cash-flow-${viewport}-${currency.toLowerCase()}-${layer}.png`;
        await screenshot(cdp, join(outputDir, screenshotName));
        screenshots.push(screenshotName);
        check(
          section.visible && section.correctCurrency && section.hasContent,
          `Cash flow ${viewport} ${currency} ${layer} is not inspectable`,
          section,
        );
        capturedSections.push({
          currency,
          layer,
          screenshot: screenshotName,
          measurements: section,
        });
      }
    }
    const moneyNegativeControl =
      width === 320
        ? await evaluate(
            cdp,
            `(() => {
              const target = document.querySelector('.cash-flow-block .report-trend-point .sf-money-value');
              if (!target) return { observed: false, restored: false, baseline: false };
              const before = target.getAttribute('style');
              const originalText = target.textContent;
              const baseline = ${trendMoneyTextFitExpression()}.fits;
              target.textContent = originalText + ' 999999999999999999999999999999999999999';
              target.style.display = 'inline-block';
              target.style.minWidth = '1000px';
              target.style.whiteSpace = 'nowrap';
              target.style.wordBreak = 'normal';
              target.style.overflowWrap = 'normal';
              const observed = !${trendMoneyTextFitExpression()}.fits;
              target.textContent = originalText;
              if (before === null) target.removeAttribute('style');
              else target.setAttribute('style', before);
              const restored = ${trendMoneyTextFitExpression()}.fits;
              return { baseline, observed, restored };
            })()`,
          )
        : null;
    if (moneyNegativeControl) {
      check(
        moneyNegativeControl.baseline &&
          moneyNegativeControl.observed &&
          moneyNegativeControl.restored,
        `Cash flow ${viewport} negative control missed monetary overlap`,
        moneyNegativeControl,
      );
    }
    const tableMoneyNegativeControl =
      width === 1024
        ? await evaluate(
            cdp,
            `(() => {
              const table = document.querySelector('.cash-flow-block .cash-flow-table');
              if (!table) return { baseline: false, observed: false, restored: false };
              const before = table.getAttribute('style');
              const baseline = ${cashFlowTableMoneyFitExpression()}.fits;
              let observed = false;
              try {
                table.style.setProperty('table-layout', 'fixed', 'important');
                table.style.setProperty('min-width', '0', 'important');
                table.style.setProperty('width', '300px', 'important');
                const compressed = ${cashFlowTableMoneyFitExpression()};
                observed = compressed.checked > 0 && !compressed.fits && compressed.violations.length > 0;
              } finally {
                if (before === null) table.removeAttribute('style');
                else table.setAttribute('style', before);
              }
              const restored = ${cashFlowTableMoneyFitExpression()}.fits;
              return { baseline, observed, restored };
            })()`,
          )
        : null;
    if (tableMoneyNegativeControl) {
      check(
        tableMoneyNegativeControl.baseline &&
          tableMoneyNegativeControl.observed &&
          tableMoneyNegativeControl.restored,
        `Cash flow ${viewport} negative control missed daily table monetary overflow`,
        tableMoneyNegativeControl,
      );
    }
    const analysisNegativeControl =
      width === 1024
        ? await evaluate(
            cdp,
            analysisNegativeControlExpression("#cash-flow-brl", "BRL", [
              "summary",
              "visualization",
              "detail",
            ]),
          )
        : null;
    if (analysisNegativeControl) {
      for (const proof of Object.values(analysisNegativeControl))
        check(
          proof.baseline && proof.observed && proof.restored,
          "Cash flow hidden currency or inverted hierarchy not rejected",
          proof,
        );
    }
    check(measurements.analysisOrder, "Cash flow visual layer order is invalid", measurements);

    const trendAX = [];
    for (const currency of ["BRL", "USD"]) {
      const selector = `#cash-flow-${currency.toLowerCase()} [data-analysis-layer="visualization"]`;
      const contract = {
        currency,
        listName: `Saldo projetado em ${currency} por data selecionada`,
        legend:
          "Amostra de saldos diários. As barras representam a magnitude relativa; a tabela seguinte preserva todos os dias e movimentos.",
      };
      const proof = await readTrendAX(cdp, evaluate, selector, contract);
      check(proof.fits, `Cash flow ${viewport} ${currency} trend is not accessible`, proof);
      trendAX.push(proof);
    }
    const trendAXNegative =
      width === 1024
        ? await trendAXNegativeControl(
            cdp,
            evaluate,
            '#cash-flow-brl [data-analysis-layer="visualization"]',
            {
              currency: "BRL",
              listName: "Saldo projetado em BRL por data selecionada",
              legend:
                "Amostra de saldos diários. As barras representam a magnitude relativa; a tabela seguinte preserva todos os dias e movimentos.",
            },
          )
        : null;
    if (trendAXNegative)
      check(
        trendAXNegative.baseline &&
          trendAXNegative.observed &&
          trendAXNegative.restored &&
          trendAXNegative.legend?.baseline &&
          trendAXNegative.legend.observed &&
          trendAXNegative.legend.restored,
        "Cash flow accessibility negative control did not discriminate",
        trendAXNegative,
      );

    // A opcao Todas preserva o contrato multimoedas; em modo comum so uma moeda aparece.
    for (const selectedCurrency of ["BRL", "USD"]) {
      const selectedRoute = `/relatorios?view=cash-flow&referenceDate=${referenceDate}&horizonDays=30&currency=${selectedCurrency}`;
      await navigateWithRetry(
        cdp,
        `${baseUrl}${selectedRoute}`,
        `cash flow ${selectedCurrency} ${viewport}`,
      );
      await waitForState(cdp, "ready");
      const selected = await evaluate(
        cdp,
        `(() => ({
          blocks: Array.from(document.querySelectorAll('.cash-flow-block'))
            .map((block) => block.querySelector('.report-layer-topline h2')?.textContent?.trim()),
          selected: document.querySelector('#cash-flow-currency')?.value,
          submit: Boolean(document.querySelector('.cash-flow-filters button[type="submit"]')),
          noGlobalOverflow: ${reportPageViewportExpression(".cash-flow-report-list")}.fits,
        }))()`,
      );
      check(
        selected.blocks.length === 1 &&
          selected.blocks[0]?.endsWith(` - ${selectedCurrency}`) &&
          selected.selected === selectedCurrency &&
          selected.submit &&
          selected.noGlobalOverflow,
        `Cash flow ${viewport} failed to isolate ${selectedCurrency}`,
        selected,
      );
      if (width === 1366) {
        const file = `reports-cash-flow-filter-${selectedCurrency.toLowerCase()}.png`;
        await screenshot(cdp, join(outputDir, file));
        screenshots.push(file);
      }
    }
    snapshots.push({
      viewport,
      route,
      measurements,
      capturedSections,
      firstScreen,
      densityNegative,
      moneyNegativeControl,
      tableMoneyNegativeControl,
      analysisNegativeControl,
      trendAX,
      trendAXNegative,
    });
  }
  return snapshots;
}

/** Capture actual empty, invalid-filter and retryable API error in both mobile widths. */
export async function validateMobileStates(cdp, context) {
  const { baseUrl, outputDir, screenshots, check, navigateWithRetry, waitForState } = context;
  const scenarios = [
    {
      state: "empty",
      route: "/relatorios?view=category-evolution&interval=monthly&start=2099-01&periods=1",
    },
    {
      state: "filter-error",
      route: "/relatorios?view=category-evolution&interval=quarterly&start=2026-13&periods=abc",
    },
    {
      state: "api-error",
      route:
        "/relatorios?view=category-evolution&interval=monthly&start=2099-01&periods=1&cardId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    },
  ];
  const snapshots = [];
  for (const [width, height] of [
    [390, 844],
    [320, 740],
  ]) {
    const viewport = `${width}x${height}`;
    for (const scenario of scenarios) {
      await setViewport(cdp, width, height);
      await navigateWithRetry(cdp, `${baseUrl}${scenario.route}`, `${scenario.state} ${viewport}`);
      await waitForState(cdp, scenario.state);
      const measurements = await evaluate(
        cdp,
        `(() => {
        const section = document.querySelector('.report-analysis-state [data-analysis-layer="summary"]');
        section?.scrollIntoView({ behavior:'instant', block:'start', inline:'nearest' });
        const bounds = section?.getBoundingClientRect();
        const retry = document.querySelector('.report-retry');
        return {
          state: document.querySelector('[data-report-state]')?.getAttribute('data-report-state'),
          pageFitsViewport: ${reportPageViewportExpression(".report-analysis-state")}.fits,
          visible: Boolean(bounds && bounds.top >= -2 && bounds.top < innerHeight - 60),
          hasReadyReport: Boolean(document.querySelector('[data-report-state="ready"]')),
          retryHref: retry?.getAttribute('href') ?? null,
          invalidControls: document.querySelectorAll('[aria-invalid="true"], [data-invalid-filter]').length,
        };
      })()`,
      );
      const screenshotName = `reports-${scenario.state}-${viewport}.png`;
      await screenshot(cdp, join(outputDir, screenshotName));
      screenshots.push(screenshotName);
      check(
        measurements.state === scenario.state &&
          measurements.pageFitsViewport &&
          measurements.visible,
        `${scenario.state} ${viewport} is not accessible inside the viewport`,
        measurements,
      );
      check(
        !measurements.hasReadyReport,
        `${scenario.state} ${viewport} leaks partial results`,
        measurements,
      );
      if (scenario.state === "api-error") {
        check(
          measurements.retryHref === scenario.route,
          `API error ${viewport} lost its recoverable URL`,
          measurements,
        );
      }
      if (scenario.state === "filter-error") {
        check(
          measurements.invalidControls >= 3,
          `Invalid filter ${viewport} loses error descriptions`,
          measurements,
        );
      }
      snapshots.push({
        viewport,
        state: scenario.state,
        route: scenario.route,
        screenshot: screenshotName,
        measurements,
        ...(scenario.state === "api-error"
          ? { recoveries: await recoverMobileReport(cdp, scenario.route, viewport, context) }
          : {}),
      });
    }
  }
  return snapshots;
}
