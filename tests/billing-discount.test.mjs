import test from "node:test";
import assert from "node:assert/strict";
import { applyDiscount } from "../lib/billing/discount.ts";

test("desconto do cadastro segue a mesma regra do servidor", () => {
  assert.equal(applyDiscount(150, "amount", 30), 120);
  assert.equal(applyDiscount(150, "percent", 10), 135);
  assert.equal(applyDiscount(100, "amount", 500), 0);
  assert.equal(applyDiscount(150, null, 0), 150);
});
