import test from "node:test";
import assert from "node:assert/strict";
import { comboAt, comboStep, toggleCombo, trainingMethod } from "../lib/workouts/methods.ts";

const maker = () => { let n = 0; return () => `n${++n}`; };
const rows = (...ids) => ids.map((comboId) => ({ comboId, sets: 2 }));

test("junta dois, depois três, e separa", () => {
  const id = maker();
  let ids = toggleCombo(rows(undefined, undefined, undefined), 0, id);
  assert.equal(comboAt(rows(...ids), 0).name, "Bi-set");
  assert.equal(comboAt(rows(...ids), 2), null);
  ids = toggleCombo(rows(...ids), 1, id);
  assert.equal(comboAt(rows(...ids), 1).name, "Tri-set");
  ids = toggleCombo(rows(...ids), 0, id);
  assert.equal(comboAt(rows(...ids), 0), null);
  assert.equal(comboAt(rows(...ids), 1).name, "Bi-set");
});

test("respeita o limite de quatro e o último exercício", () => {
  assert.equal(toggleCombo(rows("a", "a", "a", "a", undefined), 3, maker()), null);
  assert.equal(toggleCombo(rows(undefined, undefined), 1, maker()), null);
});

test("quem ficou sozinho deixa de ser combinado", () => {
  assert.equal(comboAt(rows("a", undefined, "a"), 0), null);
});

test("no combinado, só descansa quando a volta fecha", () => {
  const list = rows("a", "a", undefined);
  assert.deepEqual(comboStep(list, ["0-0"], 0, 0), { rest: false, next: 1, restFrom: 1 });
  assert.deepEqual(comboStep(list, ["0-0", "1-0"], 1, 0), { rest: true, next: 0, restFrom: 1 });
  assert.deepEqual(comboStep(list, ["0-0", "1-0", "0-1", "1-1"], 1, 1), { rest: true, next: null, restFrom: 1 });
  assert.equal(comboStep(list, ["2-0"], 2, 0), null);
});

test("séries diferentes no combinado não travam o treino", () => {
  const list = [{ comboId: "a", sets: 3 }, { comboId: "a", sets: 1 }];
  assert.deepEqual(comboStep(list, ["0-0", "1-0", "0-1"], 0, 1), { rest: true, next: 0, restFrom: 1 });
});

test("ficha antiga ou método desconhecido não quebra", () => {
  assert.equal(trainingMethod(undefined), undefined);
  assert.equal(trainingMethod("x"), undefined);
});
