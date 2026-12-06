import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { getManilaDateOnly } from "../../resources/ts/app/lib/manila-date.ts";

const componentPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../resources/ts/app/components/dashboards/manager-admin.tsx",
);
const boxRateManagementPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../resources/ts/app/components/dashboards/box-rate-management.tsx",
);

test("Box Rates renders its Lucide history icon and local API error inside the Manager shell", async () => {
  const bundleDirectory = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), ".box-rate-render-"));
  const bundlePath = join(bundleDirectory, "box-rate-management.mjs");
  const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });
  const windowProperties = [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "HTMLButtonElement",
    "HTMLFormElement",
    "Element",
    "Node",
    "NodeFilter",
    "Event",
    "MouseEvent",
    "MutationObserver",
    "History",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ];
  const originalDescriptors = new Map(
    windowProperties.map((property) => [property, Object.getOwnPropertyDescriptor(globalThis, property)]),
  );
  const originalFetch = globalThis.fetch;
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
  globalThis.fetch = async () => Response.json({ message: "Rate history is unavailable." }, { status: 500 });
  dom.window.localStorage.setItem("darbco.managerAdmin.active", JSON.stringify("payroll"));
  dom.window.localStorage.setItem("darbco.managerAdmin.payrollManagementTab", JSON.stringify("box-rates"));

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

    const { ManagerAdminDashboard } = await import(pathToFileURL(bundlePath).href);
    const container = dom.window.document.getElementById("root");
    root = createRoot(container);

    await act(async () => {
      root.render(createElement(ManagerAdminDashboard, {
        user: { id: "manager-test", name: "Manager Admin", email: "manager@example.test", role: "manager_admin" },
        onLogout: () => undefined,
      }));
      await new Promise((resolveNextTask) => setTimeout(resolveNextTask, 0));
      await new Promise((resolveNextTask) => setTimeout(resolveNextTask, 0));
    });

    const renderedText = container.textContent ?? "";
    assert.match(renderedText, /Payroll Management/);
    assert.match(renderedText, /Payroll Approvals/);
    assert.match(renderedText, /Payroll History/);
    assert.match(renderedText, /Box Rate History/);
    assert.ok(container.querySelector("svg.lucide-history"), "the History heading uses the Lucide icon component");
    assert.equal(container.querySelectorAll("#class-a-rates-panel input").length, 3);
    assert.equal(container.querySelectorAll("#class-b-rates-panel input").length, 3);
    assert.ok(container.querySelector("#class-a-rates-panel")?.parentElement?.classList.contains("md:grid-cols-2"));
    assert.ok(container.querySelector("#special-rate-panel")?.parentElement?.classList.contains("md:grid-cols-2"));
    const specialPriceRow = [...container.querySelectorAll("#special-rate-panel div")]
      .find((element) => element.className.includes("grid-cols-[minmax(0,1fr)_minmax(4.5rem,0.9fr)_minmax(4.5rem,0.9fr)]")
        && element.querySelector("#box-rate-special_usd_price"));
    assert.ok(specialPriceRow, "Special Product uses the same compact category, USD, and PHP columns as the other rates");
    for (const field of [
      "class_a_big_hands_usd_price",
      "class_a_small_hands_usd_price",
      "class_a_cps_usd_price",
      "class_b_big_hands_usd_price",
      "class_b_small_hands_usd_price",
      "class_b_cps_usd_price",
      "special_usd_price",
    ]) {
      assert.ok(dom.window.document.getElementById(`box-rate-${field}`), `${field} remains editable`);
    }
    assert.ok([...container.querySelectorAll("div")].some((element) => element.textContent?.trim() === "—"));
    assert.match(renderedText, /Rate Update Details/);
    assert.doesNotMatch(renderedText, /Version Information/);
    assert.match(renderedText, /Effective Date/);
    assert.match(renderedText, /Reason for Rate Change/);
    assert.match(renderedText, /Save New Rate Version/);
    const effectiveDateInput = container.querySelector("#box-rate-effective-date");
    const today = getManilaDateOnly();
    assert.equal(effectiveDateInput.value, today);
    assert.equal(effectiveDateInput.min, today);
    assert.equal(effectiveDateInput.max, today);
    assert.ok(
      [...container.querySelectorAll('[role="alert"]')]
        .some((alert) => /version table may not be deployed/i.test(alert.textContent ?? "")),
      "unavailable Box Rates history stays in a local error message",
    );

  } finally {
    if (root) {
      await act(async () => root.unmount());
    }

    await new Promise((resolveNextTask) => dom.window.setTimeout(resolveNextTask, 0));

    globalThis.fetch = originalFetch;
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

test("opens a prefilled correction form and requires a reason before review", async () => {
  const bundleDirectory = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), ".box-rate-correction-render-"));
  const bundlePath = join(bundleDirectory, "box-rate-management.mjs");
  const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });
  const windowProperties = [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "HTMLButtonElement",
    "HTMLFormElement",
    "Element",
    "Node",
    "NodeFilter",
    "Event",
    "CustomEvent",
    "InputEvent",
    "MouseEvent",
    "KeyboardEvent",
    "FocusEvent",
    "ShadowRoot",
    "MutationObserver",
    "History",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ];
  const originalDescriptors = new Map(
    windowProperties.map((property) => [property, Object.getOwnPropertyDescriptor(globalThis, property)]),
  );
  const originalFetch = globalThis.fetch;
  const originalActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const today = getManilaDateOnly();
  const originalVersion = {
    version_id: "original-version-id",
    usd_to_php_rate: "63.47850001",
    class_a_big_hands_usd_price: "2.123456",
    class_a_small_hands_usd_price: "1.234567",
    class_a_cps_usd_price: "0.123456",
    class_b_big_hands_usd_price: "1.500001",
    class_b_small_hands_usd_price: "1.250001",
    class_b_cps_usd_price: "0.999999",
    special_usd_price: "3.000001",
    effective_date: today,
    created_by: 7,
    created_by_name: "Manager User",
    change_reason: "Saved rate reason",
    created_at: "2026-12-03T04:00:00Z",
    correction_state: "active",
    can_correct: true,
    supersedes_version_ids: [],
    superseded_by_version_ids: [],
  };
  const history = [originalVersion];
  let correctionSubmissions = 0;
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

  dom.window.HTMLElement.prototype.attachEvent = () => undefined;
  dom.window.HTMLElement.prototype.detachEvent = () => undefined;

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = async (_input, options) => {
    if (options?.method === "POST") {
      correctionSubmissions += 1;
    }

    return Response.json({ data: history, meta: { correction_workflow_ready: true } });
  };
  dom.window.localStorage.setItem("darbco.managerAdmin.active", JSON.stringify("payroll"));
  dom.window.localStorage.setItem("darbco.managerAdmin.payrollManagementTab", JSON.stringify("box-rates"));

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

    const { ManagerAdminDashboard } = await import(pathToFileURL(bundlePath).href);
    const container = dom.window.document.getElementById("root");
    root = createRoot(container);

    await act(async () => {
      root.render(createElement(ManagerAdminDashboard, {
        user: { id: "manager-test", name: "Manager Admin", email: "manager@example.test", role: "manager_admin" },
        onLogout: () => undefined,
      }));
      await new Promise((resolveNextTask) => setTimeout(resolveNextTask, 0));
      await new Promise((resolveNextTask) => setTimeout(resolveNextTask, 0));
    });

    const containerDocument = dom.window.document;
    const addRateButton = containerDocument.getElementById("box-rate-effective-date")?.closest("form")?.querySelector('button[type="submit"]');
    assert.equal(addRateButton.disabled, true, "a second ordinary version cannot be added for today's effective date");
    const correctButton = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Correct Rate"));
    assert.ok(correctButton, "the active version exposes a Correct Rate action");

    await act(async () => {
      correctButton.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await new Promise((resolveNextTask) => setTimeout(resolveNextTask, 0));
    });

    const correctionRateInput = containerDocument.getElementById("correct-usd-to-php-rate");
    const correctionPriceInput = containerDocument.getElementById("correction-box-rate-class_a_big_hands_usd_price");
    assert.equal(correctionRateInput.value, originalVersion.usd_to_php_rate);
    assert.equal(correctionPriceInput.value, originalVersion.class_a_big_hands_usd_price);
    assert.equal(containerDocument.getElementById("correct-rate-reason").required, true);
    assert.equal(containerDocument.getElementById("box-rate-class_a_big_hands_usd_price").value, "");

    const reviewButton = [...containerDocument.querySelectorAll("button")].find((button) => button.textContent?.includes("Review Correction"));
    assert.ok(reviewButton);
    await act(async () => {
      reviewButton.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
    });
    const correctionReason = containerDocument.getElementById("correct-rate-reason");
    assert.equal(correctionReason.checkValidity(), false, "the browser rejects review while the required reason is empty");
    assert.equal(correctionSubmissions, 0, "a rate correction is not submitted before a reason is provided");
    assert.equal(history.length, 1, "the existing rate version remains unchanged without a correction submission");
  } finally {
    if (root) {
      await act(async () => root.unmount());
    }

    await new Promise((resolveNextTask) => dom.window.setTimeout(resolveNextTask, 0));

    globalThis.fetch = originalFetch;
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

test("formats exact decimals cleanly in read-only Box Rate Version Details", async () => {
  const bundleDirectory = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), ".box-rate-details-render-"));
  const bundlePath = join(bundleDirectory, "box-rate-management.mjs");
  const dom = new JSDOM("<!doctype html><html><body><div id=\"root\"></div></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });
  const windowProperties = [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "HTMLButtonElement",
    "HTMLFormElement",
    "Element",
    "Node",
    "NodeFilter",
    "Event",
    "CustomEvent",
    "InputEvent",
    "MouseEvent",
    "KeyboardEvent",
    "FocusEvent",
    "ShadowRoot",
    "MutationObserver",
    "History",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ];
  const originalDescriptors = new Map(
    windowProperties.map((property) => [property, Object.getOwnPropertyDescriptor(globalThis, property)]),
  );
  const originalFetch = globalThis.fetch;
  const originalActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const version = {
    version_id: "rate-version-details-test",
    usd_to_php_rate: "63.47850000",
    class_a_big_hands_usd_price: "10000.000000",
    class_a_small_hands_usd_price: "6.000000",
    class_a_cps_usd_price: "7.000000",
    class_b_big_hands_usd_price: "1.500000",
    class_b_small_hands_usd_price: "-3.000000",
    class_b_cps_usd_price: "not-a-decimal",
    special_usd_price: "9.000000",
    effective_date: "2026-12-03",
    created_by: 7,
    created_by_name: "Manager User",
    change_reason: null,
    created_at: "2026-12-03T04:00:00Z",
    correction_state: "active",
    can_correct: false,
    supersedes_version_ids: [],
    superseded_by_version_ids: [],
  };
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
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://localhost/");
    const data = url.pathname.endsWith(`/${version.version_id}`) ? version : [version];

    return Response.json({ data, meta: { correction_workflow_ready: true } });
  };

  try {
    await build({
      entryPoints: [boxRateManagementPath],
      outfile: bundlePath,
      bundle: true,
      format: "esm",
      platform: "browser",
      target: "es2022",
      jsx: "automatic",
      external: ["react", "react-dom", "react-dom/*"],
      logLevel: "silent",
    });

    const { BoxRateManagement } = await import(pathToFileURL(bundlePath).href);
    const container = dom.window.document.getElementById("root");
    root = createRoot(container);

    await act(async () => {
      root.render(createElement(BoxRateManagement));
      await new Promise((resolveNextTask) => setTimeout(resolveNextTask, 0));
      await new Promise((resolveNextTask) => setTimeout(resolveNextTask, 0));
    });

    const viewDetailsButton = [...container.querySelectorAll("button")]
      .find((button) => button.textContent?.includes("View Details"));
    assert.ok(viewDetailsButton, "saved rate history keeps its View Details action");

    await act(async () => {
      viewDetailsButton.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await new Promise((resolveNextTask) => setTimeout(resolveNextTask, 0));
      await new Promise((resolveNextTask) => setTimeout(resolveNextTask, 0));
    });

    const detailsText = dom.window.document.body.textContent ?? "";
    assert.match(detailsText, /1 USD = ₱63\.4785/);
    assert.match(detailsText, /\$10,000\.00/);
    assert.match(detailsText, /₱634,785\.00/);
    assert.match(detailsText, /\$6\.00/);
    assert.match(detailsText, /₱380\.871/);
    assert.match(detailsText, /₱444\.3495/);
    assert.match(detailsText, /₱95\.21775/);
    assert.match(detailsText, /Class A — Big Hands/);
    assert.match(detailsText, /Class A — Small Hands/);
    assert.match(detailsText, /Class A — CPs/);
    assert.match(detailsText, /Class B — Big Hands/);
    assert.match(detailsText, /Class B — Small Hands/);
    assert.match(detailsText, /Class B — CPs/);
    assert.match(detailsText, /Special Product/);
    assert.match(detailsText, /−\$3\.00/);
    assert.doesNotMatch(detailsText, /not-a-decimal/);
    assert.equal(dom.window.document.querySelectorAll("[role=dialog]").length, 1);
    assert.ok([...dom.window.document.querySelectorAll("[role=dialog] *")].some((element) => element.textContent === "Unavailable"));
  } finally {
    if (root) {
      await act(async () => root.unmount());
    }

    await new Promise((resolveNextTask) => dom.window.setTimeout(resolveNextTask, 0));

    globalThis.fetch = originalFetch;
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
