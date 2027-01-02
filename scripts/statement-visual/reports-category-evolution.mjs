import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { evaluate, launchChrome, navigate, screenshot, setViewport, sleep } from "./cdp.mjs";
import { loginExpression } from "./fixtures.mjs";
import { reportPageViewportExpression } from "./report-page-viewport.mjs";
import { validateCashFlow, validateMobileStates } from "./reports-718-extra-browser.mjs";
import { validateMultiCurrency } from "./reports-718-multicurrency-browser.mjs";

const baseUrl = process.env.SOLVERFIN_WEB_URL ?? "http://127.0.0.1:5173";
const outputDir = process.env.STATEMENT_VISUAL_OUTPUT ?? "artifacts/statement-visual";
const chromePath = process.env.CHROME_BIN;
const failures = [];
const screenshots = [];
let browserVersion = "unknown";

if (!chromePath) throw new Error("CHROME_BIN is required for reports visual validation.");
await mkdir(outputDir, { recursive: true });

const report = {
  generatedAt: new Date().toISOString(),
  commit: process.env.GITHUB_SHA ?? "local",
  browser: browserVersion,
  desktop: null,
  mobile: null,
  empty: null,
  filterError: null,
  multiCurrency: [],
  cashFlow: [],
  mobileStates: [],
  negativeControl: null,
  failures,
  screenshots,
};

let browser;
try {
  browser = await launchChrome({ baseUrl, chromePath });
  browserVersion = browser.version;
  report.browser = browserVersion;
  await login(browser.cdp);
  const seeded = await seedReportData(browser.cdp);
  report.desktop = await validateReadyDesktop(browser.cdp, seeded.month);
  report.mobile = await validateReadyMobile(browser.cdp, seeded.month);
  report.empty = await validateEmptyState(browser.cdp);
  report.filterError = await validateFilterError(browser.cdp);
  const extraContext = { baseUrl, outputDir, screenshots, check, navigateWithRetry, waitForState };
  report.multiCurrency = await validateMultiCurrency(browser.cdp, seeded.month, extraContext);
  report.negativeControl = await validateClippedCategoryNegativeControl(browser.cdp);
  report.viewportNegativeControl = await validateReportViewportNegativeControl(browser.cdp);
  report.cashFlow = await validateCashFlow(browser.cdp, extraContext);
  report.mobileStates = await validateMobileStates(browser.cdp, {
    ...extraContext,
    month: seeded.month,
  });
} catch (error) {
  failures.push({ message: "Reports visual validation crashed", details: serializeError(error) });
} finally {
  if (browser) await browser.close(outputDir);
}

await writeFile(
  join(outputDir, "reports-category-evolution.json"),
  `${JSON.stringify(report, null, 2)}\n`,
);
await writeFile(join(outputDir, "REPORTS-CATEGORY-EVOLUTION.md"), renderMarkdown(report));

if (failures.length > 0) {
  for (const failure of failures) console.error(`- ${failure.message}`);
  process.exitCode = 1;
} else {
  console.log("Reports category evolution desktop, mobile, empty and error validation passed.");
}

async function login(cdp) {
  await setViewport(cdp, 1440, 900);
  await navigateWithRetry(cdp, `${baseUrl}/login`, "login");
  const result = await evaluate(cdp, loginExpression());
  assert.equal(result.ok, true, `Demo login failed: ${result.status} ${result.body}`);
}

async function seedReportData(cdp) {
  return evaluate(
    cdp,
    `(() => {
      const run = async () => {
        const request = async (path, options = {}) => {
          const response = await fetch(path, {
            credentials: 'same-origin',
            ...options,
            headers: { 'content-type': 'application/json', ...(options.headers || {}) },
          });
          const body = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(path + ' -> ' + response.status + ' ' + JSON.stringify(body));
          return body;
        };
        const suffix = Date.now().toString(36);
        const accountsBody = await request('/api/accounts');
        let account = accountsBody.accounts?.find((item) => item.status === 'active');
        if (!account) {
          account = (await request('/api/accounts', {
            method: 'POST',
            body: JSON.stringify({ name: 'Conta relatório visual ' + suffix, kind: 'checking', openingBalanceMinor: 0 }),
          })).account;
        }
        const incomeCategory = (await request('/api/categories', {
          method: 'POST',
          body: JSON.stringify({ name: 'Receita visual ' + suffix, kind: 'income' }),
        })).category;
        const expenseCategory = (await request('/api/categories', {
          method: 'POST',
          body: JSON.stringify({ name: 'Despesa visual ' + suffix, kind: 'expense' }),
        })).category;
        const usdAccount = (await request('/api/accounts', {
          method: 'POST',
          body: JSON.stringify({
            name: 'Conta USD relatorio visual ' + suffix,
            kind: 'checking',
            openingBalanceMinor: 0,
            currency: 'USD',
          }),
        })).account;
        const occurredOn = new Date().toISOString().slice(0, 10);
        const createTransaction = (payload) => request('/api/transactions', {
          method: 'POST',
          body: JSON.stringify({
            status: 'posted',
            occurredOn,
            plannedOn: occurredOn,
            accountId: account.id,
            ...payload,
          }),
        });
        await createTransaction({
          kind: 'income',
          categoryId: incomeCategory.id,
          amountMinor: 250000,
          description: 'Receita visual ' + suffix,
        });
        await createTransaction({
          kind: 'expense',
          categoryId: expenseCategory.id,
          amountMinor: 87500,
          description: 'Despesa visual de categoria com texto extenso ' + suffix,
        });
        await createTransaction({
          kind: 'income',
          categoryId: incomeCategory.id,
          accountId: usdAccount.id,
          amountMinor: 12345,
          currency: 'USD',
          description: 'Receita em USD para confirmar separacao monetaria ' + suffix,
        });
        return { month: occurredOn.slice(0, 7), incomeCategory: incomeCategory.name, expenseCategory: expenseCategory.name };
      };
      return run();
    })()`,
  );
}

async function validateReadyDesktop(cdp, month) {
  await setViewport(cdp, 1440, 900);
  await navigateWithRetry(
    cdp,
    `${baseUrl}/relatorios?view=category-evolution&interval=monthly&start=${month}&periods=1`,
    "reports desktop",
  );
  await waitForState(cdp, "ready");
  const measurements = await evaluate(cdp, measurementExpression());
  await screenshot(cdp, join(outputDir, "reports-category-evolution-desktop.png"));
  screenshots.push("reports-category-evolution-desktop.png");

  check(
    measurements.state === "ready",
    "Reports desktop did not render the ready state",
    measurements,
  );
  check(measurements.tableCount >= 1, "Reports desktop rendered no semantic table", measurements);
  check(
    measurements.columnHeaders >= 4,
    "Reports desktop has incomplete column headers",
    measurements,
  );
  check(measurements.rowHeaders >= 3, "Reports desktop has incomplete row headers", measurements);
  check(measurements.headerSticky, "Reports desktop header is not sticky", measurements);
  check(
    measurements.descriptionSticky,
    "Reports desktop description column is not sticky",
    measurements,
  );
  check(
    measurements.scrollerTabIndex === 0,
    "Reports matrix is not keyboard focusable",
    measurements,
  );
  check(measurements.pageFitsViewport, "Reports desktop leaks horizontal overflow", measurements);
  check(measurements.unifiedCurrencyForm, "Currency uses a separate form or action", measurements);
  check(
    measurements.currencyAfterPeriod,
    "Currency does not follow the period filter",
    measurements,
  );
  check(
    measurements.currencyRowAligned,
    "Desktop currency filter is not aligned in the filter row",
    measurements,
  );
  measurements.categoryTreeHover = await validateCategoryTreeHover(cdp);
  check(
    measurements.categoryTreeHover?.matchesGoldenNeutral === true,
    "Category hierarchy toggle hover is too dark or has unreadable text",
    measurements.categoryTreeHover,
  );
  return {
    viewport: "1440x900",
    measurements,
    screenshot: "reports-category-evolution-desktop.png",
  };
}

async function validateCategoryTreeHover(cdp) {
  const target = await evaluate(
    cdp,
    `(() => {
      const button = document.querySelector('.evolution-table .category-tree-toggle');
      if (!button) return null;
      button.scrollIntoView({ block: 'center', inline: 'nearest' });
      const rect = button.getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
    })()`,
  );
  if (!target) return { matchesGoldenNeutral: false, reason: "Missing category toggle" };
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: target.x,
    y: target.y,
  });
  await sleep(160);
  const result = await evaluate(
    cdp,
    `(() => {
      const button = document.querySelector('.evolution-table .category-tree-toggle');
      const sample = document.createElement('span');
      sample.style.backgroundColor = 'var(--sf-color-neutral-control-hover)';
      sample.style.borderColor = 'var(--sf-color-neutral-control-border-hover)';
      sample.style.color = 'var(--sf-color-neutral-control-text-hover)';
      document.body.appendChild(sample);
      const actual = getComputedStyle(button);
      const expected = getComputedStyle(sample);
      const colors = {
        background: actual.backgroundColor,
        border: actual.borderTopColor,
        text: actual.color,
        expectedBackground: expected.backgroundColor,
        expectedBorder: expected.borderTopColor,
        expectedText: expected.color,
      };
      const matchesGoldenNeutral = button.matches(':hover')
        && button.getAttribute('aria-expanded') === 'true'
        && colors.background === colors.expectedBackground
        && colors.border === colors.expectedBorder
        && colors.text === colors.expectedText;
      sample.remove();
      return { matchesGoldenNeutral, colors, hovered: button.matches(':hover') };
    })()`,
  );
  await screenshot(cdp, join(outputDir, "reports-category-tree-toggle-hover.png"));
  screenshots.push("reports-category-tree-toggle-hover.png");
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  return result;
}

async function validateReadyMobile(cdp, month) {
  await setViewport(cdp, 390, 844);
  await navigateWithRetry(
    cdp,
    `${baseUrl}/relatorios?view=category-evolution&interval=monthly&start=${month}&periods=12`,
    "reports mobile",
  );
  await waitForState(cdp, "ready");
  await evaluate(cdp, `document.querySelector('.evolution-table-scroll')?.focus()`);
  const measurements = await evaluate(cdp, measurementExpression());
  await screenshot(cdp, join(outputDir, "reports-category-evolution-mobile.png"));
  screenshots.push("reports-category-evolution-mobile.png");

  check(measurements.viewportWidth === 390, "Reports mobile viewport is not 390px", measurements);
  check(measurements.pageFitsViewport, "Reports mobile page has horizontal overflow", measurements);
  check(
    measurements.tableScrollable,
    "Reports mobile matrix is not horizontally scrollable",
    measurements,
  );
  check(
    measurements.scrollerFocused,
    "Reports mobile matrix did not accept keyboard focus",
    measurements,
  );
  check(
    measurements.filterColumns === 2,
    "Reports mobile filters must use the compact two-column layout",
    measurements,
  );
  check(
    measurements.unifiedCurrencyForm,
    "Mobile currency uses a separate form or action",
    measurements,
  );
  check(
    measurements.currencyAfterPeriod,
    "Mobile currency does not follow the period filter",
    measurements,
  );
  return { viewport: "390x844", measurements, screenshot: screenshots.at(-1) };
}

async function validateEmptyState(cdp) {
  await setViewport(cdp, 1024, 700);
  await navigateWithRetry(
    cdp,
    `${baseUrl}/relatorios?view=category-evolution&interval=monthly&start=2099-01&periods=1`,
    "reports empty",
  );
  await waitForState(cdp, "empty");
  const measurements = await evaluate(cdp, measurementExpression(".report-analysis-state"));
  await screenshot(cdp, join(outputDir, "reports-category-evolution-empty.png"));
  screenshots.push("reports-category-evolution-empty.png");

  check(measurements.pageFitsViewport, "Desktop empty state overflows viewport", measurements);
  check(measurements.state === "empty", "Reports empty state was not rendered", measurements);
  check(measurements.rowHeaders >= 3, "Reports empty state lost its principal rows", measurements);
  check(
    measurements.hasAccessiblePeriod,
    "Reports empty state lost accessible period labels",
    measurements,
  );
  check(!measurements.hasCurrencySymbol, "Reports empty state invented a currency", measurements);
  return { viewport: "1024x700", measurements, screenshot: screenshots.at(-1) };
}

async function validateFilterError(cdp) {
  await setViewport(cdp, 1024, 700);
  await navigateWithRetry(
    cdp,
    `${baseUrl}/relatorios?view=category-evolution&interval=quarterly&start=2026-13&periods=abc`,
    "reports filter error",
  );
  await waitForState(cdp, "filter-error");
  const measurements = await evaluate(cdp, measurementExpression(".report-analysis-state"));
  await screenshot(cdp, join(outputDir, "reports-category-evolution-filter-error.png"));
  screenshots.push("reports-category-evolution-filter-error.png");

  check(measurements.pageFitsViewport, "Desktop filter error overflows viewport", measurements);
  check(
    measurements.intervalValue === "quarterly",
    "Invalid interval was not preserved",
    measurements,
  );
  check(measurements.startValue === "2026-13", "Invalid start was not preserved", measurements);
  check(measurements.periodsValue === "abc", "Invalid periods were not preserved", measurements);
  check(
    measurements.invalidControls >= 3,
    "Invalid controls are not identified accessibly",
    measurements,
  );
  return { viewport: "1024x700", measurements, screenshot: screenshots.at(-1) };
}

async function validateReportViewportNegativeControl(cdp) {
  const result = await evaluate(
    cdp,
    `(() => {
      const main = document.querySelector('main');
      if (!main) return { observed: false, restored: false };
      const before = ${reportPageViewportExpression()};
      const previous = main.getAttribute('style');
      main.style.maxWidth = 'none';
      main.style.width = 'calc(100vw + 64px)';
      const observed = !${reportPageViewportExpression()}.fits;
      if (previous === null) main.removeAttribute('style');
      else main.setAttribute('style', previous);
      const restored = ${reportPageViewportExpression()}.fits;
      return { before: before.fits, observed, restored };
    })()`,
  );
  check(result.before, "Report viewport negative control has an invalid baseline", result);
  check(result.observed, "Report viewport negative control missed a real width expansion", result);
  check(result.restored, "Report viewport negative control did not restore layout", result);
  return result;
}

async function validateClippedCategoryNegativeControl(cdp) {
  const checkClip = await evaluate(
    cdp,
    `(() => {
    const label = document.querySelector('.report-category-label > span:last-child');
    if (!label) return { observed: false, restored: false };
    const previous = label.getAttribute('style');
    label.style.maxWidth = '2px';
    label.style.overflow = 'hidden';
    label.style.whiteSpace = 'nowrap';
    label.style.textOverflow = 'ellipsis';
    const observed = getComputedStyle(label).textOverflow === 'ellipsis'
      && label.scrollWidth > label.clientWidth;
    if (previous === null) label.removeAttribute('style');
    else label.setAttribute('style', previous);
    const restored = getComputedStyle(label).textOverflow !== 'ellipsis';
    return { observed, restored };
  })()`,
  );
  check(checkClip.observed, "Negative control did not detect a clipped category", checkClip);
  check(checkClip.restored, "Negative control did not restore readable category styles", checkClip);
  return checkClip;
}

function measurementExpression(listSelector = ".currency-report-list") {
  return `(() => {
    const scroller = document.querySelector('.evolution-table-scroll');
    const table = document.querySelector('.evolution-table');
    const form = document.querySelector('.evolution-filters');
    const period = form?.querySelector('#report-periods');
    const currency = form?.querySelector('#report-currency');
    const action = form?.querySelector('button[type="submit"]');
    const style = form ? getComputedStyle(form) : null;
    const text = document.body.textContent || '';
    const pageViewport = ${reportPageViewportExpression(listSelector)};
    return {
      state: document.querySelector('[data-report-state]')?.getAttribute('data-report-state') || '',
      viewportWidth: window.innerWidth,
      pageFitsViewport: pageViewport.fits,
      pageViewport,
      tableCount: document.querySelectorAll('table.evolution-table').length,
      columnHeaders: table?.querySelectorAll('th[scope="col"]').length || 0,
      rowHeaders: table?.querySelectorAll('th[scope="row"]').length || 0,
      headerSticky: getComputedStyle(table?.querySelector('thead th') || document.body).position === 'sticky',
      descriptionSticky: getComputedStyle(table?.querySelector('.sticky-description') || document.body).position === 'sticky',
      scrollerTabIndex: scroller?.tabIndex ?? -1,
      scrollerFocused: document.activeElement === scroller,
      tableScrollable: Boolean(scroller && scroller.scrollWidth > scroller.clientWidth + 1),
      filterColumns: style ? style.gridTemplateColumns.split(' ').filter(Boolean).length : 0,
      unifiedCurrencyForm: Boolean(form && period && currency && action
        && document.querySelectorAll('#report-currency').length === 1
        && document.querySelectorAll('.report-currency-filter').length === 0),
      currencyAfterPeriod: Boolean(period && currency && action
        && (period.compareDocumentPosition(currency) & Node.DOCUMENT_POSITION_FOLLOWING)
        && (currency.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING)),
      currencyRowAligned: Boolean(period && currency && action
        && Math.abs(period.getBoundingClientRect().top - currency.getBoundingClientRect().top) <= 2
        && currency.getBoundingClientRect().left >= period.getBoundingClientRect().right - 2
        && action.getBoundingClientRect().left >= currency.getBoundingClientRect().right - 2),
      hasAccessiblePeriod: Boolean(table?.querySelector('th[scope="col"] .sr-only')),
      hasCurrencySymbol: /R\\$|US\\$|€|£/.test(text),
      intervalValue: document.querySelector('input[name="interval"]')?.value || '',
      startValue: document.querySelector('input[name="start"]')?.value || '',
      periodsValue: document.querySelector('input[name="periods"]')?.value || '',
      invalidControls: document.querySelectorAll('[aria-invalid="true"], [data-invalid-filter]').length,
    };
  })()`;
}

async function waitForState(cdp, expected) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const state = await evaluate(
      cdp,
      `document.querySelector('[data-report-state]')?.getAttribute('data-report-state') || ''`,
    );
    if (state === expected) return;
    await sleep(100);
  }
  throw new Error(`Reports state ${expected} did not render.`);
}

async function navigateWithRetry(cdp, url, label) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await navigate(cdp, url);
      return;
    } catch (error) {
      if (attempt === 3) throw error;
      console.warn(`Navigation to ${label} failed on attempt ${attempt}; retrying.`);
      await sleep(400 * attempt);
    }
  }
}

function check(condition, message, details) {
  if (!condition) failures.push({ message, details });
}

function serializeError(error) {
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack ?? "" };
  }
  return { name: "UnknownError", message: String(error), stack: "" };
}

function renderMarkdown(value) {
  return `# Reports category evolution visual validation\n\n- Commit: \`${value.commit}\`\n- Browser: ${value.browser}\n- Failures: ${value.failures.length}\n- Screenshots: ${value.screenshots.join(", ")}\n`;
}
