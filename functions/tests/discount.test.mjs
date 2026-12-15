import test from "node:test";
import assert from "node:assert/strict";
import { applyDiscount, normalizeDiscount } from "../lib/discount.js";

test("sem desconto mantém o preço", () => {
  assert.equal(applyDiscount(150, null, 0), 150);
  assert.equal(applyDiscount(150, "outro", 10), 150);
  assert.equal(applyDiscount(150, "amount", -5), 150);
});

test("desconto em reais", () => {
  assert.equal(applyDiscount(150, "amount", 30), 120);
  assert.equal(applyDiscount(150, "amount", "20.5"), 129.5);
});

test("desconto em porcentagem", () => {
  assert.equal(applyDiscount(150, "percent", 10), 135);
  assert.equal(applyDiscount(99.9, "percent", 15), 84.92);
});

test("nunca fica abaixo de zero", () => {
  assert.equal(applyDiscount(100, "amount", 500), 0);
  assert.equal(applyDiscount(100, "percent", 250), 0);
  assert.deepEqual(normalizeDiscount("percent", 250), { type: "percent", value: 100 });
});
