// Amount examples stay strings: i128 values do not survive a float round trip.
const I128_MAX = "170141183460469231731687303715884105727";
const positive = ["10000000", I128_MAX];
const zeroAllowed = ["0", "10000000", I128_MAX];

export const amountExamples: Record<string, readonly string[]> = {
  amountsRaw: positive,
  expectedDepositedRaw: positive,
  min_deposit: positive,
  min_destination_shares: positive,
  min_receive: positive,
  min_withdraw: positive,
  minimumRaw: positive,
  shares: positive,
  sharesRaw: positive,
  targetRaw: positive,
  convert_inputs: zeroAllowed,
  expectedSharesRaw: zeroAllowed,
  min_swap: zeroAllowed,
  minimumsRaw: zeroAllowed,
  feeMaximumStroops: ["100000"],
};

type Node = Record<string, unknown>;

function annotate(name: string, schema: unknown): unknown {
  const node = withAmountExamples(schema) as Node;
  const examples = amountExamples[name];
  if (!examples) return node;
  return node.type === "array"
    ? { ...node, items: { ...(node.items as Node), examples } }
    : { ...node, examples };
}

export function withAmountExamples(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withAmountExamples);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      key === "properties"
        ? Object.fromEntries(
            Object.entries(child as Node).map(([name, schema]) => [
              name,
              annotate(name, schema),
            ]),
          )
        : withAmountExamples(child),
    ]),
  );
}
