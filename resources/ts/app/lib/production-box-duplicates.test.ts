import assert from "node:assert/strict";
import test from "node:test";
import { findPossibleProductionDuplicates } from "./production-box-duplicates.ts";

const records = [
  { id: 1, beneficiaryId: 10, date: "2026-11-30", recordNo: "PBR-001" },
  { id: 2, beneficiaryId: 11, date: "2026-11-30", recordNo: "PBR-002" },
  { id: 3, beneficiaryId: 10, date: "2026-11-29", recordNo: "PBR-003" },
];

test("possible production duplicates match beneficiary and production date", () => {
  assert.deepEqual(findPossibleProductionDuplicates(records, 10, "2026-11-30"), [records[0]]);
});

test("possible production duplicates exclude other beneficiaries and dates", () => {
  assert.deepEqual(findPossibleProductionDuplicates(records, 11, "2026-11-30"), [records[1]]);
  assert.deepEqual(findPossibleProductionDuplicates(records, 10, "2026-11-28"), []);
  assert.deepEqual(findPossibleProductionDuplicates(records, null, "2026-11-30"), []);
});
