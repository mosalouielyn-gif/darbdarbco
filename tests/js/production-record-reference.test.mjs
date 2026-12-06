import assert from "node:assert/strict";
import test from "node:test";
import {
  formatProductionBoxRecordReference,
  matchesProductionBoxRecordSearch,
} from "../../resources/ts/app/lib/production-record-reference.ts";

test("uses the saved production box record reference when available", () => {
  assert.equal(formatProductionBoxRecordReference(" PBR-20261129-181500-123 ", 42), "PBR-20261129-181500-123");
});

test("uses the verified record type and saved database ID when a legacy reference is missing", () => {
  assert.equal(formatProductionBoxRecordReference(null, 42), "Production Box Record #42");
  assert.equal(formatProductionBoxRecordReference("   ", 42), "Production Box Record #42");
});

test("preserves leading zeros in saved references", () => {
  assert.equal(formatProductionBoxRecordReference("PBR-000012-000045-007", 42), "PBR-000012-000045-007");
});

test("production boxes search matches saved references and existing searchable fields", () => {
  const record = {
    id: 42,
    recordNo: "PBR-000012-000045-007",
    date: "2026-11-29",
    beneficiary: "Maria Santos",
  };

  assert.equal(matchesProductionBoxRecordSearch(record, "pbr-000012"), true);
  assert.equal(matchesProductionBoxRecordSearch(record, "Maria"), true);
  assert.equal(matchesProductionBoxRecordSearch(record, "2026-11"), true);
  assert.equal(matchesProductionBoxRecordSearch(record, "42"), true);
  assert.equal(matchesProductionBoxRecordSearch(record, "absent"), false);
  assert.equal(matchesProductionBoxRecordSearch(record, "  "), true);
});
