import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

const componentPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../resources/ts/app/components/finance-production-records.tsx",
);

test("renders compact totals and expandable matched and unmatched production records", async () => {
  const bundleDirectory = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), ".finance-production-render-"));
  const bundlePath = join(bundleDirectory, "finance-production-records.mjs");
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
  const sourceRecords = [
    {
      sourceTable: "production_box_records",
      id: 9,
      recordNo: "PBR-20261203-001",
      beneficiaryId: 2,
      productionDate: "2026-12-03",
      classA: 6,
      classB: 15,
      categories: {
        class_a_big_hands: 1,
        class_a_small_hands: 2,
        class_a_cps: 3,
        class_b_big_hands: 4,
        class_b_small_hands: 5,
        class_b_cps: 6,
      },
      special: 7,
      matched: true,
      errors: [],
      pricing: null,
    },
    {
      sourceTable: "production_records",
      id: 10,
      recordNo: "HR-20261204-010",
      beneficiaryId: 2,
      productionDate: "2026-12-04",
      classA: 0,
      classB: 0,
      categories: {
        class_a_big_hands: 0,
        class_a_small_hands: 0,
        class_a_cps: 0,
        class_b_big_hands: 0,
        class_b_small_hands: 0,
        class_b_cps: 0,
      },
      special: 0,
      matched: true,
      errors: [],
      pricing: null,
    },
  ];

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

    const { FinanceProductionRecordsSection } = await import(pathToFileURL(bundlePath).href);
    const renderSection = async (props) => act(async () => {
      root.render(createElement(FinanceProductionRecordsSection, props));
    });
    const matchedProps = {
      sourceRecords,
      classATotal: 6,
      classBTotal: 15,
      specialProductTotal: 7,
      totalProduction: 28,
      productionCheckLabel: "System Check: Passed",
      productionCheckClass: "bg-emerald-100 text-emerald-800",
      reconciliationStatus: "matched",
      reconciliationMessage: "All linked production records match.",
      hasLinkedProductionReference: true,
    };

    await renderSection({ ...matchedProps, sourceRecords: sourceRecords.slice(0, 1) });
    const singleRecordSection = container.querySelector('[aria-label="B. Production Records"]');
    assert.equal(singleRecordSection?.querySelectorAll("details").length, 1);
    assert.equal(singleRecordSection?.querySelector('[aria-label="Consolidated production totals"]')?.children.length, 4);

    await renderSection(matchedProps);

    const section = container.querySelector('[aria-label="B. Production Records"]');
    assert.ok(section);
    assert.equal(section.textContent?.includes("System Check: Passed"), false);
    assert.ok(section.textContent?.includes("Included Production Records"));
    assert.equal(section.textContent?.includes("Per-harvest pricing is verified"), false);
    assert.equal(section.querySelectorAll("details").length, 2);
    assert.deepEqual([...section.querySelectorAll("details")].map((record) => record.open), [false, false]);

    const totals = section.querySelector('[aria-label="Consolidated production totals"]');
    assert.ok(totals);
    assert.equal(totals.children.length, 4);
    assert.ok(totals.classList.contains("grid-cols-2"));
    assert.ok(totals.classList.contains("xl:grid-cols-4"));
    assert.match(totals.textContent ?? "", /Class A Total\s*6/);
    assert.match(totals.textContent ?? "", /Class B Total\s*15/);
    assert.match(totals.textContent ?? "", /Special Product Total\s*7/);
    assert.match(totals.textContent ?? "", /Total Production\s*28/);
    assert.equal(totals.textContent?.includes("Big Hands"), false, "consolidated cards do not repeat category quantities");
    assert.equal(section.textContent?.includes("Not Matched"), false);
    assert.equal(section.textContent?.includes("Matched"), false);

    const records = [...section.querySelectorAll("details")];
    const matchedRecord = records[0];
    assert.ok(matchedRecord.textContent?.includes("PBR-20261203-001"));
    assert.ok(matchedRecord.textContent?.includes("December 3, 2026"));
    await act(async () => matchedRecord.querySelector("summary")?.click());
    assert.equal(matchedRecord.open, true);
    const comparisonTable = matchedRecord.querySelector("table");
    assert.ok(comparisonTable);
    assert.equal(comparisonTable.querySelectorAll("tbody tr").length, 3);
    assert.ok(comparisonTable.textContent?.includes("Big Hands"));
    assert.ok(comparisonTable.textContent?.includes("Subtotal"));
    assert.deepEqual(
      [...comparisonTable.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("th, td")].map((cell) => cell.textContent?.trim())),
      [["Big Hands", "1", "4"], ["Small Hands", "2", "5"], ["CPs", "3", "6"]],
    );
    assert.deepEqual(
      [...comparisonTable.querySelectorAll("tfoot td")].map((cell) => cell.textContent?.trim()),
      ["6", "15"],
    );
    assert.ok(matchedRecord.textContent?.includes("Special Product"));
    assert.ok(matchedRecord.textContent?.includes("Total Production"));
    assert.ok(matchedRecord.textContent?.includes("28"));

    await act(async () => matchedRecord.querySelector("summary")?.click());
    assert.equal(matchedRecord.open, false, "the accordion can be collapsed again");

    await renderSection({
      ...matchedProps,
      sourceRecords: [sourceRecords[0]],
      totalProduction: 28,
      productionCheckLabel: "System Check: Mismatch",
      productionCheckClass: "bg-red-100 text-red-800",
      reconciliationStatus: "mismatch",
      reconciliationMessage: "The payroll slip is missing one or more production source references for this beneficiary and period.",
    });
    const missingReferenceSection = container.querySelector('[aria-label="B. Production Records"]');
    assert.ok(missingReferenceSection?.textContent?.includes("System Check: Mismatch"));
    assert.ok(missingReferenceSection?.querySelector('[aria-label="Consolidated production totals"]')?.textContent?.includes("Total Production28"));

    const unmatchedSourceRecords = [
      sourceRecords[0],
      { ...sourceRecords[1], matched: false, errors: ["Production record quantities do not reconcile."] },
    ];
    await renderSection({
      ...matchedProps,
      sourceRecords: unmatchedSourceRecords,
      totalProduction: null,
      productionCheckLabel: "System Check: Mismatch",
      productionCheckClass: "bg-red-100 text-red-800",
      reconciliationStatus: "mismatch",
      reconciliationMessage: "One production record did not reconcile.",
    });
    const mismatchSection = container.querySelector('[aria-label="B. Production Records"]');
    assert.ok(mismatchSection?.textContent?.includes("System Check: Mismatch"));
    assert.ok(mismatchSection?.textContent?.includes("One production record did not reconcile."));
    assert.ok(mismatchSection?.querySelector('[aria-label="Consolidated production totals"]')?.textContent?.includes("Total Production—"));

    const unmatchedRecord = mismatchSection?.querySelectorAll("details")[1];
    assert.ok(unmatchedRecord);
    assert.ok(unmatchedRecord.textContent?.includes("Not Matched"));
    await act(async () => unmatchedRecord.querySelector("summary")?.click());
    assert.equal(unmatchedRecord.open, true);
    assert.ok(unmatchedRecord.textContent?.includes("Production record quantities do not reconcile."));
    assert.ok(unmatchedRecord.querySelector("table")?.textContent?.includes("0"), "zero quantities remain visible");
    assert.ok(unmatchedRecord.textContent?.includes("Total Production"));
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
    await rm(bundleDirectory, { recursive: true, force: true });
  }
});
