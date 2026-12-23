/**
 * Troca de plano de um aluno com o ciclo atual já faturado.
 * Função pura: recebe as cobranças do aluno e o plano novo e decide o que
 * gravar, sem tocar no banco.
 *
 * Regra combinada com a academia (diferença cheia, sem proporcional):
 * - ciclo atual com algum pagamento: cobra só a diferença entre o valor do
 *   plano novo e o total já lançado no ciclo (pago + saldo em aberto);
 * - ciclo atual sem pagamento nem parcelamento: a cobrança aberta passa a ter
 *   o nome e o valor do plano novo;
 * - plano novo igual ou mais barato: nada é cobrado nem devolvido.
 */

export type PlanChangeCharge = {
  id: string;
  data: {
    status?: unknown;
    amount?: unknown;
    dueDate?: unknown;
    billingCycleDate?: unknown;
    chargeType?: unknown;
    planId?: unknown;
    voidedAt?: unknown;
    receivedAmount?: unknown;
    installmentGroupId?: unknown;
    origin?: unknown;
  };
};

export type PlanChangeInput = {
  studentId: string;
  studentName: string;
  accessCodeId: string | null;
  previousPlanId: string | null;
  previousPlanName: string;
  plan: { id: string; name: string; price: number };
  today: string;
  charges: PlanChangeCharge[];
};

export type PlanChangeDecision =
  | { kind: "none"; reason: "same_plan" | "no_cycle" | "not_more_expensive"; cycle: string | null; chargedTotal: number; difference: number }
  | { kind: "reprice"; cycle: string; chargeId: string; data: Record<string, unknown>; chargedTotal: number; difference: number }
  | { kind: "difference"; cycle: string; chargeId: string; data: Record<string, unknown>; chargedTotal: number; difference: number };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function cents(value: unknown) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.round(numeric * 100) : 0;
}

function cycleOf(charge: PlanChangeCharge["data"]) {
  const value = charge.billingCycleDate ?? charge.dueDate;
  return typeof value === "string" && ISO_DATE.test(value) ? value : null;
}

function isMonthly(charge: PlanChangeCharge["data"]) {
  return charge.chargeType === "monthly" || (!charge.chargeType && typeof charge.planId === "string" && charge.planId.length > 0);
}

/** Id estável: repetir a mesma troca não cria outra cobrança de diferença. */
export function planDifferenceChargeId(studentId: string, cycle: string, planId: string) {
  return `plan-difference-${studentId}-${cycle}-${planId}`.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 140);
}

export function decidePlanChangeCharges(input: PlanChangeInput): PlanChangeDecision {
  const { plan } = input;
  if (input.previousPlanId === plan.id) return { kind: "none", reason: "same_plan", cycle: null, chargedTotal: 0, difference: 0 };

  const monthly = input.charges.filter((charge) => !charge.data.voidedAt && isMonthly(charge.data) && cycleOf(charge.data));
  // Ciclo atual: o mais recente já faturado. Cobranças futuras não entram.
  const cycles = [...new Set(monthly.map((charge) => cycleOf(charge.data)!))].sort();
  const cycle = cycles.at(-1) ?? null;
  if (!cycle) return { kind: "none", reason: "no_cycle", cycle: null, chargedTotal: 0, difference: 0 };

  const inCycle = monthly.filter((charge) => cycleOf(charge.data) === cycle);
  const chargedTotalCents = inCycle.reduce((sum, charge) => sum + cents(charge.data.amount), 0);
  const priceCents = Math.max(cents(plan.price), 0);
  const differenceCents = priceCents - chargedTotalCents;
  const chargedTotal = chargedTotalCents / 100;
  const difference = differenceCents / 100;

  const hasActivity = inCycle.some((charge) =>
    charge.data.status === "paid" || cents(charge.data.receivedAmount) > 0 || typeof charge.data.installmentGroupId === "string");

  if (!hasActivity && inCycle.length === 1) {
    const [open] = inCycle;
    return {
      kind: "reprice", cycle, chargeId: open.id, chargedTotal, difference,
      data: { planId: plan.id, planName: plan.name, amount: priceCents / 100, billingCycleDate: cycle },
    };
  }

  if (differenceCents <= 0) return { kind: "none", reason: "not_more_expensive", cycle, chargedTotal, difference };

  return {
    kind: "difference", cycle, chargedTotal, difference,
    chargeId: planDifferenceChargeId(input.studentId, cycle, plan.id),
    data: {
      studentId: input.studentId,
      studentName: input.studentName,
      planId: plan.id,
      planName: `Diferença de plano: ${input.previousPlanName} → ${plan.name}`,
      amount: difference,
      dueDate: input.today,
      // Mesmo ciclo e plano novo: o agendador entende que o ciclo já está
      // faturado no plano novo e não gera uma mensalidade cheia duplicada.
      billingCycleDate: cycle,
      status: "pending",
      chargeType: "monthly",
      origin: "plan_change_difference",
      accessCodeId: input.accessCodeId,
      previousPlanId: input.previousPlanId,
      chargedBeforeChange: chargedTotal,
      newPlanPrice: priceCents / 100,
    },
  };
}
