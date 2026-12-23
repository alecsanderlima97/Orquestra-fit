import test from "node:test";
import assert from "node:assert/strict";
import { PROGRESS_MAX_AGE_MS, parseWorkoutProgress, progressForWorkout } from "../lib/workouts/session-progress.ts";

const now = 1_800_000_000_000;
const saved = { workoutId: "w", exerciseKey: "a|b", completedSets: ["0-0"], setValues: { "0-0": { load: "20", reps: "12" } }, seconds: 90, openIndex: 1, rest: { exerciseIndex: 0, total: 60, endsAt: now + 30_000 }, open: true, savedAt: now - 60_000 };
const read = (patch = {}, at = now) => parseWorkoutProgress(JSON.stringify({ ...saved, ...patch }), at);

test("volta de uma ligação com séries, carga, repetições e pausa", () => {
  assert.deepEqual(read(), saved);
});

test("a pausa que já terminou não volta", () => {
  assert.equal(read({}, now + 40_000).rest, null);
});

test("treino de outro dia ou dado inválido é ignorado", () => {
  assert.equal(read({ savedAt: now - PROGRESS_MAX_AGE_MS - 1 }), null);
  assert.equal(parseWorkoutProgress("{", now), null);
  assert.equal(parseWorkoutProgress(null, now), null);
});

test("não aplica marcações se o treino ou os exercícios mudaram", () => {
  assert.equal(progressForWorkout(read(), "w", "a|b").completedSets.length, 1);
  assert.equal(progressForWorkout(read(), "outro", "a|b"), null);
  assert.equal(progressForWorkout(read(), "w", "b|a"), null);
});
