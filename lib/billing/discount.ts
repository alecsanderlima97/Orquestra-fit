// Cópia da regra do servidor (functions/src/discount.ts). Mantenha as duas iguais.
export type DiscountType = "amount" | "percent";

/** Lê e valida o desconto salvo; qualquer valor inválido vira "sem desconto". */
export function normalizeDiscount(type: unknown, value: unknown): { type: DiscountType; value: number } | null {
  if (type !== "amount" && type !== "percent") return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const capped = type === "percent" ? Math.min(numeric, 100) : numeric;
  return { type, value: Math.round(capped * 100) / 100 };
}

/** Preço da mensalidade com desconto, nunca abaixo de R$ 0. */
export function applyDiscount(price: number, type: unknown, value: unknown): number {
  const base = Number.isFinite(price) ? Math.max(price, 0) : 0;
  const discount = normalizeDiscount(type, value);
  if (!discount) return base;
  const reduced = discount.type === "percent" ? base * (1 - discount.value / 100) : base - discount.value;
  return Math.max(Math.round(reduced * 100) / 100, 0);
}
