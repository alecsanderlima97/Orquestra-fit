import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkoutPlan, describeCatalogGif, pickAlternative } from '../lib/workouts/assistant.ts';

test('GIF do catálogo vira nome, músculo e região em português', () => {
  const bench = describeCatalogGif({ name: 'Barbell-Bench-Press_Chest-FIX2__converted', equipment: 'EXERCÍCIOS COM BARRAS', muscle: 'PEITO' });
  assert.equal(bench.name, 'Supino com barra');
  assert.equal(bench.muscleGroup, 'Peito');
  assert.equal(bench.bodyRegion, 'Tronco anterior');

  const curl = describeCatalogGif({ name: 'Lever-Lying-Leg-Curl_Thighs_converted', equipment: 'EXERCÍCIOS NA MAQUINA - HACK - BANCO', muscle: 'PERNA' });
  assert.equal(curl.name, 'Mesa flexora na máquina');
  assert.equal(curl.muscleGroup, 'Posteriores');

  const pushdown = describeCatalogGif({ name: 'Cable-Triceps-Pushdown-on-Floor_Upper-Arms__converted', equipment: 'EXERCÍCIOS NO CABO  OU POLIA', muscle: 'TRICEPS' });
  assert.equal(pushdown.name, 'Tríceps na polia');

  const shoulder = describeCatalogGif({ name: 'Dumbbell-Seated-Reverse-Arnold-Press-(male)_Should_converted', equipment: 'EXERCÍCIOS COM HALTERES', muscle: 'PEITO' });
  assert.equal(shoulder.muscleGroup, 'Ombros');
});

const library = [
  { id: 'warm', name: 'Mobilidade de quadril', muscleGroup: 'Mobilidade', phase: 'Preparação' },
  { id: 'sq', name: 'Agachamento livre com barra', muscleGroup: 'Quadríceps', phase: 'Treino principal', gifUrl: 'x' },
  { id: 'ext', name: 'Cadeira extensora', muscleGroup: 'Quadríceps', phase: 'Treino principal', gifUrl: 'x' },
  { id: 'stiff', name: 'Stiff com barra', muscleGroup: 'Posteriores', phase: 'Treino principal', gifUrl: 'x' },
  { id: 'flex', name: 'Mesa flexora', muscleGroup: 'Posteriores', phase: 'Treino principal' },
  { id: 'hip', name: 'Elevação pélvica', muscleGroup: 'Glúteos', phase: 'Treino principal', gifUrl: 'x' },
  { id: 'calf', name: 'Panturrilha em pé', muscleGroup: 'Panturrilhas', phase: 'Treino principal' },
  { id: 'abs', name: 'Abdominal', muscleGroup: 'Abdômen', phase: 'Treino principal' },
  { id: 'bike', name: 'Bicicleta', muscleGroup: 'Cardio', phase: 'Cardio' },
  { id: 'swing', name: 'Swing', muscleGroup: 'Cardio', phase: 'Finalização', exerciseType: 'Cardio', gifUrl: 'x' },
  { id: 'cool', name: 'Alongamento geral', muscleGroup: 'Mobilidade', phase: 'Finalização', exerciseType: 'Alongamento' },
];

test('ficha segue a ordem preparação → principal → cardio → finalização, sem repetir', () => {
  const plan = buildWorkoutPlan(library, { goal: 'Emagrecimento', focus: 'Inferiores', size: 'Padrão', random: () => 0 });
  assert.equal(plan.exerciseIds[0], 'warm');
  assert.equal(plan.exerciseIds.at(-1), 'cool');
  assert.equal(plan.exerciseIds.at(-2), 'bike');
  assert.equal(new Set(plan.exerciseIds).size, plan.exerciseIds.length);
  // Multiarticular antes do isolado no mesmo grupo.
  assert.ok(plan.exerciseIds.indexOf('sq') < plan.exerciseIds.indexOf('ext'));
  assert.equal(plan.mainParameters.sq.reps, '15');
});

test('treino rápido não inclui finalização e hipertrofia usa parâmetros de força nos multiarticulares', () => {
  const plan = buildWorkoutPlan(library, { goal: 'Hipertrofia', focus: 'Pernas e glúteos', size: 'Rápido', random: () => 0 });
  assert.ok(!plan.exerciseIds.includes('cool'));
  assert.deepEqual(plan.mainParameters.sq, { sets: '4', reps: '10', load: '0', rest: '90' });
});

test('trocar exercício escolhe outro do mesmo grupo que ainda não está na ficha', () => {
  const alternative = pickAlternative(library, library[1], ['ext'], () => 0);
  assert.equal(alternative, undefined);
  const other = pickAlternative(library, library[3], [], () => 0);
  assert.equal(other.id, 'flex');
});

test('aquecimento segue a região do foco quando há opção', () => {
  const withRegions = [
    { id: 'chest-stretch', name: 'Alongamento de peitoral', muscleGroup: 'Peito', bodyRegion: 'Tronco anterior', phase: 'Preparação', exerciseType: 'Alongamento', gifUrl: 'x' },
    { id: 'hip-mob', name: 'Mobilidade de quadril', muscleGroup: 'Mobilidade', bodyRegion: 'Membros inferiores', phase: 'Preparação', exerciseType: 'Alongamento' },
    { id: 'sq', name: 'Agachamento', muscleGroup: 'Quadríceps', phase: 'Treino principal' },
  ];
  const plan = buildWorkoutPlan(withRegions, { goal: 'Hipertrofia', focus: 'Pernas e glúteos', size: 'Rápido', random: () => 0 });
  assert.equal(plan.exerciseIds[0], 'hip-mob');
});
