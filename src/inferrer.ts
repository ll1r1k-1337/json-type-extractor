import { createReadStream } from "node:fs";
import { type Readable } from "node:stream";
import streamJson from "stream-json";
import { Schema } from "./schema.js";

const parser = streamJson.parser;

interface ParserToken {
  name: string;
  value?: unknown;
}

type Frame =
  | { kind: "root"; target: Schema }
  | { kind: "array"; element: Schema }
  | {
      kind: "object";
      parent: Schema;
      pending: Map<string, Schema>;
      keys: string[];
      currentKey: string | null;
    };

export interface InferOptions {
  readonly maxBytes?: number;
  /** Enable per-Schema-node string literal tracking. Default true. */
  readonly useStringLiterals?: boolean;
  /** Maximum distinct string values to retain per node before falling back
   *  to plain `string`. Default 8. */
  readonly stringLiteralCap?: number;
}

export function inferSchema(
  filePath: string,
  options: InferOptions = {},
): Promise<Schema> {
  const root = new Schema();
  const useStringLiterals = options.useStringLiterals ?? true;
  const cap = Math.max(options.stringLiteralCap ?? 8, 1);
  const stack: Frame[] = [{ kind: "root", target: root }];

  const targetForValue = (): Schema => {
    const top = stack[stack.length - 1];
    if (!top) throw new Error("inferSchema: stack underflow");
    if (top.kind === "root") return top.target;
    if (top.kind === "array") return top.element;
    if (top.currentKey === null) {
      throw new Error("inferSchema: object value arrived before key");
    }
    const existing = top.pending.get(top.currentKey);
    if (existing) return existing;
    const fresh = new Schema();
    top.pending.set(top.currentKey, fresh);
    top.keys.push(top.currentKey);
    return fresh;
  };

  return new Promise<Schema>((resolve, reject) => {
    let settled = false;
    const destroy = () => {
      fileStream.destroy();
      tokens.destroy();
    };
    const settle = (fn: (err: Error) => void, err: Error) => {
      if (!settled) {
        settled = true;
        destroy();
        fn(err);
      }
    };

    const fileStream = createReadStream(filePath, {
      encoding: "utf8",
      end: options.maxBytes !== undefined ? options.maxBytes - 1 : undefined,
    });
    const tokens = fileStream.pipe(
      parser({
        packKeys: true,
        packStrings: true,
        packNumbers: true,
        streamValues: false,
      }) as unknown as NodeJS.ReadWriteStream,
    ) as unknown as Readable;

    fileStream.on("error", (e) => settle(reject, e));
    tokens.on("error", (e) => settle(reject, e));

    tokens.on("data", (token: ParserToken) => {
      if (settled) return;
      switch (token.name) {
        case "startObject": {
          const parent = targetForValue();
          stack.push({
            kind: "object",
            parent,
            pending: new Map(),
            keys: [],
            currentKey: null,
          });
          break;
        }
        case "endObject": {
          const top = stack.pop();
          if (!top || top.kind !== "object") {
            return settle(reject, new Error("inferSchema: mismatched endObject"));
          }
          const shape = top.parent.observeObjectShape(top.keys);
          for (const [k, pendingSub] of top.pending) {
            const canonical = shape.properties.get(k);
            if (canonical) canonical.absorb(pendingSub, cap);
          }
          break;
        }
        case "startArray": {
          const parent = targetForValue();
          const element = parent.observeArray();
          stack.push({ kind: "array", element });
          break;
        }
        case "endArray": {
          const top = stack.pop();
          if (!top || top.kind !== "array") {
            return settle(reject, new Error("inferSchema: mismatched endArray"));
          }
          break;
        }
        case "keyValue": {
          const top = stack[stack.length - 1];
          if (!top || top.kind !== "object") {
            return settle(reject, new Error("inferSchema: keyValue outside object"));
          }
          top.currentKey = String(token.value);
          break;
        }
        case "stringValue":
          if (useStringLiterals) {
            targetForValue().observeStringValue(String(token.value), cap);
          } else {
            targetForValue().observePrimitive("string");
          }
          break;
        case "numberValue":
          targetForValue().observePrimitive("number");
          break;
        case "trueValue":
        case "falseValue":
          targetForValue().observePrimitive("boolean");
          break;
        case "nullValue":
          targetForValue().observePrimitive("null");
          break;
        default:
          break;
      }
    });

    tokens.on("end", () => {
      if (settled) return;
      const top = stack[0];
      if (stack.length !== 1 || !top || top.kind !== "root") {
        settle(reject, new Error("inferSchema: unbalanced JSON structure"));
        return;
      }
      resolve(root);
    });
  });
}
