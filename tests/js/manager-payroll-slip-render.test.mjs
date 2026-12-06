import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const componentPath = resolve(testDirectory, "../../resources/ts/app/components/manager-payroll-slip-details.tsx");
const dashboardPath = resolve(testDirectory, "../../resources/ts/app/components/dashboards/manager-admin.tsx");

function category(quantity, usdPrice, phpUnitRate, phpEarnings) {
  return { quantity, usdPrice, phpUnitRate, phpEarnings };
}

function zeroCategories() {
  return {
    class_a_big_hands: category(0, "0.000000", "0.00000000", "0.000000000000"),
    class_a_small_hands: category(0, "0.000000", "0.00000000", "0.000000000000"),
    class_a_cps: category(0, "0.000000", "0.00000000", "0.000000000000"),
    class_b_big_hands: category(0, "0.000000", "0.00000000", "0.000000000000"),
    class_b_small_hands: category(0, "0.000000", "0.00000000", "0.000000000000"),
    class_b_cps: category(0, "0.000000", "0.00000000", "0.000000000000"),
    special_product: category(0, "0.000000", "0.00000000", "0.000000000000"),
  };
}

const firstSourceCategories = {
  ...zeroCategories(),
  class_a_big_hands: category(2, "1.500000", "95.21775", "190.43550"),
  class_a_small_hands: category(3, "1.250000", "79.348125", "238.044375"),
  class_a_cps: category(4, "0.500000", "31.73925", "126.95700"),
  class_b_big_hands: category(1, "1.000000", "63.4785", "63.4785"),
  class_b_cps: category(5, "0.125000", "7.9348125", "39.6740625"),
  special_product: category(6, "0.250000", "15.869625", "95.217750"),
};

const secondSourceCategories = {
  ...zeroCategories(),
  class_a_big_hands: category(1, "1.000000", "64.00000000", "64.00000000"),
};

const slip = {
  slipNumber: "BP-2026-002",
  beneficiaryName: "Louie Lyn C. Mosa",
  payrollDate: "December 3, 2026",
  payrollPeriod: "December 1-15, 2026",
  validatedBy: "Pedro Mendoza",
  status: "Validated",
  returnReason: "",
  pricingRuleId: "usd_per_harvest_half_up_v1_provisional",
  pricingSources: [
    {
      sourceTable: "production_box_records",
      sourceRecordId: 457,
      sourceReference: "PBR-20261203-092510-457",
      productionDate: "2026-12-03",
      rateVersionId: "rate-version-december-three",
      rateEffectiveDate: "2026-12-03",
      usdToPhpRate: "63.47850000",
      categories: firstSourceCategories,
      sourceGrossExact: "753.80718750000000",
    },
    {
      sourceTable: "production_records",
      sourceRecordId: 458,
      sourceReference: "HR-20261204-458",
      productionDate: "2026-12-04",
      rateVersionId: "rate-version-december-four",
      rateEffectiveDate: "2026-12-04",
      usdToPhpRate: "64.00000000",
      categories: secondSourceCategories,
      sourceGrossExact: "64.00000000",
    },
  ],
  exactGross: "113400.00300000",
  roundingAdjustment: "-0.00300000",
  savedGross: "113400.00",
  savedDeductions: "316.00",
  savedNet: "113084.00",
  categoryQuantities: {
    class_a_big_hands: 2,
    class_a_small_hands: 3,
    class_a_cps: 4,
    class_b_big_hands: 1,
    class_b_small_hands: 0,
    class_b_cps: 5,
  },
  categoryRates: {
    class_a_big_hands: null,
    class_a_small_hands: null,
    class_a_cps: null,
    class_b_big_hands: null,
    class_b_small_hands: null,
    class_b_cps: null,
  },
  classABoxes: 9,
  classBBoxes: 6,
  specialBoxes: 6,
  classARate: "10.00",
  classBRate: "8.00",
  specialRate: "5.00",
  laborCost: "150.00",
  laborDescription: "Harvest crew labor",
  laborRemarks: "Saved labor entry",
  materialCreditDeduction: "55.00",
  previousBalance: "23.00",
  otherDeductions: "88.00",
  otherDeductionItems: [
    { type: "SSS", reference: "DED-1", description: "Employee contribution", amount: "87.00" },
    { type: "Pag-IBIG", reference: "DED-2", description: null, amount: "1.00" },
  ],
};

async function createDom() {
  const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });
  const properties = [
    "window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "MouseEvent",
    "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  ];
  const descriptors = new Map(properties.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const originalActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;

  for (const property of properties) {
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

  return {
    dom,
    properties,
    descriptors,
    originalActEnvironment,
    container: dom.window.document.getElementById("root"),
    restore() {
      if (originalActEnvironment === undefined) {
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
      } else {
        globalThis.IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
      }
      for (const [property, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(globalThis, property, descriptor);
        else delete globalThis[property];
      }
      dom.window.close();
    },
  };
}

test("renders the same read-only Manager slip details with exact saved per-harvest pricing", async () => {
  const bundleDirectory = await mkdtemp(join(testDirectory, ".manager-payroll-slip-render-"));
  const bundlePath = join(bundleDirectory, "manager-payroll-slip-details.mjs");
  const dom = await createDom();
  const root = createRoot(dom.container);

  try {
    await build({
      entryPoints: [componentPath],
      outfile: bundlePath,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      jsx: "automatic",
      external: ["react", "react-dom", "react-dom/*"],
      logLevel: "silent",
    });

    const { ManagerPayrollSlipDetails } = await import(pathToFileURL(bundlePath).href);
    await act(async () => root.render(createElement(ManagerPayrollSlipDetails, { slip })));

    const body = dom.container;
    assert.ok(body.textContent?.includes("Payroll Slip Number"));
    assert.ok(body.textContent?.includes("BP-2026-002"));
    assert.ok(body.textContent?.includes("Louie Lyn C. Mosa"));
    assert.ok(body.textContent?.includes("December 1-15, 2026"));
    assert.ok(body.textContent?.includes("Validated"));
    assert.ok(body.textContent?.includes("Earnings Breakdown"));
    assert.ok(body.textContent?.includes("$1 = ₱63.4785"));
    assert.ok(body.textContent?.includes("$1 = ₱64.00"));
    assert.ok(body.textContent?.includes("Gross rounding adjustment: −₱0.003"));

    const earningsSection = body.querySelector('[aria-label="Earnings Breakdown"]');
    assert.ok(earningsSection);
    const sourceDetails = [...earningsSection.querySelectorAll("details")];
    assert.equal(sourceDetails.length, 2);
    assert.deepEqual(sourceDetails.map((details) => details.open), [false, false]);
    assert.ok(sourceDetails[0].textContent?.includes("PBR-20261203-092510-457"));
    assert.ok(sourceDetails[0].textContent?.includes("2026-12-03"));
    assert.ok(sourceDetails[1].textContent?.includes("HR-20261204-458"));

    await act(async () => sourceDetails[0].querySelector("summary")?.click());
    const table = sourceDetails[0].querySelector("table");
    assert.ok(table);
    assert.deepEqual(
      [...table.querySelectorAll("thead th")].map((heading) => heading.textContent?.trim()),
      ["Category", "Quantity", "USD Rate", "PHP Rate", "Amount"],
    );
    assert.ok(table.textContent?.includes("Class A Subtotal"));
    assert.ok(table.textContent?.includes("Class B Subtotal"));
    assert.ok(table.textContent?.includes("₱555.436875"));
    assert.ok(table.textContent?.includes("$1.50"));
    assert.ok(table.textContent?.includes("₱95.21775"));
    assert.ok(table.textContent?.includes("₱0.00"));
    assert.ok(table.textContent?.includes("Special Product"));
    assert.equal(table.textContent?.includes("₱95.21775000000000"), false);

    const summary = body.querySelector('[aria-label="Payroll summary"]');
    assert.ok(summary);
    assert.equal(summary.querySelector(".grid")?.children.length, 3);
    assert.ok(summary.textContent?.includes("₱113,400.00"));
    assert.ok(summary.textContent?.includes("₱316.00"));
    assert.ok(summary.textContent?.includes("₱113,084.00"));
    assert.ok(body.textContent?.includes("Labor Cost"));
    assert.ok(body.textContent?.includes("Material Credit Deductions"));
    assert.ok(body.textContent?.includes("Other Authorized Deductions"));
    assert.ok(body.textContent?.includes("Previous Unpaid Balance"));
    assert.ok(body.textContent?.includes("SSS"));
    assert.ok(body.textContent?.includes("Pag-IBIG"));

    const technical = [...body.querySelectorAll("details")].find((details) => details.textContent?.includes("Technical Pricing & Calculation Details"));
    assert.ok(technical);
    assert.equal(technical.open, false);
    await act(async () => technical.querySelector("summary")?.click());
    assert.ok(technical.textContent?.includes("rate-version-december-three"));
    assert.ok(technical.textContent?.includes("usd_per_harvest_half_up_v1_provisional"));
    assert.ok(technical.textContent?.includes("₱113,400.003"));
    assert.ok(technical.textContent?.includes("−₱0.003"));
    assert.equal(technical.textContent?.includes("113400.00300000"), false);
    assert.ok(technical.textContent?.includes("Manager approval remains blocked"));

    const managerDashboard = await readFile(dashboardPath, "utf8");
    assert.equal([...managerDashboard.matchAll(/<ManagerPayrollSlipDetails\b/g)].length, 2);
  } finally {
    await act(async () => root.unmount());
    dom.restore();
    await rm(bundleDirectory, { recursive: true, force: true });
  }
});

test("formats legacy saved PHP rates without inventing USD prices", async () => {
  const bundleDirectory = await mkdtemp(join(testDirectory, ".manager-payroll-slip-legacy-"));
  const bundlePath = join(bundleDirectory, "manager-payroll-slip-details.mjs");
  const dom = await createDom();
  const root = createRoot(dom.container);
  const legacySlip = {
    ...slip,
    status: "Approved",
    returnReason: "",
    pricingRuleId: null,
    pricingSources: [],
    categoryRates: {
      class_a_big_hands: "0.50",
      class_a_small_hands: "0.00",
      class_a_cps: "0.00",
      class_b_big_hands: "0.00",
      class_b_small_hands: "0.00",
      class_b_cps: "0.00",
    },
    categoryQuantities: {
      class_a_big_hands: 3,
      class_a_small_hands: 0,
      class_a_cps: 0,
      class_b_big_hands: 0,
      class_b_small_hands: 0,
      class_b_cps: 0,
    },
  };

  try {
    await build({
      entryPoints: [componentPath],
      outfile: bundlePath,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      jsx: "automatic",
      external: ["react", "react-dom", "react-dom/*"],
      logLevel: "silent",
    });
    const { ManagerPayrollSlipDetails } = await import(pathToFileURL(bundlePath).href);
    await act(async () => root.render(createElement(ManagerPayrollSlipDetails, { slip: legacySlip })));

    assert.ok(dom.container.textContent?.includes("Approved"));
    assert.ok(dom.container.textContent?.includes("Legacy saved PHP rates"));
    const table = dom.container.querySelector('[aria-label="Earnings Breakdown"] table');
    assert.ok(table);
    assert.ok(table.textContent?.includes("₱0.50"));
    assert.ok(table.textContent?.includes("₱1.50"));
    assert.ok(table.textContent?.includes("USD Rate"));
    assert.ok(table.textContent?.includes("—"));
  } finally {
    await act(async () => root.unmount());
    dom.restore();
    await rm(bundleDirectory, { recursive: true, force: true });
  }
});
