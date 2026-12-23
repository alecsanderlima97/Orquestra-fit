import test from "node:test";
import assert from "node:assert/strict";
import { decidePlanChangeCharges, planDifferenceChargeId } from "../lib/plan-change.js";

const base = {
  studentId: "aluno1", studentName: "Ana", accessCodeId: "DF-1", previousPlanId: "tres-vezes", previousPlanName: "3x na semana",
  plan: { id: "mensal", name: "Mensal", price: 126.9 }, today: "2026-12-23",
};
const charge = (id, data) => ({ id, data: { chargeType: "monthly", planId: "tres-vezes", ...data } });

test("ciclo pago: cobra só a diferença cheia, no mesmo ciclo e no plano novo", () => {
  const result = decidePlanChangeCharges({ ...base, charges: [charge("c1", { status: "paid", amount: 85, dueDate: "2026-12-14" })] });
  assert.equal(result.kind, "difference");
  assert.equal(result.difference, 41.9);
  assert.equal(result.chargeId, planDifferenceChargeId("aluno1", "2026-12-14", "mensal"));
  assert.equal(result.data.amount, 41.9);
  assert.equal(result.data.status, "pending");
  assert.equal(result.data.dueDate, "2026-12-23");
  assert.equal(result.data.billingCycleDate, "2026-12-14");
  assert.equal(result.data.planId, "mensal");
  assert.equal(result.data.chargeType, "monthly");
  assert.equal(result.data.planName, "Diferença de plano: 3x na semana → Mensal");
});

test("pagamento parcial: abate o pago e o saldo já lançado no ciclo", () => {
  const result = decidePlanChangeCharges({ ...base, charges: [
    charge("c1", { status: "pending", amount: 35, receivedAmount: 50, billingCycleDate: "2026-12-14", dueDate: "2026-12-14" }),
    charge("c1-pg-x", { status: "paid", amount: 50, billingCycleDate: "2026-12-14", dueDate: "2026-12-14" }),
  ] });
  assert.equal(result.kind, "difference");
  assert.equal(result.chargedTotal, 85);
  assert.equal(result.difference, 41.9);
});

test("ciclo em aberto sem pagamento: a cobrança passa a ter nome e valor do plano novo", () => {
  const result = decidePlanChangeCharges({ ...base, charges: [charge("c1", { status: "pending", amount: 85, dueDate: "2026-12-14" })] });
  assert.equal(result.kind, "reprice");
  assert.equal(result.chargeId, "c1");
  assert.deepEqual(result.data, { planId: "mensal", planName: "Mensal", amount: 126.9, billingCycleDate: "2026-12-14" });
});

test("plano mais barato ou igual: não cobra nem devolve", () => {
  const result = decidePlanChangeCharges({ ...base, plan: { id: "diaria", name: "Diária", price: 22 }, charges: [charge("c1", { status: "paid", amount: 85, dueDate: "2026-12-14" })] });
  assert.equal(result.kind, "none");
  assert.equal(result.reason, "not_more_expensive");
});

test("usa só o ciclo mais recente e ignora cobranças excluídas e taxa de matrícula", () => {
  const result = decidePlanChangeCharges({ ...base, charges: [
    charge("antigo", { status: "paid", amount: 85, dueDate: "2026-11-14" }),
    charge("atual", { status: "paid", amount: 85, dueDate: "2026-12-14" }),
    charge("excluida", { status: "pending", amount: 85, dueDate: "2027-01-14", voidedAt: "2026-12-20" }),
    { id: "taxa", data: { chargeType: "registration", status: "paid", amount: 30, dueDate: "2026-12-30" } },
  ] });
  assert.equal(result.cycle, "2026-12-14");
  assert.equal(result.difference, 41.9);
});

test("segunda troca no mesmo ciclo considera a diferença já lançada", () => {
  const result = decidePlanChangeCharges({ ...base, previousPlanId: "mensal", previousPlanName: "Mensal", plan: { id: "individual", name: "Individual", price: 134.9 }, charges: [
    charge("c1", { status: "paid", amount: 85, dueDate: "2026-12-14" }),
    charge("dif", { planId: "mensal", status: "pending", amount: 41.9, dueDate: "2026-12-23", billingCycleDate: "2026-12-14" }),
  ] });
  assert.equal(result.kind, "difference");
  assert.equal(result.difference, 8);
});

test("mesmo plano ou sem cobrança faturada: nada a fazer", () => {
  assert.equal(decidePlanChangeCharges({ ...base, plan: { id: "tres-vezes", name: "3x", price: 85 }, charges: [] }).reason, "same_plan");
  assert.equal(decidePlanChangeCharges({ ...base, charges: [] }).reason, "no_cycle");
});
