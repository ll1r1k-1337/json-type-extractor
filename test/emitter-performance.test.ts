import test from "node:test";
import assert from "node:assert/strict";

import { emitDeclaration } from "../src/emitter.js";
import { Schema } from "../src/schema.js";

test("emitter rejects a cyclic Schema graph deterministically", () => {
  const schema = new Schema();
  schema.arrayElement = schema;

  assert.throws(
    () => emitDeclaration(schema, { rootName: "Root", moduleName: null }),
    { message: "emitDeclaration: cyclic Schema graph" },
  );
});

test("emitter rejects an object-property cycle deterministically", () => {
  const schema = new Schema();
  const shape = schema.observeObjectShape(["child"]);
  shape.properties.set("child", schema);

  assert.throws(
    () => emitDeclaration(schema, { rootName: "Root", moduleName: null }),
    { message: "emitDeclaration: cyclic Schema graph" },
  );
});

test("emitter accepts a shared acyclic child and emits it once", () => {
  const schema = new Schema();
  const rootShape = schema.observeObjectShape(["left", "right"]);
  const shared = new Schema();
  const sharedShape = shared.observeObjectShape(["value"]);
  sharedShape.properties.get("value")!.observePrimitive("number");
  rootShape.properties.set("left", shared);
  rootShape.properties.set("right", shared);

  const declaration = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: null,
  });
  const interfaceNames = [
    ...declaration.matchAll(/^export interface ([A-Za-z_$][A-Za-z0-9_$]*) \{$/gm),
  ].map((match) => match[1]);

  assert.deepEqual(interfaceNames, ["Left", "Root"]);
  assert.match(declaration, /^  left: Left;$/m);
  assert.match(declaration, /^  right: Left;$/m);
});

function makeDeepSchema(depth: number): Schema {
  const root = new Schema();
  let cursor = root;
  for (let i = 0; i < depth; i++) {
    const shape = cursor.observeObjectShape(["x"]);
    cursor = shape.properties.get("x")!;
  }
  cursor.observePrimitive("number");
  return root;
}

test("emitter handles depth 2000 without recursive stack failure", () => {
  const declaration = emitDeclaration(makeDeepSchema(2000), {
    rootName: "Root",
    moduleName: null,
    useStringLiterals: false,
  });

  assert.equal(
    (declaration.match(/^export interface /gm) ?? []).length,
    2000,
  );
  assert.match(declaration, /^export interface Root \{$/m);
});

test("emitter handles depth 5000 arrays through afterArray frames", () => {
  const depth = 5000;
  const schema = new Schema();
  let cursor = schema;
  for (let i = 0; i < depth; i++) {
    cursor = cursor.observeArray();
  }
  cursor.observePrimitive("number");

  const declaration = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: null,
  });
  const rootAlias = declaration
    .split("\n")
    .find((line) => line.startsWith("export type Root = "));

  assert.equal(rootAlias, `export type Root = number${"[]".repeat(depth)};`);
  assert.equal((rootAlias?.match(/\[\]/g) ?? []).length, depth);
});

function makeVariantSchema(count: number): Schema {
  const root = new Schema();
  const element = root.observeArray();
  for (let i = 0; i < count; i++) {
    const uniqueKey = `k${i}`;
    const shape = element.observeObjectShape(["shared", uniqueKey]);
    shape.properties.get("shared")!.observePrimitive("number");
    shape.properties.get(uniqueKey)!.observePrimitive("number");
  }
  return root;
}

test("name allocation uses a linear number of Set.has probes", () => {
  const originalHas = Set.prototype.has;
  let hasCalls = 0;
  let declaration = "";
  Set.prototype.has = function countedHas(
    this: Set<unknown>,
    value: unknown,
  ): boolean {
    hasCalls++;
    return originalHas.call(this, value);
  } as typeof Set.prototype.has;

  try {
    declaration = emitDeclaration(makeVariantSchema(2000), {
      rootName: "Root",
      moduleName: null,
      useStringLiterals: false,
    });
  } finally {
    Set.prototype.has = originalHas;
  }

  assert.equal(
    (declaration.match(/^export interface /gm) ?? []).length,
    2000,
  );
  assert.ok(
    hasCalls < 100_000,
    `expected fewer than 100000 Set.has calls, observed ${hasCalls}`,
  );
});

test("emitter preserves cross-base and sanitized discriminant names", () => {
  const schema = new Schema();
  const element = schema.observeArray();
  const variants = [
    ["foo", "a"],
    ["foo2", "b"],
    ["foo!", "c"],
    ["class", "d"],
    ["123", "e"],
  ] as const;

  for (const [literal, extraKey] of variants) {
    const shape = element.observeObjectShape(["type", extraKey]);
    shape.properties.get("type")!.observeStringValue(literal, variants.length);
    shape.properties.get(extraKey)!.observePrimitive("number");
  }

  const declaration = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: null,
  });
  const interfaceNames = [
    ...declaration.matchAll(/^export interface ([A-Za-z_$][A-Za-z0-9_$]*) \{$/gm),
  ].map((match) => match[1]);

  assert.deepEqual(interfaceNames, ["Foo", "Foo2", "Foo3", "Class", "_123"]);
  assert.match(
    declaration,
    /^export type Root = Array<Foo \| Foo2 \| Foo3 \| Class \| _123>;$/m,
  );
});
