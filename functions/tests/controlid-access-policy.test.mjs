import test from "node:test";
import assert from "node:assert/strict";
import {
  controlIdAccessDate,
  controlIdTurnstileDirection,
  evaluateControlIdAccess,
  normalizeAllowedWeekdays,
} from "../lib/controlid-access-policy.js";

test("normaliza dias permitidos sem duplicidade e fora do intervalo", () => {
  assert.deepEqual(normalizeAllowedWeekdays([5, 1, 1, 9, -1, "3"]), [1, 5]);
});

test("calcula a data no fuso da academia e inicia a semana na segunda", () => {
  const date = controlIdAccessDate(new Date("2026-12-14T12:00:00.000Z"));
  assert.deepEqual(date, { dateKey: "2026-12-14", weekKey: "2026-12-14", weekday: 1 });
});

test("classifica o giro anti-horário como entrada e horário como saída", () => {
  assert.equal(controlIdTurnstileDirection("TURN LEFT", 7), "entry");
  assert.equal(controlIdTurnstileDirection("TURN RIGHT", 8), "exit");
  assert.equal(controlIdTurnstileDirection("GIVE UP", 13), "unknown");
});

test("permite a primeira entrada do dia dentro dos dias do plano", () => {
  const date = controlIdAccessDate(new Date("2026-12-14T12:00:00.000Z"));
  const decision = evaluateControlIdAccess(
    { active: true, accessBlocked: false, dailyEntryLimit: 1, weeklyVisitLimit: 3, allowedWeekdays: [1, 3, 5] },
    { dailyCount: 0, weeklyCount: 0 },
    date,
  );
  assert.equal(decision.allowed, true);
  assert.equal(decision.reason, "allowed");
});

test("permite saída e retorno no dia já contado, mas respeita o limite semanal em novo dia", () => {
  const date = controlIdAccessDate(new Date("2026-12-14T12:00:00.000Z"));
  const daily = evaluateControlIdAccess({ active: true, weeklyVisitLimit: 7 }, { dailyCount: 1, weeklyCount: 1 }, date);
  assert.equal(daily.allowed, true);
  assert.equal(daily.reason, "allowed");
  const weekly = evaluateControlIdAccess({ active: true, weeklyVisitLimit: 3 }, { dailyCount: 0, weeklyCount: 3 }, date);
  assert.equal(weekly.reason, "weekly_limit_reached");
  const weeklyAfterTodayEntry = evaluateControlIdAccess({ active: true, weeklyVisitLimit: 3 }, { dailyCount: 1, weeklyCount: 3 }, date);
  assert.equal(weeklyAfterTodayEntry.allowed, true);
});

test("plano sem limite semanal permite mais de uma entrada no mesmo dia", () => {
  const date = controlIdAccessDate(new Date("2026-12-14T12:00:00.000Z"));
  const decision = evaluateControlIdAccess({ active: true, dailyEntryLimit: 1 }, { dailyCount: 8, weeklyCount: 8 }, date);
  assert.equal(decision.allowed, true);
  assert.equal(decision.dailyEntryLimit, 0);
});

test("plano sem limite semanal não herda restrição de dias", () => {
  const date = controlIdAccessDate(new Date("2026-12-14T12:00:00.000Z"));
  const decision = evaluateControlIdAccess({ active: true, weeklyVisitLimit: null, allowedWeekdays: [3] }, { dailyCount: 8, weeklyCount: 8 }, date);
  assert.equal(decision.allowed, true);
  assert.deepEqual(decision.allowedWeekdays, []);
});

test("exceção administrativa permite repetição sem alterar o plano", () => {
  const date = controlIdAccessDate(new Date("2026-12-14T12:00:00.000Z"));
  const decision = evaluateControlIdAccess(
    { active: true, accessBlocked: false, controlIdAccessUnlimited: true, weeklyVisitLimit: 3, dailyEntryLimit: 1, allowedWeekdays: [1] },
    { dailyCount: 9, weeklyCount: 9 },
    date,
  );
  assert.equal(decision.allowed, true);
  assert.equal(decision.dailyEntryLimit, 0);
  assert.equal(decision.weeklyVisitLimit, null);
});

test("bloqueia aluno sem vínculo, inativo e dia não permitido", () => {
  const date = controlIdAccessDate(new Date("2026-12-15T12:00:00.000Z"));
  assert.equal(evaluateControlIdAccess(null, { dailyCount: 0, weeklyCount: 0 }, date).reason, "student_not_linked");
  assert.equal(evaluateControlIdAccess({ active: false }, { dailyCount: 0, weeklyCount: 0 }, date).reason, "student_inactive");
  assert.equal(evaluateControlIdAccess({ weeklyVisitLimit: 3, allowedWeekdays: [1] }, { dailyCount: 0, weeklyCount: 0 }, date).reason, "weekday_not_allowed");
});
