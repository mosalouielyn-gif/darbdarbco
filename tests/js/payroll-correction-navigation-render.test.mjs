import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";

const componentPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../resources/ts/app/components/payroll-correction-navigation.tsx",
);

test("required corrections navigate to sections and keep correction remarks visible", async () => {
  const bundleDirectory = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), ".payroll-correction-render-"));
  const bundlePath = join(bundleDirectory, "payroll-correction-navigation.mjs");
  const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });
  const windowProperties = [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLButtonElement",
    "Element",
    "Node",
    "MutationObserver",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ];
  const originalDescriptors = new Map(
    windowProperties.map((property) => [property, Object.getOwnPropertyDescriptor(globalThis, property)]),
  );
  const originalActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  let root;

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

    const {
      getPayrollCorrectionSectionId,
      getPayrollCorrectionDiscrepancyLabel,
      PayrollCorrectionSectionNotice,
      PayrollCorrectionSummary,
    } = await import(pathToFileURL(bundlePath).href);
    const discrepancies = [
      {
        key: "production",
        reason: "Confirm the saved source total.",
        sourceRecords: [{
          sourceTable: "production_box_records",
          sourceRecordId: 41,
          sourceReference: "PBR-2026-12-02-001",
          status: "source_updated",
          sourceCorrectionReason: "The production quantity was corrected.",
        }],
      },
      { key: "classification", reason: "Check the Class A and Class B quantities." },
      { key: "credits", reason: "Review the credit transaction balance." },
    ];

    function CorrectionHarness() {
      const [activeKey, setActiveKey] = useState(null);

      return createElement(
        "div",
        null,
        createElement(PayrollCorrectionSummary, {
          discrepancies,
          activeKey,
          managerUsdMode: true,
          onNavigate: (discrepancy) => setActiveKey(discrepancy.key),
        }),
        createElement(
          "div",
          { id: "payroll-correction-production-section" },
          createElement(PayrollCorrectionSectionNotice, {
            sectionId: "payroll-correction-production-section",
            discrepancies,
            activeKey,
            managerUsdMode: true,
          }),
        ),
        createElement(PayrollCorrectionSectionNotice, {
          sectionId: "payroll-correction-credits-section",
          discrepancies,
          activeKey,
          managerUsdMode: true,
        }),
      );
    }

    const container = dom.window.document.getElementById("root");
    root = createRoot(container);

    await act(async () => {
      root.render(createElement(CorrectionHarness));
    });

    assert.match(container.textContent ?? "", /3 pending corrections/);
    const requiredCorrections = container.querySelector('[aria-label="Required corrections"]');
    assert.ok(requiredCorrections, "the compact corrections summary is present");
    assert.equal(requiredCorrections.querySelectorAll("ul > li").length, 3, "correction areas use a single-column list");
    assert.match(requiredCorrections.textContent ?? "", /Source Updated · Payroll refresh required/);
    assert.doesNotMatch(requiredCorrections.textContent ?? "", /Confirm the saved source total|PBR-2026-12-02-001|Production quantity was corrected/);
    assert.match(container.textContent ?? "", /Confirm the saved source total\./);
    assert.match(container.textContent ?? "", /PBR-2026-12-02-001/);
    assert.match(container.textContent ?? "", /The production quantity was corrected\./);
    assert.match(container.textContent ?? "", /Check the Class A and Class B quantities\./);
    assert.match(container.textContent ?? "", /Review the credit transaction balance\./);
    const expectedSectionIds = [
      ["beneficiary", "payroll-correction-beneficiary-section", false],
      ["payroll_information", "payroll-correction-beneficiary-section", false],
      ["production", "payroll-correction-production-section", false],
      ["classification", "payroll-correction-production-section", false],
      ["prices", "payroll-correction-earnings-section", false],
      ["prices", "payroll-correction-production-section", true],
      ["gross", "payroll-correction-earnings-section", false],
      ["gross", "payroll-correction-summary-section", true],
      ["credits", "payroll-correction-credits-section", false],
      ["labor", "payroll-correction-labor-section", false],
      ["other", "payroll-correction-other-section", false],
      ["deductions", "payroll-correction-summary-section", false],
      ["net", "payroll-correction-summary-section", false],
    ];
    for (const [key, sectionId, managerUsdMode] of expectedSectionIds) {
      assert.equal(getPayrollCorrectionSectionId(key, managerUsdMode), sectionId, `${key} targets its applicable section`);
    }
    assert.equal(getPayrollCorrectionDiscrepancyLabel("beneficiary"), "Beneficiary Information", "historical corrections keep their saved label");
    assert.equal(getPayrollCorrectionDiscrepancyLabel("payroll_information"), "Payroll Information");

    const classificationLink = [...container.querySelectorAll("button")]
      .find((button) => button.getAttribute("aria-label")?.startsWith("Review Product Classification"));
    assert.ok(classificationLink, "each discrepancy has a labeled navigation button");

    await act(async () => {
      classificationLink.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    });

    const productionSection = container.querySelector("#payroll-correction-production-section");
    const activeRemarks = productionSection?.querySelectorAll('li[aria-current="location"]') ?? [];
    assert.equal(activeRemarks.length, 1);
    assert.match(activeRemarks[0].textContent ?? "", /Product Classification/);
    assert.match(productionSection?.textContent ?? "", /Confirm the saved source total\./);
    assert.match(productionSection?.textContent ?? "", /Check the Class A and Class B quantities\./);
    assert.match(container.textContent ?? "", /3 pending corrections/, "navigation does not resolve or remove the saved notices");
  } finally {
    if (root) {
      await act(async () => root.unmount());
    }

    globalThis.IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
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
