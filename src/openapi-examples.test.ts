import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { amountSchema } from "@mierkhat/sdk";

type Schema = {
  type?: string;
  pattern?: string;
  maxLength?: number;
  examples?: unknown[];
};

const amountPattern = "^(0|[1-9][0-9]*)$";
const snapshot: unknown = JSON.parse(
  readFileSync(new URL("../docs/openapi.json", import.meta.url), "utf8"),
);

function amountSchemas(value: unknown, path = ""): [string, Schema][] {
  if (!value || typeof value !== "object") return [];
  const node = value as Schema;
  if (node.pattern === amountPattern && !path.endsWith("/preparedTime"))
    return [[path, node]];
  return Object.entries(value).flatMap(([key, child]) =>
    amountSchemas(child, `${path}/${key}`),
  );
}

describe("OpenAPI amount examples", () => {
  const found = amountSchemas(snapshot);

  it("covers every amount schema", () => {
    expect(found.length).toBeGreaterThan(0);
    for (const [path, schema] of found)
      expect(schema.examples?.length, path).toBeGreaterThan(0);
  });

  it("validates every example as an exact integer string", () => {
    for (const [path, schema] of found)
      for (const example of schema.examples ?? []) {
        const value = amountSchema.parse(example);
        expect(value, path).toMatch(new RegExp(schema.pattern!));
        expect(value.length, path).toBeLessThanOrEqual(schema.maxLength!);
        expect(BigInt(value).toString(), path).toBe(example);
      }
  });
});
