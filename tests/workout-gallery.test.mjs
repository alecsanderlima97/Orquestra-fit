import test from "node:test";
import assert from "node:assert/strict";
import { galleryEntry, galleryForTeacher, sendActionFor, upsertGalleryEntry } from "../lib/workouts/gallery.ts";

const source = {
  studentId: "student", studentName: "Aluno", category: " Peito ", name: "Supino",
  level: "Fundação", scheduleDay: "Terça-feira", exerciseIds: ["bench"],
  exerciseDetails: [{ exerciseId: "bench", sets: "4", muscleGroup: "Peito", gifUrl: "/bench.gif" }],
};

test("galeria salva a ficha sem dados do aluno e mantém uma cópia independente", () => {
  const saved = galleryEntry(source, "teacher", "gallery");
  assert.equal("studentId" in saved, false);
  assert.equal("studentName" in saved, false);
  assert.equal(saved.category, "Peito");
  assert.equal(saved.scheduleDay, source.scheduleDay);
  const copy = galleryEntry(saved, "teacher", "copy");
  copy.exerciseIds[0] = "fly";
  copy.exerciseDetails[0].sets = "5";
  assert.deepEqual(saved.exerciseIds, ["bench"]);
  assert.deepEqual(saved.exerciseDetails, source.exerciseDetails);
});

test("a lista do professor exclui fichas de outros autores e modelos sem categoria", () => {
  const mine = galleryEntry(source, "teacher", "one");
  const other = galleryEntry(source, "other", "two");
  assert.deepEqual(galleryForTeacher([other, mine, { ...mine, category: "" }], "teacher"), [mine]);
});

test("editar um modelo da galeria atualiza o mesmo registro sem duplicar", () => {
  const saved = galleryEntry(source, "teacher", "same-id");
  const edited = galleryEntry({ ...source, name: "Supino inclinado", exerciseIds: ["incline"] }, "teacher", "same-id");
  const next = upsertGalleryEntry([saved], edited);
  assert.equal(next.length, 1);
  assert.equal(next[0].name, "Supino inclinado");
  assert.deepEqual(next[0].exerciseIds, ["incline"]);
});

test("enviar treino da galeria ou já publicado não grava outro modelo", () => {
  const scratch = { fromGallery: false, editingGalleryId: null, editingWorkoutId: null };
  assert.equal(sendActionFor({ ...scratch, fromGallery: true }), "send");
  assert.equal(sendActionFor({ ...scratch, editingWorkoutId: "workout" }), "send");
  assert.equal(sendActionFor(scratch), "both");
  assert.equal(sendActionFor({ ...scratch, fromGallery: true, editingGalleryId: "model" }), "both");
});
