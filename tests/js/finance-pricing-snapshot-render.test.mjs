import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, describe, test } from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const snapshotComponentPath = resolve(testDirectory, "../../resources/ts/app/components/payroll-pricing-snapshot-details.tsx");
const financeDashboardPath = resolve(testDirectory, "../../resources/ts/app/components/dashboards/finance-officer.tsx");
const categoryKeys = [
  "class_a_big_hands",
  "class_a_small_hands",
  "class_a_cps",
  "class_b_big_hands",
  "class_b_small_hands",
  "class_b_cps",
  "special_product",
];
const categories = Object.fromEntries(categoryKeys.map((key, index) => [key, {
  quantity: index + 1,
  usdPrice: "6.000000",
  phpUnitRate: index === 1 ? "126.95700000000000" : "600.00000000000000",
  phpEarnings: "1200.00000000000000",
}]));
const source = {
  sourceTable: "production_box_records",
  sourceRecordId: 7,
  sourceReference: "PBR-20261203-065143-693",
  productionDate: "2026-12-03",
  rateVersionId: "c6211ec7-dccd-44af-a4b0-7f5b633fc039",
  rateEffectiveDate: "2026-12-03",
  usdToPhpRate: "63.47850000",
  categories,
  sourceGrossExact: "4200.00000000000000",
};

describe("Finance pricing snapshot presentation", () => {
  let bundleDirectory;
  let componentModule;

  before(async () => {
    bundleDirectory = await mkdtemp(join(testDirectory, ".finance-pricing-snapshot-"));
    const bundlePath = join(bundleDirectory, "finance-pricing-snapshot.mjs");

    await build({
      entryPoints: [snapshotComponentPath],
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

  test("Finance view formats exact strings, keeps audit identifiers disclosed, and uses one compact summary", async () => {
    const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", {
      pretendToBeVisual: true,
      url: "http://localhost/",
    });
    const windowProperties = [
      "window", "document", "navigator", "HTMLElement", "Element", "Node", "Event", "MouseEvent",
      "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
    ];
    const originalDescriptors = new Map(windowProperties.map((property) => [property, Object.getOwnPropertyDescriptor(globalThis, property)]));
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
        root.render(createElement(componentModule.PayrollPricingSnapshotDetails, {
          sources: [source],
          exactGross: "4200.00000000000000",
          roundingAdjustment: "-0.00300000000000",
          ruleId: "usd_per_harvest_half_up_v1_provisional",
          presentation: "finance",
        }));
      });

      const table = container.querySelector("table");
      assert.ok(table);
      assert.equal(table.querySelectorAll("tbody tr").length, 7);
      assert.deepEqual(
        [...table.querySelectorAll("thead th")].map((heading) => heading.textContent?.trim()),
        ["Category", "Quantity", "USD/Box", "PHP/Box", "PHP Subtotal"],
      );
      assert.equal(table.textContent?.includes("$6.00"), true);
      assert.equal(table.textContent?.includes("₱600.00"), true);
      assert.equal(table.textContent?.includes("₱126.957"), true);
      assert.equal(table.textContent?.includes("₱600.00000000000000"), false);
      assert.equal(container.textContent?.includes("1 USD = ₱63.4785"), true);
      assert.equal(container.textContent?.includes("₱4,200.00"), true);
      assert.equal(container.textContent?.includes("−₱0.003"), true);
      assert.equal(container.textContent?.includes("Saved PHP gross"), false);
      assert.equal(container.textContent?.includes("Saved deductions"), false);
      assert.equal(container.textContent?.includes("Saved PHP net"), false);
      assert.equal(container.textContent?.includes("Effective 2026-12-03"), false);
      assert.equal(container.textContent?.includes("Calculation rule details"), false);
      assert.equal(container.textContent?.includes("provisional HALF_UP rounding"), false);
      assert.equal(container.textContent?.includes("Manager approval remains blocked"), false);

      const auditDetails = [...container.querySelectorAll("details")];
      assert.equal(auditDetails.length, 1);
      assert.ok(auditDetails.every((details) => !details.open));
      assert.equal(auditDetails.some((details) => details.querySelector("code")?.textContent === source.rateVersionId), true);
      assert.equal(auditDetails.some((details) => details.textContent?.includes("usd_per_harvest_half_up_v1_provisional")), false);

      const financeSource = await readFile(financeDashboardPath, "utf8");
      assert.equal([...financeSource.matchAll(/<PayrollPricingSnapshotDetails\b/g)].length, 1);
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
