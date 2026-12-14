import assert from "node:assert/strict";
import test from "node:test";
import { getNetSummaryToneClasses, getNumericValueTone } from "./numeric-value-display.ts";

test("classifies formatted negative currency and quantity values as negative", () => {
  assert.equal(getNumericValueTone("−₱2,000.00"), "negative");
  assert.equal(getNumericValueTone("-90 kg"), "negative");
  assert.equal(getNumericValueTone(-5), "negative");
  assert.equal(getNumericValueTone("−10.5% vs yesterday"), "negative");
});

test("classifies positive and zero values without changing their display", () => {
  assert.equal(getNumericValueTone("₱2,000.00"), "positive");
  assert.equal(getNumericValueTone("0 kg"), "zero");
  assert.equal(getNumericValueTone(0), "zero");
});

test("uses matching container and text tones for net summaries", () => {
  assert.deepEqual(getNetSummaryToneClasses(1), { container: "bg-emerald-50", text: "text-emerald-800" });
  assert.deepEqual(getNetSummaryToneClasses(0), { container: "bg-slate-50", text: "text-slate-700" });
  assert.deepEqual(getNetSummaryToneClasses(-1), { container: "bg-red-50", text: "text-red-800" });
});
