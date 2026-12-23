import test from "node:test";
import assert from "node:assert/strict";
import { decideDueDateMove } from "../lib/due-date-change.js";

const row = (id, data) => ({ id, data: { chargeType: "monthly", planId: "mensal", status: "pending", amount: 100, ...data } });
const move = (charges) => decideDueDateMove({ previousDue: "2027-01-14", nextDue: "2027-01-20", charges });

test("mensalidade em aberto acompanha o vencimento novo", () => {
  assert.deepEqual(move([row("c1", { dueDate: "2027-01-14" })]), { chargeId: "c1", previousDueDate: "2027-01-14", data: { dueDate: "2027-01-20", billingCycleDate: "2027-01-20" } });
});

test("recibo pago, cancelada, parcela, matrícula e diferença de plano não mudam", () => {
  assert.equal(move([
    row("pago", { dueDate: "2027-01-14", status: "paid" }), row("cancelada", { dueDate: "2027-01-14", voidedAt: 1 }),
    row("parcela", { dueDate: "2027-01-14", installmentGroupId: "g" }), row("matricula", { dueDate: "2027-01-14", chargeType: "registration", planId: null }),
    row("diferenca", { dueDate: "2027-01-14", origin: "plan_change_difference" }),
  ]), null);
});

test("sem cobrança na data antiga, move a mais recente em aberto", () => {
  assert.equal(move([row("nov", { dueDate: "2026-11-14" }), row("dez", { dueDate: "2026-12-14" })]).chargeId, "dez");
});

test("cobrança que já está na data nova não é regravada", () => {
  assert.equal(move([row("c1", { dueDate: "2027-01-20" })]), null);
});
