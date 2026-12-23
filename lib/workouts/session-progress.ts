/**
 * Treino em andamento, guardado no aparelho (localStorage). Precisa resistir a
 * ligação, mensagem ou bloqueio de tela: o celular pode encerrar o app em
 * segundo plano, e o sessionStorage se perde junto.
 */
export type WorkoutProgress = {
  workoutId: string;
  exerciseKey: string;
  completedSets: string[];
  setValues: Record<string, { load: string; reps: string }>;
  seconds: number;
  openIndex: number | null;
  rest: { exerciseIndex: number; total: number; endsAt: number } | null;
  /** Falso quando a pessoa saiu da tela pelo botão voltar. */
  open: boolean;
  savedAt: number;
};

/** Depois disso é outro dia de treino: não reaproveita as marcações. */
export const PROGRESS_MAX_AGE_MS = 6 * 60 * 60 * 1000;

export function parseWorkoutProgress(raw: string | null, now = Date.now()): WorkoutProgress | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<WorkoutProgress> | null;
    if (!value || typeof value.workoutId !== "string" || !Array.isArray(value.completedSets)) return null;
    if (typeof value.savedAt !== "number" || now - value.savedAt > PROGRESS_MAX_AGE_MS) return null;
    const rest = value.rest && value.rest.endsAt > now ? value.rest : null;
    return {
      workoutId: value.workoutId,
      exerciseKey: value.exerciseKey ?? "",
      completedSets: value.completedSets,
      setValues: value.setValues ?? {},
      seconds: Number(value.seconds) || 0,
      openIndex: typeof value.openIndex === "number" ? value.openIndex : null,
      rest,
      open: value.open === true,
      savedAt: value.savedAt,
    };
  } catch {
    return null;
  }
}

/** As marcações são por posição: se o professor mudou os exercícios, não servem mais. */
export function progressForWorkout(progress: WorkoutProgress | null, workoutId: string | undefined, exerciseKey: string) {
  return progress && progress.workoutId === workoutId && progress.exerciseKey === exerciseKey ? progress : null;
}
