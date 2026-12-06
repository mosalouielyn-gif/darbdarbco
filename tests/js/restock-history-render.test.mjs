import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { Simulate } from "react-dom/test-utils";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const componentPath = resolve(testDirectory, "../../resources/ts/app/components/restock-history.tsx");

const deliveredRecord = {
  id: "RR-DELIVERED-001",
  materialName: "Ground Calcium",
  category: "Farm Materials",
  requestedQuantity: 45.5,
  currentQuantityAtRequest: 4,
  minimumStockAtRequest: 10,
  priority: "Normal",
  actualQuantityReceived: 40.25,
  requestedBy: "Archive Clerk",
  reviewedBy: "Cecilia Aquino",
  dateRequested: "December 1, 2026",
  dateFinalized: "December 2, 2026",
  finalStatus: "Delivered",
  reason: "Below minimum stock. ".repeat(12).trim(),
  notes: "Delivery arrived in two clearly identified containers.",
  decisionNotes: "Delivery confirmed (DLV-001).",
  deliveryReference: "DLV-001",
  deliveryNotes: "All received materials were counted and inspected.",
};

const declinedRecord = {
  id: "RR-DECLINED-002",
  materialName: "Test Item 2",
  category: "Protective Equipment",
  requestedQuantity: 8,
  currentQuantityAtRequest: null,
  minimumStockAtRequest: 10,
  priority: "Urgent",
  actualQuantityReceived: null,
  requestedBy: "Jose Reyes",
  reviewedBy: "Cecilia Aquino",
  dateRequested: "December 1, 2026",
  dateFinalized: "December 3, 2026",
  finalStatus: "Declined",
  reason: "The current stock is sufficient for the immediate need.",
  notes: "N/A",
  decisionNotes: "N/A",
  managerDecision: {
    decision: "Returned",
    returnedBy: "Cecilia Aquino",
    dateReturned: "December 3, 2026",
    reason: "Please update the requested quantity. ".repeat(10).trim(),
  },
  deliveryReference: "N/A",
  deliveryNotes: "N/A",
};

async function createDom() {
  const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });
  const properties = [
    "window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement", "HTMLFormElement",
    "Element", "Node", "NodeFilter", "DocumentFragment", "Event", "CustomEvent", "InputEvent", "MouseEvent", "KeyboardEvent", "FocusEvent",
    "ShadowRoot", "MutationObserver", "History", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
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
  dom.window.HTMLElement.prototype.attachEvent = () => undefined;
  dom.window.HTMLElement.prototype.detachEvent = () => undefined;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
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

test("renders compact Manager restock history and preserves complete read-only details", async () => {
  const bundleDirectory = await mkdtemp(join(testDirectory, ".restock-history-render-"));
  const bundlePath = join(bundleDirectory, "restock-history.mjs");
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
    const { RestockHistory } = await import(pathToFileURL(bundlePath).href);
    await act(async () => root.render(createElement(RestockHistory, {
      records: [deliveredRecord, declinedRecord],
      showPageHeader: false,
    })));

    const table = dom.container.querySelector("table");
    assert.ok(table);
    assert.deepEqual(
      [...table.querySelectorAll("thead th")].map((heading) => heading.textContent?.trim()),
      ["Request ID", "Material", "Requested Qty", "Received Qty", "Date Finalized", "Final Status", "Action"],
    );
    assert.equal(table.querySelectorAll("tbody tr").length, 2);
    assert.ok(table.textContent?.includes("40.25"));
    assert.ok(table.textContent?.includes("N/A"));
    assert.ok(table.textContent?.includes("Dec 2, 2026"));
    assert.ok(table.textContent?.includes("Delivered"));
    assert.ok(table.textContent?.includes("Declined"));
    assert.ok(dom.container.textContent?.includes("Showing 2 of 2 history records"));
    assert.equal(table.className.includes("min-w-[780px]"), true);

    const search = dom.container.querySelector('input[aria-label="Search restock history"]');
    assert.ok(search);
    await act(async () => {
      Simulate.change(search, { target: { value: "Archive Clerk" } });
    });
    assert.equal(table.querySelectorAll("tbody tr").length, 1);
    assert.ok(table.textContent?.includes("RR-DELIVERED-001"));

    await act(async () => {
      Simulate.change(search, { target: { value: "" } });
    });
    const deliveredViewButton = dom.container.querySelector('button[aria-label="View RR-DELIVERED-001"]');
    assert.ok(deliveredViewButton);
    await act(async () => {
      deliveredViewButton.dispatchEvent(new dom.dom.window.MouseEvent("click", { bubbles: true }));
      await new Promise((resolveNextTask) => setTimeout(resolveNextTask, 0));
    });

    const deliveredDialog = dom.dom.window.document.querySelector('[role="dialog"]');
    assert.ok(deliveredDialog);
    assert.equal((deliveredDialog.textContent?.match(/RR-DELIVERED-001/g) ?? []).length, 1);
    for (const label of [
      "Request Overview", "Quantity Summary", "Request Information", "Remarks and Supporting Details",
      "Category", "Requested Quantity", "Actual Quantity Received", "Quantity Difference", "Initial Stock",
      "Minimum Stock at Request", "Requested By", "Reviewed By", "Date Requested", "Date Finalized", "Priority",
      "Reason for Restock", "Additional Notes", "Decision Notes", "Delivery Reference", "Delivery Notes",
    ]) {
      assert.ok(deliveredDialog.textContent?.includes(label), `Expected details to include ${label}`);
    }
    assert.ok(deliveredDialog.textContent?.includes("−5.25"));
    assert.ok(deliveredDialog.textContent?.includes(deliveredRecord.reason));
    assert.ok(deliveredDialog.textContent?.includes(deliveredRecord.deliveryNotes));
    assert.ok(deliveredDialog.querySelector("dd.whitespace-pre-wrap.break-words"), "long notes use wrapping styles");
    assert.ok(deliveredDialog.className.includes("max-h-[calc(100dvh-2rem)]"), "details dialog is height constrained for smaller viewports");
    await act(async () => deliveredDialog.querySelector('button:not([aria-label])')?.click());

    const declinedViewButton = dom.container.querySelector('button[aria-label="View RR-DECLINED-002"]');
    assert.ok(declinedViewButton);
    await act(async () => {
      declinedViewButton.dispatchEvent(new dom.dom.window.MouseEvent("click", { bubbles: true }));
      await new Promise((resolveNextTask) => setTimeout(resolveNextTask, 0));
    });
    const declinedDialog = dom.dom.window.document.querySelector('[role="dialog"]');
    assert.ok(declinedDialog);
    assert.ok(declinedDialog.textContent?.includes("Actual Quantity ReceivedN/A"));
    assert.ok(declinedDialog.textContent?.includes("Quantity DifferenceN/A"));
    assert.ok(declinedDialog.textContent?.includes("Manager Decision Reason"));
    assert.ok(declinedDialog.textContent?.includes("Manager DecisionReturned"));
    assert.ok(declinedDialog.textContent?.includes("Returned ByCecilia Aquino"));
    assert.ok(declinedDialog.textContent?.includes("Date ReturnedDecember 3, 2026"));
    assert.ok(declinedDialog.textContent?.includes(declinedRecord.managerDecision.reason));
    assert.ok(declinedDialog.textContent?.includes("Initial StockN/A"));
    assert.ok(declinedDialog.textContent?.includes("Delivery ReferenceN/A"));
    assert.ok(declinedDialog.textContent?.includes("Close"));
  } finally {
    await act(async () => root.unmount());
    await new Promise((resolveNextTask) => dom.dom.window.setTimeout(resolveNextTask, 0));
    dom.restore();
    await rm(bundleDirectory, { recursive: true, force: true });
  }
});
