import test from "node:test";
import assert from "node:assert/strict";
import { decidePendingPlanCharges } from "../lib/pending-plan.js";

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

test("recusa quando alguma cobrança do cadastro já foi paga", () => {
  assert.equal(decidePendingPlanCharges({ ...base, plan, monthly: { status: "paid" }, fee: null }).ok, false);
  assert.equal(decidePendingPlanCharges({ ...base, plan, monthly: { status: "pending" }, fee: { status: "paid" } }).ok, false);
});

test("remove taxa pendente quando o plano novo não tem taxa", () => {
  const result = decidePendingPlanCharges({ ...base, plan: { ...plan, registrationFee: 0 }, monthly: null, fee: { status: "pending" } });
  assert.deepEqual(result.ops.map((op) => [op.kind, op.id]), [["set", "registration-DF-ABC"], ["delete", "registration-fee-DF-ABC"]]);
});

test("plano gratuito não gera mensalidade", () => {
  const result = decidePendingPlanCharges({ ...base, plan: { ...plan, price: 0, registrationFee: 0 }, monthly: null, fee: null });
  assert.deepEqual(result.ops, []);
});

test("recusa troca quando a cobrança teve pagamento parcial ou foi parcelada", async () => {
  const { decidePendingPlanCharges } = await import("../lib/pending-plan.js");
  const base = { codeId: "ABC", studentName: "Ana", plan: { id: "p", name: "Mensal", price: 100, registrationFee: 0 }, firstDueDate: "2026-12-20", today: "2026-12-15", fee: null };
  assert.equal(decidePendingPlanCharges({ ...base, monthly: { status: "pending", receivedAmount: 50 } }).ok, false);
  assert.equal(decidePendingPlanCharges({ ...base, monthly: { status: "pending", installmentGroupId: "registration-ABC" } }).ok, false);
});
