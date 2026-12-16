import test from "node:test";
import assert from "node:assert/strict";
import { decidePendingPlanCharges, registrationCoversCycle } from "../lib/pending-plan.js";

const base = { codeId: "DF-ABC", studentName: "Ana", firstDueDate: "2026-12-20", today: "2026-12-15" };
const plan = { id: "p1", name: "Mensal", price: 120, registrationFee: 50 };

test("cria mensalidade e taxa quando não existem", () => {
  const result = decidePendingPlanCharges({ ...base, plan, monthly: null, fee: null });
  assert.equal(result.ok, true);
  assert.deepEqual(result.ops.map((op) => [op.kind, op.id, op.data?.amount]), [["set", "registration-DF-ABC", 120], ["set", "registration-fee-DF-ABC", 50]]);
  assert.equal(result.ops[0].data.dueDate, "2026-12-20");
  assert.equal(result.ops[1].data.dueDate, "2026-12-15");
});

test("atualiza cobranças pendentes com o valor do plano novo", () => {
  const result = decidePendingPlanCharges({ ...base, plan, monthly: { status: "pending" }, fee: { status: "pending" } });
  assert.equal(result.ok, true);
  assert.equal(result.ops.length, 2);
  assert.ok(result.ops.every((op) => op.kind === "set" && op.data.status === "pending"));
});

test("troca o plano sem regravar mensalidade ou taxa já paga", () => {
  for (const charges of [
    { monthly: { status: "paid" }, fee: null },
    { monthly: { status: "pending" }, fee: { status: "paid" } },
  ]) {
    assert.deepEqual(decidePendingPlanCharges({ ...base, plan, ...charges }), { ok: true, preserved: true, ops: [] });
  }
});

test("remove taxa pendente quando o plano novo não tem taxa", () => {
  const result = decidePendingPlanCharges({ ...base, plan: { ...plan, registrationFee: 0 }, monthly: null, fee: { status: "pending" } });
  assert.deepEqual(result.ops.map((op) => [op.kind, op.id]), [["set", "registration-DF-ABC"], ["delete", "registration-fee-DF-ABC"]]);
});

test("plano gratuito não gera mensalidade", () => {
  const result = decidePendingPlanCharges({ ...base, plan: { ...plan, price: 0, registrationFee: 0 }, monthly: null, fee: null });
  assert.deepEqual(result.ops, []);
});

test("preserva o saldo parcial, parcelas e pagamentos vinculados mesmo ao trocar para plano gratuito", () => {
  for (const charges of [
    { monthly: { status: "pending", receivedAmount: 50 } },
    { monthly: { status: "pending", installmentGroupId: "registration-ABC" } },
    { relatedCharges: [{ status: "paid" }] },
  ]) {
    const result = decidePendingPlanCharges({ ...base, plan: { ...plan, price: 0, registrationFee: 0 }, monthly: { status: "pending" }, fee: null, ...charges });
    assert.deepEqual(result, { ok: true, preserved: true, ops: [] });
  }
});

test("na ativação a mensalidade original cobre só o ciclo da inscrição e só o próprio convite", () => {
  const id = "registration-DF-ABC";
  assert.equal(registrationCoversCycle(base.codeId, id, base.firstDueDate, base.firstDueDate), true);
  assert.equal(registrationCoversCycle(base.codeId, id, base.firstDueDate, "2027-01-20"), false);
  assert.equal(registrationCoversCycle("outro", id, base.firstDueDate, base.firstDueDate), false);
  assert.equal(registrationCoversCycle(base.codeId, "registration-fee-DF-ABC", base.firstDueDate, base.firstDueDate), false);
});
