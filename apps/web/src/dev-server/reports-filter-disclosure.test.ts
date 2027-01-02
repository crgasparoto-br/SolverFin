import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { renderReportFilterDisclosureRuntime } from "./reports-filter-disclosure.js";

function runDisclosure(state: string, mobile: boolean) {
  class Input {
    value: string;
    constructor(value: string) {
      this.value = value;
    }
  }
  class Select {
    selectedOptions: { textContent: string }[];
    constructor(text: string) {
      this.selectedOptions = [{ textContent: text }];
    }
  }
  const controls: Record<string, Input | Select> = {
    start: new Input("2027-01"),
    periods: new Input("12"),
    origin: new Select("Conta de teste"),
    currency: new Select("USD"),
  };
  const form = {
    querySelector(selector: string) {
      if (selector.startsWith(".interval-switcher")) return { textContent: "Mensal" };
      const name = selector.match(/name="([^"]+)"/)?.[1] ?? "";
      return controls[name] ?? null;
    },
  };
  const context = { textContent: "" };
  class Details {
    open = true;
    querySelector(selector: string) {
      return selector === "form.report-filters" ? form : context;
    }
  }
  const details = new Details();
  let listener: (() => void) | undefined;
  const media = {
    matches: mobile,
    addEventListener(event: string, callback: () => void) {
      assert.equal(event, "change");
      listener = callback;
    },
  };
  runInNewContext(renderReportFilterDisclosureRuntime().slice(8, -9), {
    HTMLDetailsElement: Details,
    HTMLInputElement: Input,
    HTMLSelectElement: Select,
    document: {
      querySelector: (selector: string) =>
        selector === "[data-report-state]" ? { dataset: { reportState: state } } : details,
    },
    window: { matchMedia: () => media },
  });
  return {
    details,
    context,
    setCurrency: (currency: string) => {
      controls.currency = new Select(currency);
    },
    resize: (next: boolean) => {
      media.matches = next;
      listener?.();
    },
  };
}

test("ready mobile compacts existing controls and retains applied period, account and currency", () => {
  const { details, context, setCurrency, resize } = runDisclosure("ready", true);
  assert.equal(details.open, false);
  assert.match(context.textContent, /Mensal · 2027-01 · 12 períodos · Conta de teste · USD/u);
  setCurrency("BRL");
  resize(false);
  assert.equal(details.open, true);
  assert.match(
    context.textContent,
    /USD$/u,
    "unsubmitted selection must not replace applied context",
  );
  resize(true);
  assert.equal(details.open, false);
});

test("error and empty state leave controls open; desktop ready keeps the original visible form", () => {
  for (const state of ["api-error", "filter-error", "empty", "loading"])
    assert.equal(runDisclosure(state, true).details.open, true);
  assert.equal(runDisclosure("ready", false).details.open, true);
});
