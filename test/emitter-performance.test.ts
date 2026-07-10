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
