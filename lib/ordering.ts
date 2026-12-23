/**
 * Regra única de ordem das listas: alfabética em português, ignorando acento
 * e maiúscula ("adriana", "Érica") e lendo números como números ("Boleto 2"
 * antes de "Boleto 10"). Ordena sempre uma cópia, nunca a lista original.
 */
const collator = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });

export function compareText(first: string | null | undefined, second: string | null | undefined) {
  return collator.compare((first ?? "").trim(), (second ?? "").trim());
}

export function sortText(items: readonly string[]): string[] {
  return [...items].sort(compareText);
}

export function sortByName<T extends { name: string }>(items: readonly T[]): T[] {
  return [...items].sort((first, second) => compareText(first.name, second.name));
}

export type EntryOrder = "name" | "due" | "status";
type Entry = { name: string; dueDate: string; statusRank: number };

/** Lançamentos do Financeiro. No empate, segue o vencimento, então 1/3, 2/3 e 3/3 ficam em sequência. */
export function compareEntries(first: Entry, second: Entry, order: EntryOrder) {
  const name = compareText(first.name, second.name);
  const due = first.dueDate.localeCompare(second.dueDate);
  const status = first.statusRank - second.statusRank;
  if (order === "due") return due || name;
  if (order === "status") return status || name || due;
  return name || due;
}
