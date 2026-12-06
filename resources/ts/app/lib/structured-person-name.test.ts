import assert from "node:assert/strict";
import test from "node:test";
import { composeCanonicalFullName, formatStructuredPersonName, isValidMiddleInitial, normalizeMiddleInitial } from "./structured-person-name.ts";

test("composes the compatibility full name in first-middle-last order", () => {
  assert.equal(composeCanonicalFullName("Louie Lyn", "Carlos", "Mosa"), "Louie Lyn Carlos Mosa");
});

test("formats structured names surname-first with a middle initial", () => {
  assert.equal(formatStructuredPersonName({
    first_name: "Louie Lyn",
    middle_name: "c",
    last_name: "Mosa",
    name: "Louie Lyn C. Mosa",
  }), "Mosa, Louie Lyn C.");
});

test("preserves an existing full structured middle name in display", () => {
  assert.equal(formatStructuredPersonName({
    first_name: "Louie Lyn",
    middle_name: "Carlos",
    last_name: "Mosa",
    name: "Louie Lyn Carlos Mosa",
  }), "Mosa, Louie Lyn Carlos");
});

test("normalizes a single alphabetic middle initial with a period", () => {
  assert.equal(normalizeMiddleInitial("c"), "C.");
  assert.equal(normalizeMiddleInitial("C."), "C.");
  assert.equal(normalizeMiddleInitial(""), "");
  assert.equal(isValidMiddleInitial(""), true);
  assert.equal(isValidMiddleInitial("C"), true);
  assert.equal(isValidMiddleInitial("C."), true);
  assert.equal(isValidMiddleInitial("Carlos"), false);
});

test("formats structured names without an optional middle name", () => {
  assert.equal(formatStructuredPersonName({
    first_name: "Louie Lyn",
    last_name: "Mosa",
    name: "Louie Lyn Mosa",
  }), "Mosa, Louie Lyn");
});

test("preserves legacy full names without guessing surname boundaries", () => {
  assert.equal(formatStructuredPersonName({ name: "Maria Teresa L. Santas" }), "Maria Teresa L. Santas");
});
