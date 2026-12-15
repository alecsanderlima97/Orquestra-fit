/** Normalização do login por usuário (contas sem e-mail). */

export function legacyUsername(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, ".");
}

/** Celular digitado com máscara, ex.: "(11) 98765-4321" ou "+55 11 98765-4321", vira só dígitos. */
export function phoneUsername(value: string) {
  const trimmed = value.trim();
  if (!/^[\d\s()+\-.]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 13 ? digits : null;
}

export function normalizeUsername(value: string) {
  return phoneUsername(value) ?? legacyUsername(value);
}
