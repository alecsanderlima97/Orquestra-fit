import { isPaymentMethod, planInstallments, suggestInstallments } from "./charge-payments.js";
import { chargeHasActivity, type ChargeOp } from "./pending-plan.js";

type Row = Record<string, unknown>;
type Input = {
  id: string; original?: Row; proposed: Row; payment?: unknown; paymentParts?: unknown; count?: unknown; paymentNote?: unknown;
  uid: string; now: unknown; preserve: boolean;
};

/** Só uma ação explícita da gestão registra recebimento. Nunca reabre uma baixa. */
export function enrollmentWrites({ id, original, proposed, payment, paymentParts, count, paymentNote, uid, now, preserve }: Input): ChargeOp[] {
  const locked = !!original && (preserve || chargeHasActivity(original));
  const data: Row = locked ? { ...original } : { ...proposed, createdAt: original?.createdAt ?? now, createdBy: original?.createdBy ?? uid };
  if (typeof paymentNote === "string" && paymentNote.trim()) data.paymentNote = paymentNote.trim().slice(0, 240);
  if (payment && !isPaymentMethod(payment)) throw new Error("Forma de pagamento inválida.");
  const methods = paymentParts === undefined ? [] : paymentParts;
  if (!Array.isArray(methods) || methods.length > 6) throw new Error("Confira as formas de pagamento informadas.");
  const breakdown = methods.map((part) => {
    const row = part as { method?: unknown; amount?: unknown };
    const amount = Number(row?.amount);
    if (!isPaymentMethod(row?.method) || !Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== amount * 100) throw new Error("Informe uma forma e um valor válido para cada pagamento.");
    return { method: row.method, amount };
  });
  if (breakdown.length && !payment) throw new Error("Forma de pagamento inválida.");
  const n = Number(count ?? 1);
  if (!Number.isInteger(n) || n < 1 || n > 12) throw new Error("Escolha de 1 a 12 parcelas.");
  if (locked && !payment && n === 1) return [];
  if (Number(data.amount) === 0) return original ? [{ kind: "delete", id }] : [];
  if (!Number.isFinite(data.amount) || Number(data.amount) < 0) throw new Error("Valor inválido.");
  if (payment) {
    if (breakdown.length && Math.round(breakdown.reduce((sum, part) => sum + part.amount, 0) * 100) !== Math.round(Number(data.amount) * 100)) throw new Error("A soma dos pagamentos precisa ser igual ao valor da cobrança.");
    if (data.status !== "paid") Object.assign(data, { paidAt: now, paidBy: uid });
    Object.assign(data, { status: "paid", paymentMethod: breakdown.length === 1 ? breakdown[0].method : payment, ...(breakdown.length > 1 ? { paymentBreakdown: breakdown } : {}) });
  }
  if (n === 1) return [{ kind: "set", id, data }];
  if (locked || payment) throw new Error("Parcele apenas cobranças abertas e sem recebimentos.");
  const parts = suggestInstallments(Number(data.amount), n, String(data.dueDate));
  const result = planInstallments(Number(data.amount), parts);
  if (!result.ok) throw new Error(result.reason);
  return result.parts.map((part, index) => ({
    kind: "set", id: index ? id + "-part-" + (index + 1) : id,
    data: { ...data, ...part, installmentGroupId: id, originalAmount: data.amount,
      basePlanName: data.planName, billingCycleDate: data.dueDate,
      planName: data.planName + " · parcela " + (index + 1) + "/" + n,
      ...(index ? { origin: "installment", parentChargeId: id } : {}) },
  }));
}
