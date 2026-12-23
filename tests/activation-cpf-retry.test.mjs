import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("CPF incompleto na ativação avisa sem travar os botões", () => {
  const source = readFileSync(new URL("../components/auth/academy-gate.tsx", import.meta.url), "utf8");
  const activation = source.slice(source.indexOf("function ActivateAccess("), source.indexOf("function CreateAcademy("));
  const locked = activation.indexOf("setSubmitting(true)");
  const attempt = activation.indexOf("try {", locked);
  assert.ok(locked > 0 && attempt > locked);
  assert.ok(activation.indexOf("Informe os 11 dígitos do CPF") < locked, "a conferência do CPF vem antes de travar");
  // Só o finally destrava: sair entre a trava e o try deixaria a tela presa.
  assert.doesNotMatch(activation.slice(locked, attempt), /\breturn\b/);
});

test("a ativação não se envia sozinha enquanto o CPF é digitado", () => {
  const source = readFileSync(new URL("../components/auth/academy-gate.tsx", import.meta.url), "utf8");
  const activation = source.slice(source.indexOf("function ActivateAccess("), source.indexOf("function CreateAcademy("));
  // Depender de code/cpf reenviaria a cada dígito; a retomada vale só na abertura da tela.
  assert.match(activation, /\n {2}\}, \[\]\);/);
  assert.doesNotMatch(activation, /\}, \[[^\]]*\b(code|cpf)\b[^\]]*\]\);/);
});
