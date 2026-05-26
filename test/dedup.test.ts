import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { inferSchema } from "../src/inferrer.js";
import { emitDeclaration } from "../src/emitter.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) =>
  join(__dirname, "..", "..", "test", "fixtures", name);

function countMatches(haystack: string, re: RegExp): number {
  const flags = re.flags.includes("g") ? re.flags : re.flags + "g";
  return (haystack.match(new RegExp(re.source, flags)) ?? []).length;
}

test("dedup: identical leaf shapes at different paths collapse into one interface", async () => {
  const schema = await inferSchema(fixture("dedup-basic.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "dedup-basic.json",
  });

  // Exactly one Position interface.
  assert.equal(countMatches(dts, /export interface Position(?![A-Za-z0-9_$])/g), 1);
  // No suffixed duplicates.
  assert.doesNotMatch(dts, /export interface Position2/);
  assert.doesNotMatch(dts, /export interface Position3/);

  // Both wrapper interfaces still exist (different shapes).
  assert.match(dts, /export interface Label(?![A-Za-z0-9_$])/);
  assert.match(dts, /export interface Port(?![A-Za-z0-9_$])/);

  // Both wrappers reference the SAME Position type.
  assert.match(dts, /^\s*position: Position;$/m);
  assert.equal(countMatches(dts, /position: Position;/g), 2);
});

test("dedup: same keys with different value types stay as distinct interfaces", async () => {
  const schema = await inferSchema(fixture("dedup-distinct-types.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "dedup-distinct-types.json",
  });

  // Two distinct interfaces, because field types differ.
  assert.equal(countMatches(dts, /^\s*export interface Numeric \{/m), 1);
  assert.equal(countMatches(dts, /^\s*export interface Textual \{/m), 1);

  // Their renderings reflect the type difference.
  assert.match(dts, /export interface Numeric \{[^}]*x: number;[^}]*y: number;[^}]*\}/);
  assert.match(dts, /export interface Textual \{[^}]*x: string;[^}]*y: string;[^}]*\}/);
});

test("dedup: wrappers around different inner shapes stay distinct", async () => {
  const schema = await inferSchema(fixture("dedup-nested-distinct.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "dedup-nested-distinct.json",
  });

  // Two distinct Metadata interfaces because their inner Options shapes differ.
  assert.equal(countMatches(dts, /^\s*export interface Metadata \{/m), 1);
  assert.equal(countMatches(dts, /^\s*export interface Metadata2 \{/m), 1);

  // Two distinct Options interfaces (different key sets).
  assert.equal(countMatches(dts, /^\s*export interface Options \{/m), 1);
  assert.equal(countMatches(dts, /^\s*export interface Options2 \{/m), 1);
});

test("dedup: wrappers around identical inner shapes collapse recursively", async () => {
  const schema = await inferSchema(fixture("dedup-nested-identical.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Root",
    moduleName: "dedup-nested-identical.json",
  });

  // Exactly one Point interface AND exactly one wrapper interface.
  // Note: schema.ts sorts keys alphabetically, so "destination" < "origin" and
  // Destination wins the naming race for the shared wrapper interface.
  assert.equal(countMatches(dts, /^\s*export interface Point \{/m), 1);
  assert.equal(countMatches(dts, /^\s*export interface Destination \{/m), 1);
  assert.doesNotMatch(dts, /export interface Origin/);
  assert.doesNotMatch(dts, /export interface Destination2/);
  assert.doesNotMatch(dts, /export interface Point2/);

  // Both root fields reference the same wrapper type.
  assert.match(dts, /^\s*origin: Destination;$/m);
  assert.match(dts, /^\s*destination: Destination;$/m);
});

test("dedup: user-given root name is preserved when root is a lone object shape", async () => {
  const schema = await inferSchema(fixture("dedup-root-shape.json"));
  const dts = emitDeclaration(schema, {
    rootName: "Vec2",
    moduleName: "dedup-root-shape.json",
  });

  // Exactly one interface, named exactly as the user requested.
  assert.equal(countMatches(dts, /^\s*export interface Vec2 \{/m), 1);
  // No accidental suffixed duplicate caused by re-emission.
  assert.doesNotMatch(dts, /export interface Vec22/);
  // No fallback hint-derived name leaked in.
  assert.doesNotMatch(dts, /export interface Position/);

  // Body is rendered correctly.
  assert.match(dts, /^\s*x: number;$/m);
  assert.match(dts, /^\s*y: number;$/m);
});

test("dedup: ELK-like fixture matches expected interface set", async () => {
  const schema = await inferSchema(fixture("dedup-elk-sample.json"));
  const dts = emitDeclaration(schema, {
    rootName: "ElkSample",
    moduleName: "dedup-elk-sample.json",
  });

  // Position collapses to one interface across label/port/node uses.
  assert.equal(countMatches(dts, /^\s*export interface Position \{/m), 1);
  assert.doesNotMatch(dts, /export interface Position2/);
  assert.doesNotMatch(dts, /export interface Position3/);

  // Size collapses across port/node uses.
  assert.equal(countMatches(dts, /^\s*export interface Size \{/m), 1);
  assert.doesNotMatch(dts, /export interface Size2/);

  // LayoutOptions has TWO distinct shapes (port vs node) and must NOT collapse.
  assert.equal(countMatches(dts, /^\s*export interface LayoutOptions \{/m), 1);
  assert.equal(countMatches(dts, /^\s*export interface LayoutOptions2 \{/m), 1);

  // Metadata has TWO distinct shapes (each wrapping a different LayoutOptions).
  assert.equal(countMatches(dts, /^\s*export interface Metadata \{/m), 1);
  assert.equal(countMatches(dts, /^\s*export interface Metadata2 \{/m), 1);
});
