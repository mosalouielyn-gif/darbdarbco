import assert from "node:assert/strict";
import test from "node:test";
import { getManilaDateOnly } from "../../resources/ts/app/lib/manila-date.ts";

test("formats the current business date in Asia/Manila without UTC date shifting", () => {
  assert.equal(getManilaDateOnly(new Date("2026-12-02T15:59:59.000Z")), "2026-12-02");
  assert.equal(getManilaDateOnly(new Date("2026-12-02T16:00:00.000Z")), "2026-12-03");
});
