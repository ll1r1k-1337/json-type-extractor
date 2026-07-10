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
