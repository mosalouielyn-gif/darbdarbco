import assert from "node:assert/strict";
import test from "node:test";
import { getFinanceProductionDateSummary } from "../../resources/ts/app/lib/finance-production-date-summary.ts";

test("uses the saved harvest date when production source dates are unavailable", () => {
  assert.deepEqual(getFinanceProductionDateSummary([], "2026-12-03"), {
    label: "Harvest Date",
    startDate: "2026-12-03",
    endDate: null,
  });
});

test("shows one harvest date for a single source date", () => {
  assert.deepEqual(getFinanceProductionDateSummary(["2026-12-03"], "2026-12-01"), {
    label: "Harvest Date",
    startDate: "2026-12-03",
    endDate: null,
  });
});

test("shows a deduplicated production date range for multiple source dates", () => {
  assert.deepEqual(getFinanceProductionDateSummary([
    "2026-12-05",
    "2026-12-03",
    "2026-12-05",
    null,
  ], "2026-12-01"), {
    label: "Production Date Range",
    startDate: "2026-12-03",
    endDate: "2026-12-05",
  });
});
