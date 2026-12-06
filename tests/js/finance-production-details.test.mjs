import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";

const bundleDirectory = await mkdtemp(join(tmpdir(), "darbc-finance-production-details-"));
const bundlePath = join(bundleDirectory, "finance-production-details.mjs");
await build({
  entryPoints: [resolve(dirname(fileURLToPath(import.meta.url)), "../../resources/ts/app/lib/finance-production-details.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile: bundlePath,
});

const {
  FINANCE_PRODUCTION_CATEGORIES,
  formatFinanceProductionSourceIdentity,
  getFinanceProductionCheckLabel,
  getFinanceProductionTotal,
  mapFinanceProductionSourceDetails,
} = await import(pathToFileURL(bundlePath).href);

after(async () => {
  await rm(bundleDirectory, { recursive: true, force: true });
});

test("includes special product in the verified production total", () => {
  const [source] = mapFinanceProductionSourceDetails([{
    class_a_boxes: 22,
    class_b_boxes: 18,
    special_boxes: 9,
    matched: true,
  }]);

  assert.equal(getFinanceProductionTotal([source]), 49);
});

test("shows valid linked-source totals even when another source reference is missing", () => {
  const [source] = mapFinanceProductionSourceDetails([{
    source_table: "production_box_records",
    id: 10,
    class_a_boxes: 18,
    class_b_boxes: 20,
    special_boxes: 20,
    matched: true,
  }]);

  assert.equal(getFinanceProductionTotal([source]), 58);
});

test("does not present a total when linked production data is unavailable or invalid", () => {
  const [unmatchedSource] = mapFinanceProductionSourceDetails([{
    class_a_boxes: 22,
    class_b_boxes: 18,
    special_boxes: 9,
    matched: false,
  }]);

  assert.equal(getFinanceProductionTotal([]), null);
  assert.equal(getFinanceProductionTotal([unmatchedSource]), null);
});

test("uses a passed system-check label only for an available successful source reconciliation", () => {
  assert.equal(getFinanceProductionCheckLabel("matched", true), "System Check: Passed");
  assert.equal(getFinanceProductionCheckLabel("mismatch", true), "System Check: Mismatch");
  assert.equal(getFinanceProductionCheckLabel("matched", false), "System Check: Unavailable");
  assert.equal(getFinanceProductionCheckLabel("mismatch", false), "System Check: Unavailable");
});

test("maps the actual count of linked production sources without assuming a fixed number", () => {
  const sourceRecords = (count) => Array.from({ length: count }, (_, index) => ({
    source_table: index % 2 === 0 ? "production_records" : "production_box_records",
    id: index + 1,
    record_no: `PROD-${index + 1}`,
    production_date: `2026-11-${String(index + 16).padStart(2, "0")}`,
    class_a_big_hands: index + 2,
    class_a_small_hands: 3,
    class_a_cps: 4,
    class_b_big_hands: 5,
    class_b_small_hands: 6,
    class_b_cps: 7,
    special_boxes: 8,
    matched: true,
    errors: [],
  }));

  for (const count of [1, 2, 4]) {
    const mapped = mapFinanceProductionSourceDetails(sourceRecords(count));
    assert.equal(mapped.length, count);
    assert.deepEqual(mapped.map((source) => source.id), Array.from({ length: count }, (_, index) => index + 1));
  }
});

test("preserves each source identity, date, category quantities, and reconciliation errors", () => {
  const [source] = mapFinanceProductionSourceDetails([{
    source_table: "production_box_records",
    id: 27,
    record_no: "PBR-2026-11-20-27",
    beneficiary_id: 9,
    production_date: "2026-11-20T08:30:00+08:00",
    class_a_boxes: 9,
    class_b_boxes: 6,
    class_a_big_hands: 2,
    class_a_small_hands: 3,
    class_a_cps: 4,
    class_b_big_hands: 1,
    class_b_small_hands: 2,
    class_b_cps: 3,
    special_boxes: 5,
    matched: false,
    errors: ["Production date is outside the payroll period."],
  }]);

  assert.equal(formatFinanceProductionSourceIdentity(source), "Production Boxes Record PBR-2026-11-20-27 · ID 27");
  assert.equal(source.productionDate, "2026-11-20");
  assert.deepEqual(source.categories, {
    class_a_big_hands: 2,
    class_a_small_hands: 3,
    class_a_cps: 4,
    class_b_big_hands: 1,
    class_b_small_hands: 2,
    class_b_cps: 3,
  });
  assert.equal(source.special, 5);
  assert.equal(source.matched, false);
  assert.deepEqual(source.errors, ["Production date is outside the payroll period."]);
});

test("uses the requested category labels and does not invent missing source values", () => {
  assert.deepEqual(FINANCE_PRODUCTION_CATEGORIES.map(({ group, label }) => `${group}: ${label}`), [
    "Class A: Big Hands",
    "Class A: Small Hands",
    "Class A: CPs",
    "Class B: Big Hands",
    "Class B: Small Hands",
    "Class B: CPs",
  ]);

  const [source] = mapFinanceProductionSourceDetails([{ source_table: "production_records", id: 14 }]);
  assert.equal(source.recordNo, null);
  assert.equal(source.productionDate, null);
  assert.equal(source.categories.class_a_big_hands, null);
  assert.equal(source.special, null);
  assert.equal(source.matched, null);
  assert.equal(formatFinanceProductionSourceIdentity(source), "Harvest Record · ID 14");

  const [withoutIdentity] = mapFinanceProductionSourceDetails([{}]);
  assert.equal(formatFinanceProductionSourceIdentity(withoutIdentity), "Production Source reference unavailable");
});
