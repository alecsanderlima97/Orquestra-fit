import test from "node:test";
import assert from "node:assert/strict";
import { nameForCode, nextFreeCode, openCode } from "../lib/workouts/codes.ts";

const options = ["A", "B", "C"];

test("modelo com a letra A não ocupa o Treino A que o aluno já tem", () => {
  assert.equal(openCode({ chosen: "A", model: "A", used: ["A"], options }), "B");
  assert.equal(openCode({ chosen: "B", model: "A", used: ["A"], options }), "B");
  assert.equal(openCode({ chosen: "B", model: "A", used: [], options }), "B");
});

test("sem treino no caminho vale a letra do modelo, e depois a próxima livre", () => {
  assert.equal(openCode({ chosen: "A", model: "C", used: [], options }), "C");
  assert.equal(openCode({ chosen: "A", used: [], options }), "A");
  assert.equal(openCode({ chosen: "A", used: ["A", "B"], options }), "C");
  assert.equal(nextFreeCode(["A", "B", "C"], options), "A");
});

test("só o nome padrão acompanha a letra", () => {
  assert.equal(nameForCode("Treino A", "B"), "Treino B");
  assert.equal(nameForCode("Costas & Bíceps", "B"), "Costas & Bíceps");
});
