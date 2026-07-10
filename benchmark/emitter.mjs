import { performance } from "node:perf_hooks";

import { emitDeclaration } from "../dist/emitter.js";
import { Schema } from "../dist/schema.js";

function collectHeap() {
  global.gc?.();
  return process.memoryUsage().heapUsed;
}

function makeVariantSchema(count) {
  const root = new Schema();
  const element = root.observeArray();
  for (let i = 0; i < count; i++) {
    const uniqueKey = `k${i}`;
    const shape = element.observeObjectShape(["shared", uniqueKey]);
    shape.properties.get("shared").observePrimitive("number");
    shape.properties.get(uniqueKey).observePrimitive("number");
  }
  return root;
}

function makeDeepSchema(depth) {
  const root = new Schema();
  let cursor = root;
  for (let i = 0; i < depth; i++) {
    const shape = cursor.observeObjectShape(["x"]);
    cursor = shape.properties.get("x");
  }
  cursor.observePrimitive("number");
  return root;
}

function runCase(kind, size, buildSchema) {
  let schema = buildSchema(size);
  const beforeHeap = collectHeap();
  const startedAt = performance.now();
  let declaration = null;
  let error = null;
  try {
    declaration = emitDeclaration(schema, {
      rootName: "Root",
      moduleName: null,
      useStringLiterals: false,
    });
  } catch (caught) {
    error = caught instanceof Error
      ? `${caught.name}: ${caught.message}`
      : String(caught);
  }
  const elapsedMs = performance.now() - startedAt;
  const afterHeap = process.memoryUsage().heapUsed;
  process.stdout.write(`${JSON.stringify({
    node: process.version,
    kind,
    size,
    elapsedMs: +elapsedMs.toFixed(3),
    heapDeltaBytes: afterHeap - beforeHeap,
    outputBytes: declaration === null ? null : Buffer.byteLength(declaration),
    error,
  })}\n`);
  schema = null;
  declaration = null;
  collectHeap();
}

for (const size of [500, 1000, 2000, 4000, 8000]) {
  runCase("variants", size, makeVariantSchema);
}
for (const size of [400, 800, 1200, 1600, 2000]) {
  runCase("depth", size, makeDeepSchema);
}
