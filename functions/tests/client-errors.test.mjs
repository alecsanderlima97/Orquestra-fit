import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeClientError, loginCounterField } from "../lib/client-errors.js";

test("aceita erro inesperado com campos técnicos", () => {
  assert.deepEqual(sanitizeClientError({ kind: "unhandled", code: "ORQ-AB12CD", screen: "/treinos?id=123#x", device: "Android Chrome", appVersion: "8b8b32c" }),
    { kind: "unhandled", code: "ORQ-AB12CD", screen: "/treinos", device: "Android Chrome", appVersion: "8b8b32c" });
});

test("recusa código livre, tipo desconhecido ou dado pessoal", () => {
  assert.equal(sanitizeClientError({ kind: "unhandled", code: "Erro do joao@x.com" }), null);
  assert.equal(sanitizeClientError({ kind: "outro", code: "ORQ-AB12CD" }), null);
  assert.equal(sanitizeClientError(null), null);
});

test("login só aceita códigos auth/ e functions/", () => {
  assert.equal(sanitizeClientError({ kind: "login", code: "ORQ-AB12CD" }), null);
  assert.equal(sanitizeClientError({ kind: "login", code: "auth/invalid-credential" })?.code, "auth/invalid-credential");
});

test("tela e aparelho fora do formato viram valores neutros", () => {
  const result = sanitizeClientError({ kind: "screen", code: "firestore/permission-denied", screen: "javascript:alert(1)", device: "<script>" });
  assert.equal(result?.screen, "/");
  assert.equal(result?.device, "desconhecido");
});

test("campo de contador de login sem barra", () => {
  assert.equal(loginCounterField("auth/invalid-credential"), "auth_invalid-credential");
});
