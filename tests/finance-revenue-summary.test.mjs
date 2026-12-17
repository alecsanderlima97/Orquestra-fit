import test from "node:test";
import assert from "node:assert/strict";
import { calculateRevenueSummary, saleDateInSaoPaulo } from "../lib/finance/revenue-summary.ts";

test("data de venda UTC usa o dia civil de São Paulo", () => {
  assert.equal(saleDateInSaoPaulo("2026-12-17T02:30:00.000Z"), "2026-12-16");
  assert.equal(saleDateInSaoPaulo("2026-12-16"), "2026-12-16");
});

test("resume soma cobranças e vendas recebidas dentro do período", () => {
  const summary = calculateRevenueSummary(
    [
      { amount: 89.9, dueDate: "2026-12-05", status: "paid" },
      { amount: 100, dueDate: "2026-12-16", status: "pending" },
      { amount: 50, dueDate: "2026-12-10", status: "pending" },
      { amount: 40, dueDate: "2026-11-30", status: "paid" },
    ],
    [
      { amount: 12.5, date: "2026-12-04T12:00:00.000Z" },
      { amount: 8.25, date: "2026-11-30T12:00:00.000Z" },
    ],
    "2026-12-01",
    "2026-12-31",
    "2026-12-16",
  );

  assert.deepEqual(summary, {
    total: 252.4,
    chargesTotal: 239.9,
    chargesReceived: 89.9,
    salesReceived: 12.5,
    received: 102.4,
    overdue: 50,
    open: 100,
  });
});

test("vendas à vista entram como receita e cobranças em atraso não entram em aberto", () => {
  const summary = calculateRevenueSummary(
    [
      { amount: 19.99, dueDate: "2026-12-15", status: "pending" },
      { amount: 25.01, dueDate: "2026-12-16", status: "paid" },
    ],
    [{ amount: 10.1, date: "2026-12-16" }],
    "2026-12-01",
    "2026-12-31",
    "2026-12-16",
  );

  assert.equal(summary.total, 55.1);
  assert.equal(summary.received, 35.11);
  assert.equal(summary.overdue, 19.99);
  assert.equal(summary.open, 0);
});

test("lançamento excluído não entra na receita, no vencido nem no total; restauração volta a contar", () => {
  const charges = [
    { amount: 85, dueDate: "2026-12-10", status: "pending", voidedAt: "2026-12-16T12:00:00Z" },
    { amount: 40, dueDate: "2026-12-12", status: "paid", voidedAt: "2026-12-16T12:00:00Z" },
    { amount: 20, dueDate: "2026-12-15", status: "paid" },
  ];
  const summary = calculateRevenueSummary(charges, [], "2026-12-01", "2026-12-31", "2026-12-16");
  assert.equal(summary.total, 20);
  assert.equal(summary.received, 20);
  assert.equal(summary.overdue, 0);
  assert.equal(summary.open, 0);
  const restored = calculateRevenueSummary([{ ...charges[0], voidedAt: null }, ...charges.slice(1)], [], "2026-12-01", "2026-12-31", "2026-12-16");
  assert.equal(restored.total, 105);
  assert.equal(restored.overdue, 85);
});
