import test from "node:test";
import assert from "node:assert/strict";
import { errorReference, withErrorReference } from "./presentation.ts";

test("mantém o código do provedor quando disponível", () => {
  assert.equal(errorReference({ code: "auth/permission-denied" }), "auth/permission-denied");
  assert.equal(errorReference("Falha: functions/failed-precondition"), "functions/failed-precondition");
});

test("gera referência legível para falhas sem código técnico", () => {
  const code = errorReference(new Error("Falha sem código"));
  assert.match(code, /^ORQ-[A-Z0-9]{6}$/);
  assert.match(withErrorReference("Não foi possível salvar", "permission-denied"), /Código do erro: ORQ-[A-Z0-9]{6}\./);
});

test("troca mensagens técnicas por uma orientação amigável", () => {
  assert.match(withErrorReference("FirebaseError: Permission denied", { code: "permission-denied" }), /^Não foi possível concluir esta ação agora\. Código do erro:/);
});
