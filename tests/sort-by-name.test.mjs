import test from "node:test";
import assert from "node:assert/strict";
import { sortByName } from "../lib/search.ts";

test("lista de alunos em ordem alfabética, sem alterar a original", () => {
  const list = [{ name: "Pedro" }, { name: "Érica" }, { name: "adriana" }, { name: "Eduardo" }, { name: " Bruno" }];
  assert.deepEqual(sortByName(list).map((item) => item.name.trim()), ["adriana", "Bruno", "Eduardo", "Érica", "Pedro"]);
  assert.equal(list[0].name, "Pedro");
});
