import test from "node:test";
import assert from "node:assert/strict";
import { compareEntries, sortByName, sortText } from "../lib/ordering.ts";

test("nomes de A a Z, ignorando acento e maiúscula, sem alterar a lista original", () => {
  const list = [{ name: "Pedro" }, { name: "Érica" }, { name: "adriana" }, { name: "Eduardo" }, { name: " Bruno" }];
  assert.deepEqual(sortByName(list).map((item) => item.name.trim()), ["adriana", "Bruno", "Eduardo", "Érica", "Pedro"]);
  assert.equal(list[0].name, "Pedro");
});

test("números na ordem natural", () => {
  assert.deepEqual(sortText(["Boleto 10", "Boleto 2", "Água"]), ["Água", "Boleto 2", "Boleto 10"]);
});

test("lançamentos: nome, vencimento e situação", () => {
  const rows = [
    { name: "Luz", dueDate: "2027-02-10", statusRank: 2 },
    { name: "Água", dueDate: "2027-03-10", statusRank: 3 },
    { name: "Luz", dueDate: "2027-01-10", statusRank: 0 },
  ];
  const order = (kind) => [...rows].sort((a, b) => compareEntries(a, b, kind)).map((row) => `${row.name} ${row.dueDate.slice(5, 7)}`);
  assert.deepEqual(order("name"), ["Água 03", "Luz 01", "Luz 02"]);
  assert.deepEqual(order("due"), ["Luz 01", "Luz 02", "Água 03"]);
  assert.deepEqual(order("status"), ["Luz 01", "Luz 02", "Água 03"]);
});
