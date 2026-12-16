import test from "node:test";
import assert from "node:assert/strict";
import { chargeBelongsToStudent, isRegistrationCharge } from "../lib/billing/student-charges.ts";

const student = { id: "student-record", userId: "auth-user", activationCodeId: "invite-code" };

test("lançamento pré-ativação aparece no cadastro pelo código de acesso", () => {
  assert.equal(chargeBelongsToStudent({ studentId: "invite-code", accessCodeId: "invite-code" }, student), true);
  assert.equal(chargeBelongsToStudent({ accessCodeId: "invite-code" }, student), true);
  assert.equal(chargeBelongsToStudent({ studentId: "auth-user" }, student), true);
  assert.equal(chargeBelongsToStudent({ studentId: "another-student" }, student), false);
});

test("identifica taxa de inscrição antiga sem chargeType", () => {
  assert.equal(isRegistrationCharge({ id: "registration-fee-invite-code", planName: "Taxa de matrícula" }), true);
  assert.equal(isRegistrationCharge({ id: "monthly-invite-code", planName: "Plano Individual" }), false);
});
