import { join } from "node:path";
import { evaluate, screenshot } from "./cdp.mjs";
import { reportPageViewportExpression } from "./report-page-viewport.mjs";

/** Exercise the existing SSR form from a safe API error, once per currency. */
export async function recoverMobileReport(cdp, route, viewport, context) {
  const { baseUrl, month, outputDir, screenshots, check, navigateWithRetry, waitForState } =
    context;
  const recoveries = [];
  for (const currency of ["BRL", "USD"]) {
    const errorRoute = route + "&currency=" + currency;
    await navigateWithRetry(cdp, baseUrl + errorRoute, `API error ${currency} ${viewport}`);
    await waitForState(cdp, "api-error");
    const before = await evaluate(
      cdp,
      `(() => {
      const form = document.querySelector('form.evolution-filters');
      const origin = form?.querySelector('select[name="origin"]');
      const start = form?.querySelector('input[name="start"]');
      const selected = form?.querySelector('select[name="currency"]');
      const safe = !document.querySelector('[data-report-state="ready"]') &&
        document.querySelector('.report-retry')?.getAttribute('href') === ${JSON.stringify(errorRoute)};
      if (!safe || !form || !origin || !start || selected?.value !== ${JSON.stringify(currency)}) return false;
      origin.value = '';
      start.value = ${JSON.stringify(month)};
      if (origin.value !== '' || start.value !== ${JSON.stringify(month)}) return false;
      setTimeout(() => form.requestSubmit(), 0);
      return true;
    })()`,
    );
    check(before, `Mobile ${currency} ${viewport} could not correct the error filters`, { before });
    await waitForState(cdp, "ready");
    const proof = await evaluate(
      cdp,
      `(() => ({
      state: document.querySelector('[data-report-state]')?.dataset.reportState,
      route: location.pathname + location.search,
      currencies: Array.from(document.querySelectorAll('.currency-report-list [data-report-analysis]'))
        .map(block => block.dataset.currency),
      selectedCurrency: document.querySelector('#report-currency')?.value,
      pageFitsViewport: ${reportPageViewportExpression(".currency-report-list")}.fits,
      errorGone: !document.querySelector('.report-state-api-error, .report-retry')
    }))()`,
    );
    const corrected = new URL(proof.route, baseUrl).searchParams;
    check(
      proof.state === "ready" &&
        proof.currencies.join("|") === currency &&
        proof.selectedCurrency === currency &&
        proof.pageFitsViewport &&
        proof.errorGone &&
        corrected.get("start") === month &&
        !corrected.has("cardId") &&
        !corrected.get("origin"),
      `Mobile ${currency} ${viewport} did not recover with correct filters`,
      proof,
    );
    const file = `reports-api-recovered-${viewport}-${currency.toLowerCase()}.png`;
    await screenshot(cdp, join(outputDir, file));
    screenshots.push(file);
    recoveries.push({ currency, month, before, screenshot: file, ...proof });
  }
  return recoveries;
}
