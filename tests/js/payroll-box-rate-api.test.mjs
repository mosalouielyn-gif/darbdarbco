import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";
const apiBundleDirectory = await mkdtemp(join(tmpdir(), "darbco-box-rate-api-"));
const apiBundlePath = join(apiBundleDirectory, "api.mjs");
const apiSourcePath = resolve(dirname(fileURLToPath(import.meta.url)), "../../resources/ts/app/lib/api.ts");

await build({
  entryPoints: [apiSourcePath],
  outfile: apiBundlePath,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  logLevel: "silent",
});

const {
  createPayrollBoxRateVersion,
  correctPayrollBoxRateVersion,
  fetchPayrollBoxRateVersion,
  fetchPayrollBoxRateVersions,
  PayrollBoxRateApiError,
} = await import(pathToFileURL(apiBundlePath).href);

test.after(async () => {
  await rm(apiBundleDirectory, { recursive: true, force: true });
});

const version = {
  version_id: "box-rate-version-1",
  usd_to_php_rate: "63.47850000",
  class_a_big_hands_usd_price: "2.000000",
  class_a_small_hands_usd_price: "1.500000",
  class_a_cps_usd_price: "1.250000",
  class_b_big_hands_usd_price: "1.100000",
  class_b_small_hands_usd_price: "0.900000",
  class_b_cps_usd_price: "0.750000",
  special_usd_price: "3.000000",
  effective_date: "2026-12-02",
  created_by: 7,
  created_by_name: "Manager User",
  change_reason: "Approved price update",
  created_at: "2026-12-02T10:30:00Z",
  correction_state: "active",
  can_correct: true,
  supersedes_version_ids: [],
  superseded_by_version_ids: [],
};

async function withMockedBrowserApi(mockFetch, callback) {
  const originalFetch = globalThis.fetch;
  const originalDocument = globalThis.document;
  globalThis.fetch = mockFetch;
  globalThis.document = {
    querySelector: () => ({ content: "test-csrf-token" }),
  };

  try {
    await callback();
  } finally {
    globalThis.fetch = originalFetch;
    if (originalDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = originalDocument;
    }
  }
}

test("loads saved box rate versions from the list endpoint", async () => {
  await withMockedBrowserApi(async (input, init) => {
    assert.match(String(input), /^\/api\/payroll-box-rate-versions\?_=/);
    assert.equal(init.method, undefined);
    assert.equal(init.cache, "no-store");
    return Response.json({ data: [version], meta: { correction_workflow_ready: true } });
  }, async () => {
    assert.deepEqual(await fetchPayrollBoxRateVersions(), {
      versions: [version],
      correction_workflow_ready: true,
    });
  });
});

test("loads a single read-only version using its encoded identifier", async () => {
  await withMockedBrowserApi(async (input) => {
    assert.match(String(input), /^\/api\/payroll-box-rate-versions\/version%2Fone\?_=/);
    return Response.json({ data: version });
  }, async () => {
    assert.deepEqual(await fetchPayrollBoxRateVersion("version/one"), version);
  });
});

test("creates an immutable rate version with decimal strings and the existing CSRF flow", async () => {
  const input = {
    usd_to_php_rate: "63.47850000",
    class_a_big_hands_usd_price: "2.000000",
    class_a_small_hands_usd_price: "1.500000",
    class_a_cps_usd_price: "1.250000",
    class_b_big_hands_usd_price: "1.100000",
    class_b_small_hands_usd_price: "0.900000",
    class_b_cps_usd_price: "0.750000",
    special_usd_price: "3.000000",
    effective_date: "2026-12-03",
    change_reason: "Approved price update",
  };

  await withMockedBrowserApi(async (url, init) => {
    assert.equal(String(url), "/api/payroll-box-rate-versions");
    assert.equal(init.method, "POST");
    assert.equal(new Headers(init.headers).get("X-CSRF-TOKEN"), "test-csrf-token");
    assert.deepEqual(JSON.parse(init.body), input);
    return Response.json({ data: version }, { status: 201 });
  }, async () => {
    assert.deepEqual(await createPayrollBoxRateVersion(input), version);
  });
});

test("submits corrections to the append-only correction endpoint without an effective date", async () => {
  const input = {
    usd_to_php_rate: "64.00000000",
    class_a_big_hands_usd_price: "2.500000",
    class_a_small_hands_usd_price: "1.500000",
    class_a_cps_usd_price: "1.250000",
    class_b_big_hands_usd_price: "1.100000",
    class_b_small_hands_usd_price: "0.900000",
    class_b_cps_usd_price: "0.750000",
    special_usd_price: "3.000000",
    change_reason: "Corrected the manually entered rate.",
  };

  await withMockedBrowserApi(async (url, init) => {
    assert.equal(String(url), "/api/payroll-box-rate-versions/version-1/correct");
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(init.body), input);
    return Response.json({ data: { ...version, ...input, effective_date: "2026-12-02", correction_state: "active" } }, { status: 201 });
  }, async () => {
    const corrected = await correctPayrollBoxRateVersion("version-1", input);
    assert.equal(corrected.effective_date, "2026-12-02");
  });
});

test("keeps validation errors available to the form", async () => {
  await withMockedBrowserApi(async () => Response.json({
    message: "The given data was invalid.",
    errors: { usd_to_php_rate: ["The exchange rate is invalid."] },
  }, { status: 422 }), async () => {
    await assert.rejects(fetchPayrollBoxRateVersions(), (error) => {
      assert.ok(error instanceof PayrollBoxRateApiError);
      assert.equal(error.status, 422);
      assert.deepEqual(error.validationErrors, { usd_to_php_rate: ["The exchange rate is invalid."] });
      return true;
    });
  });
});

test("does not interpret malformed or unavailable history as an empty list", async () => {
  await withMockedBrowserApi(async () => Response.json({ message: "Table unavailable." }, { status: 500 }), async () => {
    await assert.rejects(fetchPayrollBoxRateVersions(), (error) => {
      assert.ok(error instanceof PayrollBoxRateApiError);
      assert.equal(error.status, 500);
      return true;
    });
  });

  await withMockedBrowserApi(async () => Response.json({ data: null }), async () => {
    await assert.rejects(fetchPayrollBoxRateVersions(), /history response was incomplete or invalid/i);
  });
});
