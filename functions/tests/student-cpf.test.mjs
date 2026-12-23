import test from "node:test";
import assert from "node:assert/strict";
import { cpfClaimIsHeld, duplicateStudentCpf, normalizeStudentCpf } from "../lib/student-cpf.js";

test("normaliza CPF com ou sem máscara e recusa CPF incompleto", () => {
  assert.equal(normalizeStudentCpf("123.456.789-09"), "12345678909");
  assert.equal(normalizeStudentCpf("12345678909"), "12345678909");
  assert.equal(normalizeStudentCpf(null), null);
  assert.throws(() => normalizeStudentCpf("123.456"), /11 dígitos/);
});

test("encontra CPF repetido entre aluno ativo, pré-cadastro e convite antigo", () => {
  const cpf = "12345678909";
  assert.equal(duplicateStudentCpf(cpf, "novo", [{ id: "u1", cpf: "123.456.789-09" }], [], []), true);
  assert.equal(duplicateStudentCpf(cpf, "novo", [], [{ id: "antigo", cpf }], []), true);
  assert.equal(duplicateStudentCpf(cpf, "novo", [], [], [{ id: "convite", cpf, role: "student", active: true }]), true);
  assert.equal(duplicateStudentCpf(cpf, "convite", [{ id: "u1", activationCodeId: "convite", cpf }], [{ id: "convite", cpf }], [{ id: "convite", cpf, role: "student", active: true }]), false);
  assert.equal(duplicateStudentCpf(cpf, "novo", [], [], [{ id: "antigo", cpf, role: "student", active: false }]), false);
});

test("convite cancelado libera o CPF para novo cadastro", () => {
  assert.equal(cpfClaimIsHeld(undefined, false), false);
  assert.equal(cpfClaimIsHeld({ active: false }, false), false);
});

test("convite ativo ou pré-cadastro mantém o CPF ocupado", () => {
  assert.equal(cpfClaimIsHeld({ active: true }, false), true);
  assert.equal(cpfClaimIsHeld(undefined, true), true);
});
