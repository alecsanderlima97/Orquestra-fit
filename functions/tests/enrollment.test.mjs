import test from "node:test";
import assert from "node:assert/strict";
import { enrollmentWrites } from "../lib/enrollment.js";

const input = {
  id: "registration-test", preserve: false, uid: "admin", now: 2,
  proposed: { amount: 100, planName: "Plano", status: "pending", dueDate: "2026-10-20" },
};

test("plano lançado depois do cadastro gera uma mensalidade no mesmo identificador", () => {
  const [first] = enrollmentWrites(input);
  const [again] = enrollmentWrites({ ...input, original: first.data, proposed: { ...input.proposed, amount: 90 } });
  assert.equal(first.id, again.id);
  assert.equal(again.data.amount, 90);
  assert.equal(again.data.status, "pending");
  assert.equal(again.data.paymentMethod, undefined);
});

test("baixa manual e correção do meio preservam valor, data e responsável da baixa", () => {
  const [paid] = enrollmentWrites({ ...input, payment: "pix" });
  assert.equal(paid.data.status, "paid");
  const [corrected] = enrollmentWrites({ ...input, original: paid.data, payment: "cartao_debito", uid: "other", now: 3 });
  assert.deepEqual(corrected.data, { ...paid.data, paymentMethod: "cartao_debito" });
  assert.deepEqual(enrollmentWrites({ ...input, original: corrected.data }), []);
  assert.throws(() => enrollmentWrites({ ...input, payment: "desconhecido" }));
});

test("guarda formas combinadas quando os valores quitam a cobrança", () => {
  const [paid] = enrollmentWrites({ ...input, payment: "pix", paymentParts: [
    { method: "pix", amount: 60 }, { method: "dinheiro", amount: 40 },
  ] });
  assert.equal(paid.data.status, "paid");
  assert.deepEqual(paid.data.paymentBreakdown, [
    { method: "pix", amount: 60 }, { method: "dinheiro", amount: 40 },
  ]);
  assert.throws(() => enrollmentWrites({ ...input, payment: "pix", paymentParts: [
    { method: "pix", amount: 60 }, { method: "dinheiro", amount: 30 },
  ] }), /soma dos pagamentos/);
});

test("parcelas fecham em centavos e preservam o ciclo, sem repetir um parcelamento", () => {
  const rows = enrollmentWrites({ ...input, count: 3 });
  assert.deepEqual(rows.map((row) => row.data.amount), [33.34, 33.33, 33.33]);
  assert.equal(new Set(rows.map((row) => row.id)).size, 3);
  assert.ok(rows.every((row) => row.data.billingCycleDate === input.proposed.dueDate && row.data.status === "pending"));
  assert.throws(() => enrollmentWrites({ ...input, original: rows[0].data, count: 3 }));
  assert.throws(() => enrollmentWrites({ ...input, count: 2, payment: "pix" }));
  assert.throws(() => enrollmentWrites({ ...input, count: 13 }));
});

test("dispensa de matrícula só remove lançamento sem recebimento ou parcelas", () => {
  const fee = { ...input, id: "registration-fee-test", proposed: { ...input.proposed, amount: 0 } };
  assert.deepEqual(enrollmentWrites(fee), []);
  assert.deepEqual(enrollmentWrites({ ...fee, original: input.proposed }), [{ kind: "delete", id: fee.id }]);
  for (const status of [{status:"paid"}, {receivedAmount:10}, {installmentGroupId:"group"}]) {
    assert.deepEqual(enrollmentWrites({ ...fee, original: { ...input.proposed, ...status } }), []);
  }
});
