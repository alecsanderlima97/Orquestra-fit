export function normalizeSearch(value: unknown): string {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    for (let column = 0; column <= right.length; column += 1) previous[column] = current[column];
  }
  return previous[right.length];
}

function fuzzyTokenMatch(term: string, word: string): boolean {
  if (term.length < 4 || word.length < 4) return false;
  const limit = term.length >= 7 ? 2 : 1;
  if (Math.abs(term.length - word.length) > limit) return false;
  return editDistance(term, word) <= limit;
}

export function matchesSearch(query: string, ...values: unknown[]): boolean {
  const text = values.map(normalizeSearch).join(" ");
  const compact = values.map((value) => normalizeSearch(value).replace(/[^a-z0-9]/g, ""));
  const words = text.split(/\s+/).filter(Boolean);
  return normalizeSearch(query).split(/\s+/).filter(Boolean).every((term) =>
    text.includes(term) || words.some((word) => fuzzyTokenMatch(term, word)) || (/[0-9]/.test(term) && compact.some((value) => value.includes(term.replace(/[^a-z0-9]/g, ""))))
  );
}

/** Ordem alfabética em português (ignora acento e maiúscula), sem alterar a lista original. */
export function sortByName<T extends { name: string }>(items: readonly T[]): T[] {
  return [...items].sort((first, second) => first.name.trim().localeCompare(second.name.trim(), "pt-BR", { sensitivity: "base" }));
}
