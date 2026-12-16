// Copia apenas os dados da ficha. O vínculo com o aluno pertence à publicação.
export function galleryEntry<Day extends string, Level extends string, Detail extends { exerciseId: string }>(
  source: { name: string; category: string; workoutCode?: string; scheduleDay: Day; level: Level; exerciseIds: string[]; exerciseDetails: Detail[] },
  createdBy: string,
  id: string,
) {
  const { name, category, workoutCode, scheduleDay, level, exerciseIds, exerciseDetails } = source;
  return {
    id, createdBy, name: name.trim(), category: category.trim(), workoutCode, scheduleDay, level,
    exerciseIds: [...exerciseIds], exerciseDetails: structuredClone(exerciseDetails),
  };
}

export function galleryForTeacher<T extends { createdBy: string; category: string; name: string; exerciseDetails: unknown[] }>(rows: T[], teacherId: string) {
  return rows.filter((row) => row.createdBy === teacherId && row.category && row.exerciseDetails?.length)
    .sort((a,b) => a.name.localeCompare(b.name, "pt-BR"));
}

export function upsertGalleryEntry<T extends { id: string }>(rows: T[], entry: T) {
  return rows.some((row) => row.id === entry.id)
    ? rows.map((row) => row.id === entry.id ? { ...row, ...entry } : row)
    : [...rows, entry];
}
