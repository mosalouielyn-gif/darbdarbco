import assert from "node:assert/strict";
import test from "node:test";
import { fetchAllPayrollProductionSources } from "../../resources/ts/app/lib/payroll-production-source-loader.ts";

test("payroll source loading follows cursors past 100 rows and preserves table identity", async () => {
  const requests = [];
  const firstPage = Array.from({ length: 100 }, (_, index) => ({
    source_table: "production_box_records",
    id: index + 1,
  }));
  firstPage[0] = { source_table: "production_box_records", id: 1 };
  firstPage[99] = { source_table: "production_box_records", id: 100 };

  const fetchPage = async (input) => {
    const url = new URL(input, "http://darbco.test");
    requests.push(url);

    const cursorTable = url.searchParams.get("after_source_table");
    if (!cursorTable) {
      return new Response(JSON.stringify({
        data: firstPage,
        has_more: true,
        next_cursor: { source_table: "production_box_records", id: 100 },
        per_page: 100,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    return new Response(JSON.stringify({
      data: [{ source_table: "production_records", id: 1 }],
      has_more: false,
      next_cursor: null,
      per_page: 100,
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  const sources = await fetchAllPayrollProductionSources(42, "December 1-15, 2026", fetchPage);

  assert.equal(sources.length, 101);
  assert.equal(sources.some((source) => source.source_table === "production_box_records" && source.id === 1), true);
  assert.equal(sources.some((source) => source.source_table === "production_records" && source.id === 1), true);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].searchParams.get("beneficiary_id"), "42");
  assert.equal(requests[0].searchParams.get("payroll_period"), "December 1-15, 2026");
  assert.equal(requests[1].searchParams.get("after_source_table"), "production_box_records");
  assert.equal(requests[1].searchParams.get("after_id"), "100");
});

test("payroll source loading rejects a repeated pagination cursor", async () => {
  const fetchPage = async () => new Response(JSON.stringify({
    data: [{ source_table: "production_box_records", id: 1 }],
    has_more: true,
    next_cursor: { source_table: "production_box_records", id: 1 },
    per_page: 100,
  }), { status: 200, headers: { "Content-Type": "application/json" } });

  await assert.rejects(
    fetchAllPayrollProductionSources(42, "December 1-15, 2026", fetchPage),
    /repeated a page cursor/,
  );
});

test("payroll source loading scopes allocations to the draft being edited", async () => {
  let requestedUrl;
  const fetchPage = async (input) => {
    requestedUrl = new URL(input, "http://darbco.test");
    return new Response(JSON.stringify({ data: [], has_more: false, next_cursor: null, per_page: 100 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  await fetchAllPayrollProductionSources(42, "December 1-15, 2026", fetchPage, undefined, 17);

  assert.equal(requestedUrl.searchParams.get("current_payroll_slip_id"), "17");
});
