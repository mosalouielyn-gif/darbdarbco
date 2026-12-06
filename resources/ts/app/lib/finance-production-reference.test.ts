import assert from "node:assert/strict";
import test from "node:test";
import { mapProductionRecordReference } from "./finance-production-reference.ts";

test("formats only verified production source types as readable references", () => {
  assert.equal(mapProductionRecordReference({
    production_sources: [
      { source_table: "production_records", id: 14 },
      { source_table: "production_box_records", id: 27 },
    ],
  }), "Production Record #14, Production Box Record #27");
});

test("keeps unknown source identifiers unchanged and handles missing references", () => {
  assert.equal(mapProductionRecordReference({
    production_sources: [{ source_table: "other_records", id: "0008" }],
  }), "other_records #0008");
  assert.equal(mapProductionRecordReference({}), "N/A");
});

test("formats verified legacy production reference columns", () => {
  assert.equal(mapProductionRecordReference({ production_record_id: 4 }), "Production Record #4");
  assert.equal(mapProductionRecordReference({ production_box_record_id: 9 }), "Production Box Record #9");
});
