import test from "node:test";
import assert from "node:assert/strict";
import { Schema } from "../src/schema.js";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { inferSchema } from "../src/inferrer.js";
import { emitDeclaration } from "../src/emitter.js";
import { extractTypes } from "../src/index.js";
import { tmpdir } from "node:os";
import { mkdtemp, readFile, rm } from "node:fs/promises";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) =>
  join(__dirname, "..", "..", "test", "fixtures", name);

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

test("Schema.absorb inherits overflow from other side", () => {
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

test("Schema.absorb keeps this overflowed when this is overflowed and other has literals", () => {
  const a = new Schema();
  const b = new Schema();
  for (const c of ["1", "2", "3", "4", "5"]) a.observeStringValue(c, 3);
  b.observeStringValue("x", 8);
  assert.equal(a.stringLiteralsOverflowed, true);
  a.absorb(b, 8);
  assert.equal(a.stringLiteralsOverflowed, true);
  assert.equal(a.stringLiterals, null);
});

test("Schema.absorb threads cap into arrayElement merges", () => {
  const a = new Schema();
  const b = new Schema();
  const ae = a.observeArray();
  ae.observeStringValue("x", 8);
  ae.observeStringValue("y", 8);
  const be = b.observeArray();
  be.observeStringValue("z", 8);
  be.observeStringValue("w", 8);
  a.absorb(b, 3); // {x,y,z,w} > 3 → arrayElement merge should overflow
  assert.equal(a.arrayElement!.stringLiteralsOverflowed, true);
  assert.equal(a.arrayElement!.stringLiterals, null);
});

test("Schema.absorb threads cap into shape property merges", () => {
  const a = new Schema();
  const b = new Schema();
  // Both schemas observe the same shape {k:string}, and absorb should
  // merge the per-property literal sets honoring cap.
  const aShape = a.observeObjectShape(["k"]);
  aShape.properties.get("k")!.observeStringValue("x", 8);
  aShape.properties.get("k")!.observeStringValue("y", 8);
  const bShape = b.observeObjectShape(["k"]);
  bShape.properties.get("k")!.observeStringValue("z", 8);
  bShape.properties.get("k")!.observeStringValue("w", 8);
  a.absorb(b, 3); // {x,y,z,w} > 3 → property merge should overflow
  const mergedShape = [...a.objectShapes.values()][0]!;
  const mergedField = mergedShape.properties.get("k")!;
  assert.equal(mergedField.stringLiteralsOverflowed, true);
  assert.equal(mergedField.stringLiterals, null);
});

test("inferrer collects string literals when useStringLiterals=true (default)", async () => {
  const schema = await inferSchema(fixture("literal-small-enum.json"));
  const rootShape = [...schema.objectShapes.values()][0]!;
  const entriesArray = rootShape.properties.get("entries")!.arrayElement!;
  const itemShape = [...entriesArray.objectShapes.values()][0]!;
  const status = itemShape.properties.get("status")!;
  assert.equal(status.stringLiteralsOverflowed, false);
  assert.deepEqual(
    [...(status.stringLiterals ?? [])].sort(),
    ["active", "inactive", "pending"],
  );
});

test("inferrer skips literal collection when useStringLiterals=false", async () => {
  const schema = await inferSchema(fixture("literal-small-enum.json"), {
    useStringLiterals: false,
  });
  const rootShape = [...schema.objectShapes.values()][0]!;
  const entriesArray = rootShape.properties.get("entries")!.arrayElement!;
  const itemShape = [...entriesArray.objectShapes.values()][0]!;
  const status = itemShape.properties.get("status")!;
  assert.equal(status.stringLiterals, null);
  assert.equal(status.stringLiteralsOverflowed, false);
  assert.equal(status.primitives.has("string"), true);
});

test("emitter renders small-enum field as sorted literal union", async () => {
  const schema = await inferSchema(fixture("literal-small-enum.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "literal-small-enum.json",
  });
  assert.match(dts, /status: "active" \| "inactive" \| "pending";/);
});

test("emitter falls back to string when useStringLiterals=false", async () => {
  const schema = await inferSchema(fixture("literal-small-enum.json"), {
    useStringLiterals: false,
  });
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "literal-small-enum.json",
    useStringLiterals: false,
  });
  assert.match(dts, /status: string;/);
  assert.doesNotMatch(dts, /"active"/);
});

test("emitter is deterministic for literal unions", async () => {
  const a = await inferSchema(fixture("literal-small-enum.json"));
  const b = await inferSchema(fixture("literal-small-enum.json"));
  const dtsA = emitDeclaration(a, { rootName: "Root", moduleName: "x.json" });
  const dtsB = emitDeclaration(b, { rootName: "Root", moduleName: "x.json" });
  assert.equal(dtsA, dtsB);
});

test("structural signature distinguishes shapes by literal value", async () => {
  const schema = await inferSchema(fixture("literal-dedup-distinguishes.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "literal-dedup-distinguishes.json",
  });
  const interfaceCount = (dts.match(/export interface /g) ?? []).length;
  // Root + two event variants (their shapes differ only by the literal value of `type`).
  assert.equal(interfaceCount, 3);
  assert.match(dts, /x: "left";/);
  assert.match(dts, /x: "right";/);
  assert.match(dts, /y: "top";/);
  assert.match(dts, /y: "bottom";/);
});

test("overflow at default cap falls back to string", async () => {
  const schema = await inferSchema(fixture("literal-overflow.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "literal-overflow.json",
  });
  assert.match(dts, /id: string;/);
  assert.doesNotMatch(dts, /"a1"/);
});

test("custom cap allows larger literal sets", async () => {
  const schema = await inferSchema(fixture("literal-overflow.json"), {
    stringLiteralCap: 16,
  });
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "literal-overflow.json",
  });
  assert.match(dts, /"a1"/);
  assert.match(dts, /"a9"/);
  assert.doesNotMatch(dts, /id: string;/);
});

test("literals coexist with other primitives", async () => {
  const schema = await inferSchema(fixture("literal-mixed.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "literal-mixed.json",
  });
  assert.match(dts, /value: "a" \| "b" \| null;/);
});

test("discriminant by `type` names variants after literal values", async () => {
  const schema = await inferSchema(fixture("discriminant-type.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "discriminant-type.json",
  });
  assert.match(dts, /export interface Login \{/);
  assert.match(dts, /export interface Logout \{/);
  assert.match(dts, /events: Array<Login \| Logout>;/);
  assert.match(dts, /export interface Login \{[^}]*type: "login";[^}]*\}/);
  assert.match(dts, /export interface Logout \{[^}]*type: "logout";[^}]*\}/);
  assert.doesNotMatch(dts, /EventsItem/);
});

test("discriminant by `kind` is recognized via priority list", async () => {
  const schema = await inferSchema(fixture("discriminant-kind.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "discriminant-kind.json",
  });
  assert.match(dts, /export interface Leaf \{/);
  assert.match(dts, /export interface Branch \{/);
  assert.match(dts, /nodes: Array<Leaf \| Branch>;/);
});

test("duplicate literal in candidate discriminant disqualifies it; falls back", async () => {
  const schema = await inferSchema(fixture("discriminant-not-applicable.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "discriminant-not-applicable.json",
  });
  assert.match(dts, /export interface ItemsItem \{/);
  assert.match(dts, /export interface ItemsItem2 \{/);
  assert.doesNotMatch(dts, /export interface X(?![A-Za-z0-9_$])/);
});

test("useStringLiterals=false disables discriminant naming", async () => {
  const schema = await inferSchema(fixture("discriminant-type.json"), {
    useStringLiterals: false,
  });
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "discriminant-type.json",
    useStringLiterals: false,
  });
  assert.doesNotMatch(dts, /export interface Login/);
  assert.doesNotMatch(dts, /export interface Logout/);
  assert.match(dts, /EventsItem/);
});

test("discriminant naming survives an empty-key sibling shape", async () => {
  const schema = await inferSchema(fixture("discriminant-with-empty-sibling.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "discriminant-with-empty-sibling.json",
  });
  assert.match(dts, /export interface Alpha \{/);
  assert.match(dts, /export interface Beta \{/);
  assert.match(dts, /items: Array<Alpha \| Beta \| Record<string, never>>;/);
  assert.doesNotMatch(dts, /ItemsItem/);
});

test("extractTypes threads useStringLiterals to inferrer and emitter", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jte-"));
  try {
    const out = join(dir, "out.d.ts");
    await extractTypes({
      input: fixture("discriminant-type.json"),
      output: out,
      rootName: "Root",
      moduleName: "discriminant-type.json",
      useStringLiterals: false,
    });
    const text = await readFile(out, "utf8");
    assert.doesNotMatch(text, /export interface Login/);
    assert.match(text, /EventsItem/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("extractTypes honors stringLiteralCap", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jte-"));
  try {
    const out = join(dir, "out.d.ts");
    await extractTypes({
      input: fixture("literal-overflow.json"),
      output: out,
      rootName: "Root",
      moduleName: "literal-overflow.json",
      stringLiteralCap: 16,
    });
    const text = await readFile(out, "utf8");
    assert.match(text, /"a1"/);
    assert.match(text, /"a9"/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ELK fixture: discriminant promotes Label/Port names in nested children", async () => {
  const schema = await inferSchema(fixture("dedup-elk-sample.json"));
  const dts = emitDeclaration(schema, {
    rootName: "ElkSample",
    moduleName: "dedup-elk-sample.json",
  });
  // Inner children array has two type-distinct variants → discriminant naming.
  assert.match(dts, /export interface Label \{/);
  assert.match(dts, /export interface Port \{/);
  // The outer `children` array has a single element (the node), so its variant
  // keeps the default hint-based name (no discriminant when n=1).
  assert.match(dts, /export interface ChildrenItem \{/);
});
