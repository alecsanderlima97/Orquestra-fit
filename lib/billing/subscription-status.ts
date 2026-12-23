/**
 * Situação da assinatura Orquestra.cs de uma academia, calculada a partir do
 * vencimento (AAAA-MM-DD) e da tolerância em dias. Só informa: não bloqueia nada.
 */
export type SubscriptionSituation =
  | { kind: "none" }
  | { kind: "current"; daysToDue: number }
  | { kind: "grace"; daysLate: number; graceEndsOn: string }
  | { kind: "overdue"; daysLate: number; graceEndedOn: string };

export const DEFAULT_SUBSCRIPTION_TOLERANCE_DAYS = 5;

export function normalizeToleranceDays(value: unknown) {
  const days = Number(value);
  return Number.isInteger(days) && days >= 0 && days <= 60 ? days : DEFAULT_SUBSCRIPTION_TOLERANCE_DAYS;
}

function dayNumber(isoDate: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return null;
  const value = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(value) ? null : Math.round(value / 86_400_000);
}

function isoFromDayNumber(day: number) {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

/** `today` é a data local da academia (AAAA-MM-DD), para não depender do fuso do aparelho. */
export function subscriptionSituation(dueDate: string | null | undefined, toleranceDays: unknown, today: string): SubscriptionSituation {
  const due = dueDate ? dayNumber(dueDate) : null;
  const now = dayNumber(today);
  if (due === null || now === null) return { kind: "none" };
  const tolerance = normalizeToleranceDays(toleranceDays);
  const late = now - due;
  if (late <= 0) return { kind: "current", daysToDue: due - now };
  const graceEnd = isoFromDayNumber(due + tolerance);
  if (late <= tolerance) return { kind: "grace", daysLate: late, graceEndsOn: graceEnd };
  return { kind: "overdue", daysLate: late, graceEndedOn: graceEnd };
}

export function saoPauloToday(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(date);
}
