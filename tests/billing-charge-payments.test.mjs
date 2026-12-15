import test from "node:test";
import assert from "node:assert/strict";
import { planInstallments, planPartialPayment, suggestInstallments } from "../lib/billing/charge-payments.ts";

test("tela usa a mesma regra de parcial e parcelamento do servidor", () => {
  assert.deepEqual(planPartialPayment(300, 150), { ok: true, full: false, paid: 150, remaining: 150 });
  assert.equal(planInstallments(300, suggestInstallments(300, 3, "2026-12-15")).ok, true);
});
