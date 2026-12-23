/**
 * Métodos de treino da ficha. Os dois campos são opcionais: ficha antiga, sem
 * eles, continua exatamente como era.
 * - comboId: vizinhos com o mesmo id formam um combinado (bi-set, tri-set...).
 * - method: técnica usada dentro do próprio exercício (drop-set, rest-pause...).
 */
export type MethodFields = { comboId?: string; method?: string };

export const TRAINING_METHODS = [
  { id: "drop-set", label: "Drop-set", hint: "Chegou no limite? Baixe a carga e continue sem descansar." },
  { id: "rest-pause", label: "Rest-pause", hint: "Chegou no limite? Pause poucos segundos e faça mais repetições com a mesma carga." },
  { id: "cluster-set", label: "Cluster set", hint: "Divida a série em blocos curtos, com pausas de poucos segundos entre eles." },
  { id: "piramide-crescente", label: "Pirâmide crescente", hint: "A cada série, aumente a carga e diminua as repetições." },
  { id: "piramide-decrescente", label: "Pirâmide decrescente", hint: "A cada série, diminua a carga e aumente as repetições." },
  { id: "isometria", label: "Isometria", hint: "Segure parado no ponto de maior esforço pelo tempo indicado pelo professor." },
  { id: "negativa", label: "Negativa lenta", hint: "Volte o peso bem devagar, controlando o movimento." },
  { id: "falha", label: "Até a falha", hint: "Vá até não conseguir outra repetição com boa técnica." },
] as const;

export const MAX_COMBO = 4;

export function trainingMethod(id?: string) {
  return TRAINING_METHODS.find((method) => method.id === id);
}

export function comboName(size: number) {
  return size === 2 ? "Bi-set" : size === 3 ? "Tri-set" : "Série gigante";
}

/** Combinado do exercício. Sozinho (o par foi excluído ou arrastado para longe) não é combinado. */
export function comboAt(items: ReadonlyArray<MethodFields | undefined>, index: number) {
  const id = items[index]?.comboId;
  if (!id) return null;
  let start = index;
  let end = index;
  while (start > 0 && items[start - 1]?.comboId === id) start -= 1;
  while (end < items.length - 1 && items[end + 1]?.comboId === id) end += 1;
  const size = end - start + 1;
  return size < 2 ? null : { start, end, size, position: index - start + 1, isLast: index === end, name: comboName(size) };
}

/** Junta o exercício ao próximo ou, se já estão juntos, separa ali. Devolve os novos comboIds, ou null se passar do limite. */
export function toggleCombo(items: ReadonlyArray<MethodFields | undefined>, index: number, newId: () => string): Array<string | undefined> | null {
  if (index < 0 || index >= items.length - 1) return null;
  const ids = items.map((_, position) => comboAt(items, position) ? items[position]?.comboId : undefined);
  const current = comboAt(items, index);
  const next = comboAt(items, index + 1);
  const paint = (from: number, to: number) => {
    const id = to > from ? newId() : undefined;
    for (let position = from; position <= to; position += 1) ids[position] = id;
  };
  if (current && !current.isLast) {
    paint(current.start, index);
    paint(index + 1, current.end);
    return ids;
  }
  const start = current?.start ?? index;
  const end = next?.end ?? index + 1;
  if (end - start + 1 > MAX_COMBO) return null;
  paint(start, end);
  return ids;
}

/**
 * Depois de concluir uma série de um combinado: se falta alguém nesta volta, vai
 * direto para ele sem descanso; se a volta fechou, descansa e recomeça.
 */
export function comboStep(exercises: ReadonlyArray<MethodFields & { sets: number }>, completedSets: readonly string[], index: number, setIndex: number) {
  const combo = comboAt(exercises, index);
  if (!combo) return null;
  const done = new Set(completedSets);
  for (let offset = 1; offset < combo.size; offset += 1) {
    const target = combo.start + ((index - combo.start + offset) % combo.size);
    if (setIndex < exercises[target].sets && !done.has(`${target}-${setIndex}`)) return { rest: false, next: target, restFrom: combo.end };
  }
  for (let target = combo.start; target <= combo.end; target += 1) {
    for (let set = 0; set < exercises[target].sets; set += 1) {
      if (!done.has(`${target}-${set}`)) return { rest: true, next: target, restFrom: combo.end };
    }
  }
  return { rest: true, next: null, restFrom: combo.end };
}
