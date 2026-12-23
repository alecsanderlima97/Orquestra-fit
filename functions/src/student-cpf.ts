export function normalizeStudentCpf(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw new Error("CPF inválido.");
  const digits = value.replace(/\D/g, "");
  if (digits.length !== 11) throw new Error("Informe os 11 dígitos do CPF.");
  return digits;
}

export function duplicateStudentCpf(
  cpf: string,
  codeId: string,
  students: Array<{ id: string; cpf?: unknown; activationCodeId?: unknown }>,
  pending: Array<{ id: string; cpf?: unknown }>,
  invitations: Array<{ id: string; cpf?: unknown; active?: unknown; role?: unknown }>,
): boolean {
  const matches = (value: unknown) => typeof value === "string" && value.replace(/\D/g, "") === cpf;
  return students.some((row) => row.id !== codeId && row.activationCodeId !== codeId && matches(row.cpf)) ||
    pending.some((row) => row.id !== codeId && matches(row.cpf)) ||
    invitations.some((row) => row.id !== codeId && row.active === true && row.role === "student" && matches(row.cpf));
}

/**
 * A reserva de CPF aponta para um convite. Convite cancelado ou arquivado deixa
 * a reserva órfã: só convite ativo ou pré-cadastro existente mantém o CPF ocupado.
 * Aluno já ativo é conferido à parte, por duplicateStudentCpf.
 */
export function cpfClaimIsHeld(
  invitation: { active?: unknown } | null | undefined,
  hasPendingStudent: boolean,
): boolean {
  return invitation?.active === true || hasPendingStudent;
}
