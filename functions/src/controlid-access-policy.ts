export type ControlIdAccessStudent = {
  active?: unknown;
  accessBlocked?: unknown;
  controlIdAccessUnlimited?: unknown;
  dailyEntryLimit?: unknown;
  weeklyVisitLimit?: unknown;
  allowedWeekdays?: unknown;
};

export type ControlIdAccessCounters = {
  dailyCount: number;
  weeklyCount: number;
};

export type ControlIdAccessDate = {
  dateKey: string;
  weekKey: string;
  weekday: number;
};

export type ControlIdAccessDecision = {
  allowed: boolean;
  reason: "allowed" | "student_not_linked" | "student_inactive" | "access_blocked" | "weekday_not_allowed" | "daily_limit_reached" | "weekly_limit_reached";
  dailyEntryLimit: number;
  weeklyVisitLimit: number | null;
  allowedWeekdays: number[];
};

export type ControlIdTurnstileDirection = "entry" | "exit" | "unknown";

/** Control iD reports physical left/right turns; this academy uses anti-clockwise for entry. */
export function controlIdTurnstileDirection(eventName: unknown, eventType: unknown): ControlIdTurnstileDirection {
  const name = typeof eventName === "string" ? eventName.toUpperCase().replace(/[ _-]+/gu, " ").trim() : "";
  const type = Number(eventType);
  if (name === "TURN LEFT" || type === 7) return "entry";
  if (name === "TURN RIGHT" || type === 8) return "exit";
  return "unknown";
}

const weekdayByIntlName: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function numberOrNull(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

export function normalizeAllowedWeekdays(value: unknown) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(numberOrNull).filter((day): day is number => day !== null && day >= 0 && day <= 6))].sort((a, b) => a - b);
}

export function controlIdAccessDate(now = new Date(), timeZone = "America/Sao_Paulo"): ControlIdAccessDate {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" }).formatToParts(now);
  const values = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  const year = Number(values.year);
  const month = Number(values.month);
  const day = Number(values.day);
  const weekday = weekdayByIntlName[values.weekday] ?? 0;
  const dateKey = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const localDate = new Date(Date.UTC(year, month - 1, day));
  const mondayOffset = (localDate.getUTCDay() + 6) % 7;
  localDate.setUTCDate(localDate.getUTCDate() - mondayOffset);
  const weekKey = `${localDate.getUTCFullYear()}-${String(localDate.getUTCMonth() + 1).padStart(2, "0")}-${String(localDate.getUTCDate()).padStart(2, "0")}`;
  return { dateKey, weekKey, weekday };
}

export function evaluateControlIdAccess(student: ControlIdAccessStudent | null, counters: ControlIdAccessCounters, date: ControlIdAccessDate): ControlIdAccessDecision {
  const weeklyVisitLimit = numberOrNull(student?.weeklyVisitLimit);
  // Planos sem limite semanal são os planos mensais regulares. No plano
  // semanal, o limite é por dias de entrada confirmados, não por cada
  // reconhecimento: saída e retorno no mesmo dia precisam continuar livres.
  const configuredDailyEntryLimit = numberOrNull(student?.dailyEntryLimit) ?? 1;
  const dailyEntryLimit = weeklyVisitLimit === null ? 0 : configuredDailyEntryLimit;
  const allowedWeekdays = normalizeAllowedWeekdays(student?.allowedWeekdays);
  const base = { dailyEntryLimit, weeklyVisitLimit, allowedWeekdays };
  if (!student) return { allowed: false, reason: "student_not_linked", ...base };
  if (student.active === false) return { allowed: false, reason: "student_inactive", ...base };
  if (student.accessBlocked === true) return { allowed: false, reason: "access_blocked", ...base };
  // Exceção individual para administração/testes. Ela não ignora cadastro
  // inativo ou bloqueio financeiro, apenas os limites de frequência do plano.
  if (student.controlIdAccessUnlimited === true) {
    return { allowed: true, reason: "allowed", dailyEntryLimit: 0, weeklyVisitLimit: null, allowedWeekdays: [] };
  }
  // Pela regra da academia, planos sem limite semanal (mensais e familiares)
  // não podem herdar uma restrição de dias da semana. Só o plano limitado
  // aplica dias permitidos e quantidade semanal.
  if (weeklyVisitLimit === null) {
    return { allowed: true, reason: "allowed", dailyEntryLimit: 0, weeklyVisitLimit: null, allowedWeekdays: [] };
  }
  // Uma entrada já registrada hoje torna as novas identificações do mesmo
  // aluno repassagens/saída-retorno. Não consomem outro dia semanal e não
  // devem ser bloqueadas pela regra de frequência.
  if (counters.dailyCount > 0) return { allowed: true, reason: "allowed", ...base };
  if (allowedWeekdays.length > 0 && !allowedWeekdays.includes(date.weekday)) return { allowed: false, reason: "weekday_not_allowed", ...base };
  if (dailyEntryLimit > 0 && counters.dailyCount >= dailyEntryLimit) return { allowed: false, reason: "daily_limit_reached", ...base };
  if (weeklyVisitLimit !== null && counters.weeklyCount >= weeklyVisitLimit) return { allowed: false, reason: "weekly_limit_reached", ...base };
  return { allowed: true, reason: "allowed", ...base };
}
