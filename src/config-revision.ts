import { createHash } from "node:crypto";

// Object keys are sorted so that reformatting the registry file keeps the same
// revision. Array order is kept, because it decides the default deployment.
export function configRevision(registry: unknown): string {
  const canonical = JSON.stringify(registry, (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value,
  );
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}
