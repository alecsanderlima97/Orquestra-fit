/**
 * Troca da data de vencimento feita pela gestão no cadastro do aluno.
 * Função pura: decide quais cobranças em aberto acompanham a data nova.
 *
 * - cobrança paga é recibo: não muda;
 * - parcela combinada tem data própria: não muda;
 * - com mais de uma mensalidade em aberto, move a que tinha a data antiga ou,
 *   se nenhuma tinha, a mais recente. As anteriores continuam vencidas.
 */
import type { PlanChangeCharge } from "./plan-change.js";

export type DueDateMove = { chargeId: string; previousDueDate: string; data: { dueDate: string; billingCycleDate: string } };

export function decideDueDateMove(input: { previousDue: string | null; nextDue: string; charges: PlanChangeCharge[] }): DueDateMove | null {
  const open = input.charges.filter(({ data }) =>
    !data.voidedAt && data.status !== "paid" && typeof data.installmentGroupId !== "string" && typeof data.dueDate === "string" &&
    data.origin !== "plan_change_difference" &&
    (data.chargeType === "monthly" || (!data.chargeType && typeof data.planId === "string" && data.planId.length > 0)));
  const target = open.find(({ data }) => data.dueDate === input.previousDue)
    ?? [...open].sort((a, b) => String(a.data.dueDate).localeCompare(String(b.data.dueDate))).at(-1);
  if (!target || target.data.dueDate === input.nextDue) return null;
  return { chargeId: target.id, previousDueDate: String(target.data.dueDate), data: { dueDate: input.nextDue, billingCycleDate: input.nextDue } };
}
