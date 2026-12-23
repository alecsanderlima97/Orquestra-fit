import test from "node:test";
import assert from "node:assert/strict";
import { normalizeToleranceDays, subscriptionSituation } from "../lib/billing/subscription-status.ts";

test("assinatura em dia até o vencimento", () => {
  assert.deepEqual(subscriptionSituation("2027-01-01", 5, "2026-12-23"), { kind: "current", daysToDue: 9 });
  assert.deepEqual(subscriptionSituation("2027-01-01", 5, "2027-01-01"), { kind: "current", daysToDue: 0 });
});

test("dentro da tolerância de 5 dias", () => {
  assert.deepEqual(subscriptionSituation("2027-01-01", 5, "2027-01-02"), { kind: "grace", daysLate: 1, graceEndsOn: "2027-01-06" });
  assert.deepEqual(subscriptionSituation("2027-01-01", 5, "2027-01-06"), { kind: "grace", daysLate: 5, graceEndsOn: "2027-01-06" });
});

test("prazo encerrado a partir do 6º dia", () => {
  assert.deepEqual(subscriptionSituation("2027-01-01", 5, "2027-01-07"), { kind: "overdue", daysLate: 6, graceEndedOn: "2027-01-06" });
});

test("sem vencimento ou data inválida não gera aviso", () => {
  assert.deepEqual(subscriptionSituation(null, 5, "2027-01-07"), { kind: "none" });
  assert.deepEqual(subscriptionSituation("01/01/2027", 5, "2027-01-07"), { kind: "none" });
});

test("tolerância inválida volta ao padrão de 5 dias", () => {
  assert.equal(normalizeToleranceDays(undefined), 5);
  assert.equal(normalizeToleranceDays("abc"), 5);
  assert.equal(normalizeToleranceDays(-1), 5);
  assert.equal(normalizeToleranceDays(3), 3);
});
