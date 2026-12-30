export function nextFreeCode(used: Iterable<string>, options: readonly string[]) {
  const taken = new Set(used);
  return options.find((code) => !taken.has(code)) ?? options[0];
}

// Letra para começar um treino novo sem ocupar a de um treino que o aluno já tem.
// Ordem: a letra escolhida na tela (A é só o padrão), a letra do modelo, a próxima livre.
export function openCode({ chosen, model, used, options }: { chosen: string; model?: string; used: Iterable<string>; options: readonly string[] }) {
  const taken = new Set(used);
  const candidates = chosen === options[0] ? [model, chosen] : [chosen, model];
  return candidates.find((code): code is string => Boolean(code) && !taken.has(code!)) ?? nextFreeCode(taken, options);
}

// "Treino A" acompanha a letra; um nome escolhido pelo professor fica como está.
export function nameForCode(name: string, code: string) {
  return !name.trim() || /^Treino [A-Z]$/i.test(name.trim()) ? `Treino ${code}` : name;
}
