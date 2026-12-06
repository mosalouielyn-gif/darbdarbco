import assert from "node:assert/strict";
import test from "node:test";
import { formatProductionRecordCreatedAt } from "../../resources/ts/app/lib/production-record-date-time.ts";

test("formats saved production creation timestamps in Asia Manila time", () => {
  assert.equal(formatProductionRecordCreatedAt("2026-11-29 18:15:00"), "November 29, 2026 · 6:15 PM");
});

test("shows N/A when a historical production record has no valid creation timestamp", () => {
  assert.equal(formatProductionRecordCreatedAt(null), "N/A");
  assert.equal(formatProductionRecordCreatedAt("invalid timestamp"), "N/A");
});
