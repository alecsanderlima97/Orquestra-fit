import assert from "node:assert/strict";
import test from "node:test";
import { controlIdDeviceUserId, knownDeviceUserId } from "../lib/controlid-device-user.js";

test("aluno sem ID no equipamento não vira ID zero", () => {
  for (const empty of [null, undefined, "", 0, -1, 1.5, "abc", [], true]) assert.equal(controlIdDeviceUserId(empty), null);
  assert.equal(controlIdDeviceUserId(43), 43);
  assert.equal(controlIdDeviceUserId("43"), 43);
});

test("reaproveita o ID que o equipamento já devolveu para a matrícula", () => {
  assert.equal(knownDeviceUserId({ status: "succeeded", result: { deviceUserId: 43 }, payload: { deviceUserId: null } }), 43);
  assert.equal(knownDeviceUserId({ status: "succeeded", result: { deviceUserId: null }, payload: { deviceUserId: 43 } }), 43);
  assert.equal(knownDeviceUserId({ status: "succeeded", result: { deviceUserId: null }, payload: { deviceUserId: 0 } }), null);
  assert.equal(knownDeviceUserId({ status: "failed", result: { deviceUserId: 43 } }), null);
  assert.equal(knownDeviceUserId(undefined), null);
});
