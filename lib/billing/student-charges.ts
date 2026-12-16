export type StudentChargeIdentity = {
  id: string;
  userId?: string | null;
  activationCodeId?: string | null;
};

export type ChargeIdentity = {
  id?: string | null;
  studentId?: string | null;
  accessCodeId?: string | null;
  chargeType?: string | null;
  planName?: string | null;
  origin?: string | null;
};

/**
 * Charges can be created before a student activates the account. In that
 * case the original access-code identity is kept alongside the student id.
 * Treat all of those identifiers as aliases when reading the ledger.
 */
export function chargeBelongsToStudent(charge: ChargeIdentity, student: StudentChargeIdentity) {
  const studentIds = new Set([student.id, student.userId, student.activationCodeId].filter((value): value is string => Boolean(value)));
  return (charge.studentId ? studentIds.has(charge.studentId) : false)
    || Boolean(student.activationCodeId && charge.accessCodeId === student.activationCodeId);
}

/**
 * Older registration charges did not always persist `chargeType`. Keep them
 * visible as enrollment fees using their stable id or description.
 */
export function isRegistrationCharge(charge: ChargeIdentity) {
  const id = String(charge.id ?? "");
  const description = `${charge.planName ?? ""} ${charge.origin ?? ""}`;
  return charge.chargeType === "registration"
    || id.startsWith("registration-fee-")
    || id.startsWith("registration-")
    || /inscri|matr[íi]cul/i.test(description);
}
