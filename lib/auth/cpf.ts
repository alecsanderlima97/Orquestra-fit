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
