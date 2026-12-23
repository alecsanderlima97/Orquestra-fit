import test from "node:test";
import assert from "node:assert/strict";
import { cpfChangeNotice, cpfCheckDigitsMatch, cpfUsedToSignIn } from "../lib/auth/cpf.ts";

// Números fictícios, só com dígitos verificadores válidos.
const OLD = "52998224725";
const NEW = "11144477735";

test("dígitos verificadores do CPF", () => {
  assert.equal(cpfCheckDigitsMatch("529.982.247-25"), true);
  assert.equal(cpfCheckDigitsMatch("52998224724"), false);
  assert.equal(cpfCheckDigitsMatch("11111111111"), false);
});

test("sem mudança não há aviso, mesmo com máscara", () => {
  assert.equal(cpfChangeNotice({ previous: OLD, next: "529.982.247-25" }), null);
  assert.equal(cpfChangeNotice({ previous: null, next: "" }), null);
});

test("troca mostra o antigo e o novo", () => {
  const text = cpfChangeNotice({ previous: OLD, next: NEW });
  assert.match(text, /529\.982\.247-25 para 111\.444\.777-35/);
  assert.doesNotMatch(text, /entrando/);
});

test("aluno que entra por CPF: avisa que o login não muda", () => {
  const signInCpf = cpfUsedToSignIn({ cpfLogin: true, loginIdentifier: OLD });
  assert.match(cpfChangeNotice({ previous: OLD, next: NEW, signInCpf }), /continua entrando com o CPF antigo \(529\.982\.247-25\)/);
  assert.equal(cpfUsedToSignIn({ cpfLogin: true, loginIdentifier: "ana.silva" }), null);
  assert.equal(cpfUsedToSignIn({ loginIdentifier: OLD }), null);
});

test("incompleto, inválido, removido e primeiro acesso", () => {
  assert.match(cpfChangeNotice({ previous: OLD, next: "111.444" }), /incompleto/);
  assert.match(cpfChangeNotice({ previous: OLD, next: "11144477730" }), /não é um CPF válido/);
  assert.match(cpfChangeNotice({ previous: OLD, next: "" }), /removido/);
  assert.match(cpfChangeNotice({ previous: OLD, next: NEW, pendingActivation: true }), /primeiro acesso/);
});
