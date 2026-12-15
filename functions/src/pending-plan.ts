/**
 * Regra de troca de plano de um convite de aluno ainda não ativado.
 * Função pura: decide o que fazer com as duas cobranças automáticas do
 * cadastro (1ª mensalidade e taxa de inscrição), sem tocar no banco.
 */

export type PendingPlan = { id: string; name: string; price: number; registrationFee: number };
export type ExistingCharge = { status?: unknown; receivedAmount?: unknown; installmentGroupId?: unknown } | null;

/** Cobrança que já teve pagamento (total ou parcial) ou foi parcelada. */
export function chargeHasActivity(charge: ExistingCharge) {
  return !!charge && (charge.status === "paid" || Number(charge.receivedAmount ?? 0) > 0 || typeof charge.installmentGroupId === "string");
}

export type ChargeOp =
  | { kind: "set"; id: string; data: Record<string, unknown> }
  | { kind: "delete"; id: string };

export type PendingPlanDecision =
  | { ok: true; ops: ChargeOp[] }
  | { ok: false; reason: string };

export function monthlyChargeId(codeId: string) {
  return `registration-${codeId}`;
}

export function registrationFeeChargeId(codeId: string) {
  return `registration-fee-${codeId}`;
}

export function decidePendingPlanCharges(input: {
  codeId: string;
  studentName: string;
  plan: PendingPlan;
  firstDueDate: string;
  today: string;
  monthly: ExistingCharge;
  fee: ExistingCharge;
}): PendingPlanDecision {
  const { codeId, studentName, plan, firstDueDate, today, monthly, fee } = input;
  if (chargeHasActivity(monthly) || chargeHasActivity(fee)) {
    return { ok: false, reason: "Já existe pagamento registrado no cadastro deste aluno. Ajuste o plano depois que ele ativar a conta." };
  }
  const base = { studentId: codeId, studentName, planId: plan.id, status: "pending", accessCodeId: codeId, origin: "student_registration" };
  const ops: ChargeOp[] = [];

  if (plan.price > 0) {
    ops.push({ kind: "set", id: monthlyChargeId(codeId), data: { ...base, planName: plan.name, amount: plan.price, dueDate: firstDueDate, chargeType: "monthly" } });
  } else if (monthly) {
    ops.push({ kind: "delete", id: monthlyChargeId(codeId) });
  }

  if (plan.registrationFee > 0) {
    ops.push({ kind: "set", id: registrationFeeChargeId(codeId), data: { ...base, planName: `${plan.name} · Taxa de inscrição`, amount: plan.registrationFee, dueDate: today, chargeType: "registration" } });
  } else if (fee) {
    ops.push({ kind: "delete", id: registrationFeeChargeId(codeId) });
  }

  return { ok: true, ops };
}
