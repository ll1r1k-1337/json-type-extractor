import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { inferSchema } from "../src/inferrer.js";
import { emitDeclaration } from "../src/emitter.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) =>
  join(__dirname, "..", "..", "test", "fixtures", name);

test("default emit wraps output in `declare module` with default value", async () => {
  const schema = await inferSchema(fixture("simple.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Simple",
    moduleName: "simple.json",
  });
  assert.match(dts, /^declare module "simple\.json" \{$/m);
  assert.match(dts, /^  export interface Simple \{$/m);
  // Members are 4-space indented (2 for the module, 2 for the interface body).
  assert.match(dts, /^    name: "Ada";$/m);
  assert.match(dts, /^    age: number;$/m);
  assert.match(dts, /^    active: boolean;$/m);
  assert.match(dts, /^    nickname: null;$/m);
  // Closing braces and the value/default-export lines.
  assert.match(dts, /^  const value: Simple;$/m);
  assert.match(dts, /^  export default value;$/m);
  assert.match(dts, /^\}$/m);
});

test("nested objects produce nested interfaces inside the module", async () => {
  const schema = await inferSchema(fixture("nested.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Nested",
    moduleName: "nested.json",
  });
  assert.match(dts, /declare module "nested\.json" \{/);
  assert.match(dts, /^  export interface Nested \{$/m);
  assert.match(dts, /^    user: User;$/m);
  assert.match(dts, /^    tags: Array<"admin" \| "engineer">;$/m);
  assert.match(dts, /^    scores: number\[\];$/m);
  assert.match(dts, /^  export interface User \{$/m);
  assert.match(dts, /^  export interface Profile \{$/m);
  assert.match(dts, /^  const value: Nested;$/m);
});

test("heterogeneous arrays emit a union of distinct shapes", async () => {
  const schema = await inferSchema(fixture("heterogeneous.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Log",
    moduleName: "heterogeneous.json",
  });
  assert.match(dts, /events: Array<EventsItem \| EventsItem2>;/);
  assert.match(dts, /export interface EventsItem \{/);
  assert.match(dts, /export interface EventsItem2 \{/);
  // The two-literal merged shape.
  assert.match(dts, /type: "login" \| "logout";/);
  // The single-literal purchase shape.
  assert.match(dts, /type: "purchase";/);
  assert.match(dts, /amount: number;/);
});

test("primitive-mixed arrays produce a union element type", async () => {
  const schema = await inferSchema(fixture("mixed-primitives.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Mix",
    moduleName: "mixed-primitives.json",
  });
  assert.match(dts, /values: Array<"two" \| number \| boolean \| null>;/);
});

test("top-level array becomes a `type` alias inside the module", async () => {
  const schema = await inferSchema(fixture("top-level-array.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Items",
    moduleName: "top-level-array.json",
  });
  assert.match(dts, /declare module "top-level-array\.json" \{/);
  assert.match(dts, /^  export type Items = ItemsItem\[\];$/m);
  assert.match(dts, /^  export interface ItemsItem \{$/m);
  assert.match(dts, /^  const value: Items;$/m);
  assert.match(dts, /^  export default value;$/m);
});

test("unusual property names are quoted as needed", async () => {
  const schema = await inferSchema(fixture("unusual-keys.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Unusual",
    moduleName: "unusual-keys.json",
  });
  assert.match(dts, /"weird-key": number;/);
  assert.match(dts, /"another key": number;/);
  assert.match(dts, /"1numeric-start": "x";/);
  assert.match(dts, /"default": boolean;/);
});

test("--no-module path emits a flat .d.ts without the wrapper", async () => {
  const schema = await inferSchema(fixture("simple.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Simple",
    moduleName: null,
  });
  assert.doesNotMatch(dts, /declare module/);
  assert.match(dts, /^export interface Simple \{$/m);
  // No leading two-space indentation when the wrapper is suppressed.
  assert.match(dts, /^  name: "Ada";$/m);
});

test("module name is escaped when it contains special characters", async () => {
  const schema = await inferSchema(fixture("simple.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Simple",
    moduleName: 'weird "name".json',
  });
  // JSON.stringify escapes the embedded quotes — verify they're present.
  assert.match(dts, /declare module "weird \\"name\\"\.json"/);
});

test("output is deterministic across runs", async () => {
  const a = await inferSchema(fixture("nested.json"));
  const b = await inferSchema(fixture("nested.json"));
  const dtsA = emitDeclaration(a, { rootName: "Nested", moduleName: "nested.json" });
  const dtsB = emitDeclaration(b, { rootName: "Nested", moduleName: "nested.json" });
  assert.equal(dtsA, dtsB);
});

test("schema absorb merges primitives, arrays, and shapes", async () => {
  const a = await inferSchema(fixture("simple.json"));
  const b = await inferSchema(fixture("nested.json"));
  a.absorb(b);
  assert.equal(a.objectShapes.size, 2);
});
