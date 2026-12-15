import test from "node:test";
import assert from "node:assert/strict";
import { normalizeUsername, legacyUsername, phoneUsername } from "../lib/auth/username.ts";

test("celular com máscara vira só dígitos", () => {
  assert.equal(normalizeUsername("(11) 98765-4321"), "11987654321");
  assert.equal(normalizeUsername("+55 11 98765-4321"), "5511987654321");
  assert.equal(normalizeUsername(" 11987654321 "), "11987654321");
});

test("usuário comum continua igual", () => {
  assert.equal(normalizeUsername("Maria Silva"), "maria.silva");
  assert.equal(normalizeUsername("joao_2024"), "joao_2024");
  assert.equal(phoneUsername("joao-123"), null);
  assert.equal(phoneUsername("123-45"), null);
});

test("forma antiga preservada para tentativa de compatibilidade", () => {
  assert.equal(legacyUsername("11 98765-4321"), "11.98765-4321");
});
