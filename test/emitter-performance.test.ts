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
