import test from "node:test";
import assert from "node:assert/strict";
import { Schema } from "../src/schema.js";

test("Schema.observeStringValue records distinct values up to cap", () => {
  const s = new Schema();
  s.observeStringValue("a", 8);
  s.observeStringValue("b", 8);
  s.observeStringValue("a", 8);
  assert.equal(s.primitives.has("string"), true);
  assert.equal(s.stringLiteralsOverflowed, false);
  assert.deepEqual([...(s.stringLiterals ?? [])].sort(), ["a", "b"]);
  assert.equal(s.observations, 3);
});

test("Schema.observeStringValue marks overflow once cap is exceeded", () => {
  const s = new Schema();
  for (const c of ["a", "b", "c", "d"]) s.observeStringValue(c, 3);
  assert.equal(s.stringLiteralsOverflowed, true);
  assert.equal(s.stringLiterals, null);
  s.observeStringValue("e", 3);
  assert.equal(s.stringLiteralsOverflowed, true);
  assert.equal(s.stringLiterals, null);
  assert.equal(s.observations, 5);
});
