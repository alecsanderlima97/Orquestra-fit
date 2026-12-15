import test from "node:test";
import assert from "node:assert/strict";
import { planPartialPayment, planInstallments, suggestInstallments, isPaymentMethod } from "../lib/charge-payments.js";

test("recebimento parcial deixa saldo", () => {
  assert.deepEqual(planPartialPayment(300, 150), { ok: true, full: false, paid: 150, remaining: 150 });
  assert.deepEqual(planPartialPayment(99.9, 33.3), { ok: true, full: false, paid: 33.3, remaining: 66.6 });
});

test("recebimento do valor todo quita", () => {
  assert.deepEqual(planPartialPayment(300, 300), { ok: true, full: true, paid: 300, remaining: 0 });
});

test("recusa valor zero ou acima do saldo", () => {
  assert.equal(planPartialPayment(300, 0).ok, false);
  assert.equal(planPartialPayment(300, 300.01).ok, false);
  assert.equal(planPartialPayment(0, 10).ok, false);
});

test("parcelamento precisa fechar com o saldo", () => {
  const ok = planInstallments(300, [{ amount: 100, dueDate: "2026-12-15" }, { amount: 200, dueDate: "2027-01-14" }]);
  assert.equal(ok.ok, true);
  assert.equal(planInstallments(300, [{ amount: 100, dueDate: "2026-12-15" }, { amount: 100, dueDate: "2027-01-14" }]).ok, false);
});

test("parcelamento recusa datas ruins e quantidade fora de 2 a 12", () => {
  assert.equal(planInstallments(300, [{ amount: 300, dueDate: "2026-12-15" }]).ok, false);
  assert.equal(planInstallments(300, [{ amount: 150, dueDate: "15/12/2026" }, { amount: 150, dueDate: "2027-01-14" }]).ok, false);
  assert.equal(planInstallments(300, [{ amount: -10, dueDate: "2026-12-15" }, { amount: 310, dueDate: "2027-01-14" }]).ok, false);
});

test("sugestão divide igual e soma certo", () => {
  const parts = suggestInstallments(100, 3, "2026-12-15");
  assert.deepEqual(parts.map((part) => part.amount), [33.34, 33.33, 33.33]);
  assert.deepEqual(parts.map((part) => part.dueDate), ["2026-12-15", "2027-01-14", "2027-02-13"]);
  assert.equal(planInstallments(100, parts).ok, true);
});

test("formas de pagamento aceitas", () => {
  assert.equal(isPaymentMethod("pix"), true);
  assert.equal(isPaymentMethod("cheque"), false);
});
