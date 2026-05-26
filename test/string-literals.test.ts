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

test("Schema.absorb merges string literal sets", () => {
  const a = new Schema();
  const b = new Schema();
  a.observeStringValue("x", 8);
  a.observeStringValue("y", 8);
  b.observeStringValue("y", 8);
  b.observeStringValue("z", 8);
  a.absorb(b, 8);
  assert.equal(a.stringLiteralsOverflowed, false);
  assert.deepEqual([...(a.stringLiterals ?? [])].sort(), ["x", "y", "z"]);
});

test("Schema.absorb inherits overflow from either side", () => {
  const a = new Schema();
  const b = new Schema();
  a.observeStringValue("x", 8);
  for (const c of ["1", "2", "3", "4", "5"]) b.observeStringValue(c, 3);
  assert.equal(b.stringLiteralsOverflowed, true);
  a.absorb(b, 8);
  assert.equal(a.stringLiteralsOverflowed, true);
  assert.equal(a.stringLiterals, null);
});

test("Schema.absorb re-checks cap after merging", () => {
  const a = new Schema();
  const b = new Schema();
  a.observeStringValue("x", 8);
  a.observeStringValue("y", 8);
  b.observeStringValue("z", 8);
  b.observeStringValue("w", 8);
  a.absorb(b, 3);
  assert.equal(a.stringLiteralsOverflowed, true);
  assert.equal(a.stringLiterals, null);
});
