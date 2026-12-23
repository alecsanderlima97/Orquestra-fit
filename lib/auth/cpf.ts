/** Helpers usados somente no fluxo de primeira ativação por CPF. */
export function normalizeCpfInput(value: string) {
  return value.replace(/\D/g, "");
}

export function isCpfDigits(value: string) {
  return /^\d{11}$/u.test(normalizeCpfInput(value));
}

/** Endereço interno do Firebase para contas que escolheram CPF na ativação. */
export function cpfAuthEmail(cpf: string) {
  return `cpf-${normalizeCpfInput(cpf)}@cpf.accounts.orquestra-fit.local`;
}

/** Confere os dois dígitos verificadores. Serve para avisar, não para impedir. */
export function cpfCheckDigitsMatch(value: string) {
  const digits = normalizeCpfInput(value);
  if (digits.length !== 11 || /^(\d)\1{10}$/u.test(digits)) return false;
  const digit = (length: number) => {
    let sum = 0;
    for (let index = 0; index < length; index += 1) sum += Number(digits[index]) * (length + 1 - index);
    return ((sum * 10) % 11) % 10;
  };
  return digit(9) === Number(digits[9]) && digit(10) === Number(digits[10]);
}

function formatCpf(digits: string) {
  return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/u, "$1.$2.$3-$4");
}

/** CPF que o aluno digita para entrar no app, quando a conta foi criada assim. */
export function cpfUsedToSignIn(student: { cpfLogin?: boolean; loginIdentifier?: string | null }) {
  const digits = normalizeCpfInput(student.loginIdentifier ?? "");
  return student.cpfLogin === true && digits.length === 11 ? digits : null;
}

/** Aviso mostrado enquanto a gestão corrige o CPF. A troca continua permitida. */
export function cpfChangeNotice(input: { previous: string | null | undefined; next: string; signInCpf?: string | null; pendingActivation?: boolean }) {
  const previous = normalizeCpfInput(input.previous ?? "");
  const next = normalizeCpfInput(input.next);
  if (previous === next) return null;
  const signIn = input.signInCpf ? ` No app, o aluno continua entrando com o CPF antigo (${formatCpf(input.signInCpf)}).` : "";
  if (!next) return `O CPF será removido do cadastro.${signIn}`;
  if (next.length < 11) return "CPF incompleto: são 11 números.";
  const change = previous.length === 11 ? `Você está trocando o CPF de ${formatCpf(previous)} para ${formatCpf(next)}.` : `CPF informado: ${formatCpf(next)}.`;
  const check = cpfCheckDigitsMatch(next) ? " Confira antes de salvar." : " Atenção: este número não é um CPF válido, revise antes de salvar.";
  const activation = input.pendingActivation ? " No primeiro acesso, o aluno deve usar o CPF novo." : "";
  return `${change}${check}${input.signInCpf === next ? "" : signIn}${activation}`;
}
