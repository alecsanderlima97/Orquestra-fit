// Cópia da regra do servidor (functions/src/charge-payments.ts). Mantenha as duas iguais.
/**
 * Regras puras de recebimento parcial e parcelamento de cobranças.
 * Trabalha em centavos para não acumular erro de arredondamento.
 */

export const PAYMENT_METHODS = ["pix", "cartao_credito", "cartao_debito", "dinheiro", "cheque", "outros", "transferencia", "boleto"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export function toCents(value: number) {
  return Math.round(value * 100);
}

function fromCents(cents: number) {
  return cents / 100;
}

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === "string" && (PAYMENT_METHODS as readonly string[]).includes(value);
}

export type PartialPaymentPlan =
  | { ok: true; full: boolean; paid: number; remaining: number }
  | { ok: false; reason: string };

/** Decide se o valor recebido quita a cobrança ou deixa saldo em aberto. */
export function planPartialPayment(chargeAmount: number, received: number): PartialPaymentPlan {
  const total = toCents(Number(chargeAmount));
  const paid = toCents(Number(received));
  if (!Number.isFinite(total) || total <= 0) return { ok: false, reason: "Esta cobrança não tem valor em aberto." };
  if (!Number.isFinite(paid) || paid <= 0) return { ok: false, reason: "Informe um valor recebido maior que zero." };
  if (paid > total) return { ok: false, reason: "O valor recebido é maior que o saldo da cobrança." };
  return { ok: true, full: paid === total, paid: fromCents(paid), remaining: fromCents(total - paid) };
}

export type InstallmentPart = { amount: number; dueDate: string };
export type InstallmentPlan = { ok: true; parts: InstallmentPart[] } | { ok: false; reason: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Confere um parcelamento: 2 a 12 partes, datas válidas e soma igual ao saldo. */
export function planInstallments(chargeAmount: number, parts: unknown): InstallmentPlan {
  if (!Array.isArray(parts) || parts.length < 2 || parts.length > 12) return { ok: false, reason: "Divida em 2 a 12 parcelas." };
  const total = toCents(Number(chargeAmount));
  if (!Number.isFinite(total) || total <= 0) return { ok: false, reason: "Esta cobrança não tem valor em aberto." };
  const normalized: InstallmentPart[] = [];
  let sum = 0;
  for (const part of parts) {
    const amount = toCents(Number((part as { amount?: unknown })?.amount));
    const dueDate = (part as { dueDate?: unknown })?.dueDate;
    if (!Number.isFinite(amount) || amount <= 0) return { ok: false, reason: "Cada parcela precisa ter valor maior que zero." };
    if (typeof dueDate !== "string" || !ISO_DATE.test(dueDate) || Number.isNaN(Date.parse(`${dueDate}T12:00:00Z`))) return { ok: false, reason: "Informe uma data válida para cada parcela." };
    sum += amount;
    normalized.push({ amount: fromCents(amount), dueDate });
  }
  if (sum !== total) return { ok: false, reason: `A soma das parcelas precisa ser igual a R$ ${fromCents(total).toFixed(2).replace(".", ",")}.` };
  return { ok: true, parts: normalized };
}

/** Sugestão inicial: valores iguais (sobra de centavos na 1ª) e datas a cada 30 dias. */
export function suggestInstallments(chargeAmount: number, count: number, firstDueDate: string): InstallmentPart[] {
  const total = toCents(Number(chargeAmount));
  const n = Math.min(Math.max(Math.trunc(count), 2), 12);
  const base = Math.floor(total / n);
  const start = new Date(`${firstDueDate}T12:00:00Z`);
  return Array.from({ length: n }, (_, index) => {
    const date = new Date(start);
    date.setUTCDate(date.getUTCDate() + index * 30);
    return { amount: fromCents(index === 0 ? total - base * (n - 1) : base), dueDate: date.toISOString().slice(0, 10) };
  });
}
