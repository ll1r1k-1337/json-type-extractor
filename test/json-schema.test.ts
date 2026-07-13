import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, readFile, rm } from "node:fs/promises";

import { inferSchema } from "../src/inferrer.js";
import { emitJsonSchema } from "../src/emitter.js";
import { extractTypes } from "../src/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) =>
  join(__dirname, "..", "..", "test", "fixtures", name);

test("emitJsonSchema produces valid JSON Schema draft-07 for simple object", async () => {
  const schema = await inferSchema(fixture("simple.json"));
  const jsonSchema = emitJsonSchema(schema, { rootName: "Simple" });
  const parsed = JSON.parse(jsonSchema);
  assert.equal(parsed.$schema, "https://json-schema.org/draft-07/schema#");
  assert.equal(parsed.title, "Simple");
  assert.equal(parsed.type, "object");
  assert.ok(parsed.properties);
  assert.ok(parsed.required);
});

test("emitJsonSchema renders string literals as enum", async () => {
  const schema = await inferSchema(fixture("literal-small-enum.json"));
  const jsonSchema = emitJsonSchema(schema, { rootName: "Root" });
  const parsed = JSON.parse(jsonSchema);
  // Find the status field in the nested structure
  const items = parsed.properties?.entries?.items;
  assert.ok(items);
  const status = items.properties?.status;
  assert.ok(status);
  assert.deepEqual(status.enum?.sort(), ["active", "inactive", "pending"]);
});

test("emitJsonSchema falls back to type string when literals overflow", async () => {
  const schema = await inferSchema(fixture("literal-overflow.json"));
  const jsonSchema = emitJsonSchema(schema, { rootName: "Root" });
  const parsed = JSON.parse(jsonSchema);
  // The fixture has rows with id field
  const rows = parsed.properties?.rows;
  assert.ok(rows);
  const items = rows.items;
  assert.ok(items);
  const id = items.properties?.id;
  assert.ok(id);
  assert.equal(id.type, "string");
  assert.equal(id.enum, undefined);
});

test("emitJsonSchema handles arrays with items", async () => {
  const schema = await inferSchema(fixture("nested.json"));
  const jsonSchema = emitJsonSchema(schema, { rootName: "Nested" });
  const parsed = JSON.parse(jsonSchema);
  const tags = parsed.properties?.tags;
  assert.ok(tags);
  assert.equal(tags.type, "array");
  assert.ok(tags.items);
  assert.equal(tags.items.type, "string");
});

test("emitJsonSchema handles nested objects", async () => {
  const schema = await inferSchema(fixture("nested.json"));
  const jsonSchema = emitJsonSchema(schema, { rootName: "Nested" });
  const parsed = JSON.parse(jsonSchema);
  const user = parsed.properties?.user;
  assert.ok(user);
  assert.equal(user.type, "object");
  assert.ok(user.properties);
  assert.ok(user.properties.id);
  assert.ok(user.properties.profile);
});

test("emitJsonSchema produces oneOf for union types", async () => {
  const schema = await inferSchema(fixture("heterogeneous.json"));
  const jsonSchema = emitJsonSchema(schema, { rootName: "Log" });
  const parsed = JSON.parse(jsonSchema);
  const events = parsed.properties?.events;
  assert.ok(events);
  assert.equal(events.type, "array");
  assert.ok(events.items.oneOf);
  assert.ok(events.items.oneOf.length >= 2);
});

test("emitJsonSchema returns empty object for empty schema", async () => {
  const schema = await inferSchema(fixture("simple.json"));
  // Create an empty schema by not observing anything
  const emptySchema = { isEmpty: () => true, primitives: new Set(), arrayElement: null, objectShapes: new Map() };
  const jsonSchema = emitJsonSchema(emptySchema as any);
  const parsed = JSON.parse(jsonSchema);
  assert.deepEqual(parsed, { $schema: "https://json-schema.org/draft-07/schema#", title: "Root" });
});

test("emitJsonSchema respects useStringLiterals=false", async () => {
  const schema = await inferSchema(fixture("literal-small-enum.json"), {
    useStringLiterals: false,
  });
  const jsonSchema = emitJsonSchema(schema, { rootName: "Root", useStringLiterals: false });
  const parsed = JSON.parse(jsonSchema);
  const items = parsed.properties?.entries?.items;
  assert.ok(items);
  const status = items.properties?.status;
  assert.ok(status);
  assert.equal(status.type, "string");
  assert.equal(status.enum, undefined);
});

test("extractTypes with format=schema writes JSON Schema file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jte-"));
  try {
    const out = join(dir, "out.schema.json");
    const result = await extractTypes({
      input: fixture("simple.json"),
      output: out,
      rootName: "Simple",
      format: "schema",
    });
    assert.equal(result.format, "schema");
    const text = await readFile(out, "utf8");
    const parsed = JSON.parse(text);
    assert.equal(parsed.$schema, "https://json-schema.org/draft-07/schema#");
    assert.equal(parsed.title, "Simple");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("extractTypes with format=dts writes .d.ts file (backward compatible)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jte-"));
  try {
    const out = join(dir, "out.d.ts");
    const result = await extractTypes({
      input: fixture("simple.json"),
      output: out,
      rootName: "Simple",
      moduleName: "simple.json",
      format: "dts",
    });
    assert.equal(result.format, "dts");
    const text = await readFile(out, "utf8");
    assert.match(text, /declare module "simple\.json"/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("extractTypes without format defaults to dts (backward compatible)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jte-"));
  try {
    const out = join(dir, "out.d.ts");
    const result = await extractTypes({
      input: fixture("simple.json"),
      output: out,
      rootName: "Simple",
      moduleName: "simple.json",
    });
    assert.equal(result.format, "dts");
    const text = await readFile(out, "utf8");
    assert.match(text, /declare module "simple\.json"/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
