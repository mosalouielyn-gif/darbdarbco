import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, describe, test } from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement, useMemo } from "react";
import { createRoot } from "react-dom/client";
import {
  formatPayrollPricingAmount,
  hasNonZeroPayrollPricingAmount,
} from "../../resources/ts/app/lib/payroll-pricing-display.ts";
import { buildPayrollPricingSummaryDisplay } from "../../resources/ts/app/lib/payroll-pricing-summary-display.ts";

const previewComponentPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../resources/ts/app/components/payroll-pricing-preview.tsx",
);

const categories = {
  class_a_big_hands: {
    usd_price: "6.000000",
    quantity: 2,
    php_unit_rate_exact: "600.00000000000000",
    php_earnings_exact: "1200.00000000000000",
  },
  class_a_small_hands: {
    usd_price: "2.000000",
    quantity: 3,
    php_unit_rate_exact: "200.00000000000000",
    php_earnings_exact: "600.00000000000000",
  },
  class_a_cps: {
    usd_price: "1.500000",
    quantity: 1,
    php_unit_rate_exact: "150.00000000000000",
    php_earnings_exact: "150.00000000000000",
  },
  class_b_big_hands: {
    usd_price: "3.000000",
    quantity: 1,
    php_unit_rate_exact: "300.00000000000000",
    php_earnings_exact: "300.00000000000000",
  },
  class_b_small_hands: {
    usd_price: "0.250000",
    quantity: 4,
    php_unit_rate_exact: "25.00000000000000",
    php_earnings_exact: "100.00000000000000",
  },
  class_b_cps: {
    usd_price: "4.000000",
    quantity: 0,
    php_unit_rate_exact: "400.00000000000000",
    php_earnings_exact: "0.00000000000000",
  },
  special_product: {
    usd_price: "9.000000",
    quantity: 1,
    php_unit_rate_exact: "900.00000000000000",
    php_earnings_exact: "900.00000000000000",
  },
};

const previewFixture = {
  pricing_mode: "manager_usd",
  sources: [
    {
      source_table: "production_box_records",
      source_record_id: 41,
      source_reference: "PB-2026-12-02-001",
      production_date: "2026-12-02",
      applied_rate_version_id: "12345678-1234-4abc-8def-1234567890ab",
      rate_effective_date: "2026-12-02",
      usd_to_php_rate: "100.00000000",
      categories,
      source_gross_php_exact: "3250.00000000000000",
      is_final_payable: false,
    },
    {
      source_table: "production_box_records",
      source_record_id: 52,
      source_reference: "PB-2026-12-09-002",
      production_date: "2026-12-09",
      applied_rate_version_id: "abcdefab-cdef-4abc-8def-abcdefabcdef",
      rate_effective_date: "2026-12-09",
      usd_to_php_rate: "63.47850000",
      categories: {
        ...categories,
        class_a_big_hands: {
          usd_price: "2.000000",
          quantity: 1,
          php_unit_rate_exact: "126.95700000000000",
          php_earnings_exact: "126.95700000000000",
        },
        class_a_small_hands: {
          ...categories.class_a_small_hands,
          quantity: 0,
          php_earnings_exact: "0.00000000000000",
        },
        class_a_cps: { ...categories.class_a_cps, quantity: 0, php_earnings_exact: "0.00000000000000" },
        class_b_big_hands: { ...categories.class_b_big_hands, quantity: 0, php_earnings_exact: "0.00000000000000" },
        class_b_small_hands: { ...categories.class_b_small_hands, quantity: 0, php_earnings_exact: "0.00000000000000" },
        class_b_cps: { ...categories.class_b_cps, quantity: 0, php_earnings_exact: "0.00000000000000" },
        special_product: { ...categories.special_product, quantity: 0, php_earnings_exact: "0.00000000000000" },
      },
      source_gross_php_exact: "126.95700000000000",
      is_final_payable: false,
    },
  ],
  settlement: {
    calculation_rule_id: "provisional_half_up_v1",
    exact_gross_php: "3376.95700000000000",
    gross_rounding_adjustment_php: "0.00300000000000",
    gross_php: "3376.96",
    credit_deduction_php: "100.00",
    previous_balance_php: "0.00",
    labor_cost_php: "0.00",
    other_deductions_php: "0.00",
    total_deductions_php: "100.00",
    net_php: "3276.96",
  },
  is_final_payable: false,
};

describe("Payroll pricing preview presentation", () => {
  let bundleDirectory;
  let componentModule;

  before(async () => {
    bundleDirectory = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), ".payroll-pricing-preview-"));
    const bundlePath = join(bundleDirectory, "payroll-pricing-preview.mjs");

    await build({
      entryPoints: [previewComponentPath],
      outfile: bundlePath,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      jsx: "automatic",
      external: ["react", "react-dom", "react-dom/*"],
      logLevel: "silent",
    });

    componentModule = await import(pathToFileURL(bundlePath).href);
  });

  after(async () => {
    if (bundleDirectory) {
      await rm(bundleDirectory, { recursive: true, force: true });
    }
  });

  test("formats exact currency strings without float conversion or unnecessary zeroes", () => {
    assert.equal(formatPayrollPricingAmount("6.000000", "USD"), "$6.00");
    assert.equal(formatPayrollPricingAmount("600.00000000000000", "PHP"), "₱600.00");
    assert.equal(formatPayrollPricingAmount("63.47850000", "PHP"), "₱63.4785");
    assert.equal(formatPayrollPricingAmount("126.95700000000000", "PHP"), "₱126.957");
    assert.equal(formatPayrollPricingAmount("4200.00000000000000", "PHP"), "₱4,200.00");
    assert.equal(formatPayrollPricingAmount("123456789012.123456", "USD"), "$123,456,789,012.123456");
    assert.equal(formatPayrollPricingAmount("-0.00500000000000", "PHP"), "−₱0.005");
    assert.equal(formatPayrollPricingAmount(null, "PHP"), "—");
    assert.equal(hasNonZeroPayrollPricingAmount("0.00000000"), false);
    assert.equal(hasNonZeroPayrollPricingAmount("0.00000001"), true);
  });

  test("renders separate harvest tables without placing the payroll summary in production details", async () => {
    const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", {
      pretendToBeVisual: true,
      url: "http://localhost/",
    });
    const windowProperties = [
      "window",
      "document",
      "navigator",
      "HTMLElement",
      "Element",
      "Node",
      "Event",
      "MouseEvent",
      "MutationObserver",
      "getComputedStyle",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ];
    const originalDescriptors = new Map(
      windowProperties.map((property) => [property, Object.getOwnPropertyDescriptor(globalThis, property)]),
    );
    const originalActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
    const container = dom.window.document.getElementById("root");
    const root = createRoot(container);

    for (const property of windowProperties) {
      const value = property === "getComputedStyle"
        ? dom.window.getComputedStyle.bind(dom.window)
        : property === "requestAnimationFrame"
          ? dom.window.requestAnimationFrame.bind(dom.window)
          : property === "cancelAnimationFrame"
            ? dom.window.cancelAnimationFrame.bind(dom.window)
            : dom.window[property];

      Object.defineProperty(globalThis, property, { configurable: true, value, writable: true });
    }

    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    try {
      await act(async () => {
        root.render(createElement(componentModule.PayrollPricingBreakdown, {
          preview: previewFixture,
          loading: false,
          error: "",
          compactCorrectionView: true,
        }));
      });

      const tables = [...container.querySelectorAll("table")];
      assert.equal(tables.length, 2, "each production source gets its own table");
      assert.equal(tables[0].querySelectorAll("tbody tr").length, 7, "all seven pricing categories render");
      assert.deepEqual(
        [...tables[0].querySelectorAll("thead th")].map((heading) => heading.textContent?.trim()),
        ["Category", "Quantity", "USD / Box", "PHP / Box", "PHP Subtotal"],
      );
      assert.ok(tables.every((table) => table.classList.contains("min-w-[44rem]")), "table columns keep a compact minimum width");
      assert.ok(tables.every((table) => table.parentElement?.classList.contains("overflow-x-auto")), "narrow viewports scroll inside each table");

      const firstRow = [...tables[0].querySelectorAll("tbody tr")][0];
      assert.deepEqual(
        [...firstRow.querySelectorAll("th, td")].map((cell) => cell.textContent?.trim()),
        ["Class A — Big Hands", "2", "$6.00", "₱600.00", "₱1,200.00"],
      );
      const fractionalRateRow = [...tables[1].querySelectorAll("tbody tr")][0];
      assert.equal(fractionalRateRow.querySelectorAll("td")[2].textContent?.trim(), "₱126.957");
      const auditDetails = [...container.querySelectorAll("details")];
      assert.equal(auditDetails.length, 2, "each source keeps one pricing audit disclosure");
      assert.ok(auditDetails.every((details) => !details.open), "audit metadata is collapsed by default");
      assert.ok(auditDetails[0].textContent?.includes("Rate version 12345678-1234-4abc-8def-1234567890ab"));
      assert.ok(auditDetails[1].textContent?.includes("Rate version abcdefab-cdef-4abc-8def-abcdefabcdef"));
      assert.ok(auditDetails[0].textContent?.includes("Effective 2026-12-02"));
      assert.equal(tables[0].closest("section")?.querySelector("header")?.textContent?.includes("Rate version"), false);
      assert.equal(tables[0].closest("section")?.querySelector("header")?.textContent?.includes("Effective"), false);
      assert.ok(container.textContent?.includes("1 USD = ₱63.4785"), "each harvest retains its applied exchange rate");
      assert.equal(container.textContent?.includes("Unit rates and subtotals retain exact precision"), false);
      assert.ok(container.textContent?.includes("Harvest Gross"));
      assert.equal(container.querySelectorAll("#payroll-pricing-summary-heading").length, 0);
      assert.equal(container.textContent?.includes("Provisional Net Pay"), false);

      await act(async () => {
        root.render(createElement(componentModule.PayrollPricingBreakdown, {
          preview: previewFixture,
          loading: false,
          error: "",
        }));
      });
      assert.equal(container.querySelectorAll("details").length, 0, "the standard preparation view keeps its existing audit presentation");
      assert.equal(container.querySelectorAll(".payroll-pricing-rate-version").length, 2);
      assert.ok([...container.querySelectorAll("table")].every((table) => table.classList.contains("min-w-[52rem]")));
    } finally {
      await act(async () => root.unmount());

      if (originalActEnvironment === undefined) {
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
      } else {
        globalThis.IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
      }

      for (const [property, descriptor] of originalDescriptors) {
        if (descriptor) {
          Object.defineProperty(globalThis, property, descriptor);
        } else {
          delete globalThis[property];
        }
      }

      dom.window.close();
    }
  });

  test("updates exact summary amounts from current deductions without changing source pricing", async () => {
    const baseSettlement = previewFixture.settlement;
    const initial = buildPayrollPricingSummaryDisplay(baseSettlement, "150", [{ amount: "87" }, { amount: "87" }]);
    const changed = buildPayrollPricingSummaryDisplay(baseSettlement, "250", [{ amount: "87" }]);

    assert.equal(initial.error, "");
    assert.equal(initial.summary?.grossPhp, "3376.96");
    assert.equal(initial.summary?.creditDeductionPhp, "100.00");
    assert.equal(initial.summary?.laborCostPhp, "150.00");
    assert.equal(initial.summary?.otherDeductionsPhp, "174.00");
    assert.equal(initial.summary?.totalDeductionsPhp, "424.00");
    assert.equal(initial.summary?.netPhp, "2952.96");

    assert.equal(changed.error, "");
    assert.equal(changed.summary?.grossPhp, "3376.96", "source gross stays from the unchanged server pricing preview");
    assert.equal(changed.summary?.totalDeductionsPhp, "437.00");
    assert.equal(changed.summary?.netPhp, "2939.96");
  });

  test("does not reload for unrelated form edits and ignores stale source responses", async () => {
    const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", {
      pretendToBeVisual: true,
      url: "http://localhost/",
    });
    const windowProperties = [
      "window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "MouseEvent",
      "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
    ];
    const originalDescriptors = new Map(
      windowProperties.map((property) => [property, Object.getOwnPropertyDescriptor(globalThis, property)]),
    );
    const originalActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
    const container = dom.window.document.getElementById("root");
    const root = createRoot(container);
    const requests = [];
    const loadPreview = (request, signal) => new Promise((resolve) => {
      requests.push({ request, signal, resolve });
    });
    let currentInputs = {};
    function Harness() {
      const { contextKey, beneficiaryId, payrollPeriod, laborCost, deductionAmount } = currentInputs;
      const request = useMemo(() => ({
        beneficiary_id: beneficiaryId,
        payroll_period: payrollPeriod,
        production_sources: [{ source_table: "production_box_records", id: contextKey === "period-a" ? 41 : contextKey === "period-b" ? 52 : 63 }],
      }), [contextKey]);
      const state = componentModule.usePayrollPricingPreview(contextKey, request, loadPreview);

      return createElement("div", null,
        createElement("input", { id: "labor", value: laborCost, readOnly: true }),
        createElement("input", { id: "deduction", value: deductionAmount, readOnly: true }),
        createElement("span", { "data-loading": state.loading }, state.loading ? "loading" : "ready"),
        createElement("span", { id: "preview-reference" }, state.preview?.sources[0]?.source_reference ?? "unavailable"),
        createElement("span", { id: "preview-error" }, state.error),
      );
    }
    const renderHarness = async (inputs) => {
      currentInputs = inputs;
      await act(async () => root.render(createElement(Harness)));
    };

    for (const property of windowProperties) {
      const value = property === "getComputedStyle"
        ? dom.window.getComputedStyle.bind(dom.window)
        : property === "requestAnimationFrame"
          ? dom.window.requestAnimationFrame.bind(dom.window)
          : property === "cancelAnimationFrame"
            ? dom.window.cancelAnimationFrame.bind(dom.window)
            : dom.window[property];

      Object.defineProperty(globalThis, property, { configurable: true, value, writable: true });
    }

    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    try {
      await renderHarness({
        contextKey: "period-a",
        beneficiaryId: 3,
        payrollPeriod: "December 1-15, 2026",
        laborCost: "0",
        deductionAmount: "0",
      });
      assert.equal(requests.length, 1, "initial source context loads once");
      assert.equal(container.querySelector('[data-loading="true"]')?.textContent, "loading");

      await act(async () => requests[0].resolve({ ...previewFixture, sources: [{ ...previewFixture.sources[0], source_reference: "SOURCE-A" }] }));
      assert.equal(container.querySelector("#preview-reference")?.textContent, "SOURCE-A");

      await renderHarness({
        contextKey: "period-a",
        beneficiaryId: 3,
        payrollPeriod: "December 1-15, 2026",
        laborCost: "150",
        deductionAmount: "87",
      });
      await act(async () => {
        container.querySelector("#labor")?.dispatchEvent(new dom.window.Event("focus", { bubbles: true }));
        container.dispatchEvent(new dom.window.Event("scroll", { bubbles: true }));
      });
      assert.equal(requests.length, 1, "labor edits, deduction edits, focus, and scrolling do not resolve source pricing again");
      assert.equal(container.querySelector("#preview-reference")?.textContent, "SOURCE-A");

      await renderHarness({
        contextKey: "period-b",
        beneficiaryId: 4,
        payrollPeriod: "December 16-31, 2026",
        laborCost: "150",
        deductionAmount: "87",
      });
      assert.equal(requests.length, 2, "a new beneficiary, period, and source context triggers a fresh request");
      assert.equal(container.querySelector("#preview-reference")?.textContent, "unavailable", "the prior source preview is hidden while the new context loads");

      await renderHarness({
        contextKey: "period-c",
        beneficiaryId: 5,
        payrollPeriod: "January 1-15, 2027",
        laborCost: "150",
        deductionAmount: "87",
      });
      assert.equal(requests.length, 3);
      assert.equal(requests[1].signal.aborted, true, "changing source context aborts the old request");
      await act(async () => requests[2].resolve({ ...previewFixture, sources: [{ ...previewFixture.sources[0], source_reference: "SOURCE-C" }] }));
      assert.equal(container.querySelector("#preview-reference")?.textContent, "SOURCE-C");

      await act(async () => requests[1].resolve({ ...previewFixture, sources: [{ ...previewFixture.sources[0], source_reference: "STALE-SOURCE-B" }] }));
      assert.equal(container.querySelector("#preview-reference")?.textContent, "SOURCE-C", "a late response cannot overwrite the current source preview");
    } finally {
      await act(async () => root.unmount());

      if (originalActEnvironment === undefined) {
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
      } else {
        globalThis.IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
      }

      for (const [property, descriptor] of originalDescriptors) {
        if (descriptor) {
          Object.defineProperty(globalThis, property, descriptor);
        } else {
          delete globalThis[property];
        }
      }

      dom.window.close();
    }
  });

  test("renders the single summary after deduction values with a clear invalid-input state", async () => {
    const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", {
      pretendToBeVisual: true,
      url: "http://localhost/",
    });
    const windowProperties = [
      "window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "MouseEvent",
      "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
    ];
    const originalDescriptors = new Map(
      windowProperties.map((property) => [property, Object.getOwnPropertyDescriptor(globalThis, property)]),
    );
    const originalActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
    const container = dom.window.document.getElementById("root");
    const root = createRoot(container);
    const result = buildPayrollPricingSummaryDisplay(previewFixture.settlement, "150", [{ amount: "87" }, { amount: "87" }]);

    for (const property of windowProperties) {
      const value = property === "getComputedStyle"
        ? dom.window.getComputedStyle.bind(dom.window)
        : property === "requestAnimationFrame"
          ? dom.window.requestAnimationFrame.bind(dom.window)
          : property === "cancelAnimationFrame"
            ? dom.window.cancelAnimationFrame.bind(dom.window)
            : dom.window[property];

      Object.defineProperty(globalThis, property, { configurable: true, value, writable: true });
    }

    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    try {
      await act(async () => {
        root.render(createElement(componentModule.PayrollPricingSummary, {
          preview: previewFixture,
          summary: result.summary,
          loading: false,
          error: "",
          inputError: result.error,
          hasProductionContext: true,
          hasEligibleSources: true,
          compactCorrectionView: true,
        }));
      });

      assert.equal(container.querySelectorAll("#payroll-pricing-summary-heading").length, 1);
      assert.ok(container.textContent?.includes("Gross Income"));
      assert.ok(container.textContent?.includes("Total Deductions"));
      assert.ok(container.textContent?.includes("Provisional Net Pay"));
      assert.equal(container.textContent?.includes("Total Material Credit Deductions"), false);
      assert.equal(container.textContent?.includes("Labor Cost"), false);
      assert.equal(container.textContent?.includes("Other Authorized Deductions"), false);
      assert.equal(container.querySelectorAll("[aria-labelledby='payroll-pricing-summary-heading'] > div")[0]?.children.length, 2, "gross and deductions use equal summary cards");
      assert.ok(container.textContent?.includes("₱424.00"));
      assert.ok(container.textContent?.includes("₱2,952.96"));
      assert.ok(container.textContent?.includes("not official DARBCO settlement policy"));
      assert.ok(container.textContent?.includes("Provisional HALF_UP demo calculation only"));

      const updatedResult = buildPayrollPricingSummaryDisplay(previewFixture.settlement, "250", [{ amount: "87" }]);
      await act(async () => {
        root.render(createElement(componentModule.PayrollPricingSummary, {
          preview: previewFixture,
          summary: updatedResult.summary,
          loading: false,
          error: "",
          inputError: updatedResult.error,
          hasProductionContext: true,
          hasEligibleSources: true,
        }));
      });

      assert.ok(container.textContent?.includes("₱437.00"), "the displayed total deductions follow current form values");
      assert.ok(container.textContent?.includes("₱2,939.96"), "the displayed net pay follows current form values");

      const invalidResult = buildPayrollPricingSummaryDisplay(previewFixture.settlement, "150", [{ amount: "" }]);
      await act(async () => {
        root.render(createElement(componentModule.PayrollPricingSummary, {
          preview: previewFixture,
          summary: invalidResult.summary,
          loading: false,
          error: "",
          inputError: invalidResult.error,
          hasProductionContext: true,
          hasEligibleSources: true,
        }));
      });

      assert.equal(container.textContent?.includes("₱2,952.96"), false, "an invalid current input never leaves the previous net pay visible");
      assert.ok(container.querySelector('[role="alert"]')?.textContent?.includes("Enter valid PHP amounts"));
    } finally {
      await act(async () => root.unmount());

      if (originalActEnvironment === undefined) {
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
      } else {
        globalThis.IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
      }

      for (const [property, descriptor] of originalDescriptors) {
        if (descriptor) {
          Object.defineProperty(globalThis, property, descriptor);
        } else {
          delete globalThis[property];
        }
      }

      dom.window.close();
    }
  });

  test("omits a zero rounding adjustment while keeping the settlement summary", async () => {
    const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", {
      pretendToBeVisual: true,
      url: "http://localhost/",
    });
    const windowProperties = [
      "window",
      "document",
      "navigator",
      "HTMLElement",
      "Element",
      "Node",
      "Event",
      "MouseEvent",
      "MutationObserver",
      "getComputedStyle",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ];
    const originalDescriptors = new Map(
      windowProperties.map((property) => [property, Object.getOwnPropertyDescriptor(globalThis, property)]),
    );
    const originalActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
    const container = dom.window.document.getElementById("root");
    const root = createRoot(container);
    const zeroAdjustmentPreview = structuredClone(previewFixture);
    zeroAdjustmentPreview.settlement.gross_rounding_adjustment_php = "0.00000000";

    for (const property of windowProperties) {
      const value = property === "getComputedStyle"
        ? dom.window.getComputedStyle.bind(dom.window)
        : property === "requestAnimationFrame"
          ? dom.window.requestAnimationFrame.bind(dom.window)
          : property === "cancelAnimationFrame"
            ? dom.window.cancelAnimationFrame.bind(dom.window)
            : dom.window[property];

      Object.defineProperty(globalThis, property, { configurable: true, value, writable: true });
    }

    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    try {
      await act(async () => {
        const result = buildPayrollPricingSummaryDisplay(zeroAdjustmentPreview.settlement, "0", []);
        root.render(createElement(componentModule.PayrollPricingSummary, {
          preview: zeroAdjustmentPreview,
          summary: result.summary,
          loading: false,
          error: "",
          inputError: result.error,
          hasProductionContext: true,
          hasEligibleSources: true,
        }));
      });

      assert.equal(container.textContent?.includes("Rounding Adjustment"), false);
      assert.equal(container.textContent?.includes("Exact gross"), false);
      assert.equal(container.querySelectorAll("#payroll-pricing-summary-heading").length, 1);
    } finally {
      await act(async () => root.unmount());

      if (originalActEnvironment === undefined) {
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
      } else {
        globalThis.IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
      }

      for (const [property, descriptor] of originalDescriptors) {
        if (descriptor) {
          Object.defineProperty(globalThis, property, descriptor);
        } else {
          delete globalThis[property];
        }
      }

      dom.window.close();
    }
  });

test("shows production loading, empty, API error, and existing submitted payroll states with working actions", async () => {
  const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });
  const windowProperties = [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "MutationObserver",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ];
  const originalDescriptors = new Map(
    windowProperties.map((property) => [property, Object.getOwnPropertyDescriptor(globalThis, property)]),
  );
  const originalActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const container = dom.window.document.getElementById("root");
  const root = createRoot(container);
  let retryCount = 0;
  let viewCount = 0;

  for (const property of windowProperties) {
    const value = property === "getComputedStyle"
      ? dom.window.getComputedStyle.bind(dom.window)
      : property === "requestAnimationFrame"
        ? dom.window.requestAnimationFrame.bind(dom.window)
        : property === "cancelAnimationFrame"
          ? dom.window.cancelAnimationFrame.bind(dom.window)
          : dom.window[property];

    Object.defineProperty(globalThis, property, { configurable: true, value, writable: true });
  }

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const render = async (props) => {
    await act(async () => {
      root.render(createElement(componentModule.PayrollPricingBreakdown, {
        preview: null,
        loading: false,
        error: "",
        ...props,
      }));
    });
  };

  try {
    await render({ productionLoading: true, hasProductionContext: true });
    assert.equal(container.textContent?.includes("Loading production records..."), true);
    assert.equal(container.textContent?.includes("Pricing preview will appear"), false);

    await render({ hasProductionContext: true, hasEligibleSources: false });
    assert.equal(container.textContent?.includes("No available production records for this beneficiary and payroll period."), true);

    await render({
      hasProductionContext: true,
      productionError: "The production service is unavailable.",
      onRetry: () => { retryCount += 1; },
    });
    assert.equal(container.querySelector('[role="alert"]')?.textContent?.includes("Could not load production records"), true);
    await act(async () => container.querySelector("button")?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
    assert.equal(retryCount, 1);

    await render({
      hasProductionContext: true,
      existingSubmittedPayrollSlipNo: "BP-2026-001",
      onViewExistingPayroll: () => { viewCount += 1; },
    });
    assert.equal(container.textContent?.includes("already been submitted for this beneficiary and period"), true);
    await act(async () => container.querySelector("button")?.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })));
    assert.equal(viewCount, 1);
    assert.equal(container.querySelectorAll("table").length, 0);
  } finally {
    await act(async () => root.unmount());

    if (originalActEnvironment === undefined) {
      delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    } else {
      globalThis.IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
    }

    for (const [property, descriptor] of originalDescriptors) {
      if (descriptor) {
        Object.defineProperty(globalThis, property, descriptor);
      } else {
        delete globalThis[property];
      }
    }

    dom.window.close();
  }
});
});
