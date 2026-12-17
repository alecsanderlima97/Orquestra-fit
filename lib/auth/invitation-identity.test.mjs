import test from "node:test";
import assert from "node:assert/strict";
import { invitationIdentityMatches } from "./invitation-identity.ts";

test("convite de usuário aceita apenas o nome de usuário reservado", () => {
  const invite = { loginMethod: "username", invitedUsername: "joao.silva" };
  assert.equal(invitationIdentityMatches(invite, { email: "joao.silva@accounts.orquestra-fit.local", displayName: "joao.silva" }), true);
  assert.equal(invitationIdentityMatches(invite, { email: "outra@accounts.orquestra-fit.local", displayName: "outra" }), false);
});

test("convite de e-mail exige o endereço cadastrado", () => {
  const invite = { loginMethod: "email_password", invitedEmail: "aluno@hotmail.com" };
  assert.equal(invitationIdentityMatches(invite, { email: "ALUNO@hotmail.com", signInProvider: "password" }), true);
  assert.equal(invitationIdentityMatches(invite, { email: "ALUNO@hotmail.com", providers: ["password"], signInProvider: "google.com" }), false);
  assert.equal(invitationIdentityMatches(invite, { email: "outra@hotmail.com", providers: ["password"] }), false);
});

test("convite do Google exige o e-mail cadastrado e provedor Google", () => {
  const invite = { loginMethod: "google", invitedEmail: "aluno@gmail.com" };
  assert.equal(invitationIdentityMatches(invite, { email: "aluno@gmail.com", signInProvider: "google.com" }), true);
  assert.equal(invitationIdentityMatches(invite, { email: "aluno@gmail.com", providers: ["google.com"], signInProvider: "password" }), false);
});

test("convites antigos sem tipo conservam compatibilidade por e-mail", () => {
  assert.equal(invitationIdentityMatches({ invitedEmail: "a@example.test" }, { email: "a@example.test" }), true);
  assert.equal(invitationIdentityMatches({}, { email: "a@example.test" }), true);
});
