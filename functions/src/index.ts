import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { CollectionReference, FieldValue, getFirestore, type DocumentReference, type Transaction } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { defineSecret } from "firebase-functions/params";
import { HttpsError, onCall, onRequest } from "firebase-functions/v2/https";
import { onDocumentCreated, onDocumentWritten } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { buildFitPortalSnapshot } from "./portal-sync.js";
import { controlIdAccessDate, controlIdTurnstileDirection, evaluateControlIdAccess, normalizeAllowedWeekdays } from "./controlid-access-policy.js";
import { controlIdDeviceUserId, knownDeviceUserId } from "./controlid-device-user.js";
import { enrollmentWrites } from "./enrollment.js";
import { chargeHasActivity, registrationCoversCycle, decidePendingPlanCharges } from "./pending-plan.js";
import { isPaymentMethod, planInstallments, planPartialPayment } from "./charge-payments.js";
import { applyDiscount, normalizeDiscount } from "./discount.js";
import { cpfClaimIsHeld, duplicateStudentCpf, normalizeStudentCpf } from "./student-cpf.js";
import { decidePlanChangeCharges, type PlanChangeCharge, type PlanChangeDecision } from "./plan-change.js";
import { decideDueDateMove } from "./due-date-change.js";
import { CLIENT_ERROR_HOURLY_LIMIT, loginCounterField, sanitizeClientError } from "./client-errors.js";

initializeApp({ storageBucket: "orquestra-fit.firebasestorage.app" });

const firestore = getFirestore();
const auth = getAuth();
const region = "southamerica-east1";
const controlIdFunctionsBaseUrl = "https://southamerica-east1-orquestra-fit.cloudfunctions.net";
const portalConnectorSecret = defineSecret("ORQUESTRA_CONNECTOR_SHARED_SECRET");
const portalConnectorEndpoint = "https://portal.orquestracs.com/api/connectors/snapshot";

type AttendanceSignalSource = "controlid" | "app" | "printed" | "manual" | "class" | "reconciler";

type PasswordPayload = { academyId?: unknown; newPassword?: unknown };
type ResetPayload = PasswordPayload & { targetUserId?: unknown };
type ExerciseGifPayload = {
  academyId?: unknown;
  exerciseId?: unknown;
  fileName?: unknown;
  contentType?: unknown;
  base64?: unknown;
  profile?: unknown;
};
type PrepareExerciseGifPayload = { academyId?: unknown; exerciseId?: unknown; profile?: unknown };
type ClassReservationPayload = { academyId?: unknown; classId?: unknown };
type CounterSalePayload = {
  academyId?: unknown;
  saleId?: unknown;
  studentId?: unknown;
  buyerName?: unknown;
  paymentMode?: unknown;
  paymentMethod?: unknown;
  items?: unknown;
};
type AddAiCreditsPayload = { academyId?: unknown; credits?: unknown; reason?: unknown };
type ControlIdPairingPayload = { academyId?: unknown; expiresInMinutes?: unknown };
type ControlIdStudentSyncPayload = { academyId?: unknown; studentId?: unknown };
type ControlIdStudentLinkPayload = { academyId?: unknown; studentId?: unknown; controlIdUserId?: unknown };
type PendingStudentInvitesPayload = { academyId?: unknown };
type CreateMemberInvitationPayload = Record<string, unknown> & { academyId?: unknown; role?: unknown };

type PortalSyncResponse = {
  ok: boolean;
  summary: {
    clientCount: number;
    contractVersion: "v1";
    dataVersion: number;
    generatedAt: string;
    onlineUserCount: number;
    payloadBytes: number;
    updatedAt: string;
    userCount: number;
  };
};

type ClassWaitlistRecord = { id: string; classId: string; className?: string; studentId: string; studentName?: string; status: "active" | "canceled" | "promoted"; position?: number; joinedAt?: unknown };

function readString(value: unknown, field: string) {
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpsError("invalid-argument", `Informe ${field}.`);
  }
  return value.trim();
}

function commandRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function commandText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function commandSecretMatches(received: string, expected: string) {
  const receivedBuffer = Buffer.from(received);
  const expectedBuffer = Buffer.from(expected);
  return receivedBuffer.length === expectedBuffer.length && timingSafeEqual(receivedBuffer, expectedBuffer);
}

function commandDate(value: unknown) {
  const normalized = commandText(value);
  return normalized && /^\d{4}-\d{2}-\d{2}(?:T|$)/.test(normalized) ? normalized.slice(0, 10) : null;
}

function privateDeviceUrl(value: unknown) {
  const raw = readString(value, "o endereço local da catraca");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new HttpsError("invalid-argument", "O endereço da catraca é inválido.");
  }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new HttpsError("invalid-argument", "Use somente http(s)://IP-da-catraca, sem usuário, senha ou parâmetros.");
  }
  const host = parsed.hostname.toLowerCase();
  const privateIpv4 = /^(10\.(?:\d{1,3}\.){2}\d{1,3}|192\.168\.(?:\d{1,3}\.)\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.(?:\d{1,3}\.)\d{1,3}|127\.0\.0\.1)$/u.test(host);
  if (!privateIpv4 && host !== "localhost" && !host.endsWith(".local")) {
    throw new HttpsError("invalid-argument", "Por segurança, o pareamento aceita somente IP privado ou host local.");
  }
  parsed.pathname = parsed.pathname.replace(/\/$/u, "");
  return parsed.toString().replace(/\/$/u, "");
}

function hashPairingToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function hashGatewaySecret(secret: string) {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

function hashControlIdOnlineToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function gatewaySecret(value: unknown) {
  const secret = commandText(value);
  if (!/^[A-Za-z0-9_-]{32,120}$/u.test(secret)) throw new Error("gateway_unauthorized");
  return secret;
}

function gatewayId(value: unknown) {
  const id = commandText(value);
  if (!/^[A-Za-z0-9_-]{8,80}$/u.test(id)) throw new Error("gateway_unauthorized");
  return id;
}

function gatewayCommandId(value: unknown) {
  const id = commandText(value);
  if (!/^[A-Za-z0-9_-]{8,120}$/u.test(id)) return null;
  return id;
}

function pairingToken(value: unknown) {
  const token = readString(value, "o código de pareamento");
  if (!/^[A-Za-z0-9_-]{40,80}$/u.test(token)) {
    throw new HttpsError("invalid-argument", "O código de pareamento é inválido ou expirou.");
  }
  return token;
}

function controlIdOnlineToken(value: unknown) {
  const token = commandText(value);
  if (!/^[A-Za-z0-9_-]{32,100}$/u.test(token)) throw new Error("online_token_invalid");
  return token;
}

function requestBodyRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      const params = new URLSearchParams(value);
      return Object.fromEntries(params.entries());
    }
  }
  return commandRecord(value);
}

function expiresAtDate(value: unknown) {
  if (value && typeof (value as { toDate?: unknown }).toDate === "function") return (value as { toDate: () => Date }).toDate();
  if (value instanceof Date) return value;
  return typeof value === "string" ? new Date(value) : null;
}

function validatePassword(value: unknown) {
  const password = readString(value, "uma senha");
  if (password.length < 10 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new HttpsError("invalid-argument", "A senha precisa ter ao menos 10 caracteres, com letras e números.");
  }
  return password;
}

async function activeMembership(academyId: string, uid: string) {
  const membership = await firestore.doc(`academies/${academyId}/members/${uid}`).get();
  if (!membership.exists || membership.data()?.active !== true) {
    throw new HttpsError("permission-denied", "Acesso da academia não encontrado ou inativo.");
  }
  return membership;
}

async function studentCanReserve(transaction: Transaction, academyId: string, uid: string) {
  const [member, student] = await Promise.all([
    transaction.get(firestore.doc(`academies/${academyId}/members/${uid}`)),
    transaction.get(firestore.doc(`academies/${academyId}/students/${uid}`)),
  ]);
  return member.data()?.active === true && member.data()?.role === "student" &&
    member.data()?.accessBlocked !== true && student.exists &&
    student.data()?.active !== false && student.data()?.accessBlocked !== true;
}

async function canManageExerciseMedia(academyId: string, uid: string) {
  const [academySnapshot, membershipSnapshot] = await Promise.all([
    firestore.doc(`academies/${academyId}`).get(),
    firestore.doc(`academies/${academyId}/members/${uid}`).get(),
  ]);
  const isOwner = academySnapshot.data()?.ownerId === uid;
  const membership = membershipSnapshot.data();
  const isStaff = membershipSnapshot.exists && membership?.active === true && (membership.role === "admin" || membership.role === "teacher");
  if (!isOwner && !isStaff) {
    throw new HttpsError("permission-denied", "Somente a gestão ou um professor ativo pode enviar GIFs.");
  }
}

async function setPasswordChangeRequired(uid: string, required: boolean) {
  const user = await auth.getUser(uid);
  const claims = { ...(user.customClaims ?? {}) } as Record<string, unknown>;
  if (required) claims.passwordChangeRequired = true;
  else delete claims.passwordChangeRequired;
  await auth.setCustomUserClaims(uid, claims);
}

async function audit(academyId: string, actorId: string, type: string, targetUserId: string) {
  await firestore.collection(`academies/${academyId}/auditLogs`).add({
    type,
    actorId,
    targetUserId,
    createdAt: FieldValue.serverTimestamp(),
  });
}

const auditLabels: Record<string, string> = {
  login: "Acesso ao sistema",
  teacher_updated: "Cadastro de professor atualizado",
  teacher_access_updated: "Acesso do professor atualizado",
  student_anamnesis_updated: "Ficha de anamnese atualizada",
  student_updated: "Cadastro de aluno atualizado",
  student_access_updated: "Acesso do aluno atualizado",
  student_rank_promoted: "Rank do aluno atualizado",
  financial_access_released: "Acesso liberado manualmente",
  profile_updated: "Perfil atualizado",
  academy_hours_updated: "Funcionamento da academia atualizado",
  academy_provisioned: "Nova academia provisionada",
  invite_created: "Convite de acesso criado",
  academy_billing_update: "Controle da academia atualizado",
};

type AuditEventPayload = { academyId?: unknown; action?: unknown; details?: unknown };

export const recordAuditEvent = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para registrar esta alteração.");
  const payload = (request.data ?? {}) as AuditEventPayload;
  const academyId = readString(payload.academyId, "a academia");
  const action = readString(payload.action, "o tipo de alteração");
  const label = auditLabels[action];
  if (!label) throw new HttpsError("invalid-argument", "Este tipo de alteração não pode ser registrado.");
  const details = payload.details == null ? null : readString(payload.details, "os detalhes");
  if (details && details.length > 160) throw new HttpsError("invalid-argument", "Os detalhes excedem o limite permitido.");

  const uid = request.auth.uid;
  const [userSnapshot, membershipSnapshot] = await Promise.all([
    firestore.doc(`users/${uid}`).get(),
    firestore.doc(`academies/${academyId}/members/${uid}`).get(),
  ]);
  const developer = userSnapshot.data()?.accountType === "developer";
  const membership = membershipSnapshot.data();
  if (!developer && (!membershipSnapshot.exists || membership?.active !== true || !(action === "login" ? ["admin", "teacher", "student"] : ["admin", "teacher"]).includes(String(membership.role)))) {
    throw new HttpsError("permission-denied", "Somente gestão e professores ativos podem registrar alterações.");
  }

  const token = request.auth.token;
  const userName = typeof token.name === "string" ? token.name.slice(0, 120) : typeof token.email === "string" ? token.email.slice(0, 160) : "Usuário";
  const role = developer ? "developer" : String(membership?.role);
  await firestore.collection("auditLogs").add({
    academyId,
    userId: uid,
    userName,
    userEmail: typeof token.email === "string" ? token.email.slice(0, 160) : null,
    role,
    action,
    label,
    details,
    createdAt: FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

/**
 * Registra uma falha do app para a Central do desenvolvedor. Usuário, papel e
 * academia vêm da sessão e do banco, nunca do navegador. Falhas de login (sem
 * sessão) viram só contadores diários por código. Limite por hora contra abuso.
 */
export const reportClientError = onCall({ region }, async (request) => {
  const report = sanitizeClientError(request.data);
  if (!report) return { ok: false };
  const now = new Date();
  const hourKey = now.toISOString().slice(0, 13);
  const dateKey = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
  const uid = request.auth?.uid ?? null;
  const ip = typeof request.rawRequest?.ip === "string" ? request.rawRequest.ip : "unknown";
  const limiterId = uid ? `uid_${uid}_${hourKey}` : `ip_${createHash("sha256").update(ip).digest("hex").slice(0, 24)}_${hourKey}`;
  const limiterRef = firestore.doc(`platformErrorRate/${limiterId}`);
  const allowed = await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(limiterRef);
    const count = Number(snapshot.data()?.count ?? 0);
    if (count >= CLIENT_ERROR_HOURLY_LIMIT) return false;
    transaction.set(limiterRef, { count: count + 1, hourKey, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return true;
  });
  if (!allowed) return { ok: false };

  if (!uid || report.kind === "login") {
    if (report.kind !== "login") return { ok: false };
    await firestore.doc(`platformLoginErrors/${dateKey}`).set({
      dateKey,
      total: FieldValue.increment(1),
      [`counts.${loginCounterField(report.code)}`]: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { ok: true };
  }

  const userSnapshot = await firestore.doc(`users/${uid}`).get();
  const userData = userSnapshot.data() ?? {};
  const academyId = typeof userData.activeAcademyId === "string" && userData.activeAcademyId ? userData.activeAcademyId : null;
  const membership = academyId ? (await firestore.doc(`academies/${academyId}/members/${uid}`).get()).data() : undefined;
  const role = userData.accountType === "developer" ? "developer" : typeof membership?.role === "string" ? membership.role : "unknown";
  await firestore.collection("platformErrors").add({
    ...report,
    academyId: membership ? academyId : null,
    userId: uid,
    role,
    dateKey,
    createdAt: FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

/**
 * Ativa um convite de aluno, professor ou administrador em uma única
 * transação do backend. A ativação não depende das regras de escrita do
 * navegador e, portanto, não fica vulnerável a divergências de campos entre
 * versões antigas e novas do aplicativo.
 */
export const claimInvitation = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para ativar seu acesso.");
  const authContext = request.auth;

  const rawCode = commandText((request.data as { code?: unknown } | null)?.code);
  const requestedCpf = commandText((request.data as { cpf?: unknown } | null)?.cpf);
  const codeId = rawCode.toUpperCase();
  if (!/^DF-[A-Z0-9]{8}$/u.test(codeId)) {
    throw new HttpsError("invalid-argument", "O código de ativação é inválido ou está incompleto.");
  }

  const userId = authContext.uid;
  const authEmail = typeof authContext.token.email === "string" ? authContext.token.email.trim().toLowerCase() : null;
  const codeRef = firestore.doc(`accessCodes/${codeId}`);
  const userRef = firestore.doc(`users/${userId}`);

  const result = await firestore.runTransaction(async (transaction) => {
    const codeSnapshot = await transaction.get(codeRef);
    if (!codeSnapshot.exists || codeSnapshot.data()?.active !== true) {
      throw new HttpsError("failed-precondition", "Esse código é inválido, expirou ou já foi utilizado.");
    }

    const invitation = codeSnapshot.data() as Record<string, unknown>;
    const invitationExpiresAt = expiresAtDate(invitation.expiresAt);
    if (invitationExpiresAt && !Number.isNaN(invitationExpiresAt.getTime()) && invitationExpiresAt.getTime() <= Date.now()) {
      throw new HttpsError("failed-precondition", "Esse código expirou. Peça à academia um novo código de ativação.");
    }
    const academyId = commandText(invitation.academyId);
    const role = commandText(invitation.role);
    if (!academyId || !["admin", "teacher", "student"].includes(role)) {
      throw new HttpsError("failed-precondition", "Este convite está incompleto. Gere um novo código na academia.");
    }

    const invitedEmail = commandText(invitation.invitedEmail).toLowerCase();
    const invitedUsername = commandText(invitation.invitedUsername).toLowerCase();
    const loginMethod = commandText(invitation.loginMethod);
    let invitationCpf: string | null = null;
    if (role === "student" && typeof invitation.cpf === "string" && invitation.cpf.trim()) {
      try {
        invitationCpf = normalizeStudentCpf(invitation.cpf);
      } catch (error) {
        throw new HttpsError("invalid-argument", (error as Error).message);
      }
    }
    let fallbackCpf: string | null = null;
    if (requestedCpf) {
      try {
        fallbackCpf = normalizeStudentCpf(requestedCpf);
      } catch (error) {
        throw new HttpsError("invalid-argument", (error as Error).message);
      }
    }
    const provider = typeof authContext.token.firebase === "object" && authContext.token.firebase !== null
      ? commandText((authContext.token.firebase as Record<string, unknown>).sign_in_provider)
      : "";
    // Na primeira ativação, o CPF + código validam o convite mesmo se o aluno
    // tiver digitado o e-mail/usuário errado. Isso só vale para alunos ainda
    // pendentes; contas já ativas não passam por este caminho.
    const cpfFallbackMatches = role === "student" && Boolean(invitationCpf && fallbackCpf && invitationCpf === fallbackCpf) &&
      ["password", "google.com", "microsoft.com", "facebook.com"].includes(provider);
    const identityMatches = cpfFallbackMatches || (loginMethod === "username"
      ? Boolean(invitedUsername) && authEmail === `${invitedUsername}@accounts.orquestra-fit.local` && provider === "password"
      : loginMethod === "google"
        ? Boolean(invitedEmail) && invitedEmail === authEmail && provider === "google.com"
        : loginMethod === "email_password"
          ? Boolean(invitedEmail) && invitedEmail === authEmail && provider === "password"
          : !invitedEmail || invitedEmail === authEmail);
    if (!identityMatches) {
      throw new HttpsError("permission-denied", "O login não corresponde ao convite. Confira os dados informados pela academia ou use o CPF cadastrado para confirmar a primeira entrada.");
    }
    if (role === "student" && invitation.registrationStatus === "pending_completion") {
      throw new HttpsError("failed-precondition", "A academia ainda precisa completar o cadastro deste aluno antes da ativação.");
    }

    const cpfClaim = invitationCpf ? cpfClaimRef(academyId, invitationCpf) : null;
    const cpfClaimSnapshot = cpfClaim ? await transaction.get(cpfClaim) : null;
    let previousCpfCodeSnapshot: { exists: boolean; data: () => Record<string, unknown> | undefined } | null = null;
    let previousCpfPendingSnapshot: { exists: boolean; data: () => Record<string, unknown> | undefined } | null = null;
    if (cpfClaimSnapshot?.exists && cpfClaimSnapshot.data()?.codeId !== codeId) {
      const previousCodeId = cpfClaimSnapshot.data()?.codeId;
      if (typeof previousCodeId !== "string" || previousCodeId.includes("/")) {
        throw new HttpsError("already-exists", "Este CPF já pertence a outro aluno. Peça à academia para conferir o cadastro.");
      }
      [previousCpfCodeSnapshot, previousCpfPendingSnapshot] = await Promise.all([
        transaction.get(firestore.doc(`accessCodes/${previousCodeId}`)),
        transaction.get(firestore.doc(`academies/${academyId}/pendingStudents/${previousCodeId}`)),
      ]);
      if ((previousCpfCodeSnapshot.exists && previousCpfCodeSnapshot.data()?.active === true) || previousCpfPendingSnapshot.exists) {
        throw new HttpsError("already-exists", "Este CPF já pertence a outro aluno cadastrado ou aguardando acesso.");
      }
    }

    const memberRef = firestore.doc(`academies/${academyId}/members/${userId}`);
    const studentRef = firestore.doc(`academies/${academyId}/students/${userId}`);
    const teacherRef = firestore.doc(`academies/${academyId}/teachers/${userId}`);
    const [userSnapshot, memberSnapshot, studentSnapshot, teacherSnapshot] = await Promise.all([
      transaction.get(userRef),
      transaction.get(memberRef),
      role === "student" ? transaction.get(studentRef) : Promise.resolve(null),
      role === "teacher" ? transaction.get(teacherRef) : Promise.resolve(null),
    ]);

    const existingUser = userSnapshot.data() ?? {};
    const existingMember = memberSnapshot.data() ?? {};
    if (memberSnapshot.exists && existingMember.role && existingMember.role !== role) {
      throw new HttpsError("already-exists", "Esta conta já está vinculada a outro perfil nesta academia.");
    }

    const existingAcademyIds = Array.isArray(existingUser.academyIds) ? existingUser.academyIds.filter((item): item is string => typeof item === "string") : [];
    const academyIds = Array.from(new Set([...existingAcademyIds, academyId]));
    const timestamp = FieldValue.serverTimestamp();
    const invitedName = commandText(invitation.invitedName);
    const tokenName = commandText(authContext.token.name);
    const fallbackName = authEmail ?? "Usuário";
    const displayName = invitedName || tokenName || fallbackName;
    const syntheticUsernameEmail = authEmail?.endsWith("@accounts.orquestra-fit.local") === true;
    const syntheticCpfEmail = authEmail?.endsWith("@cpf.accounts.orquestra-fit.local") === true;
    const syntheticEmail = syntheticUsernameEmail || syntheticCpfEmail;
    const accountEmail = syntheticEmail ? null : authEmail;
    const actualLoginMethod = cpfFallbackMatches
      ? syntheticCpfEmail ? null : provider === "google.com" ? "google" : syntheticUsernameEmail ? "username" : provider === "password" ? "email_password" : null
      : loginMethod || null;
    const actualUsername = actualLoginMethod === "username" ? tokenName || invitedUsername || null : null;
    const actualLoginIdentifier = syntheticCpfEmail && invitationCpf ? invitationCpf : actualLoginMethod === "username" ? actualUsername : actualLoginMethod === "google" ? authEmail : actualLoginMethod === "email_password" ? authEmail : invitedEmail || accountEmail;
    const baseMember = {
      userId,
      displayName,
      email: accountEmail,
      ...(syntheticUsernameEmail ? { username: tokenName || null } : {}),
      ...(syntheticCpfEmail ? { cpfLogin: true } : {}),
      role,
      active: true,
      activationCodeId: codeId,
      ...(memberSnapshot.exists && existingMember.createdAt ? { createdAt: existingMember.createdAt } : { createdAt: timestamp }),
    };

    if (cpfClaim && invitationCpf) {
      if (cpfClaimSnapshot?.exists) {
        if (cpfClaimSnapshot.data()?.codeId !== codeId) {
          transaction.update(cpfClaim, { codeId, cpf: invitationCpf, reclaimedAt: timestamp });
        }
      } else {
        transaction.create(cpfClaim, { codeId, cpf: invitationCpf, createdAt: timestamp });
      }
    }
    transaction.update(codeRef, {
      active: false,
      claimedBy: userId,
      claimedAt: timestamp,
      ...(cpfClaim ? { cpfClaimId: cpfClaim.id } : {}),
      ...(cpfFallbackMatches ? { cpfFallbackUsed: true, cpfFallbackAt: timestamp, loginMethodUsed: actualLoginMethod } : {}),
    });
    transaction.set(memberRef, baseMember, { merge: true });

    if (role === "student") {
      const studentData = {
        userId,
        name: displayName,
        email: invitation.contactEmail ? commandText(invitation.contactEmail).toLowerCase() : invitedEmail || accountEmail,
         ...(actualUsername ? { username: actualUsername } : {}),
         ...(actualLoginMethod ? { loginMethod: actualLoginMethod } : {}),
         ...(syntheticCpfEmail ? { cpfLogin: true } : {}),
         ...(cpfFallbackMatches ? { loginMethodConfigured: loginMethod || null, cpfVerifiedAt: timestamp } : {}),
         loginIdentifier: actualLoginIdentifier,
        plan: invitation.plan ?? null,
        planId: invitation.planId ?? null,
        planInterval: invitation.planInterval ?? null,
        planPrice: invitation.planPrice ?? null,
        weeklyVisitLimit: Number.isInteger(invitation.weeklyVisitLimit) ? invitation.weeklyVisitLimit : null,
        dailyEntryLimit: Number.isInteger(invitation.dailyEntryLimit) ? invitation.dailyEntryLimit : 1,
        allowedWeekdays: Array.isArray(invitation.allowedWeekdays) ? invitation.allowedWeekdays.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6) : [],
        controlIdAccessUnlimited: invitation.controlIdAccessUnlimited === true,
        registrationFee: typeof invitation.registrationFee === "number" ? invitation.registrationFee : 0,
        initialDueDate: invitation.initialDueDate ?? null,
        nextBillingDate: invitation.initialDueDate ?? null,
        discountType: invitation.discountType === "amount" || invitation.discountType === "percent" ? invitation.discountType : null,
        discountValue: typeof invitation.discountValue === "number" ? invitation.discountValue : 0,
        planStartedAt: typeof invitation.planStartedAt === "string" ? invitation.planStartedAt : new Date().toISOString().slice(0, 10),
        planEndsAt: typeof invitation.planEndsAt === "string" ? invitation.planEndsAt : invitation.initialDueDate ?? null,
        joinedAt: new Date().toISOString(),
        anatomyProfile: invitation.anatomyProfile === "feminino" ? "feminino" : "masculino",
        birthDate: invitation.birthDate ?? null,
        phone: invitation.phone ?? null,
        cpf: invitationCpf,
        address: invitation.address ?? null,
        active: true,
        accessBlocked: false,
        registrationStatus: "active",
        activationConfirmedAt: timestamp,
        activationCodeId: codeId,
        activationExpiresAt: invitation.expiresAt ?? null,
         controlIdUserId: controlIdDeviceUserId(invitation.controlIdUserId),
         controlIdGatewayId: typeof invitation.controlIdGatewayId === "string" ? invitation.controlIdGatewayId : null,
         controlIdSyncStatus: typeof invitation.controlIdSyncStatus === "string" ? invitation.controlIdSyncStatus : null,
         faceEnrolled: invitation.faceEnrolled === true,
        ...(studentSnapshot?.exists && studentSnapshot.data()?.createdAt ? { createdAt: studentSnapshot.data()?.createdAt } : { createdAt: timestamp }),
      };
      transaction.set(studentRef, studentData, { merge: true });
    } else if (role === "teacher") {
      const teacherData = {
        userId,
        name: displayName,
        email: invitedEmail || accountEmail,
        phone: invitation.phone ?? null,
        cpf: invitationCpf,
        birthDate: invitation.birthDate ?? null,
        cref: invitation.cref ?? null,
        specialty: invitation.specialty ?? null,
        active: true,
        activationCodeId: codeId,
        ...(teacherSnapshot?.exists && teacherSnapshot.data()?.createdAt ? { createdAt: teacherSnapshot.data()?.createdAt } : { createdAt: timestamp }),
      };
      transaction.set(teacherRef, teacherData, { merge: true });
    }

    transaction.set(userRef, {
      displayName: tokenName || displayName,
      email: accountEmail,
      ...(syntheticEmail ? { username: tokenName || null } : {}),
      activeAcademyId: academyId,
      academyIds,
      activationCodeId: codeId,
      ...(userSnapshot.exists && existingUser.createdAt ? { createdAt: existingUser.createdAt } : { createdAt: timestamp }),
      ...(role === "admin" && existingUser.accountType !== "developer" ? { accountType: "academy_admin" } : {}),
    }, { merge: true });

    return { academyId, role, displayName };
  });

  // A cobrança criada junto do convite é apenas vinculada ao novo usuário;
  // uma falha aqui não desfaz a ativação já concluída.
  if (result.role === "student") {
    const codeSnapshot = await codeRef.get();
    const invitation = codeSnapshot.data() ?? {};
    const chargeIds = [
      Number(invitation.planPrice ?? 0) > 0 && invitation.initialDueDate ? `registration-${codeId}` : null,
      Number(invitation.registrationFee ?? 0) > 0 ? `registration-fee-${codeId}` : null,
    ].filter((value): value is string => Boolean(value));
    await Promise.all(chargeIds.map(async (chargeId) => {
      const chargeRef = firestore.doc(`academies/${result.academyId}/monthlyCharges/${chargeId}`);
      const chargeSnapshot = await chargeRef.get();
      if (chargeSnapshot.exists) {
        await chargeRef.set({ studentId: userId, studentName: result.displayName, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
    }));
  }

  return { ok: true, academyId: result.academyId, role: result.role };
});

/**
 * Confere CPF + código antes de criar uma conta de primeira entrada por CPF.
 * Não retorna nome, e-mail ou dados da academia: o código continua sendo o
 * segredo de uso único e a confirmação final permanece em claimInvitation.
 */
export const validateCpfActivation = onCall({ region }, async (request) => {
  const payload = (request.data ?? {}) as { code?: unknown; cpf?: unknown };
  const codeId = commandText(payload.code).toUpperCase();
  if (!/^DF-[A-Z0-9]{8}$/u.test(codeId)) throw new HttpsError("invalid-argument", "Informe um código de ativação válido.");
  let cpf: string | null = null;
  try { cpf = normalizeStudentCpf(payload.cpf); }
  catch (error) { throw new HttpsError("invalid-argument", (error as Error).message); }
  if (!cpf) throw new HttpsError("invalid-argument", "Informe o CPF cadastrado pela academia.");

  const codeRef = firestore.doc(`accessCodes/${codeId}`);
  return firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(codeRef);
    if (!snapshot.exists || snapshot.data()?.active !== true || snapshot.data()?.role !== "student") {
      throw new HttpsError("failed-precondition", "O código não está disponível para primeira ativação.");
    }
    const invitation = snapshot.data() as Record<string, unknown>;
    const expiresAt = expiresAtDate(invitation.expiresAt);
    if (expiresAt && !Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() <= Date.now()) {
      throw new HttpsError("failed-precondition", "Esse código expirou. Peça à academia um novo código.");
    }
    const blockedUntil = expiresAtDate(invitation.cpfFallbackBlockedUntil);
    if (blockedUntil && blockedUntil.getTime() > Date.now()) {
      throw new HttpsError("resource-exhausted", "Muitas tentativas de CPF. Aguarde alguns minutos e tente novamente.");
    }
    let invitationCpf: string | null = null;
    try { invitationCpf = normalizeStudentCpf(invitation.cpf); }
    catch { throw new HttpsError("failed-precondition", "Este cadastro ainda não possui CPF para ativação. Peça à academia para completar o cadastro."); }
    if (!invitationCpf) throw new HttpsError("failed-precondition", "Este cadastro ainda não possui CPF para ativação. Peça à academia para completar o cadastro.");
    const attempts = Number.isInteger(invitation.cpfFallbackAttempts) ? Number(invitation.cpfFallbackAttempts) : 0;
    if (invitationCpf !== cpf) {
      const nextAttempts = attempts + 1;
      transaction.update(codeRef, {
        cpfFallbackAttempts: nextAttempts,
        ...(nextAttempts >= 5 ? { cpfFallbackBlockedUntil: new Date(Date.now() + 15 * 60 * 1000) } : {}),
        cpfFallbackLastAttemptAt: FieldValue.serverTimestamp(),
      });
      throw new HttpsError("permission-denied", "O CPF não corresponde ao código informado. Confira os dados recebidos da academia.");
    }
    if (invitation.registrationStatus === "pending_completion") {
      throw new HttpsError("failed-precondition", "A academia ainda precisa completar o cadastro antes da ativação.");
    }
    transaction.update(codeRef, { cpfFallbackValidatedAt: FieldValue.serverTimestamp() });
    return { ok: true };
  });
});

/**
 * Ajuste administrativo de créditos de IA.
 * A escrita passa exclusivamente por esta função para que o navegador nunca
 * possa escolher o saldo, o responsável ou o tenant diretamente.
 */
export const addAiCredits = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para adicionar créditos.");
  const actorId = request.auth.uid;
  const actorSnapshot = await firestore.doc(`users/${actorId}`).get();
  if (actorSnapshot.data()?.accountType !== "developer") {
    throw new HttpsError("permission-denied", "Somente o administrador da plataforma pode ajustar créditos.");
  }

  const payload = (request.data ?? {}) as AddAiCreditsPayload;
  const academyId = readString(payload.academyId, "a academia");
  const reason = readString(payload.reason, "o motivo");
  if (reason.length < 5 || reason.length > 300) {
    throw new HttpsError("invalid-argument", "O motivo deve ter entre 5 e 300 caracteres.");
  }
  const credits = Number(payload.credits);
  if (!Number.isInteger(credits) || credits < 1 || credits > 100_000) {
    throw new HttpsError("invalid-argument", "A quantidade deve ser um inteiro entre 1 e 100.000 créditos.");
  }

  const academyRef = firestore.doc(`academies/${academyId}`);
  const adjustmentRef = academyRef.collection("aiCreditAdjustments").doc();
  const auditRef = firestore.collection("auditLogs").doc();
  const actorEmail = typeof request.auth.token.email === "string" ? request.auth.token.email.slice(0, 160) : null;
  const actorName = typeof request.auth.token.name === "string" ? request.auth.token.name.slice(0, 120) : actorEmail ?? "Administrador";

  const result = await firestore.runTransaction(async (transaction) => {
    const academySnapshot = await transaction.get(academyRef);
    if (!academySnapshot.exists) throw new HttpsError("not-found", "Cliente não encontrado.");
    const data = academySnapshot.data() ?? {};
    const ledger = data.aiCredits && typeof data.aiCredits === "object" ? data.aiCredits as Record<string, unknown> : null;
    const monthly = Math.max(0, Number(data.aiCreditsMonthly ?? data.aiCreditsTotal ?? ledger?.included ?? (typeof data.aiCredits === "number" ? data.aiCredits : 0)));
    const extras = Math.max(0, Number(data.aiCreditsExtras ?? ledger?.bonus ?? 0));
    const balance = Math.max(0, Number(data.aiCreditsBalance ?? ledger?.balance ?? (typeof data.aiCredits === "number" ? data.aiCredits : monthly + extras)));
    const total = Math.max(monthly + extras, Number(data.aiCreditsTotal ?? 0));
    const nextBalance = balance + credits;
    const nextExtras = extras + credits;
    const nextTotal = monthly + nextExtras;
    const timestamp = FieldValue.serverTimestamp();

    transaction.set(academyRef, {
      aiCredits: {
        balance: nextBalance,
        bonus: nextExtras,
        included: monthly,
        renewalMonth: new Date().toISOString().slice(0, 7),
        status: "active",
        used: Math.max(0, Number(ledger?.used ?? data.aiCreditsUsed ?? 0)),
        lastAdjustmentAt: timestamp,
        lastAdjustmentBy: actorId,
      },
      aiCreditsBalance: nextBalance,
      aiCreditsMonthly: monthly,
      aiCreditsExtras: nextExtras,
      aiCreditsTotal: nextTotal,
      aiCreditsLastReason: reason,
      aiCreditsUpdatedAt: timestamp,
      aiCreditsUpdatedBy: actorId,
      updatedAt: timestamp,
      updatedBy: actorId,
    }, { merge: true });
    transaction.create(adjustmentRef, {
      type: "manual_bonus",
      credits,
      reason,
      balanceBefore: balance,
      balanceAfter: nextBalance,
      bonusBefore: extras,
      bonusAfter: nextExtras,
      createdBy: actorEmail ?? actorId,
      createdAt: timestamp,
    });
    transaction.create(auditRef, {
      academyId,
      userId: actorId,
      userName: actorName,
      userEmail: actorEmail,
      role: "developer",
      action: "central_admin_ai_credits_added",
      label: "Créditos IA adicionados",
      details: JSON.stringify({ credits, reason, balanceBefore: balance, balanceAfter: nextBalance }),
      createdAt: timestamp,
    });
    return { balance: nextBalance, total: nextTotal, extras: nextExtras };
  });

  return { ok: true, ...result };
});

/**
 * Cria um pareamento de uso único para o computador local da academia.
 * O token é devolvido somente nesta resposta e apenas o hash é persistido.
 */
export const createControlIdPairing = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para conectar a catraca.");
  const payload = (request.data ?? {}) as ControlIdPairingPayload;
  const academyId = readString(payload.academyId, "a academia");
  const uid = request.auth.uid;
  const [userSnapshot, membershipSnapshot] = await Promise.all([
    firestore.doc(`users/${uid}`).get(),
    firestore.doc(`academies/${academyId}/members/${uid}`).get(),
  ]);
  const membership = membershipSnapshot.data();
  const developer = userSnapshot.data()?.accountType === "developer";
  if (!developer && (!membershipSnapshot.exists || membership?.active !== true || membership.role !== "admin")) {
    throw new HttpsError("permission-denied", "Somente a gestão ativa pode conectar a catraca.");
  }

  const expiresInMinutes = Number(payload.expiresInMinutes ?? 15);
  if (!Number.isInteger(expiresInMinutes) || expiresInMinutes < 5 || expiresInMinutes > 30) {
    throw new HttpsError("invalid-argument", "O código deve expirar entre 5 e 30 minutos.");
  }
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashPairingToken(token);
  const pairingRef = firestore.doc(`academies/${academyId}/accessPairings/${tokenHash}`);
  const expiresAt = new Date(Date.now() + expiresInMinutes * 60_000);
  const lookupRef = firestore.doc(`controlIdPairings/${tokenHash}`);
  await firestore.runTransaction(async (transaction) => {
    transaction.set(pairingRef, {
      tokenHash,
      status: "pending",
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt,
    });
    transaction.set(lookupRef, { academyId, tokenHash, expiresAt, createdAt: FieldValue.serverTimestamp() });
  });
  return { ok: true, token, expiresAt: expiresAt.toISOString() };
});

/**
 * Endpoint consumido somente pelo gateway local. Ele não abre a catraca e
 * não recebe senha do equipamento: apenas vincula o computador à academia.
 */
export const claimControlIdPairing = onRequest({ region }, async (request, response) => {
  if (request.method !== "POST") {
    response.status(405).json({ error: "Método não permitido." });
    return;
  }
  const body = commandRecord(request.body);
  try {
    const token = pairingToken(body.token);
    const gatewayId = readString(body.gatewayId, "o identificador do gateway");
    if (!/^[A-Za-z0-9_-]{8,80}$/u.test(gatewayId)) {
      response.status(400).json({ error: "Identificador do gateway inválido." });
      return;
    }
    const deviceUrl = privateDeviceUrl(body.deviceUrl);
    const port = Number(body.devicePort ?? 80);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      response.status(400).json({ error: "Porta da catraca inválida." });
      return;
    }
    const model = commandText(body.model).slice(0, 80) || "Control iD";
    const firmware = commandText(body.firmware).slice(0, 80) || null;
    const tokenHash = hashPairingToken(token);
    const generatedGatewaySecret = randomBytes(48).toString("base64url");
    const gatewaySecretHash = hashGatewaySecret(generatedGatewaySecret);
    const generatedOnlineToken = randomBytes(48).toString("base64url");
    const onlineTokenHash = hashControlIdOnlineToken(generatedOnlineToken);
    const onlineEndpoint = `${controlIdFunctionsBaseUrl}/controlIdOnline/${generatedOnlineToken}`;
    // O token não carrega o tenant. A busca por hash usa uma coleção raiz
    // auxiliar para que o gateway local não precise conhecer a academia.
    const lookupRef = firestore.doc(`controlIdPairings/${tokenHash}`);
    const result = await firestore.runTransaction(async (transaction) => {
      const lookupSnapshot = await transaction.get(lookupRef);
      if (!lookupSnapshot.exists) throw new Error("pairing_not_found");
      const lookup = lookupSnapshot.data() ?? {};
      const academyId = commandText(lookup.academyId);
      if (!academyId) throw new Error("pairing_not_found");
      const academyPairingRef = firestore.doc(`academies/${academyId}/accessPairings/${tokenHash}`);
      const pairingSnapshot = await transaction.get(academyPairingRef);
      if (!pairingSnapshot.exists) throw new Error("pairing_not_found");
      const pairing = pairingSnapshot.data() ?? {};
      const expiresAt = expiresAtDate(pairing.expiresAt);
      if (pairing.status !== "pending" || !expiresAt || expiresAt.getTime() <= Date.now()) throw new Error("pairing_expired");
      const deviceRef = firestore.doc(`academies/${academyId}/accessDevices/${gatewayId}`);
      const gatewayLookupRef = firestore.doc(`controlIdGateways/${gatewayId}`);
      const onlineLookupRef = firestore.doc(`controlIdOnlineTokens/${onlineTokenHash}`);
      const existingDeviceSnapshot = await transaction.get(deviceRef);
      const now = new Date().toISOString();
      const previousOnlineTokenHash = commandText(existingDeviceSnapshot.data()?.controlIdOnlineTokenHash);
      if (previousOnlineTokenHash && previousOnlineTokenHash !== onlineTokenHash) {
        transaction.set(firestore.doc(`controlIdOnlineTokens/${previousOnlineTokenHash}`), { status: "revoked", revokedAt: now, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
      transaction.set(deviceRef, {
        gatewayId,
        status: "paired",
        deviceUrl,
        devicePort: port,
        model,
        firmware,
        accessCommandsEnabled: false,
        pairingId: tokenHash,
        gatewaySecretHash,
        gatewayProtocolVersion: 1,
        controlIdOnlineMode: "pro",
        controlIdOnlineTokenHash: onlineTokenHash,
        controlIdOnlineEndpoint: onlineEndpoint,
        controlIdPushEnabled: false,
        accessSyncStatus: "ready",
        pairedAt: now,
        lastSeenAt: now,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      transaction.set(gatewayLookupRef, { academyId, gatewayId, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      transaction.set(onlineLookupRef, { academyId, gatewayId, status: "active", createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      transaction.update(academyPairingRef, { status: "claimed", gatewayId, claimedAt: now });
      transaction.delete(lookupRef);
      return { academyId, gatewayId };
    });
    response.json({ ok: true, ...result, gatewaySecret: generatedGatewaySecret, onlineEndpoint, accessCommandsEnabled: false });
  } catch (error) {
    if (error instanceof HttpsError) {
      response.status(400).json({ error: error.message });
      return;
    }
    if (error instanceof Error && error.message === "pairing_expired") {
      response.status(410).json({ error: "O código de pareamento expirou ou já foi utilizado." });
      return;
    }
    if (error instanceof Error && error.message === "pairing_not_found") {
      response.status(404).json({ error: "Código de pareamento não encontrado." });
      return;
    }
    console.error("controlid_pairing_claim_failed", error);
    response.status(500).json({ error: "Não foi possível concluir o pareamento agora." });
  }
});

type ControlIdStudentData = {
  name?: unknown;
  invitedName?: unknown;
  activationCodeId?: unknown;
  controlIdUserId?: unknown;
  controlIdSyncStatus?: unknown;
  active?: unknown;
  accessBlocked?: unknown;
  controlIdAccessUnlimited?: unknown;
  dailyEntryLimit?: unknown;
  weeklyVisitLimit?: unknown;
  allowedWeekdays?: unknown;
};

function controlIdRegistration(studentId: string, student: ControlIdStudentData, role: "student" | "teacher" = "student") {
  const fromInvitation = commandText(student.activationCodeId).toUpperCase();
  const fallback = studentId.replace(/[^A-Za-z0-9_-]/gu, "").slice(0, 48);
  if (role === "teacher") return (`PROF-${fallback || studentId.slice(0, 48)}`).slice(0, 64);
  return (fromInvitation || fallback || `FIT-${studentId.slice(0, 12)}`).slice(0, 64);
}

function controlIdStudentName(student: ControlIdStudentData) {
  return (commandText(student.name) || commandText(student.invitedName) || "Usuário").slice(0, 120);
}

type ControlIdRecord = { ref: DocumentReference; data: ControlIdStudentData; kind: "student" | "pending" | "invite" | "teacher" };

async function resolveControlIdRecord(academyId: string, recordId: string): Promise<ControlIdRecord | null> {
  const studentRef = firestore.doc(`academies/${academyId}/students/${recordId}`);
  const studentSnapshot = await studentRef.get();
  if (studentSnapshot.exists) return { ref: studentRef, data: studentSnapshot.data() ?? {}, kind: "student" };
  const teacherRef = firestore.doc(`academies/${academyId}/teachers/${recordId}`);
  const teacherSnapshot = await teacherRef.get();
  if (teacherSnapshot.exists) return { ref: teacherRef, data: teacherSnapshot.data() ?? {}, kind: "teacher" };
  const pendingRef = firestore.doc(`academies/${academyId}/pendingStudents/${recordId}`);
  const pendingSnapshot = await pendingRef.get();
  if (pendingSnapshot.exists) return { ref: pendingRef, data: pendingSnapshot.data() ?? {}, kind: "pending" };
  const inviteRef = firestore.doc(`accessCodes/${recordId}`);
  const inviteSnapshot = await inviteRef.get();
  if (inviteSnapshot.exists && inviteSnapshot.data()?.academyId === academyId && inviteSnapshot.data()?.role === "student" && inviteSnapshot.data()?.active === true) {
    return { ref: inviteRef, data: inviteSnapshot.data() ?? {}, kind: "invite" };
  }
  return null;
}

function controlIdCommandId(registration: string) {
  return `user-${createHash("sha256").update(registration).digest("hex").slice(0, 40)}`;
}

async function persistControlIdSyncResult(academyId: string, recordId: string, gatewayId: string, deviceUserId: number) {
  const values = { controlIdUserId: deviceUserId, controlIdGatewayId: gatewayId, controlIdSyncStatus: "synced", controlIdSyncedAt: FieldValue.serverTimestamp() };
  const record = await resolveControlIdRecord(academyId, recordId);
  if (record) await record.ref.set(values, { merge: true });
  // O convite continua sendo a fonte usada na ativação. Mantê-lo atualizado
  // evita perder o ID quando um aluno entra na catraca antes de ativar o app.
  if (record?.kind === "pending") {
    const inviteRef = firestore.doc(`accessCodes/${recordId}`);
    const inviteSnapshot = await inviteRef.get();
    if (inviteSnapshot.exists && inviteSnapshot.data()?.academyId === academyId) await inviteRef.set(values, { merge: true });
  } else if (record?.kind === "invite") {
    const pendingRef = firestore.doc(`academies/${academyId}/pendingStudents/${recordId}`);
    const pendingSnapshot = await pendingRef.get();
    if (pendingSnapshot.exists) await pendingRef.set(values, { merge: true });
  }
  if (record?.kind === "student" || record?.kind === "teacher") return;
  // O aluno pode ativar o app enquanto o equipamento ainda responde ao comando
  // do convite. Sem levar o ID para o aluno, a próxima sincronização criaria um
  // segundo usuário, sem rosto, com a mesma matrícula.
  const activated = await firestore.collection(`academies/${academyId}/students`).where("activationCodeId", "==", recordId).limit(1).get();
  const student = activated.docs[0];
  if (student && controlIdDeviceUserId(student.data().controlIdUserId) === null) await student.ref.set(values, { merge: true });
}

/** Um ID já usado por outro cadastro nunca pode ser reaproveitado. */
async function controlIdUserHasOtherOwner(academyId: string, recordId: string, activationCodeId: unknown, deviceUserId: number) {
  const code = commandText(activationCodeId) || recordId;
  const owners = await Promise.all(["students", "teachers", "pendingStudents"].map((name) =>
    firestore.collection(`academies/${academyId}/${name}`).where("controlIdUserId", "==", deviceUserId).get()));
  return owners.some((snapshot) => snapshot.docs.some((item) => item.id !== recordId && item.id !== code && item.data().activationCodeId !== code));
}

async function queueControlIdStudentSyncForDevices(academyId: string, studentId: string, student: ControlIdStudentData, recordRef?: DocumentReference, role: "student" | "teacher" = "student") {
  const deviceSnapshot = await firestore.collection(`academies/${academyId}/accessDevices`).where("status", "==", "paired").get();
  const devices = deviceSnapshot.docs.filter((device) => {
    const data = device.data() ?? {};
    const localReady = typeof data.gatewaySecretHash === "string" && data.gatewaySecretHash.length >= 64;
    const onlineReady = typeof data.controlIdOnlineTokenHash === "string" && data.controlIdOnlineTokenHash.length >= 64;
    return localReady || onlineReady;
  });
  if (devices.length === 0) return { queued: 0, registration: controlIdRegistration(studentId, student, role) };
  const registration = controlIdRegistration(studentId, student, role);
  const name = controlIdStudentName(student);
  const active = student.active !== false && student.accessBlocked !== true;
  const payload = {
    operation: "upsert_user",
    studentId,
    role,
    registration,
    name,
    active,
    deviceUserId: controlIdDeviceUserId(student.controlIdUserId),
    // O equipamento usa end_time para expirar o usuário bloqueado. O gateway
    // nunca recebe e-mail, CPF, foto, PIN ou qualquer outro dado sensível.
    endTime: active ? 0 : Math.floor(Date.now() / 1000),
  };
  const commandId = controlIdCommandId(registration);
  let queued = 0;
  for (const device of devices) {
    const commandRef = device.ref.collection("commands").doc(commandId);
    const known = payload.deviceUserId === null ? knownDeviceUserId((await commandRef.get()).data()) : null;
    if (known !== null && !(await controlIdUserHasOtherOwner(academyId, studentId, student.activationCodeId, known))) payload.deviceUserId = known;
    const created = await firestore.runTransaction(async (transaction) => {
      const current = await transaction.get(commandRef);
      const status = current.data()?.status;
      // Comando ainda não buscado: leva os dados mais novos, senão a catraca
      // receberia o nome ou o bloqueio antigo.
      if (status === "pending") { transaction.update(commandRef, { payload, updatedAt: FieldValue.serverTimestamp() }); return true; }
      if (status === "claimed") {
        const sent = commandRecord(current.data()?.payload);
        const unchanged = sent.name === payload.name && sent.active === payload.active;
        // Sem o ID do equipamento, reenviar poderia duplicar o usuário nele.
        if (unchanged || payload.deviceUserId === null) return false;
      }
      transaction.set(commandRef, {
        type: "upsert_user",
        status: "pending",
        payload,
        createdAt: FieldValue.serverTimestamp(),
        attempts: 0,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });
      transaction.set(device.ref, { accessSyncStatus: "queued", accessSyncQueuedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return true;
    });
    queued += created ? 1 : 0;
  }
  // O comando só foi colocado na fila neste ponto. O vínculo não pode ser
  // tratado como confirmado até o gateway devolver o ID criado/atualizado no
  // equipamento (o retorno é processado nas rotas de resultado acima).
  const targetRef = recordRef ?? (await resolveControlIdRecord(academyId, studentId))?.ref;
  if (targetRef) await targetRef.set({
    controlIdSyncStatus: "queued",
    controlIdSyncQueuedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { queued: queued || devices.length, registration };
}

async function authenticateControlIdGateway(request: { get(name: string): string | undefined }, body: Record<string, unknown>) {
  const id = gatewayId(body.gatewayId);
  const secret = gatewaySecret(body.gatewaySecret || request.get("x-orquestra-gateway-secret"));
  const lookupSnapshot = await firestore.doc(`controlIdGateways/${id}`).get();
  if (!lookupSnapshot.exists) throw new Error("gateway_unauthorized");
  const lookup = lookupSnapshot.data() ?? {};
  const academyId = commandText(lookup.academyId);
  if (!academyId) throw new Error("gateway_unauthorized");
  const deviceRef = firestore.doc(`academies/${academyId}/accessDevices/${id}`);
  const deviceSnapshot = await deviceRef.get();
  const expected = commandText(deviceSnapshot.data()?.gatewaySecretHash);
  if (!deviceSnapshot.exists || !expected || !commandSecretMatches(hashGatewaySecret(secret), expected)) throw new Error("gateway_unauthorized");
  if (deviceSnapshot.data()?.status !== "paired") throw new Error("gateway_disabled");
  await deviceRef.set({ lastSeenAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { gatewayId: id, academyId, deviceRef };
}

function controlIdOnlineRoute(request: { path?: string }) {
  const segments = String(request.path ?? "").split("/").filter(Boolean);
  const operation = segments.at(-1) ?? "";
  const token = operation === "catra_event" ? segments.at(-4) ?? "" : segments.at(-2) ?? "";
  if (!/^(?:push|result|session_is_valid\.fcgi|device_is_alive\.fcgi|new_user_identified\.fcgi|new_pin\.fcgi|new_qrcode\.fcgi|catra_event)$/u.test(operation)) throw new Error("online_route_invalid");
  return { operation, token: controlIdOnlineToken(token) };
}

function controlIdOnlineEventId(gatewayId: string, uuid: string) {
  return `online-${gatewayId}-${uuid.replace(/[^A-Za-z0-9_-]/gu, "_").slice(0, 120)}`;
}

async function authenticateControlIdOnline(request: { path?: string }, body: Record<string, unknown>) {
  const route = controlIdOnlineRoute(request);
  const lookupSnapshot = await firestore.doc(`controlIdOnlineTokens/${hashControlIdOnlineToken(route.token)}`).get();
  if (!lookupSnapshot.exists || lookupSnapshot.data()?.status !== "active") throw new Error("online_unauthorized");
  const lookup = lookupSnapshot.data() ?? {};
  const academyId = commandText(lookup.academyId);
  const gatewayId = commandText(lookup.gatewayId);
  if (!academyId || !gatewayId) throw new Error("online_unauthorized");
  const deviceRef = firestore.doc(`academies/${academyId}/accessDevices/${gatewayId}`);
  const deviceSnapshot = await deviceRef.get();
  if (!deviceSnapshot.exists || deviceSnapshot.data()?.status !== "paired" || deviceSnapshot.data()?.controlIdOnlineTokenHash !== hashControlIdOnlineToken(route.token)) throw new Error("online_unauthorized");
  const deviceId = commandText(body.device_id);
  const configuredDeviceId = commandText(deviceSnapshot.data()?.controlIdDeviceId);
  if (configuredDeviceId && deviceId && configuredDeviceId !== deviceId) throw new Error("online_device_mismatch");
  await deviceRef.set({ ...(deviceId && !configuredDeviceId ? { controlIdDeviceId: deviceId } : {}), controlIdOnlineLastSeenAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { ...route, academyId, gatewayId, deviceRef };
}

function onlineUserValue(payload: Record<string, unknown>) {
  const registration = commandText(payload.registration).slice(0, 64);
  const name = (commandText(payload.name) || "Aluno").slice(0, 120);
  const endTime = Number.isInteger(Number(payload.endTime)) ? Math.max(0, Number(payload.endTime)) : 0;
  return { registration, name, begin_time: 0, end_time: endTime };
}

function onlinePushCommand(commandId: string, payload: Record<string, unknown>) {
  const value = onlineUserValue(payload);
  const deviceUserId = Number(payload.deviceUserId);
  const hasDeviceUserId = Number.isInteger(deviceUserId) && deviceUserId > 0;
  return {
    uuid: commandId,
    verb: "POST",
    endpoint: hasDeviceUserId ? "create_or_modify_objects" : "create_objects",
    body: hasDeviceUserId ? { object: "users", values: [{ id: deviceUserId, ...value }] } : { object: "users", values: [value] },
    contentType: "application/json",
  };
}

function parseOnlineCommandResponse(value: unknown) {
  if (typeof value === "string") {
    try { return commandRecord(JSON.parse(value)); } catch { return {}; }
  }
  return commandRecord(value);
}

function onlineResultDeviceUserId(result: Record<string, unknown>) {
  const ids = result.ids;
  return Array.isArray(ids) && Number.isInteger(Number(ids[0])) && Number(ids[0]) > 0 ? Number(ids[0]) : null;
}

async function claimControlIdOnlineCommand(deviceRef: FirebaseFirestore.DocumentReference, deviceId: string, uuid: string) {
  const pendingSnapshot = await deviceRef.collection("commands").where("status", "==", "pending").limit(10).get();
  for (const item of pendingSnapshot.docs) {
    const claimed = await firestore.runTransaction(async (transaction) => {
      const current = await transaction.get(item.ref);
      if (!current.exists || current.data()?.status !== "pending") return null;
      const expiresAt = expiresAtDate(current.data()?.expiresAt);
      if (expiresAt && expiresAt.getTime() <= Date.now()) {
        transaction.update(item.ref, { status: "expired", expiredAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
        return null;
      }
      transaction.update(item.ref, { status: "claimed", claimedAt: FieldValue.serverTimestamp(), claimedBy: `online:${deviceId}`, pushUuid: uuid, attempts: Number(current.data()?.attempts ?? 0) + 1 });
      return { id: item.id, ...(current.data() ?? {}) };
    });
    if (claimed) return claimed;
  }
  return null;
}

const controlIdAccessMessages: Record<string, string> = {
  allowed: "Acesso autorizado.",
  student_not_linked: "Acesso bloqueado. Vincule este usuário ao cadastro do Orquestra Fit.",
  student_inactive: "Acesso bloqueado. Cadastro do aluno inativo.",
  access_blocked: "Acesso bloqueado. Regularize a situação do aluno.",
  weekday_not_allowed: "Acesso bloqueado. Este não é um dia permitido para o plano.",
  daily_limit_reached: "Acesso bloqueado. O limite diário de entrada já foi utilizado.",
  weekly_limit_reached: "Acesso bloqueado. O limite semanal de entradas já foi atingido.",
};

function attendanceDateTime(value: unknown) {
  const date = value && typeof value === "object" && "toDate" in value && typeof (value as { toDate?: unknown }).toDate === "function"
    ? (value as { toDate: () => Date }).toDate()
    : value instanceof Date ? value : new Date(String(value ?? ""));
  if (Number.isNaN(date.getTime())) return { date: todayInSaoPaulo(), time: null as string | null };
  const dateKey = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(date);
  return { date: dateKey, time };
}

function attendanceSignalId(source: AttendanceSignalSource, studentId: string, date: string) {
  return `signal-${source}-${studentId}-${date}`.replace(/[^A-Za-z0-9_-]/gu, "-").slice(0, 140);
}

async function writeAttendanceSignal({
  academyId,
  studentId,
  studentName,
  source,
  sourceRef,
  occurredAt,
  label,
  note,
}: {
  academyId: string;
  studentId: string;
  studentName: string;
  source: AttendanceSignalSource;
  sourceRef: string;
  occurredAt: unknown;
  label: string;
  note?: string | null;
}) {
  const when = attendanceDateTime(occurredAt);
  const ref = firestore.doc(`academies/${academyId}/attendance/${attendanceSignalId(source, studentId, when.date)}`);
  await ref.set({
    studentId,
    studentName: studentName.slice(0, 160),
    classId: null,
    className: label,
    date: when.date,
    time: when.time,
    status: "present",
    source,
    sourceRef: sourceRef.slice(0, 180),
    sourceLabel: label,
    note: note ? note.slice(0, 300) : null,
    updatedAt: FieldValue.serverTimestamp(),
    ...(source === "controlid" ? { controlIdConfirmedAt: FieldValue.serverTimestamp() } : {}),
  }, { merge: true });
  return when.date;
}

async function respondToControlIdIdentification(gateway: { academyId: string; gatewayId: string }, body: Record<string, unknown>) {
  const userId = Number(body.user_id);
  const studentSnapshot = Number.isInteger(userId) ? await firestore.collection(`academies/${gateway.academyId}/students`).where("controlIdUserId", "==", userId).limit(1).get() : null;
  let student = studentSnapshot?.docs[0] ?? null;
  if (!student && Number.isInteger(userId)) {
    const pendingSnapshot = await firestore.collection(`academies/${gateway.academyId}/pendingStudents`).where("controlIdUserId", "==", userId).limit(1).get();
    student = pendingSnapshot.docs[0] ?? null;
  }
  if (!student && Number.isInteger(userId)) {
    const inviteSnapshot = await firestore.collection("accessCodes").where("academyId", "==", gateway.academyId).where("controlIdUserId", "==", userId).limit(1).get();
    student = inviteSnapshot.docs[0] ?? null;
  }
  const teacherSnapshot = !student && Number.isInteger(userId) ? await firestore.collection(`academies/${gateway.academyId}/teachers`).where("controlIdUserId", "==", userId).limit(1).get() : null;
  const teacher = teacherSnapshot?.docs[0] ?? null;
  const subject = student ?? teacher;
  const isTeacher = Boolean(teacher && !student);
  const studentName = commandText(subject?.data()?.name) || commandText(body.user_name) || (isTeacher ? "Professor" : "Aluno");
  const deviceData = await gatewayDeviceData(gateway.academyId, gateway.gatewayId);
  const direction = commandText(deviceData.controlIdTurnstileDirection) === "anticlockwise" ? "anticlockwise" : "clockwise";
  const authorizationAction = controlIdAuthorizationAction(deviceData, direction);
  const uuid = commandText(body.uuid);
  const eventId = controlIdOnlineEventId(gateway.gatewayId, uuid || `${userId}-${Date.now()}`);
  const now = new Date();
  const date = controlIdAccessDate(now);
  const eventRef = firestore.doc(`academies/${gateway.academyId}/accessEvents/${eventId}`);
  const decision = await firestore.runTransaction(async (transaction) => {
    const existingEvent = await transaction.get(eventRef);
    if (existingEvent.exists) {
      const existing = existingEvent.data() ?? {};
      const existingReason = commandText(existing.accessReason) || (Number(existing.event) === 7 ? "allowed" : "student_not_linked");
      return { allowed: Number(existing.event) === 7, reason: existingReason, dailyEntryLimit: Number(existing.dailyEntryLimit ?? 1), weeklyVisitLimit: typeof existing.weeklyVisitLimit === "number" ? existing.weeklyVisitLimit : null, allowedWeekdays: normalizeAllowedWeekdays(existing.allowedWeekdays) };
    }

    if (isTeacher && teacher) {
      const teacherInTransaction = await transaction.get(teacher.ref);
      const teacherData = teacherInTransaction.exists ? teacherInTransaction.data() ?? {} : null;
      const allowed = Boolean(teacherData && teacherData.active !== false && teacherData.accessBlocked !== true);
      transaction.set(eventRef, {
        gatewayId: gateway.gatewayId,
        deviceLogId: eventId,
        event: allowed ? 7 : 6,
        accessReason: allowed ? "allowed" : teacherData?.active === false ? "student_inactive" : "access_blocked",
        dailyEntryLimit: 0,
        weeklyVisitLimit: null,
        allowedWeekdays: [],
        dateKey: date.dateKey,
        weekKey: date.weekKey,
        dailyEntryCount: 0,
        weeklyEntryCount: 0,
        userId: Number.isInteger(userId) ? userId : null,
        teacherId: teacher.id,
        subjectRole: "teacher",
        studentId: null,
        studentName,
        occurredAt: now.toISOString(),
        deviceOccurredAt: Number.isFinite(Number(body.time)) ? new Date(Number(body.time) * 1000).toISOString() : null,
        source: "controlid-online",
        receivedAt: FieldValue.serverTimestamp(),
        identifierId: Number.isInteger(Number(body.identifier_id)) ? Number(body.identifier_id) : null,
      }, { merge: true });
      if (allowed) transaction.set(teacher.ref, { lastAccessAt: FieldValue.serverTimestamp(), lastAccessSource: "controlid-online", lastAccessEvent: "granted" }, { merge: true });
      return { allowed, reason: allowed ? "allowed" : (teacherData?.active === false ? "student_inactive" : "access_blocked"), dailyEntryLimit: 0, weeklyVisitLimit: null, allowedWeekdays: [] };
    }

    const studentInTransaction = student ? await transaction.get(student.ref) : null;
    const studentData = studentInTransaction?.exists ? studentInTransaction.data() ?? {} : null;
    const dailyRef = student ? student.ref.collection("accessDays").doc(date.dateKey) : null;
    const weeklyRef = student ? student.ref.collection("accessWeeks").doc(date.weekKey) : null;
    const dailySnapshot = dailyRef ? await transaction.get(dailyRef) : null;
    const dailyCount = Number(dailySnapshot?.data()?.entries ?? 0);
    const nextWeek = new Date(`${date.weekKey}T00:00:00.000Z`);
    nextWeek.setUTCDate(nextWeek.getUTCDate() + 7);
    const nextWeekKey = nextWeek.toISOString().slice(0, 10);
    const weeklyDaysSnapshot = student
      ? await transaction.get(student.ref.collection("accessDays").where("dateKey", ">=", date.weekKey).where("dateKey", "<", nextWeekKey))
      : null;
    // Os contadores anteriores somavam autorizações de entrada e saída.
    // Recalcular por dias com acesso evita carregar essa inflação adiante.
    const weeklyCount = weeklyDaysSnapshot?.docs.filter((item) => Number(item.data()?.entries ?? 0) > 0).length ?? 0;
    const result = evaluateControlIdAccess(studentData, { dailyCount, weeklyCount }, date);
    const countedVisit = result.allowed && dailyCount <= 0;
    const occurredAt = now.toISOString();
    transaction.set(eventRef, {
      gatewayId: gateway.gatewayId,
      deviceLogId: eventId,
      event: result.allowed ? 7 : 6,
      accessReason: result.reason,
      turnstileStatus: result.allowed ? "authorization_pending" : null,
      dailyEntryLimit: result.dailyEntryLimit,
      weeklyVisitLimit: result.weeklyVisitLimit,
      allowedWeekdays: result.allowedWeekdays,
      dateKey: date.dateKey,
      weekKey: date.weekKey,
      dailyEntryCount: dailyCount,
      weeklyEntryCount: weeklyCount,
      countedVisit,
      userId: Number.isInteger(userId) ? userId : null,
      studentId: student?.id ?? null,
      studentName,
      occurredAt,
      deviceOccurredAt: Number.isFinite(Number(body.time)) ? new Date(Number(body.time) * 1000).toISOString() : null,
      source: "controlid-online",
      receivedAt: FieldValue.serverTimestamp(),
      identifierId: Number.isInteger(Number(body.identifier_id)) ? Number(body.identifier_id) : null,
    }, { merge: true });
    if (countedVisit && student && dailyRef && weeklyRef) {
      transaction.set(dailyRef, { dateKey: date.dateKey, entries: 1, lastAccessAt: FieldValue.serverTimestamp(), gatewayId: gateway.gatewayId }, { merge: true });
      transaction.set(weeklyRef, { weekKey: date.weekKey, entries: weeklyCount + 1, lastAccessAt: FieldValue.serverTimestamp(), gatewayId: gateway.gatewayId }, { merge: true });
      transaction.set(student.ref, { lastAccessAt: FieldValue.serverTimestamp(), lastAccessSource: "controlid-online", lastAccessEvent: "granted", lastAccessDateKey: date.dateKey, lastAccessWeekKey: date.weekKey }, { merge: true });
      // A identificação é apenas uma autorização. A presença será gravada
      // quando o Monitor confirmar o giro físico da catraca.
    }
    return result;
  });
  const message = controlIdAccessMessages[decision.reason] ?? "Acesso bloqueado. Regularize com a administração.";
  return { result: { event: decision.allowed ? 7 : 6, user_id: Number.isInteger(userId) ? userId : null, user_name: studentName, user_image: false, portal_id: 1, actions: decision.allowed ? [authorizationAction] : [], message } };
}

async function gatewayDeviceData(academyId: string, gatewayId: string) {
  const snapshot = await firestore.doc(`academies/${academyId}/accessDevices/${gatewayId}`).get();
  return snapshot.data() ?? {};
}

function controlIdAuthorizationAction(deviceData: Record<string, unknown>, direction: "clockwise" | "anticlockwise") {
  const model = commandText(deviceData.model).toLowerCase().replace(/[\s_-]+/gu, "");
  // iDFace não controla o giro diretamente: a liberação passa pelo MAE/SecBox.
  // A ação catra é exclusiva dos controladores iDBlock.
  if (model === "idface" || model === "idfacemax" || model === "idflex" || model === "idaccesspro" || model === "idaccessnano") {
    return { action: "sec_box", parameters: "id=65793, reason=1" };
  }
  return { action: "catra", parameters: `allow=${direction}` };
}

/**
 * Endpoint público usado pelo modo Online Pro e pelo Push da Control iD.
 * O token exclusivo do equipamento fica no caminho da URL; nenhum dado de
 * mensalidade, PIN ou biometria é enviado ao equipamento por este endpoint.
 */
export const controlIdOnline = onRequest({ region }, async (request, response) => {
  try {
    const body = requestBodyRecord(request.body);
    const gateway = await authenticateControlIdOnline(request, body);
    if (gateway.operation === "session_is_valid.fcgi" || gateway.operation === "device_is_alive.fcgi") {
      response.status(200).send("");
      return;
    }
    if (gateway.operation === "push" && request.method === "GET") {
      const uuid = commandText(request.query.uuid) || randomUUID();
      const deviceId = commandText(request.query.deviceId) || "unknown";
      await gateway.deviceRef.set({ controlIdPushEnabled: true, controlIdOnlineStatus: "online", controlIdOnlineLastPushAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      const command = await claimControlIdOnlineCommand(gateway.deviceRef, deviceId, uuid);
      const commandRecordValue = command ? commandRecord(command as unknown) : null;
      response.status(200).json(commandRecordValue ? onlinePushCommand(String(commandRecordValue.id), commandRecord(commandRecordValue.payload)) : {});
      return;
    }
    if (gateway.operation === "result" && request.method === "POST") {
      const uuid = commandText(request.query.uuid) || commandText(body.uuid);
      const resultSnapshot = uuid ? await gateway.deviceRef.collection("commands").where("pushUuid", "==", uuid).limit(1).get() : null;
      const command = resultSnapshot?.docs[0];
      if (command && command.data()?.status === "claimed") {
        const failed = Boolean(commandText(body.error));
        const result = parseOnlineCommandResponse(body.response);
        const resultDeviceUserId = onlineResultDeviceUserId(result);
        await command.ref.set({ status: failed ? "failed" : "succeeded", result: { ok: !failed, deviceUserId: resultDeviceUserId, error: commandText(body.error).slice(0, 240) || null }, completedAt: FieldValue.serverTimestamp() }, { merge: true });
        const payload = commandRecord(command.data()?.payload);
        const studentId = commandText(payload.studentId);
        const deviceUserId = resultDeviceUserId ?? Number(payload.deviceUserId);
         if (!failed && studentId && Number.isInteger(deviceUserId) && deviceUserId > 0) await persistControlIdSyncResult(gateway.academyId, studentId, gateway.gatewayId, deviceUserId);
      }
      response.status(200).send("");
      return;
    }
    if ((gateway.operation === "new_user_identified.fcgi" || gateway.operation === "new_pin.fcgi" || gateway.operation === "new_qrcode.fcgi") && request.method === "POST") {
      response.status(200).json(await respondToControlIdIdentification(gateway, body));
      return;
    }
    if (gateway.operation === "catra_event" && request.method === "POST") {
      const turnstileEvent = commandRecord(body.event);
      const eventName = commandText(turnstileEvent.name).toUpperCase().replace(/[ _-]+/gu, " ");
      const eventType = Number(turnstileEvent.type);
      const direction = controlIdTurnstileDirection(eventName, eventType);
      const turnstileStatus = direction !== "unknown"
        ? "passed"
        : /GIVE UP|WITHDRAW|DESIST/u.test(eventName) || eventType === 13 ? "gave_up" : "unrecognized";
      const uuid = commandText(turnstileEvent.uuid);
      if (!uuid || turnstileStatus === "unrecognized") {
        response.status(200).json({ ok: true, matched: false });
        return;
      }
      const eventRef = firestore.doc(`academies/${gateway.academyId}/accessEvents/${controlIdOnlineEventId(gateway.gatewayId, uuid)}`);
      const eventTime = Number(turnstileEvent.time ?? body.time);
      const occurredAt = Number.isFinite(eventTime) && eventTime > 0 ? new Date(eventTime * 1000) : new Date();
      const confirmation = await firestore.runTransaction(async (transaction) => {
        const eventSnapshot = await transaction.get(eventRef);
        const accessEvent = eventSnapshot.data() ?? {};
        const studentId = commandText(accessEvent.studentId);
        if (!eventSnapshot.exists || Number(accessEvent.event) !== 7 || !studentId) return { matched: false, studentId: "", studentName: "", status: turnstileStatus };
        const existingStatus = commandText(accessEvent.turnstileStatus);
        if (existingStatus === "passed" || existingStatus === "gave_up") return { matched: true, studentId, studentName: commandText(accessEvent.studentName) || "Aluno", status: existingStatus, direction: commandText(accessEvent.turnstileDirection) || direction };
        if (turnstileStatus === "gave_up" && accessEvent.countedVisit !== false) {
          const dateKey = commandText(accessEvent.dateKey);
          const weekKey = commandText(accessEvent.weekKey);
          const dayRef = firestore.doc(`academies/${gateway.academyId}/students/${studentId}/accessDays/${dateKey}`);
          const weekRef = firestore.doc(`academies/${gateway.academyId}/students/${studentId}/accessWeeks/${weekKey}`);
          const [daySnapshot, weekSnapshot] = await Promise.all([transaction.get(dayRef), transaction.get(weekRef)]);
          transaction.set(dayRef, { entries: Math.max(0, Number(daySnapshot.data()?.entries ?? 0) - 1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          transaction.set(weekRef, { entries: Math.max(0, Number(weekSnapshot.data()?.entries ?? 0) - 1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        }
        transaction.set(eventRef, { turnstileStatus, turnstileDirection: direction, turnstileEventName: eventName.slice(0, 80), turnstileEventAt: occurredAt.toISOString(), turnstileEventReceivedAt: FieldValue.serverTimestamp(), controlIdAccessEventId: Number.isInteger(Number(body.access_event_id)) ? Number(body.access_event_id) : null }, { merge: true });
        return { matched: true, studentId, studentName: commandText(accessEvent.studentName) || "Aluno", status: turnstileStatus, direction };
      });
      if (confirmation.matched && confirmation.status === "passed" && confirmation.direction === "entry") {
        await writeAttendanceSignal({ academyId: gateway.academyId, studentId: confirmation.studentId, studentName: confirmation.studentName, source: "controlid", sourceRef: eventRef.id, occurredAt, label: "Entrada confirmada pela catraca" });
      }
      response.status(200).json({ ok: true, matched: confirmation.matched, turnstileStatus: confirmation.status, direction: confirmation.direction ?? direction });
      return;
    }
    response.status(405).json({ error: "Operação não permitida." });
  } catch (error) {
    const status = error instanceof Error && error.message === "online_device_mismatch" ? 403 : 401;
    response.status(status).json({ error: "Equipamento online não autorizado." });
  }
});

/**
 * Retorna comandos pendentes ao gateway local, sem expor o equipamento à
 * internet. O gateway só recebe operações de sincronização de usuário nesta
 * etapa; abertura remota continua desativada.
 */
export const controlIdGatewayPull = onRequest({ region }, async (request, response) => {
  if (request.method !== "POST") { response.status(405).json({ error: "Método não permitido." }); return; }
  try {
    const body = commandRecord(request.body);
    const gateway = await authenticateControlIdGateway(request, body);
    const snapshot = await gateway.deviceRef.collection("commands").where("status", "==", "pending").limit(20).get();
    const commands: Array<Record<string, unknown>> = [];
    for (const item of snapshot.docs) {
      const claimed = await firestore.runTransaction(async (transaction) => {
        const current = await transaction.get(item.ref);
        if (!current.exists || current.data()?.status !== "pending") return null;
        const expiresAt = expiresAtDate(current.data()?.expiresAt);
        if (expiresAt && expiresAt.getTime() <= Date.now()) {
          transaction.update(item.ref, { status: "expired", expiredAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
          return null;
        }
        transaction.update(item.ref, { status: "claimed", claimedAt: FieldValue.serverTimestamp(), claimedBy: gateway.gatewayId, attempts: Number(current.data()?.attempts ?? 0) + 1 });
        return { id: item.id, ...(current.data() ?? {}) };
      });
      if (claimed) commands.push(claimed);
    }
    response.json({ ok: true, gatewayId: gateway.gatewayId, academyId: gateway.academyId, commands });
  } catch (error) {
    response.status(error instanceof Error && error.message === "gateway_disabled" ? 403 : 401).json({ error: "Gateway não autorizado ou pareado novamente necessário." });
  }
});

/**
 * Recebe o resultado das operações locais e eventos de acesso. Escritas são
 * idempotentes por gateway + id do evento para evitar duplicidade em retries.
 */
export const controlIdGatewayReport = onRequest({ region }, async (request, response) => {
  if (request.method !== "POST") { response.status(405).json({ error: "Método não permitido." }); return; }
  try {
    const body = commandRecord(request.body);
    const gateway = await authenticateControlIdGateway(request, body);
    const commandId = gatewayCommandId(body.commandId);
    if (commandId) {
      const commandRef = gateway.deviceRef.collection("commands").doc(commandId);
      const commandSnapshot = await commandRef.get();
      if (commandSnapshot.exists && commandSnapshot.data()?.claimedBy === gateway.gatewayId) {
        const success = body.success === true;
        const result = commandRecord(body.result);
         const resultDeviceUserId = Number.isInteger(result.deviceUserId) ? Number(result.deviceUserId) : null;
         await commandRef.set({ status: success ? "succeeded" : "failed", result: { ok: success, deviceUserId: resultDeviceUserId, error: commandText(result.error).slice(0, 240) || null }, completedAt: FieldValue.serverTimestamp() }, { merge: true });
        const payload = commandRecord(commandSnapshot.data()?.payload);
        const studentId = commandText(payload.studentId);
         if (success && studentId && resultDeviceUserId !== null) await persistControlIdSyncResult(gateway.academyId, studentId, gateway.gatewayId, resultDeviceUserId);
      }
    }
    const events = Array.isArray(body.events) ? body.events.slice(0, 100) : [];
    let storedEvents = 0;
    for (const rawEvent of events) {
      const event = commandRecord(rawEvent);
      const logId = Number(event.id);
      if (!Number.isInteger(logId) || logId < 0) continue;
      const eventId = `${gateway.gatewayId}-${logId}`;
      const eventRef = firestore.doc(`academies/${gateway.academyId}/accessEvents/${eventId}`);
      const deviceUserId = Number(event.user_id);
      let studentId: string | null = null;
      let studentName: string | null = null;
      if (Number.isInteger(deviceUserId)) {
        const studentSnapshot = await firestore.collection(`academies/${gateway.academyId}/students`).where("controlIdUserId", "==", deviceUserId).limit(1).get();
        const student = studentSnapshot.docs[0];
        if (student) {
          studentId = student.id;
          studentName = commandText(student.data()?.name) || null;
        }
      }
      const occurredAt = Number.isFinite(Number(event.time)) ? new Date(Number(event.time) * 1000).toISOString() : null;
      await eventRef.set({
        gatewayId: gateway.gatewayId,
        deviceLogId: logId,
        event: Number(event.event) || null,
        userId: Number.isInteger(deviceUserId) ? deviceUserId : null,
        studentId,
        studentName,
        occurredAt,
        source: "controlid",
        receivedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      if (studentId && Number(event.event) === 7) {
        await firestore.doc(`academies/${gateway.academyId}/students/${studentId}`).set({ lastAccessAt: occurredAt || FieldValue.serverTimestamp(), lastAccessSource: "controlid", lastAccessEvent: "granted" }, { merge: true });
      }
      storedEvents += 1;
    }
    response.json({ ok: true, storedEvents });
  } catch (error) {
    response.status(error instanceof Error && error.message === "gateway_disabled" ? 403 : 401).json({ error: "Gateway não autorizado ou pareado novamente necessário." });
  }
});

/** Um treino concluído no aplicativo também confirma a presença daquele dia. */
export const recordWorkoutExecutionAttendance = onDocumentCreated({ document: "academies/{academyId}/workoutExecutions/{executionId}", region }, async (event) => {
  const data = event.data?.data();
  const studentId = commandText(data?.studentId);
  if (!studentId) return;
  const studentSnapshot = await firestore.doc(`academies/${event.params.academyId}/students/${studentId}`).get();
  if (!studentSnapshot.exists || studentSnapshot.data()?.active === false) return;
  const studentName = commandText(data?.studentName) || commandText(studentSnapshot.data()?.name) || "Aluno";
  await writeAttendanceSignal({
    academyId: event.params.academyId,
    studentId,
    studentName,
    source: "app",
    sourceRef: event.params.executionId,
    occurredAt: data?.completedAt ?? new Date(),
    label: "Treino concluído no aplicativo",
  });
});

type StaffAttendancePayload = { academyId?: unknown; studentId?: unknown; workoutId?: unknown; date?: unknown; note?: unknown };

/** Permite à recepção/professor registrar a impressão da ficha como presença. */
export const recordPrintedWorkoutAttendance = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para registrar a presença.");
  const payload = (request.data ?? {}) as StaffAttendancePayload;
  const academyId = readString(payload.academyId, "a academia");
  const studentId = readString(payload.studentId, "o aluno");
  const workoutId = optionalText(payload.workoutId, 160) || "ficha";
  const membership = await activeMembership(academyId, request.auth.uid);
  if (!membership.data()?.active || !["admin", "teacher"].includes(String(membership.data()?.role))) {
    throw new HttpsError("permission-denied", "Somente a gestão ou um professor pode registrar a impressão.");
  }
  const studentSnapshot = await firestore.doc(`academies/${academyId}/students/${studentId}`).get();
  if (!studentSnapshot.exists || studentSnapshot.data()?.active === false) throw new HttpsError("not-found", "Aluno não encontrado ou inativo.");
  const student = studentSnapshot.data() ?? {};
  const requestedDate = commandDate(payload.date);
  const occurredAt = requestedDate ? `${requestedDate}T12:00:00-03:00` : new Date();
  const date = await writeAttendanceSignal({
    academyId,
    studentId,
    studentName: commandText(student.name) || "Aluno",
    source: "printed",
    sourceRef: `${workoutId}-${requestedDate || todayInSaoPaulo()}`,
    occurredAt,
    label: "Ficha impressa pela academia",
    note: optionalText(payload.note, 300),
  });
  await audit(academyId, request.auth.uid, "attendance_printed", studentId);
  return { ok: true, date };
});

/** Permite corrigir uma ausência quando houve uma situação excepcional. */
export const recordManualAttendance = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para registrar a presença.");
  const payload = (request.data ?? {}) as StaffAttendancePayload & { present?: unknown };
  const academyId = readString(payload.academyId, "a academia");
  const studentId = readString(payload.studentId, "o aluno");
  const date = commandDate(payload.date);
  if (!date) throw new HttpsError("invalid-argument", "Informe uma data válida.");
  const membership = await activeMembership(academyId, request.auth.uid);
  if (!membership.data()?.active || !["admin", "teacher"].includes(String(membership.data()?.role))) {
    throw new HttpsError("permission-denied", "Somente a gestão ou um professor pode corrigir a frequência.");
  }
  const studentSnapshot = await firestore.doc(`academies/${academyId}/students/${studentId}`).get();
  if (!studentSnapshot.exists) throw new HttpsError("not-found", "Aluno não encontrado.");
  const student = studentSnapshot.data() ?? {};
  const ref = firestore.doc(`academies/${academyId}/attendance/${attendanceSignalId("manual", studentId, date)}`);
  const present = payload.present !== false;
  await ref.set({ studentId, studentName: commandText(student.name) || "Aluno", classId: null, className: present ? "Presença corrigida pela equipe" : "Falta confirmada pela equipe", date, time: "12:00:00", status: present ? "present" : "absent", source: "manual", sourceRef: request.auth.uid, sourceLabel: "Registro manual", note: optionalText(payload.note, 300), updatedAt: FieldValue.serverTimestamp(), updatedBy: request.auth.uid }, { merge: true });
  await audit(academyId, request.auth.uid, present ? "attendance_manual_present" : "attendance_manual_absent", studentId);
  return { ok: true, date, present };
});

export const queueControlIdStudentSync = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para sincronizar o aluno.");
  const payload = (request.data ?? {}) as ControlIdStudentSyncPayload;
  const academyId = readString(payload.academyId, "a academia");
  const studentId = readString(payload.studentId, "o aluno");
  const membership = await activeMembership(academyId, request.auth.uid);
  if (membership.data()?.role !== "admin") throw new HttpsError("permission-denied", "Somente a gestão pode sincronizar alunos com a catraca.");
  const record = await resolveControlIdRecord(academyId, studentId);
  if (!record || !["student", "teacher"].includes(record.kind)) throw new HttpsError("not-found", "Cadastro não encontrado nesta academia.");
  const result = await queueControlIdStudentSyncForDevices(academyId, studentId, record.data, record.ref, record.kind === "teacher" ? "teacher" : "student");
  if (result.queued === 0) throw new HttpsError("failed-precondition", "Pareie primeiro o computador conectado à catraca.");
  return { ok: true, ...result };
});

/**
 * Reenvia todos os cadastros já existentes (alunos e professores) para a
 * catraca pareada. O Fit é a origem dos dados; o equipamento recebe apenas o
 * nome, a matrícula interna e o estado ativo. A operação é idempotente no
 * Control iD porque usa create_or_modify_objects quando o ID numérico já foi
 * associado.
 */
export const queueControlIdAllStudentsSync = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para sincronizar os alunos.");
  const payload = (request.data ?? {}) as ControlIdStudentSyncPayload;
  const academyId = readString(payload.academyId, "a academia");
  const membership = await activeMembership(academyId, request.auth.uid);
  if (membership.data()?.role !== "admin") throw new HttpsError("permission-denied", "Somente a gestão pode sincronizar alunos com a catraca.");
  const deviceSnapshot = await firestore.collection(`academies/${academyId}/accessDevices`).where("status", "==", "paired").limit(1).get();
  if (deviceSnapshot.empty) throw new HttpsError("failed-precondition", "Pareie primeiro o computador conectado à catraca.");
  const [studentsSnapshot, teachersSnapshot, invitesSnapshot] = await Promise.all([
    firestore.collection(`academies/${academyId}/students`).get(),
    firestore.collection(`academies/${academyId}/teachers`).get(),
    firestore.collection("accessCodes").where("academyId", "==", academyId).get(),
  ]);
  const records: Array<{ id: string; data: ControlIdStudentData; ref: DocumentReference; role: "student" | "teacher" }> = studentsSnapshot.docs.map((student) => ({ id: student.id, data: student.data(), ref: student.ref, role: "student" }));
  teachersSnapshot.docs
    .filter((teacher) => teacher.data()?.active !== false)
    .forEach((teacher) => records.push({ id: teacher.id, data: { ...teacher.data(), controlIdAccessUnlimited: true }, ref: teacher.ref, role: "teacher" }));
  const knownIds = new Set(records.map((record) => record.id));
  invitesSnapshot.docs
    .filter((invite) => invite.data()?.active === true && invite.data()?.role === "student")
    .forEach((invite) => {
      if (!knownIds.has(invite.id)) records.push({ id: invite.id, data: invite.data(), ref: invite.ref, role: "student" });
    });
  const results = await Promise.all(records.map((record) => queueControlIdStudentSyncForDevices(academyId, record.id, record.data, record.ref, record.role)));
  return { ok: true, students: records.filter((record) => record.role === "student").length, teachers: records.filter((record) => record.role === "teacher").length, queued: results.reduce((total, result) => total + result.queued, 0) };
});

/**
 * Associa, uma única vez, um usuário que já existia no Control iD ao aluno
 * do Fit. Não fazemos correspondência automática por nome, pois isso poderia
 * vincular a pessoa errada em academias com homônimos.
 */
export const linkControlIdStudent = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para vincular o aluno.");
  const payload = (request.data ?? {}) as ControlIdStudentLinkPayload;
  const academyId = readString(payload.academyId, "a academia");
  const studentId = readString(payload.studentId, "o aluno");
  const controlIdUserId = Number(payload.controlIdUserId);
  if (!Number.isInteger(controlIdUserId) || controlIdUserId < 1 || controlIdUserId > 2_147_483_647) {
    throw new HttpsError("invalid-argument", "Informe o ID numérico do usuário no Control iD.");
  }
  const membership = await activeMembership(academyId, request.auth.uid);
  if (membership.data()?.role !== "admin") throw new HttpsError("permission-denied", "Somente a gestão pode vincular usuários da catraca.");
  const studentRef = firestore.doc(`academies/${academyId}/students/${studentId}`);
  const [studentSnapshot, existingSnapshot] = await Promise.all([
    studentRef.get(),
    firestore.collection(`academies/${academyId}/students`).where("controlIdUserId", "==", controlIdUserId).limit(2).get(),
  ]);
  if (!studentSnapshot.exists) throw new HttpsError("not-found", "Aluno não encontrado nesta academia.");
  if (existingSnapshot.docs.some((item) => item.id !== studentId)) throw new HttpsError("already-exists", "Esse ID do Control iD já está vinculado a outro aluno.");
  await studentRef.set({ controlIdUserId, controlIdSyncStatus: "linked", controlIdLinkedAt: FieldValue.serverTimestamp(), controlIdLinkedBy: request.auth.uid }, { merge: true });
  return { ok: true, controlIdUserId };
});

/**
 * Convites ainda não ativados também precisam aparecer para a gestão.
 * Eles não são membros/alunos ativos e, portanto, não entram na coleção
 * `students` até que o convidado conclua o primeiro acesso.
 */
export const listPendingStudentInvites = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para consultar os convites.");
  const payload = (request.data ?? {}) as PendingStudentInvitesPayload;
  const academyId = readString(payload.academyId, "a academia");
  const membership = await activeMembership(academyId, request.auth.uid);
  if (!(["admin", "teacher"] as string[]).includes(String(membership.data()?.role ?? ""))) throw new HttpsError("permission-denied", "Somente a gestão ou professores podem consultar convites pendentes.");

  const snapshot = await firestore.collection("accessCodes").where("academyId", "==", academyId).get();
  const invites = snapshot.docs
    .filter((item) => item.data().active === true && item.data().role === "student")
    .map((item) => {
      const data = item.data();
      return {
        id: item.id,
        name: typeof data.invitedName === "string" ? data.invitedName : "Aluno sem nome",
        email: typeof data.contactEmail === "string" ? data.contactEmail : typeof data.invitedEmail === "string" ? data.invitedEmail : null,
        loginEmail: data.loginMethod !== "username" && typeof data.invitedEmail === "string" ? data.invitedEmail : null,
        username: typeof data.invitedUsername === "string" ? data.invitedUsername : null,
        loginMethod: data.loginMethod === "google" || data.loginMethod === "username" || data.loginMethod === "email_password" ? data.loginMethod : null,
        phone: typeof data.phone === "string" ? data.phone : null,
        cpf: typeof data.cpf === "string" ? data.cpf : null,
        birthDate: typeof data.birthDate === "string" ? data.birthDate : null,
        plan: typeof data.plan === "string" ? data.plan : "Sem plano",
        planId: typeof data.planId === "string" ? data.planId : null,
        registrationFee: data.registrationFee ?? 0,
        discountType: data.discountType ?? null,
        discountValue: data.discountValue ?? 0,
        address: data.address ?? null,
        planPrice: typeof data.planPrice === "number" ? data.planPrice : null,
        weeklyVisitLimit: typeof data.weeklyVisitLimit === "number" ? data.weeklyVisitLimit : null,
        dailyEntryLimit: typeof data.dailyEntryLimit === "number" ? data.dailyEntryLimit : 1,
        allowedWeekdays: normalizeAllowedWeekdays(data.allowedWeekdays),
        planInterval: typeof data.planInterval === "string" ? data.planInterval : null,
        initialDueDate: typeof data.initialDueDate === "string" ? data.initialDueDate : null,
        planStartedAt: typeof data.planStartedAt === "string" ? data.planStartedAt : null,
        planEndsAt: typeof data.planEndsAt === "string" ? data.planEndsAt : null,
        anatomyProfile: data.anatomyProfile === "feminino" ? "feminino" : "masculino",
        active: true,
        pendingActivation: true,
        registrationStatus: typeof data.registrationStatus === "string" ? data.registrationStatus : "activation_pending",
        activationCodeId: item.id,
         controlIdUserId: controlIdDeviceUserId(data.controlIdUserId),
         controlIdGatewayId: typeof data.controlIdGatewayId === "string" ? data.controlIdGatewayId : null,
         controlIdSyncStatus: typeof data.controlIdSyncStatus === "string" ? data.controlIdSyncStatus : null,
         faceEnrolled: data.faceEnrolled === true,
        activationExpiresAt: (() => { const value = expiresAtDate(data.expiresAt); return value && !Number.isNaN(value.getTime()) ? value.toISOString() : null; })(),
        activationExpired: (() => { const value = expiresAtDate(data.expiresAt); return Boolean(value && !Number.isNaN(value.getTime()) && value.getTime() <= Date.now()); })(),
        createdAt: data.createdAt ?? null,
      };
    });

  return { ok: true, invites };
});

/**
 * Troca o plano de um convite de aluno ainda não ativado.
 * Plano e preço vêm do banco; a tela só informa qual convite e qual plano.
 */
/** Define o desconto da mensalidade de um aluno ativo. Só a gestão; fica registrado em auditoria. */
export const updateStudentDiscount = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para alterar o desconto.");
  const payload = (request.data ?? {}) as { academyId?: unknown; studentId?: unknown; discountType?: unknown; discountValue?: unknown };
  const academyId = readString(payload.academyId, "a academia");
  const studentId = readString(payload.studentId, "o aluno");
  const uid = request.auth.uid;
  const membership = await activeMembership(academyId, uid);
  if (membership.data()?.role !== "admin") throw new HttpsError("permission-denied", "Somente a gestão pode alterar o desconto.");
  if (payload.discountType != null && payload.discountType !== "amount" && payload.discountType !== "percent") {
    throw new HttpsError("invalid-argument", "Tipo de desconto inválido.");
  }
  const discount = normalizeDiscount(payload.discountType, payload.discountValue);
  const studentRef = firestore.doc(`academies/${academyId}/students/${studentId}`);

  return firestore.runTransaction(async (transaction) => {
    const studentSnap = await transaction.get(studentRef);
    if (!studentSnap.exists) throw new HttpsError("not-found", "Aluno não encontrado.");
    const student = studentSnap.data() ?? {};
    const previous = normalizeDiscount(student.discountType, student.discountValue);
    transaction.update(studentRef, {
      discountType: discount?.type ?? null,
      discountValue: discount?.value ?? 0,
      discountUpdatedAt: FieldValue.serverTimestamp(),
      discountUpdatedBy: uid,
    });
    transaction.set(firestore.collection(`academies/${academyId}/auditLogs`).doc(), {
      type: "student_discount_updated",
      actorId: uid,
      targetUserId: studentId,
      previousDiscount: previous,
      newDiscount: discount,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { discountType: discount?.type ?? null, discountValue: discount?.value ?? 0 };
  });
});

function optionalText(value: unknown, max: number) {
  if (value == null) return null;
  if (typeof value !== "string") throw new HttpsError("invalid-argument", "Dado inválido no formulário.");
  const trimmed = value.trim();
  if (trimmed.length > max) throw new HttpsError("invalid-argument", "Um dos campos passou do tamanho permitido.");
  return trimmed || null;
}

function studentLoginMethod(value: unknown) {
  if (value === "username" || value === "email_password" || value === "google") return value;
  throw new HttpsError("invalid-argument", "Forma de login inválida.");
}

function studentLoginEmail(value: unknown) {
  const email = optionalText(value, 160)?.toLowerCase() ?? null;
  if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new HttpsError("invalid-argument", "E-mail de acesso inválido.");
  return email;
}

function studentLoginUsername(value: unknown) {
  const username = optionalText(value, 80)?.toLowerCase() ?? null;
  if (!username || !/^[a-z0-9][a-z0-9._-]{2,30}$/.test(username)) {
    throw new HttpsError("invalid-argument", "O usuário deve ter de 3 a 31 caracteres, sem espaços ou acentos.");
  }
  return username;
}

function optionalIsoDate(value: unknown) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T12:00:00Z`))) {
    throw new HttpsError("invalid-argument", "Data inválida.");
  }
  return value;
}

function readRequestId(value: unknown) {
  if (typeof value !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(value)) throw new HttpsError("invalid-argument", "Identificador da operação inválido.");
  return value;
}

async function requireAdmin(academyId: string, uid: string, message: string) {
  const membership = await activeMembership(academyId, uid);
  if (membership.data()?.role !== "admin") throw new HttpsError("permission-denied", message);
}

/** Atualiza a política da catraca e propaga o limite para alunos e convites do plano. */
export const updateControlIdPlanPolicy = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para alterar a regra de acesso.");
  const payload = (request.data ?? {}) as Record<string, unknown>;
  const academyId = readString(payload.academyId, "a academia");
  const planId = readString(payload.planId, "o plano");
  if ([academyId, planId].some((value) => value.includes("/"))) throw new HttpsError("invalid-argument", "Plano inválido.");
  await requireAdmin(academyId, request.auth.uid, "Somente a gestão pode alterar as regras da catraca.");
  const dailyEntryLimit = Number(payload.dailyEntryLimit);
  const weeklyValue = payload.weeklyVisitLimit == null || payload.weeklyVisitLimit === "" ? null : Number(payload.weeklyVisitLimit);
  const allowedWeekdays = weeklyValue === null ? [] : normalizeAllowedWeekdays(payload.allowedWeekdays);
  if (!Number.isInteger(dailyEntryLimit) || dailyEntryLimit < 1 || dailyEntryLimit > 10) {
    throw new HttpsError("invalid-argument", "O limite diário deve ser um número inteiro entre 1 e 10.");
  }
  if (weeklyValue !== null && (!Number.isInteger(weeklyValue) || weeklyValue < 1 || weeklyValue > 7)) {
    throw new HttpsError("invalid-argument", "O limite semanal deve ser um número inteiro entre 1 e 7.");
  }

  const planRef = firestore.doc(`academies/${academyId}/plans/${planId}`);
  const planSnapshot = await planRef.get();
  if (!planSnapshot.exists) throw new HttpsError("not-found", "Plano não encontrado.");
  const values = {
    dailyEntryLimit,
    weeklyVisitLimit: weeklyValue,
    allowedWeekdays,
    updatedBy: request.auth.uid,
    updatedAt: FieldValue.serverTimestamp(),
  };
  await planRef.set(values, { merge: true });

  const [studentsSnapshot, pendingSnapshot, invitationsSnapshot] = await Promise.all([
    firestore.collection(`academies/${academyId}/students`).where("planId", "==", planId).get(),
    firestore.collection(`academies/${academyId}/pendingStudents`).where("planId", "==", planId).get(),
    firestore.collection("accessCodes").where("academyId", "==", academyId).get(),
  ]);
  const invitationDocs = invitationsSnapshot.docs.filter((item) => item.data()?.planId === planId);
  const refs = [
    ...studentsSnapshot.docs.map((item) => item.ref),
    ...pendingSnapshot.docs.map((item) => item.ref),
    ...invitationDocs.map((item) => item.ref),
  ];
  for (let index = 0; index < refs.length; index += 450) {
    const batch = firestore.batch();
    refs.slice(index, index + 450).forEach((ref) => batch.set(ref, { dailyEntryLimit, weeklyVisitLimit: weeklyValue, allowedWeekdays, updatedAt: FieldValue.serverTimestamp() }, { merge: true }));
    await batch.commit();
  }
  return { ok: true, updatedStudents: studentsSnapshot.size, updatedPending: pendingSnapshot.size, updatedInvitations: invitationDocs.length };
});

function cpfClaimRef(academyId: string, cpf: string) {
  return firestore.doc(`academies/${academyId}/studentCpfClaims/${createHash("sha256").update(cpf).digest("hex")}`);
}

/**
 * Confere registros legados fora da transação que reserva o CPF.
 *
 * A consulta ampla dentro da transação de ativação pode gerar INTERNAL em
 * convites antigos (especialmente quando há muitos documentos ou uma revisão
 * do Cloud Firestore em andamento). A unicidade continua protegida pela
 * criação transacional de studentCpfClaims; esta leitura existe apenas para
 * localizar cadastros antigos que ainda não possuem uma claim.
 */
async function hasLegacyStudentCpfConflict(academyId: string, cpf: string, codeId: string) {
  const academy = firestore.collection("academies").doc(academyId);
  const [students, pending, invitations] = await Promise.all([
    academy.collection("students").get(),
    academy.collection("pendingStudents").get(),
    firestore.collection("accessCodes").where("academyId", "==", academyId).get(),
  ]);
  return duplicateStudentCpf(cpf, codeId,
    students.docs.map((row) => ({ id: row.id, ...row.data() })),
    pending.docs.map((row) => ({ id: row.id, ...row.data() })),
    invitations.docs.map((row) => ({ id: row.id, ...row.data() })));
}

/** Reserva o CPF antes do lote que cria convite, pré-cadastro e cobrança. */
export const reserveStudentCpf = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para cadastrar o aluno.");
  const payload = (request.data ?? {}) as Record<string, unknown>;
  const academyId = readString(payload.academyId, "a academia");
  const codeId = readString(payload.codeId, "o código do convite");
  if (academyId.includes("/") || codeId.includes("/") || codeId.length > 128) throw new HttpsError("invalid-argument", "Cadastro inválido.");
  await requireAdmin(academyId, request.auth.uid, "Somente a gestão pode cadastrar alunos.");
  let cpf: string | null;
  try { cpf = normalizeStudentCpf(payload.cpf); }
  catch (error) { throw new HttpsError("invalid-argument", (error as Error).message); }
  if (!cpf) throw new HttpsError("invalid-argument", "Informe o CPF para reservar.");
  const claimRef = cpfClaimRef(academyId, cpf);
  const codeRef = firestore.collection("accessCodes").doc(codeId);
  try {
    // A leitura ampla de registros antigos fica fora da transação. Consultas
    // de coleções dentro de uma transação do Firestore podem resultar em
    // functions/internal mesmo quando o CPF é válido. A claim abaixo continua
    // sendo criada de forma atômica e é a trava definitiva de unicidade.
    const initialCode = await codeRef.get();
    if (initialCode.exists) throw new HttpsError("already-exists", "Este código de cadastro já foi usado. Tente novamente.");
    if (await hasLegacyStudentCpfConflict(academyId, cpf, codeId)) {
      throw new HttpsError("already-exists", "Este CPF já pertence a outro aluno cadastrado ou aguardando acesso.");
    }
    return firestore.runTransaction(async (transaction) => {
      const [claim, code] = await Promise.all([transaction.get(claimRef), transaction.get(codeRef)]);
      if (code.exists) throw new HttpsError("already-exists", "Este código de cadastro já foi usado. Tente novamente.");
      if (claim.exists && claim.data()?.codeId !== codeId) {
        const oldCodeId = claim.data()?.codeId;
        if (typeof oldCodeId !== "string" || oldCodeId.includes("/")) throw new HttpsError("already-exists", "Este CPF já está em uso.");
        const [oldCode, oldPending] = await Promise.all([
          transaction.get(firestore.doc(`accessCodes/${oldCodeId}`)),
          transaction.get(firestore.doc(`academies/${academyId}/pendingStudents/${oldCodeId}`)),
        ]);
        // Convites cancelados ou cadastros antigos removidos podem deixar uma
        // claim órfã. Só um convite ainda ativo ou um pré-cadastro existente
        // mantém o CPF ocupado; aluno ativo/arquivado já foi verificado na
        // consulta legada acima.
        if ((oldCode.exists && oldCode.data()?.active === true) || oldPending.exists) {
          throw new HttpsError("already-exists", "Este CPF já pertence a outro aluno cadastrado ou aguardando acesso.");
        }
        transaction.update(claimRef, { codeId, cpf, reclaimedAt: FieldValue.serverTimestamp() });
      }
      if (!claim.exists) {
        transaction.create(claimRef, { codeId, cpf, createdAt: FieldValue.serverTimestamp() });
      }
      return { ok: true, claimId: claimRef.id };
    });
  } catch (error) {
    const errorCode = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
    const callableCodes = new Set([
      "cancelled", "unknown", "invalid-argument", "deadline-exceeded", "not-found", "already-exists",
      "permission-denied", "resource-exhausted", "failed-precondition", "aborted", "out-of-range",
      "unimplemented", "internal", "unavailable", "data-loss", "unauthenticated",
    ]);
    if (error instanceof HttpsError || callableCodes.has(errorCode)) throw error;
    const reference = `CPF-${randomUUID().slice(0, 8).toUpperCase()}`;
    console.error("reserve_student_cpf_failed", { reference, academyId, codeId, error });
    throw new HttpsError("internal", `Não foi possível reservar o CPF agora. Informe o código ${reference} ao suporte.`);
  }
});

/**
 * Cria o convite, a pré-matrícula, as cobranças e a reserva de CPF em uma
 * única operação autorizada. O navegador não grava mais partes do cadastro
 * diretamente: isso evita convites órfãos e os permission-denied intermitentes
 * que aconteciam quando uma regra do Firestore ficava diferente da tela.
 */
export const createMemberInvitation = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para cadastrar.");
  const payload = (request.data ?? {}) as CreateMemberInvitationPayload;
  const academyId = readString(payload.academyId, "a academia");
  const role = payload.role === "teacher" ? "teacher" : payload.role === "student" ? "student" : null;
  if (!role || academyId.includes("/")) throw new HttpsError("invalid-argument", "Perfil de cadastro inválido.");
  await requireAdmin(academyId, request.auth.uid, "Somente a gestão pode cadastrar alunos e professores.");
  const actorUid = request.auth.uid;

  const name = readString(payload.name, "o nome completo");
  if (name.length < 2 || name.length > 120) throw new HttpsError("invalid-argument", "Informe um nome válido.");
  const email = optionalText(payload.email, 160)?.toLowerCase() ?? null;
  if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new HttpsError("invalid-argument", "E-mail inválido.");
  const phone = optionalText(payload.phone, 30);
  const birthDate = optionalIsoDate(payload.birthDate);
  const anatomyProfile = payload.anatomyProfile === "feminino" ? "feminino" : "masculino";
  const address = optionalText(payload.address, 200);
  const now = FieldValue.serverTimestamp();
  const activationExpiresAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
  const codeId = `DF-${randomBytes(4).toString("hex").toUpperCase()}`;
  const codeRef = firestore.doc(`accessCodes/${codeId}`);
  if ((await codeRef.get()).exists) throw new HttpsError("aborted", "Não foi possível gerar o código. Tente novamente.");

  let loginMethod: string | null = null;
  let invitedEmail: string | null = email;
  let invitedUsername: string | null = null;
  if (role === "student") {
    loginMethod = studentLoginMethod(payload.loginMethod);
    invitedUsername = loginMethod === "username" ? studentLoginUsername(payload.username) : null;
    invitedEmail = loginMethod === "username" ? null : studentLoginEmail(payload.loginEmail ?? payload.email);
    if (loginMethod !== "username" && !invitedEmail) throw new HttpsError("invalid-argument", "Informe o e-mail de acesso.");
  }

  let normalizedCpf: string | null = null;
  if (role === "student" || role === "teacher") {
    try { normalizedCpf = normalizeStudentCpf(payload.cpf); }
    catch (error) { throw new HttpsError("invalid-argument", (error as Error).message); }
    if (!normalizedCpf) throw new HttpsError("invalid-argument", "Informe o CPF para identificar este cadastro.");
  }

  let plan: { id: string; name: string; price: number; registrationFee: number; interval: string; weeklyVisitLimit: number | null; dailyEntryLimit: number; allowedWeekdays: number[] } | null = null;
  const planId = optionalText(payload.planId, 120);
  if (planId?.includes("/")) throw new HttpsError("invalid-argument", "Plano inválido.");
  if (role === "student" && planId) {
    const planSnapshot = await firestore.doc(`academies/${academyId}/plans/${planId}`).get();
    const data = planSnapshot.data();
    if (!planSnapshot.exists || data?.active === false) throw new HttpsError("failed-precondition", "Plano não encontrado ou desativado.");
    plan = {
      id: planId,
      name: typeof data?.name === "string" ? data.name : "Plano",
      price: Math.max(0, Number(data?.price ?? 0)),
      registrationFee: Math.max(0, Number(data?.registrationFee ?? 0)),
      interval: typeof data?.interval === "string" ? data.interval : "Mensal",
      weeklyVisitLimit: Number.isInteger(data?.weeklyVisitLimit) ? Number(data?.weeklyVisitLimit) : null,
      dailyEntryLimit: Number.isInteger(data?.dailyEntryLimit) ? Number(data?.dailyEntryLimit) : 1,
      allowedWeekdays: normalizeAllowedWeekdays(data?.allowedWeekdays),
    };
  }
  const discount = normalizeDiscount(payload.discountType, payload.discountValue);
  const monthlyAmount = plan ? applyDiscount(plan.price, discount?.type, discount?.value) : 0;
  const registrationFeeRaw = Number(payload.registrationFee ?? plan?.registrationFee ?? 0);
  if (!Number.isFinite(registrationFeeRaw) || registrationFeeRaw < 0 || Math.round(registrationFeeRaw * 100) !== registrationFeeRaw * 100) throw new HttpsError("invalid-argument", "Matrícula inválida.");
  const registrationFee = Math.round(registrationFeeRaw * 100) / 100;
  const planStartedAt = optionalIsoDate(payload.planStartedAt) ?? todayInSaoPaulo();
  const firstDueDate = optionalIsoDate(payload.firstDueDate) ?? (plan ? planStartedAt : null);
  const planEndsAt = optionalIsoDate(payload.planEndsAt) ?? firstDueDate;
  if (planEndsAt && planEndsAt < planStartedAt) throw new HttpsError("invalid-argument", "O fim do plano não pode ser anterior ao início.");
  const contactEmail = role === "student" ? optionalText(payload.contactEmail ?? payload.email, 160)?.toLowerCase() ?? null : email;
  const cpfClaim = normalizedCpf ? cpfClaimRef(academyId, normalizedCpf) : null;
  if (normalizedCpf && await hasLegacyStudentCpfConflict(academyId, normalizedCpf, codeId)) {
    throw new HttpsError("already-exists", "Este CPF já pertence a outro aluno cadastrado ou aguardando acesso.");
  }

  const chargeOps: Array<{ kind: "set" | "delete"; id: string; data?: Record<string, unknown> }> = [];
  if (role === "student" && plan) {
    try {
      const actor = { uid: request.auth.uid, now };
      chargeOps.push(...enrollmentWrites({
        ...actor, id: `registration-${codeId}`, original: undefined, preserve: false,
        payment: payload.monthlyPayment, paymentParts: payload.monthlyPaymentParts, count: payload.installments,
        paymentNote: payload.paymentNote,
        proposed: { studentId: codeId, studentName: name, planId: plan.id, planName: plan.name, amount: monthlyAmount, dueDate: firstDueDate, status: "pending", origin: "student_registration", accessCodeId: codeId, chargeType: "monthly" },
      }));
      chargeOps.push(...enrollmentWrites({
        ...actor, id: `registration-fee-${codeId}`, original: undefined, preserve: false,
        payment: payload.feePayment, paymentParts: payload.feePaymentParts, count: payload.feeInstallments,
        paymentNote: payload.paymentNote,
        proposed: { studentId: codeId, studentName: name, planId: plan.id, planName: "Taxa de matrícula", amount: registrationFee, dueDate: todayInSaoPaulo(), status: "pending", origin: "student_registration", accessCodeId: codeId, chargeType: "registration" },
      }));
    } catch (error) { throw new HttpsError("invalid-argument", error instanceof Error ? error.message : "Confira os pagamentos."); }
  }

    // Plano pode ser opcional (ex.: aula experimental). O dado obrigatório
    // que impede a ativação é a data de nascimento, usada na identificação
    // do aluno e no cadastro da academia.
    const registrationStatus = role === "student" && !birthDate ? "pending_completion" : "activation_pending";
  return firestore.runTransaction(async (transaction) => {
    const latestCode = await transaction.get(codeRef);
    if (latestCode.exists) throw new HttpsError("already-exists", "Este código já foi usado. Tente novamente.");
    if (cpfClaim && normalizedCpf) {
      const claim = await transaction.get(cpfClaim);
      if (claim.exists && claim.data()?.codeId !== codeId) {
        const oldCodeId = claim.data()?.codeId;
        if (typeof oldCodeId !== "string" || !oldCodeId || oldCodeId.includes("/")) throw new HttpsError("already-exists", "Este CPF já está em uso.");
        const [oldCode, oldPending] = await Promise.all([
          transaction.get(firestore.doc(`accessCodes/${oldCodeId}`)),
          transaction.get(firestore.doc(`academies/${academyId}/pendingStudents/${oldCodeId}`)),
        ]);
        if (cpfClaimIsHeld(oldCode.data(), oldPending.exists)) throw new HttpsError("already-exists", "Este CPF já está em uso.");
        // Convite anterior cancelado: a reserva passa para o cadastro novo.
        transaction.update(cpfClaim, { codeId, cpf: normalizedCpf, reclaimedAt: now });
      }
      if (!claim.exists) transaction.create(cpfClaim, { codeId, cpf: normalizedCpf, createdAt: now });
    }
    const codeData: Record<string, unknown> = {
      academyId, role, invitedName: name, invitedEmail,
      ...(role === "student" ? {
        loginMethod, invitedUsername, contactEmail, phone, cpf: normalizedCpf, address, birthDate,
        plan: plan?.name ?? "Sem plano", planId: plan?.id ?? null, planInterval: plan?.interval ?? null,
        planPrice: plan?.price ?? null, weeklyVisitLimit: plan?.weeklyVisitLimit ?? null,
        dailyEntryLimit: plan?.dailyEntryLimit ?? 1, allowedWeekdays: plan?.allowedWeekdays ?? [],
        registrationFee, initialDueDate: firstDueDate, planStartedAt, planEndsAt,
        discountType: discount?.type ?? null, discountValue: discount?.value ?? 0, anatomyProfile,
        registrationStatus,
        ...(cpfClaim ? { cpfClaimId: cpfClaim.id } : {}),
      } : { phone, cpf: normalizedCpf, birthDate, cref: optionalText(payload.cref, 40), specialty: optionalText(payload.specialty, 120) }),
      active: true, expiresAt: activationExpiresAt, createdBy: actorUid, createdAt: now,
    };
    transaction.create(codeRef, codeData);
    if (role === "student") {
      transaction.create(firestore.doc(`academies/${academyId}/pendingStudents/${codeId}`), {
        name, email: contactEmail, loginMethod, loginEmail: invitedEmail, username: invitedUsername, phone, cpf: normalizedCpf, birthDate, address,
        plan: plan?.name ?? "Sem plano", planId: plan?.id ?? null, planPrice: plan?.price ?? null, planInterval: plan?.interval ?? null,
        firstDueDate, planStartedAt, planEndsAt, registrationFee, discountType: discount?.type ?? null, discountValue: discount?.value ?? 0,
        registrationStatus, activationExpiresAt, controlIdUserId: null, faceEnrolled: false, createdBy: actorUid, createdAt: now,
      });
    }
    for (const op of chargeOps) {
      const ref = firestore.doc(`academies/${academyId}/monthlyCharges/${op.id}`);
      if (op.kind === "set" && op.data) transaction.create(ref, { ...op.data, createdBy: actorUid, createdAt: now, ...(op.data.status === "paid" ? { paidAt: now, paidBy: actorUid } : {}) });
    }
    transaction.set(firestore.collection(`academies/${academyId}/auditLogs`).doc(), { type: "invite_created", actorId: actorUid, targetUserId: codeId, role, registrationStatus, createdAt: now });
    return { codeId, registrationStatus };
  });
});

/** Gera um novo código para um convite de aluno expirado sem recriar o cadastro. */
export const regenerateStudentInvitation = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para gerar um novo código.");
  const payload = (request.data ?? {}) as { academyId?: unknown; codeId?: unknown };
  const academyId = readString(payload.academyId, "a academia");
  const previousCodeId = readString(payload.codeId, "o código do convite");
  if (academyId.includes("/") || previousCodeId.includes("/")) throw new HttpsError("invalid-argument", "Convite inválido.");
  await requireAdmin(academyId, request.auth.uid, "Somente a gestão pode gerar um novo código.");

  const previousCodeRef = firestore.doc(`accessCodes/${previousCodeId}`);
  const previousPendingRef = firestore.doc(`academies/${academyId}/pendingStudents/${previousCodeId}`);
  const newCodeId = `DF-${randomBytes(4).toString("hex").toUpperCase()}`;
  const newCodeRef = firestore.doc(`accessCodes/${newCodeId}`);
  const newExpiresAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
  const chargesQuery = firestore.collection(`academies/${academyId}/monthlyCharges`).where("accessCodeId", "==", previousCodeId);

  await firestore.runTransaction(async (transaction) => {
    const [previousSnapshot, pendingSnapshot, newSnapshot, chargesSnapshot] = await Promise.all([
      transaction.get(previousCodeRef),
      transaction.get(previousPendingRef),
      transaction.get(newCodeRef),
      transaction.get(chargesQuery),
    ]);
    if (!previousSnapshot.exists || previousSnapshot.data()?.academyId !== academyId || previousSnapshot.data()?.role !== "student" || previousSnapshot.data()?.active !== true) {
      throw new HttpsError("failed-precondition", "Este convite não está aguardando ativação.");
    }
    const previous = previousSnapshot.data() ?? {};
    const previousExpiresAt = expiresAtDate(previous.expiresAt);
    if (previousExpiresAt && !Number.isNaN(previousExpiresAt.getTime()) && previousExpiresAt.getTime() > Date.now()) {
      throw new HttpsError("failed-precondition", `O código ainda é válido até ${previousExpiresAt.toLocaleDateString("pt-BR")}.`);
    }
    if (newSnapshot.exists) throw new HttpsError("aborted", "Não foi possível gerar o novo código. Tente novamente.");

    const nextCode: Record<string, unknown> = { ...previous, active: true, expiresAt: newExpiresAt, createdAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid };
    delete nextCode.claimedBy;
    delete nextCode.claimedAt;
    delete nextCode.supersededBy;
    delete nextCode.supersededAt;
    transaction.create(newCodeRef, nextCode);
    transaction.update(previousCodeRef, { active: false, supersededBy: newCodeId, supersededAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });

    const pending = pendingSnapshot.data();
    if (pendingSnapshot.exists) {
      transaction.create(firestore.doc(`academies/${academyId}/pendingStudents/${newCodeId}`), {
        ...(pending ?? {}), activationExpiresAt: newExpiresAt, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), createdBy: request.auth!.uid,
      });
      transaction.delete(previousPendingRef);
    } else {
      transaction.create(firestore.doc(`academies/${academyId}/pendingStudents/${newCodeId}`), {
        name: previous.invitedName ?? "Aluno sem nome", email: previous.contactEmail ?? previous.invitedEmail ?? null,
        loginMethod: previous.loginMethod ?? null, loginEmail: previous.invitedEmail ?? null, username: previous.invitedUsername ?? null,
        phone: previous.phone ?? null, cpf: previous.cpf ?? null, birthDate: previous.birthDate ?? null, address: previous.address ?? null,
        plan: previous.plan ?? "Sem plano", planId: previous.planId ?? null, planPrice: previous.planPrice ?? null, planInterval: previous.planInterval ?? null,
        firstDueDate: previous.initialDueDate ?? null, planStartedAt: previous.planStartedAt ?? null, planEndsAt: previous.planEndsAt ?? null,
        registrationFee: previous.registrationFee ?? 0, discountType: previous.discountType ?? null, discountValue: previous.discountValue ?? 0,
        registrationStatus: previous.registrationStatus ?? "activation_pending", activationExpiresAt: newExpiresAt,
        controlIdUserId: null, faceEnrolled: false, createdBy: request.auth!.uid, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      });
    }
    for (const charge of chargesSnapshot.docs) transaction.update(charge.ref, { studentId: newCodeId, accessCodeId: newCodeId, updatedAt: FieldValue.serverTimestamp() });
    if (typeof previous.cpfClaimId === "string" && previous.cpfClaimId) {
      transaction.set(firestore.doc(`academies/${academyId}/studentCpfClaims/${previous.cpfClaimId}`), { codeId: newCodeId, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    transaction.set(firestore.collection(`academies/${academyId}/auditLogs`).doc(), { type: "invite_code_regenerated", actorId: request.auth!.uid, targetUserId: newCodeId, previousCodeId, createdAt: FieldValue.serverTimestamp() });
  });
  return { ok: true, codeId: newCodeId, expiresAt: newExpiresAt.toISOString(), previousCodeId };
});

/** Aplica a mesma reserva aos convites antigos antes da primeira ativação. */
export const reserveActivationCpf = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para ativar o acesso.");
  const payload = (request.data ?? {}) as Record<string, unknown>;
  const codeId = readString(payload.codeId, "o código do convite");
  if (codeId.includes("/")) throw new HttpsError("invalid-argument", "Código inválido.");
  const codeRef = firestore.doc(`accessCodes/${codeId}`);
  try {
    // Faça as consultas legadas fora da transação. A transação fica pequena e
    // determinística: lê apenas o convite e a claim que será criada.
    const initialSnapshot = await codeRef.get();
    const initialCode = initialSnapshot.data();
    if (!initialCode || initialCode.role !== "student" || initialCode.active !== true || typeof initialCode.academyId !== "string") {
      throw new HttpsError("failed-precondition", "Convite não encontrado ou já ativado.");
    }
    const email = typeof request.auth?.token.email === "string" ? request.auth.token.email.toLowerCase() : "";
    const provider = request.auth?.token.firebase?.sign_in_provider;
    if ((initialCode.invitedEmail && String(initialCode.invitedEmail).toLowerCase() !== email) ||
      (initialCode.invitedUsername && `${initialCode.invitedUsername}@accounts.orquestra-fit.local` !== email) ||
      (initialCode.loginMethod === "google" && provider !== "google.com") ||
      ((initialCode.loginMethod === "username" || initialCode.loginMethod === "email_password") && provider !== "password")) {
      throw new HttpsError("permission-denied", "Este convite pertence a outro acesso.");
    }
    const cpf = typeof initialCode.cpf === "string" ? initialCode.cpf.replace(/\D/g, "") : "";
    if (cpf && cpf.length !== 11) throw new HttpsError("invalid-argument", "O CPF do convite precisa ter 11 dígitos. Peça à academia para corrigir o cadastro.");
    if (!cpf) return { ok: true };
    if (await hasLegacyStudentCpfConflict(initialCode.academyId, cpf, codeId)) {
      throw new HttpsError("already-exists", "Este CPF já pertence a outro aluno. Peça à academia para conferir o cadastro.");
    }
    const claimRef = cpfClaimRef(initialCode.academyId, cpf);
    return firestore.runTransaction(async (transaction) => {
      const [codeSnapshot, claim] = await Promise.all([transaction.get(codeRef), transaction.get(claimRef)]);
      const code = codeSnapshot.data();
      if (!code || code.role !== "student" || code.active !== true || typeof code.academyId !== "string") {
        throw new HttpsError("failed-precondition", "Convite não encontrado ou já ativado.");
      }
      if (claim.exists && claim.data()?.codeId !== codeId) {
        const oldCodeId = claim.data()?.codeId;
        if (typeof oldCodeId !== "string" || oldCodeId.includes("/")) {
          throw new HttpsError("already-exists", "Este CPF já pertence a outro aluno. Peça à academia para conferir o cadastro.");
        }
        const [oldCode, oldPending] = await Promise.all([
          transaction.get(firestore.doc(`accessCodes/${oldCodeId}`)),
          transaction.get(firestore.doc(`academies/${initialCode.academyId}/pendingStudents/${oldCodeId}`)),
        ]);
        if ((oldCode.exists && oldCode.data()?.active === true) || oldPending.exists) {
          throw new HttpsError("already-exists", "Este CPF já pertence a outro aluno. Peça à academia para conferir o cadastro.");
        }
        transaction.update(claimRef, { codeId, cpf, reclaimedAt: FieldValue.serverTimestamp() });
      }
      if (!claim.exists) transaction.create(claimRef, { codeId, cpf, createdAt: FieldValue.serverTimestamp() });
      if (code.cpfClaimId !== claimRef.id) transaction.update(codeRef, { cpfClaimId: claimRef.id });
      return { ok: true };
    });
  } catch (error) {
    // Preserve erros de negócio do callable. Em alguns bundles/revisões do
    // runtime, `instanceof HttpsError` pode falhar mesmo quando o erro possui
    // um código válido; nesse caso não transforme `already-exists` ou
    // `permission-denied` em um falso `functions/internal`.
    const errorCode = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
    const callableCodes = new Set([
      "cancelled", "unknown", "invalid-argument", "deadline-exceeded", "not-found", "already-exists",
      "permission-denied", "resource-exhausted", "failed-precondition", "aborted", "out-of-range",
      "unimplemented", "internal", "unavailable", "data-loss", "unauthenticated",
    ]);
    if (error instanceof HttpsError || callableCodes.has(errorCode)) throw error;
    const reference = `CPF-${randomUUID().slice(0, 8).toUpperCase()}`;
    console.error("reserve_activation_cpf_failed", { reference, codeId, error });
    throw new HttpsError("internal", `Não foi possível validar o CPF agora. Informe o código ${reference} ao suporte.`);
  }
});

/** Edita o cadastro de um aluno antes ou depois da ativação (dados, plano, desconto e 1º vencimento). */
export const updatePendingStudent = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para editar o cadastro.");
  const payload = (request.data ?? {}) as Record<string, unknown>;
  const academyId = readString(payload.academyId, "a academia");
  const activeId = optionalText(payload.studentId, 128);
  const recordId = activeId ?? readString(payload.codeId, "o código do convite");
  if ([academyId, recordId].some((id) => id.includes("/"))) throw new HttpsError("invalid-argument", "Cadastro inválido.");
  const uid = request.auth.uid;
  await requireAdmin(academyId, uid, "Somente a gestão pode editar o cadastro.");

  const name = readString(payload.name, "o nome do aluno");
  if (name.length < 2 || name.length > 120) throw new HttpsError("invalid-argument", "Informe o nome completo do aluno.");
  const email = optionalText(payload.email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpsError("invalid-argument", "E-mail inválido.");
  const requestedLoginMethod = payload.loginMethod == null ? null : studentLoginMethod(payload.loginMethod);
  const requestedLoginUsername = requestedLoginMethod === "username" ? studentLoginUsername(payload.username) : null;
  const requestedLoginEmail = requestedLoginMethod && requestedLoginMethod !== "username" ? studentLoginEmail(payload.loginEmail) : null;
  if (requestedLoginMethod && requestedLoginMethod !== "username" && !requestedLoginEmail) throw new HttpsError("invalid-argument", "Informe o e-mail que o aluno usará para entrar.");
  const phone = optionalText(payload.phone, 30);
  const cpf = optionalText(payload.cpf, 20);
  let normalizedCpf: string | null;
  try { normalizedCpf = normalizeStudentCpf(cpf); }
  catch (error) { throw new HttpsError("invalid-argument", (error as Error).message); }
  const address = optionalText(payload.address, 200);
  const birthDate = optionalIsoDate(payload.birthDate);
  const requestedPlanId = optionalText(payload.planId, 120);
  const requestedDueDate = optionalIsoDate(payload.firstDueDate);
  const requestedPlanStartedAt = optionalIsoDate(payload.planStartedAt);
  const requestedPlanEndsAt = optionalIsoDate(payload.planEndsAt);
  if (payload.discountType != null && payload.discountType !== "amount" && payload.discountType !== "percent") {
    throw new HttpsError("invalid-argument", "Tipo de desconto inválido.");
  }
  const discount = normalizeDiscount(payload.discountType, payload.discountValue);
  const controlIdAccessUnlimited = typeof payload.controlIdAccessUnlimited === "boolean" ? payload.controlIdAccessUnlimited : null;

  const academy = firestore.collection("academies").doc(academyId);
  const codeRef = activeId ? academy.collection("students").doc(activeId) : firestore.collection("accessCodes").doc(recordId);
  const charges = academy.collection("monthlyCharges");
  if (requestedPlanId?.includes("/")) throw new HttpsError("invalid-argument", "Plano inválido.");
  // Descobre o vínculo atual antes da transação para que a verificação de
  // registros legados não faça consultas amplas dentro dela.
  const initialCodeSnapshot = await codeRef.get();
  const initialCode = initialCodeSnapshot.data() ?? {};
  const initialCodeId = activeId
    ? (typeof initialCode.activationCodeId === "string" && initialCode.activationCodeId ? initialCode.activationCodeId : activeId)
    : recordId;
  const initialOldCpf = typeof initialCode.cpf === "string" && initialCode.cpf.replace(/\D/g, "").length === 11
    ? initialCode.cpf.replace(/\D/g, "")
    : null;
  const legacyCpfConflict = normalizedCpf && normalizedCpf !== initialOldCpf
    ? await hasLegacyStudentCpfConflict(academyId, normalizedCpf, initialCodeId)
    : false;
  const saved = await firestore.runTransaction(async (transaction) => {
    const code = (await transaction.get(codeRef)).data();
    if (!code || (!activeId && (code.academyId !== academyId || code.role !== "student" || code.active !== true))) {
      throw new HttpsError("failed-precondition", "Cadastro não encontrado ou já ativado. Atualize a lista.");
    }
    const codeId = activeId ? (code.activationCodeId || activeId) : recordId;
    if (typeof codeId !== "string" || codeId.includes("/")) throw new HttpsError("invalid-argument", "Código inválido.");
    const pendingRef = academy.collection("pendingStudents").doc(codeId);
    const [pendingSnap, chargesSnap, monthlySnap, feeSnap, studentChargesSnap] = await Promise.all([
      transaction.get(pendingRef), transaction.get(charges.where("accessCodeId", "==", codeId)),
      transaction.get(charges.doc("registration-" + codeId)), transaction.get(charges.doc("registration-fee-" + codeId)),
      activeId ? transaction.get(charges.where("studentId", "==", activeId)) : Promise.resolve(null),
    ]);
    // Todas as cobranças do aluno: as do convite e as criadas depois da ativação.
    const allCharges = new Map([...chargesSnap.docs, ...(studentChargesSnap?.docs ?? [])].map((entry) => [entry.id, entry]));
    const monthly = monthlySnap.data();
    const fee = feeSnap.data();
    if ([monthly, fee].some((row) => row && ![codeId, activeId, code.userId].filter(Boolean).includes(row.studentId))) {
      throw new HttpsError("failed-precondition", "Confira o vínculo das cobranças.");
    }
    const planId = requestedPlanId ?? (typeof code.planId === "string" ? code.planId : null);
    if (planId?.includes("/")) throw new HttpsError("invalid-argument", "Plano inválido.");
    const currentDiscount = normalizeDiscount(code.discountType, code.discountValue);
    let firstDueDate = requestedPlanEndsAt ?? requestedDueDate ?? (typeof code.initialDueDate === "string" && code.initialDueDate ? code.initialDueDate : todayInSaoPaulo());
    const planStartedAt = requestedPlanStartedAt ?? (typeof code.planStartedAt === "string" && code.planStartedAt ? code.planStartedAt : firstDueDate);
    const planEndsAt = requestedPlanEndsAt ?? (typeof code.planEndsAt === "string" && code.planEndsAt ? code.planEndsAt : firstDueDate);
    const previousDue = isoDate(code.planEndsAt) ?? isoDate(code.initialDueDate);
    const dueDateChanged = planId !== null && requestedPlanEndsAt !== null && requestedPlanEndsAt !== previousDue;
    if (planEndsAt < planStartedAt) throw new HttpsError("invalid-argument", "O fim do plano não pode ser anterior ao início.");
    const feeAmount = Number(payload.registrationFee ?? code.registrationFee ?? 0);
    if (!Number.isFinite(feeAmount) || feeAmount < 0 || !Number.isSafeInteger(Math.round(feeAmount * 100))) throw new HttpsError("invalid-argument", "Matrícula inválida.");
    const registrationFee = Math.round(feeAmount * 100) / 100;
    const monthlyChanged = planId !== (code.planId ?? null) ||
      discount?.type !== currentDiscount?.type || discount?.value !== currentDiscount?.value ||
      (planId !== null && requestedDueDate !== null && requestedDueDate !== code.initialDueDate) ||
      (planId !== null && requestedPlanStartedAt !== null && requestedPlanStartedAt !== code.planStartedAt) ||
      (planId !== null && requestedPlanEndsAt !== null && requestedPlanEndsAt !== code.planEndsAt);
    const billingChanged = Boolean(payload.monthlyPayment || payload.feePayment || Number(payload.installments) > 1 || Number(payload.feeInstallments) > 1 || (typeof payload.paymentNote === "string" && payload.paymentNote.trim())) ||
      registrationFee !== Number(code.registrationFee ?? 0) || (registrationFee > 0 && !fee) ||
      Boolean(planId && !monthly && Number(code.planPrice ?? 1) > 0) || monthlyChanged;

    const planSnap = billingChanged && planId ? await transaction.get(firestore.doc(`academies/${academyId}/plans/${planId}`)) : null;
  const currentLoginMethod = code.loginMethod === "google" || code.loginMethod === "username" || code.loginMethod === "email_password" ? code.loginMethod : null;
  const loginMethod = requestedLoginMethod ?? currentLoginMethod;
  const loginUsername = requestedLoginMethod ? requestedLoginUsername : (typeof code.invitedUsername === "string" ? code.invitedUsername : null);
  const loginEmail = requestedLoginMethod && requestedLoginMethod !== "username" ? requestedLoginEmail : (typeof code.invitedEmail === "string" ? code.invitedEmail.toLowerCase() : null);
    const nextRegistrationStatus = activeId ? (code.registrationStatus === "archived" ? "archived" : code.active === false ? "inactive" : "active") : (!birthDate ? "pending_completion" : "activation_pending");
    const updates: Record<string, unknown> = activeId
      ? { name, email, phone, cpf, birthDate, teacherId: optionalText(payload.teacherId, 128), anatomyProfile: payload.anatomyProfile === "feminino" ? "feminino" : "masculino" }
      : { invitedName: name, invitedEmail: loginMethod === "username" ? null : loginEmail, invitedUsername: loginMethod === "username" ? loginUsername : null, contactEmail: email?.toLowerCase() ?? null, phone, cpf, address, birthDate, loginMethod, registrationStatus: nextRegistrationStatus };
    if (controlIdAccessUnlimited !== null) updates.controlIdAccessUnlimited = controlIdAccessUnlimited;
    updates.registrationStatus = nextRegistrationStatus;
    let chargesPreserved = false;
    const chargeOps: Array<{ kind: "set"; id: string; data: Record<string, unknown> } | { kind: "delete"; id: string }> = [];
    let planName = typeof code.plan === "string" ? code.plan : "Sem plano";
    let newPrice: number | null = typeof code.planPrice === "number" ? code.planPrice : null;
    let planChange: PlanChangeDecision | null = null;

    if (billingChanged) {
      const planData = planSnap?.data();
      if (planId && (!planData || (planData.active === false && planId !== code.planId))) throw new HttpsError("failed-precondition", "Plano não encontrado ou desativado.");
      const plan = { id: planId, name: String(planData?.name ?? "Sem plano"), price: Math.max(0, Number(planData?.price ?? 0)),
        registrationFee: chargeHasActivity(fee ?? null) ? Number(fee?.originalAmount ?? fee?.amount ?? code.registrationFee) : registrationFee };
      chargesPreserved = chargeHasActivity(monthly ?? null) || chargesSnap.docs.some((entry) =>
        entry.data().chargeType === "monthly" && chargeHasActivity(entry.data()));
      // Vencimento alterado pela gestão vale mesmo com pagamento no histórico.
      if (chargesPreserved && code.initialDueDate && !dueDateChanged) firstDueDate = code.initialDueDate;
      const common = { studentName: name, studentId: activeId ?? codeId, planId, status: "pending", origin: "student_registration", accessCodeId: codeId };
      // Não recriar o primeiro ciclo de um aluno antigo já faturado pelo agendador.
      const history = activeId && !monthly ? studentChargesSnap : null;
      const alreadyBilled = history?.docs.some((entry) => isMonthlyCharge(entry.data()));
      if (alreadyBilled && (payload.monthlyPayment || Number(payload.installments) > 1)) throw new HttpsError("failed-precondition", "Já existe mensalidade no Financeiro. Use o lançamento existente.");
      try {
        const actor = { uid, now: FieldValue.serverTimestamp() };
        if (!alreadyBilled && planId) chargeOps.push(...enrollmentWrites({
          ...actor, id: monthlySnap.id, original: monthly, preserve: chargesPreserved || (!monthlyChanged && Number(payload.installments ?? 1) === 1),
          payment: payload.monthlyPayment, count: payload.installments,
          paymentParts: payload.monthlyPaymentParts,
          paymentNote: payload.paymentNote,
          proposed: { ...common, planName: plan.name, amount: applyDiscount(plan.price, discount?.type, discount?.value), dueDate: firstDueDate, chargeType: "monthly" },
        }));
        chargeOps.push(...enrollmentWrites({
          ...actor, id: feeSnap.id, original: fee, preserve: chargeHasActivity(fee ?? null),
          payment: payload.feePayment, count: payload.feeInstallments,
          paymentParts: payload.feePaymentParts,
          paymentNote: payload.paymentNote,
          proposed: { ...common, planName: "Taxa de matrícula", amount: plan.registrationFee, dueDate: fee?.dueDate ?? todayInSaoPaulo(), chargeType: "registration" },
        }));
      } catch (error) {
        throw new HttpsError("invalid-argument", error instanceof Error ? error.message : "Confira os pagamentos.");
      }
      const previousPlanId = typeof code.planId === "string" && code.planId ? code.planId : null;
      if (planId && previousPlanId && planId !== previousPlanId) {
        // Troca de plano com o ciclo já faturado: cobra só a diferença cheia,
        // ou reajusta a cobrança aberta. Preço sempre lido do plano no banco.
        const known = new Map<string, PlanChangeCharge>();
        for (const entry of allCharges.values()) known.set(entry.id, { id: entry.id, data: entry.data() });
        if (monthlySnap.exists && !known.has(monthlySnap.id)) known.set(monthlySnap.id, { id: monthlySnap.id, data: monthly ?? {} });
        planChange = decidePlanChangeCharges({
          studentId: activeId ?? codeId, studentName: name, accessCodeId: codeId,
          previousPlanId, previousPlanName: typeof code.plan === "string" && code.plan ? code.plan : "plano anterior",
          plan: { id: planId, name: plan.name, price: applyDiscount(plan.price, discount?.type, discount?.value) },
          today: todayInSaoPaulo(), charges: [...known.values()],
        });
        const decided = planChange;
        if (decided.kind !== "none" && chargeOps.some((op) => op.id === decided.chargeId)) planChange = null;
        if (planChange?.kind === "difference") {
          const existing = await transaction.get(charges.doc(planChange.chargeId));
          if (existing.exists) planChange = null;
        }
      }
      // Com o ciclo já faturado, não volta a data da próxima cobrança: o
      // agendador recriaria ciclos antigos no plano novo, em duplicidade.
      const keepNextBilling = !dueDateChanged && chargesPreserved && previousPlanId !== null && planId !== previousPlanId &&
        typeof code.nextBillingDate === "string" && code.nextBillingDate > firstDueDate;
      if (!keepNextBilling && activeId && planId && (!code.nextBillingDate || code.nextBillingDate === code.initialDueDate || dueDateChanged)) updates.nextBillingDate = firstDueDate;
      planName = plan.name;
      newPrice = plan.price;
      Object.assign(updates, {
        plan: plan.name,
        planId: plan.id,
        planInterval: typeof planData?.interval === "string" ? planData.interval : "Mensal",
        planPrice: plan.price,
        weeklyVisitLimit: Number.isInteger(planData?.weeklyVisitLimit) ? planData?.weeklyVisitLimit : null,
        dailyEntryLimit: Number.isInteger(planData?.dailyEntryLimit) ? planData?.dailyEntryLimit : 1,
        allowedWeekdays: normalizeAllowedWeekdays(planData?.allowedWeekdays),
        registrationFee: plan.registrationFee,
        initialDueDate: planId ? firstDueDate : null,
        planStartedAt: planId ? planStartedAt : null,
        planEndsAt: planId ? planEndsAt : null,
        discountType: discount?.type ?? null,
        discountValue: discount?.value ?? 0,
      });
    }

    const oldCpf = typeof code.cpf === "string" && code.cpf.replace(/\D/g, "").length === 11 ? code.cpf.replace(/\D/g, "") : null;
    const oldClaimRef = oldCpf ? cpfClaimRef(academyId, oldCpf) : null;
    const nextClaimRef = normalizedCpf ? cpfClaimRef(academyId, normalizedCpf) : null;
    const [oldClaim, nextClaim] = await Promise.all([
      oldClaimRef ? transaction.get(oldClaimRef) : Promise.resolve(null),
      nextClaimRef && normalizedCpf !== oldCpf ? transaction.get(nextClaimRef) : Promise.resolve(null),
    ]);
    if (normalizedCpf && normalizedCpf !== oldCpf && legacyCpfConflict) {
      throw new HttpsError("already-exists", "Este CPF já pertence a outro aluno cadastrado ou aguardando acesso.");
    }
    if (nextClaim?.exists && nextClaim.data()?.codeId !== codeId) {
      throw new HttpsError("already-exists", "Este CPF já pertence a outro aluno cadastrado ou aguardando acesso.");
    }
    if (oldClaimRef && oldCpf === normalizedCpf && oldClaim?.exists && oldClaim.data()?.codeId !== codeId) {
      throw new HttpsError("already-exists", "Este CPF já pertence a outro aluno cadastrado ou aguardando acesso.");
    }
    if (oldClaimRef && oldCpf !== normalizedCpf && oldClaim?.data()?.codeId === codeId) transaction.delete(oldClaimRef);
    if (nextClaimRef && (!nextClaim?.exists || normalizedCpf === oldCpf && !oldClaim?.exists)) {
      transaction.set(nextClaimRef, { codeId, cpf: normalizedCpf, createdAt: FieldValue.serverTimestamp() });
    }
    if (!activeId) updates.cpfClaimId = nextClaimRef?.id ?? null;
    transaction.update(codeRef, updates);
    const pendingData: Record<string, unknown> = {
      name, email, loginMethod, username: loginMethod === "username" ? loginUsername : null, loginEmail: loginMethod === "username" ? null : loginEmail, phone, cpf, birthDate, address, plan: planName,
      planId: billingChanged ? planId : (code.planId ?? null),
      discountType: billingChanged ? (discount?.type ?? null) : (currentDiscount?.type ?? null),
      discountValue: billingChanged ? (discount?.value ?? 0) : (currentDiscount?.value ?? 0),
      firstDueDate: billingChanged && planId ? firstDueDate : (code.initialDueDate ?? null),
      planStartedAt: billingChanged && planId ? planStartedAt : (code.planStartedAt ?? null),
      planEndsAt: billingChanged && planId ? planEndsAt : (code.planEndsAt ?? null),
      registrationStatus: nextRegistrationStatus,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (controlIdAccessUnlimited !== null) pendingData.controlIdAccessUnlimited = controlIdAccessUnlimited;
    if (!activeId) {
      Object.assign(pendingData, { registrationFee: updates.registrationFee ?? code.registrationFee ?? 0 });
      if (pendingSnap.exists) transaction.update(pendingRef, pendingData);
      else transaction.set(pendingRef, { ...pendingData, controlIdUserId: null, faceEnrolled: false, createdBy: uid, createdAt: FieldValue.serverTimestamp() });
    }
    const touched = new Set(chargeOps.map((op) => op.id));
    for (const op of chargeOps) {
      const ref = firestore.doc(`academies/${academyId}/monthlyCharges/${op.id}`);
      const previous = op.id === monthlySnap.id ? monthly : op.id === feeSnap.id ? fee : undefined;
      if (previous?.voidedAt) continue;
      if (op.kind === "delete") transaction.delete(ref);
      else if (op.data.parentChargeId) transaction.create(ref, op.data);
      else transaction.set(ref, op.data);
    }
    if (planChange?.kind === "reprice") {
      transaction.update(firestore.doc(`academies/${academyId}/monthlyCharges/${planChange.chargeId}`), { ...planChange.data, updatedAt: FieldValue.serverTimestamp() });
      touched.add(planChange.chargeId);
    } else if (planChange?.kind === "difference") {
      transaction.create(firestore.doc(`academies/${academyId}/monthlyCharges/${planChange.chargeId}`), { ...planChange.data, createdBy: uid, createdAt: FieldValue.serverTimestamp() });
      touched.add(planChange.chargeId);
    }
    // Vencimento novo: a mensalidade em aberto do ciclo muda junto no Financeiro.
    const dueDateMove = dueDateChanged
      ? decideDueDateMove({ previousDue, nextDue: planEndsAt, charges: [...allCharges.values()].filter((entry) => !chargeOps.some((op) => op.id === entry.id)).map((entry) => ({ id: entry.id, data: entry.data() })) })
      : null;
    for (const item of allCharges.values()) {
      const rewritten = chargeOps.some((op) => op.id === item.id);
      const patch = {
        ...(!rewritten && item.data().studentName !== name ? { studentName: name } : {}),
        ...(dueDateMove?.chargeId === item.id ? dueDateMove.data : {}),
      };
      if (Object.keys(patch).length) transaction.update(item.ref, { ...patch, updatedAt: FieldValue.serverTimestamp() });
    }
    transaction.set(firestore.collection(`academies/${academyId}/auditLogs`).doc(), {
      type: activeId ? "student_updated" : "pending_student_updated",
      changes: chargeOps.map((op) => ({ id: op.id, action: op.kind, amount: op.kind === "set" ? op.data.amount : null, method: op.kind === "set" ? op.data.paymentMethod ?? null : null })),
      previousMonthlyMethod: monthly?.paymentMethod ?? null, previousFeeMethod: fee?.paymentMethod ?? null,
      actorId: uid,
      targetUserId: recordId,
      billingChanged,
      chargesPreserved,
      previousPlan: typeof code.plan === "string" ? code.plan : null,
      newPlan: planName,
      previousPrice: typeof code.planPrice === "number" ? code.planPrice : null,
      newPrice,
      previousDiscount: currentDiscount,
      newDiscount: billingChanged ? discount : currentDiscount,
      previousFirstDueDate: typeof code.initialDueDate === "string" ? code.initialDueDate : null,
      newFirstDueDate: billingChanged ? firstDueDate : (code.initialDueDate ?? null),
      previousPlanStartedAt: typeof code.planStartedAt === "string" ? code.planStartedAt : null,
      newPlanStartedAt: billingChanged ? planStartedAt : (code.planStartedAt ?? null),
      previousPlanEndsAt: typeof code.planEndsAt === "string" ? code.planEndsAt : null,
      newPlanEndsAt: billingChanged ? planEndsAt : (code.planEndsAt ?? null),
      dueDateMove: dueDateMove ? { chargeId: dueDateMove.chargeId, from: dueDateMove.previousDueDate, to: dueDateMove.data.dueDate } : null,
      previousPlanId: typeof code.planId === "string" ? code.planId : null,
      previousPlanName: typeof code.plan === "string" ? code.plan : null,
      newPlanName: planName,
      planChange: planChange ? { kind: planChange.kind, cycle: planChange.cycle, chargedBeforeChange: planChange.chargedTotal, difference: planChange.difference, chargeId: planChange.kind === "none" ? null : planChange.chargeId } : null,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { ok: true, plan: planName, billingChanged, chargesPreserved, planDifference: planChange?.kind === "difference" ? planChange.difference : 0,
      planStartedAt: billingChanged && planId ? planStartedAt : (code.planStartedAt ?? null), planEndsAt: billingChanged && planId ? planEndsAt : (code.planEndsAt ?? null),
      dueDateMoved: Boolean(dueDateMove), previousName: activeId ? code.name : code.invitedName, linkedIds: [...new Set([recordId, codeId, code.userId].filter((id): id is string => typeof id === "string" && id.length > 0))] };
  });
  const { previousName, linkedIds, ...response } = saved;
  let nameSynced = true;
  if (previousName !== name) {
    try { await syncStudentNameCopies(academyId, linkedIds, name); }
    catch (error) { nameSynced = false; console.error("Nome salvo, mas falhou a atualização das cópias.", { academyId, code: (error as { code?: unknown }).code ?? null }); }
  }
  return { ...response, nameSynced };
});

/** Leva o nome novo às telas que guardam uma cópia dele. */
async function syncStudentNameCopies(academyId: string, ids: string[], name: string) {
  const academy = firestore.collection("academies").doc(academyId);
  const snapshots = await Promise.all(["workouts", "assessments", "anamneses", "attendance", "financialSales"]
    .map((collectionName) => academy.collection(collectionName).where("studentId", "in", ids).get()));
  const refs = snapshots.flatMap((snapshot) => snapshot.docs.filter((item) => item.data().studentName !== name).map((item) => item.ref));
  for (let index = 0; index < refs.length; index += 400) {
    const batch = firestore.batch();
    refs.slice(index, index + 400).forEach((ref) => batch.update(ref, { studentName: name }));
    await batch.commit();
  }
  const members = await Promise.all(ids.map((id) => academy.collection("members").doc(id).get()));
  await Promise.all(members.filter((item) => item.exists && item.data()?.role === "student").map((item) => item.ref.update({ displayName: name })));
}

/** Baixa total ou parcial de uma cobrança. Idempotente pelo requestId. */
export const receiveChargePayment = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para registrar o pagamento.");
  const payload = (request.data ?? {}) as Record<string, unknown>;
  const academyId = readString(payload.academyId, "a academia");
  const chargeId = readString(payload.chargeId, "a cobrança");
  const requestId = readRequestId(payload.requestId);
  if (!isPaymentMethod(payload.method)) throw new HttpsError("invalid-argument", "Forma de pagamento inválida.");
  const method = payload.method;
  const received = Number(payload.amount);
  const uid = request.auth.uid;
  await requireAdmin(academyId, uid, "Somente a gestão pode registrar pagamentos.");

  const chargeRef = firestore.doc(`academies/${academyId}/monthlyCharges/${chargeId}`);
  const pieceRef = firestore.doc(`academies/${academyId}/monthlyCharges/${chargeId}-pg-${requestId}`);
  return firestore.runTransaction(async (transaction) => {
    const [chargeSnap, pieceSnap] = await Promise.all([transaction.get(chargeRef), transaction.get(pieceRef)]);
    if (!chargeSnap.exists) throw new HttpsError("not-found", "Cobrança não encontrada.");
    const charge = chargeSnap.data() ?? {};
    if (charge.voidedAt) throw new HttpsError("failed-precondition", "Este lançamento foi excluído. Restaure antes de registrar um pagamento.");
    if (pieceSnap.exists || charge.lastPaymentRequestId === requestId) return { ok: true, repeated: true };
    if (charge.status === "paid") throw new HttpsError("failed-precondition", "Esta cobrança já está paga.");
    const plan = planPartialPayment(Number(charge.amount ?? 0), received);
    if (!plan.ok) throw new HttpsError("invalid-argument", plan.reason);
    const cycleDate = charge.billingCycleDate ?? charge.dueDate ?? null;
    if (plan.full) {
      transaction.update(chargeRef, { status: "paid", paymentMethod: method, paidAt: FieldValue.serverTimestamp(), paidBy: uid, lastPaymentRequestId: requestId, billingCycleDate: cycleDate, updatedAt: FieldValue.serverTimestamp() });
    } else {
      const basePlanName = typeof charge.basePlanName === "string" ? charge.basePlanName : String(charge.planName ?? "Mensalidade");
      transaction.create(pieceRef, {
        studentId: charge.studentId ?? null,
        studentName: charge.studentName ?? "Aluno",
        planId: charge.planId ?? null,
        planName: `${basePlanName} · pagamento parcial`,
        amount: plan.paid,
        dueDate: charge.dueDate ?? null,
        billingCycleDate: cycleDate,
        status: "paid",
        paymentMethod: method,
        paidAt: FieldValue.serverTimestamp(),
        paidBy: uid,
        chargeType: charge.chargeType ?? null,
        accessCodeId: charge.accessCodeId ?? null,
        origin: "partial_payment",
        parentChargeId: chargeId,
        createdBy: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
      transaction.update(chargeRef, {
        amount: plan.remaining,
        originalAmount: charge.originalAmount ?? charge.amount,
        receivedAmount: Math.round((Number(charge.receivedAmount ?? 0) + plan.paid) * 100) / 100,
        basePlanName,
        billingCycleDate: cycleDate,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    transaction.set(firestore.collection(`academies/${academyId}/auditLogs`).doc(), {
      type: plan.full ? "charge_paid" : "charge_partially_paid",
      actorId: uid,
      chargeId,
      studentId: charge.studentId ?? null,
      amount: plan.paid,
      remaining: plan.remaining,
      method,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { ok: true, full: plan.full, remaining: plan.remaining };
  });
});

/** Divide o saldo de uma cobrança em parcelas (entrada + resto, ou várias datas). */
export const splitCharge = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para parcelar.");
  const payload = (request.data ?? {}) as Record<string, unknown>;
  const academyId = readString(payload.academyId, "a academia");
  const chargeId = readString(payload.chargeId, "a cobrança");
  const requestId = readRequestId(payload.requestId);
  const uid = request.auth.uid;
  await requireAdmin(academyId, uid, "Somente a gestão pode parcelar cobranças.");

  const chargeRef = firestore.doc(`academies/${academyId}/monthlyCharges/${chargeId}`);
  return firestore.runTransaction(async (transaction) => {
    const chargeSnap = await transaction.get(chargeRef);
    if (!chargeSnap.exists) throw new HttpsError("not-found", "Cobrança não encontrada.");
    const charge = chargeSnap.data() ?? {};
    if (charge.voidedAt) throw new HttpsError("failed-precondition", "Este lançamento foi excluído. Restaure antes de parcelar.");
    if (charge.lastSplitRequestId === requestId) return { ok: true, repeated: true };
    if (charge.status === "paid") throw new HttpsError("failed-precondition", "Esta cobrança já está paga.");
    const plan = planInstallments(Number(charge.amount ?? 0), payload.parts);
    if (!plan.ok) throw new HttpsError("invalid-argument", plan.reason);
    const count = plan.parts.length;
    const basePlanName = typeof charge.basePlanName === "string" ? charge.basePlanName : String(charge.planName ?? "Mensalidade");
    const groupId = typeof charge.installmentGroupId === "string" ? charge.installmentGroupId : chargeId;
    const cycleDate = charge.billingCycleDate ?? charge.dueDate ?? null;
    transaction.update(chargeRef, {
      amount: plan.parts[0].amount,
      dueDate: plan.parts[0].dueDate,
      planName: `${basePlanName} · parcela 1/${count}`,
      basePlanName,
      originalAmount: charge.originalAmount ?? charge.amount,
      installmentGroupId: groupId,
      billingCycleDate: cycleDate,
      lastSplitRequestId: requestId,
      updatedAt: FieldValue.serverTimestamp(),
    });
    plan.parts.slice(1).forEach((part, index) => {
      transaction.create(firestore.doc(`academies/${academyId}/monthlyCharges/${chargeId}-${requestId}-${index + 2}`), {
        studentId: charge.studentId ?? null,
        studentName: charge.studentName ?? "Aluno",
        planId: charge.planId ?? null,
        planName: `${basePlanName} · parcela ${index + 2}/${count}`,
        basePlanName,
        amount: part.amount,
        dueDate: part.dueDate,
        billingCycleDate: cycleDate,
        status: "pending",
        chargeType: charge.chargeType ?? null,
        accessCodeId: charge.accessCodeId ?? null,
        origin: "installment",
        installmentGroupId: groupId,
        parentChargeId: chargeId,
        createdBy: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    });
    transaction.set(firestore.collection(`academies/${academyId}/auditLogs`).doc(), {
      type: "charge_split",
      actorId: uid,
      chargeId,
      studentId: charge.studentId ?? null,
      previousAmount: charge.amount ?? null,
      parts: plan.parts,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { ok: true, parts: count };
  });
});

/** Ao ativar a conta, leva para o aluno todas as cobranças criadas no convite (inclusive parcelas e pagamentos parciais). */
export const linkActivatedStudentCharges = onDocumentCreated({ document: "academies/{academyId}/students/{studentId}", region }, async (event) => {
  const data = event.data?.data();
  const codeId = typeof data?.activationCodeId === "string" ? data.activationCodeId : "";
  if (!codeId) return;
  const { academyId, studentId } = event.params;
  const charges = await firestore.collection(`academies/${academyId}/monthlyCharges`).where("accessCodeId", "==", codeId).get();
  const batch = firestore.batch();
  let count = 0;
  for (const item of charges.docs) {
    if (item.data().studentId !== codeId) continue;
    batch.update(item.ref, { studentId, studentName: typeof data?.name === "string" ? data.name : item.data().studentName ?? "Aluno", updatedAt: FieldValue.serverTimestamp() });
    count += 1;
  }
  if (count) await batch.commit();
});

/** Migra fichas criadas enquanto o aluno ainda estava sem aplicativo. */
export const migratePendingStudentRecords = onDocumentCreated({ document: "academies/{academyId}/students/{studentId}", region }, async (event) => {
  const data = event.data?.data();
  const codeId = typeof data?.activationCodeId === "string" ? data.activationCodeId : "";
  if (!codeId || codeId === event.params.studentId) return;
  const academyPath = `academies/${event.params.academyId}`;
  const [workouts, assessments, attendance] = await Promise.all([
    firestore.collection(`${academyPath}/workouts`).where("studentRecordId", "==", codeId).get(),
    firestore.collection(`${academyPath}/assessments`).where("studentId", "==", codeId).get(),
    firestore.collection(`${academyPath}/attendance`).where("studentId", "==", codeId).get(),
  ]);
  const batch = firestore.batch();
  const uid = event.params.studentId;
  workouts.docs.forEach((item) => batch.update(item.ref, { studentId: uid, studentUserId: uid, studentRecordId: uid, migratedFromInvitation: codeId, migratedAt: FieldValue.serverTimestamp() }));
  assessments.docs.forEach((item) => batch.update(item.ref, { studentId: uid, migratedFromInvitation: codeId, migratedAt: FieldValue.serverTimestamp() }));
  attendance.docs.forEach((item) => batch.update(item.ref, { studentId: uid, migratedFromInvitation: codeId, migratedAt: FieldValue.serverTimestamp() }));
  if (workouts.size + assessments.size + attendance.size) await batch.commit();
});

export const updatePendingStudentPlan = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para alterar o plano.");
  const payload = (request.data ?? {}) as { academyId?: unknown; codeId?: unknown; planId?: unknown };
  const academyId = readString(payload.academyId, "a academia");
  const codeId = readString(payload.codeId, "o código do convite");
  const planId = readString(payload.planId, "o plano");
  const uid = request.auth.uid;
  const membership = await activeMembership(academyId, uid);
  if (membership.data()?.role !== "admin") throw new HttpsError("permission-denied", "Somente a gestão pode alterar o plano.");

  const codeRef = firestore.doc(`accessCodes/${codeId}`);
  const planRef = firestore.doc(`academies/${academyId}/plans/${planId}`);
  const pendingRef = firestore.doc(`academies/${academyId}/pendingStudents/${codeId}`);
  const monthlyRef = firestore.doc(`academies/${academyId}/monthlyCharges/registration-${codeId}`);
  const feeRef = firestore.doc(`academies/${academyId}/monthlyCharges/registration-fee-${codeId}`);

  return firestore.runTransaction(async (transaction) => {
    const [codeSnap, planSnap, pendingSnap, monthlySnap, feeSnap] = await Promise.all([
      transaction.get(codeRef), transaction.get(planRef), transaction.get(pendingRef), transaction.get(monthlyRef), transaction.get(feeRef),
    ]);
    const code = codeSnap.data();
    if (!codeSnap.exists || code?.academyId !== academyId || code?.role !== "student" || code?.active !== true) {
      throw new HttpsError("failed-precondition", "Convite não encontrado ou já ativado.");
    }
    const planData = planSnap.data();
    if (!planSnap.exists || planData?.active === false) throw new HttpsError("failed-precondition", "Plano não encontrado ou desativado.");
    const plan = {
      id: planSnap.id,
      name: typeof planData?.name === "string" ? planData.name : "Plano",
      price: Number.isFinite(Number(planData?.price)) ? Math.max(Number(planData?.price), 0) : 0,
      registrationFee: Number.isFinite(Number(planData?.registrationFee)) ? Math.max(Number(planData?.registrationFee), 0) : 0,
    };
    const today = todayInSaoPaulo();
    const firstDueDate = typeof code.initialDueDate === "string" && code.initialDueDate ? code.initialDueDate : today;
    const studentName = typeof code.invitedName === "string" ? code.invitedName : "Aluno";
    const decision = decidePendingPlanCharges({
      codeId, studentName, plan: { ...plan, price: applyDiscount(plan.price, code.discountType, code.discountValue) }, firstDueDate, today,
      monthly: monthlySnap.exists ? (monthlySnap.data() ?? {}) : null,
      fee: feeSnap.exists ? (feeSnap.data() ?? {}) : null,
    });
    const previousPlan = typeof code.plan === "string" ? code.plan : "Sem plano";
    transaction.update(codeRef, {
      plan: plan.name,
      planId: plan.id,
      planInterval: typeof planData?.interval === "string" ? planData.interval : "Mensal",
      planPrice: plan.price,
      weeklyVisitLimit: Number.isInteger(planData?.weeklyVisitLimit) ? planData?.weeklyVisitLimit : null,
      dailyEntryLimit: Number.isInteger(planData?.dailyEntryLimit) ? planData?.dailyEntryLimit : 1,
      allowedWeekdays: normalizeAllowedWeekdays(planData?.allowedWeekdays),
      registrationFee: plan.registrationFee,
      initialDueDate: firstDueDate,
    });
    if (pendingSnap.exists) transaction.update(pendingRef, { plan: plan.name, planId: plan.id, firstDueDate, updatedAt: FieldValue.serverTimestamp() });
    for (const op of decision.ops) {
      const ref = firestore.doc(`academies/${academyId}/monthlyCharges/${op.id}`);
      const previous = op.id === monthlySnap.id ? monthlySnap.data() : op.id === feeSnap.id ? feeSnap.data() : undefined;
      if (previous?.voidedAt) continue;
      if (op.kind === "delete") transaction.delete(ref);
      else transaction.set(ref, { ...op.data, createdBy: uid, createdAt: FieldValue.serverTimestamp() });
    }
    transaction.set(firestore.collection(`academies/${academyId}/auditLogs`).doc(), {
      type: "pending_student_plan_changed",
      actorId: uid,
      targetUserId: codeId,
      previousPlan,
      newPlan: plan.name,
      newPlanId: plan.id,
      chargesPreserved: decision.preserved,
      newPrice: plan.price,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { ok: true, plan: plan.name, chargesPreserved: decision.preserved };
  });
});

/** Enfileira atualizações futuras sem carregar dados biométricos para a nuvem. */
export const queueControlIdStudentSyncOnWrite = onDocumentWritten({ document: "academies/{academyId}/students/{studentId}", region }, async (event) => {
  const before = event.data?.before.exists ? event.data.before.data() ?? {} : null;
  const after = event.data?.after.exists ? event.data.after.data() ?? {} : null;
  if (!after) return;
  const relevantFields = ["name", "activationCodeId", "active", "accessBlocked"];
  if (before && !relevantFields.some((field) => before[field] !== after[field])) return;
  await queueControlIdStudentSyncForDevices(event.params.academyId, event.params.studentId, after);
});

/**
 * Registra venda de balcão em uma única transação: valida o estoque atual,
 * baixa os itens e lança a receita recebida ou a cobrança do aluno.
 */
export const registerCounterSale = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para registrar a venda.");
  if (request.auth.token.passwordChangeRequired === true) {
    throw new HttpsError("permission-denied", "Altere sua senha antes de continuar.");
  }
  const uid = request.auth.uid;

  const payload = (request.data ?? {}) as CounterSalePayload;
  const academyId = readString(payload.academyId, "a academia");
  const saleId = readString(payload.saleId, "o identificador da venda");
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(saleId)) throw new HttpsError("invalid-argument", "Identificador de venda inválido.");
  const membership = await activeMembership(academyId, uid);
  if (membership.data()?.role !== "admin") throw new HttpsError("permission-denied", "Somente a gestão pode registrar vendas de balcão.");

  const paymentMode = payload.paymentMode === "on_account" ? "on_account" : payload.paymentMode === "paid" ? "paid" : null;
  if (!paymentMode) throw new HttpsError("invalid-argument", "Escolha pagamento imediato ou lançamento na conta do aluno.");
  const paymentMethods = ["Pix", "Dinheiro", "Cartão de débito", "Cartão de crédito", "Transferência"];
  const paymentMethod = typeof payload.paymentMethod === "string" && paymentMethods.includes(payload.paymentMethod) ? payload.paymentMethod : null;
  if (paymentMode === "paid" && !paymentMethod) throw new HttpsError("invalid-argument", "Informe a forma de pagamento.");

  const studentId = payload.studentId == null || payload.studentId === "" ? null : readString(payload.studentId, "o aluno");
  if (paymentMode === "on_account" && !studentId) throw new HttpsError("invalid-argument", "Selecione o aluno para lançar a venda na conta.");
  if (studentId?.includes("/")) throw new HttpsError("invalid-argument", "Identificador de aluno inválido.");

  if (!Array.isArray(payload.items) || payload.items.length < 1 || payload.items.length > 30) {
    throw new HttpsError("invalid-argument", "Adicione de 1 a 30 produtos à venda.");
  }
  const quantities = new Map<string, number>();
  for (const rawItem of payload.items) {
    if (!rawItem || typeof rawItem !== "object") throw new HttpsError("invalid-argument", "Um produto da venda é inválido.");
    const item = rawItem as { productId?: unknown; quantity?: unknown };
    const productId = readString(item.productId, "um produto");
    const quantity = Number(item.quantity);
    if (productId.includes("/") || productId.length > 140 || !Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      throw new HttpsError("invalid-argument", "Produto ou quantidade inválida.");
    }
    quantities.set(productId, (quantities.get(productId) ?? 0) + quantity);
  }
  if (quantities.size > 30 || [...quantities.values()].some((quantity) => quantity > 100)) {
    throw new HttpsError("invalid-argument", "Limite da venda excedido.");
  }

  const saleRef = firestore.doc(`academies/${academyId}/stockSales/${saleId}`);
  const financialSaleRef = firestore.doc(`academies/${academyId}/financialSales/${saleId}`);
  const studentRef = studentId ? firestore.doc(`academies/${academyId}/students/${studentId}`) : null;
  const lines = [...quantities.entries()].map(([productId, quantity]) => ({
    productId,
    quantity,
    itemRef: firestore.doc(`academies/${academyId}/stockItems/${productId}`),
    movementRef: firestore.doc(`academies/${academyId}/stockMovements/${saleId}-${productId}`),
  }));
  const chargeRef = paymentMode === "on_account" ? firestore.doc(`academies/${academyId}/monthlyCharges/sale-${saleId}`) : null;
  const saleDate = new Date().toISOString();
  const dueDate = todayInSaoPaulo();

  return firestore.runTransaction(async (transaction) => {
    const saleSnapshot = await transaction.get(saleRef);
    if (saleSnapshot.exists) {
      return { ok: true, saleId, alreadyProcessed: true, amount: Number(saleSnapshot.data()?.amount ?? 0) };
    }

    const refs = [...lines.map((line) => line.itemRef), ...(studentRef ? [studentRef] : [])];
    const snapshots = await Promise.all(refs.map((ref) => transaction.get(ref)));
    const productSnapshots = snapshots.slice(0, lines.length);
    const studentSnapshot = studentRef ? snapshots[lines.length] : undefined;
    if (studentSnapshot && (!studentSnapshot.exists || studentSnapshot.data()?.active === false)) {
      throw new HttpsError("not-found", "O aluno selecionado não está ativo nesta academia.");
    }

    let amount = 0;
    const saleItems = lines.map((line, index) => {
      const snapshot = productSnapshots[index];
      if (!snapshot.exists) throw new HttpsError("not-found", "Um produto não foi encontrado no estoque.");
      const data = snapshot.data() ?? {};
      if (data.kind !== "product") throw new HttpsError("failed-precondition", "Somente produtos cadastrados para venda podem entrar no caixa.");
      const stockQuantity = Number(data.quantity ?? 0);
      const unitPrice = Number(data.salePrice ?? 0);
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) throw new HttpsError("failed-precondition", `${String(data.name ?? "Produto")} não tem preço de venda cadastrado.`);
      if (!Number.isInteger(stockQuantity) || stockQuantity < line.quantity) throw new HttpsError("failed-precondition", `Estoque insuficiente para ${String(data.name ?? "o produto")}. Saldo atual: ${Math.max(0, stockQuantity)}.`);
      const lineTotal = Math.round(unitPrice * line.quantity * 100) / 100;
      amount += lineTotal;
      return {
        ...line,
        name: String(data.name ?? "Produto"),
        unitPrice,
        lineTotal,
        quantityBefore: stockQuantity,
        quantityAfter: stockQuantity - line.quantity,
        exited: Number(data.exited ?? 0),
      };
    });
    amount = Math.round(amount * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) throw new HttpsError("failed-precondition", "O valor calculado da venda é inválido.");

    const studentName = studentSnapshot?.data()?.name ? String(studentSnapshot.data()?.name).slice(0, 120) : null;
    const submittedBuyerName = typeof payload.buyerName === "string" ? payload.buyerName.trim().slice(0, 120) : "";
    const buyerName = studentName ?? (submittedBuyerName || "Cliente avulso");
    const description = saleItems.map((item) => `${item.quantity}x ${item.name}`).join(" · ").slice(0, 500);
    const saleRecord = {
      saleId,
      description,
      studentId,
      studentName,
      buyerName,
      amount,
      paymentMethod: paymentMode === "paid" ? paymentMethod : "Conta do aluno",
      paymentStatus: paymentMode === "paid" ? "paid" : "pending",
      date: saleDate,
      items: saleItems.map(({ productId, name, quantity, unitPrice, lineTotal }) => ({ productId, name, quantity, unitPrice, lineTotal })),
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
    };
    transaction.create(saleRef, saleRecord);
    for (const item of saleItems) {
      transaction.update(item.itemRef, {
        quantity: item.quantityAfter,
        exited: item.exited + item.quantity,
        updatedAt: FieldValue.serverTimestamp(),
      });
      transaction.create(item.movementRef, {
        itemId: item.productId,
        itemName: item.name,
        type: "saída",
        quantity: item.quantity,
        date: saleDate,
        note: `Venda no balcão · ${saleId}`,
        balance: item.quantityAfter,
        saleId,
        studentId,
        buyerName,
        paymentMethod: paymentMode === "paid" ? paymentMethod : "Conta do aluno",
        totalAmount: item.lineTotal,
        createdBy: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    if (paymentMode === "paid") {
      transaction.create(financialSaleRef, {
        description: `Venda no balcão · ${description}`,
        studentId,
        studentName,
        buyerName,
        amount,
        paymentMethod,
        date: saleDate,
        saleId,
        origin: "stock",
        createdBy: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    } else if (chargeRef) {
      transaction.create(chargeRef, {
        studentId,
        studentName,
        planName: `Compra no balcão · ${description}`,
        amount,
        dueDate,
        status: "pending",
        chargeType: "service",
        origin: "stock_sale",
        saleId,
        createdBy: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
    }
    return { ok: true, saleId, alreadyProcessed: false, amount };
  });
});

function isoDate(value: unknown) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (value && typeof value === "object" && "toDate" in value && typeof (value as { toDate?: unknown }).toDate === "function") {
    return (value as { toDate: () => Date }).toDate().toISOString().slice(0, 10);
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  return null;
}

function dateFromIso(value: unknown) {
  const normalized = isoDate(value);
  if (!normalized) return null;
  const [year, month, day] = normalized.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

function todayInSaoPaulo() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function isMonthlyCharge(data: FirebaseFirestore.DocumentData) {
  // Backward compatibility for monthly charges created before chargeType existed.
  return data.chargeType === "monthly" || (!data.chargeType && typeof data.planId === "string" && data.planId.length > 0);
}

async function syncStudentFinancialAccess(academyId: string, studentId: string) {
  if (!academyId || !studentId) return;
  const studentRef = firestore.doc(`academies/${academyId}/students/${studentId}`);
  const studentSnapshot = await studentRef.get();
  if (!studentSnapshot.exists) return;
  const student = studentSnapshot.data() ?? {};
  const chargesSnapshot = await firestore.collection(`academies/${academyId}/monthlyCharges`).where("studentId", "==", studentId).get();
  const today = todayInSaoPaulo();
  const overdueChargeIds = chargesSnapshot.docs.filter((charge) => {
    const data = charge.data();
    return !data.voidedAt && isMonthlyCharge(data) && data.status !== "paid" && (isoDate(data.dueDate) ?? "9999-12-31") < today;
  }).map((charge) => charge.id);
  const manualExemptions = Array.isArray(student.accessOverrideChargeIds) ? student.accessOverrideChargeIds.filter((id: unknown): id is string => typeof id === "string") : [];
  const blocked = overdueChargeIds.some((chargeId) => !manualExemptions.includes(chargeId));
  const remainingExemptions = manualExemptions.filter((chargeId: string) => overdueChargeIds.includes(chargeId));
  const userId = typeof student.userId === "string" ? student.userId : studentId;
  const payload = {
    accessBlocked: blocked,
    accessBlockReason: blocked ? "cobranca_em_atraso" : null,
    accessOverrideChargeIds: remainingExemptions,
    accessStatusUpdatedAt: FieldValue.serverTimestamp(),
  };
  const batch = firestore.batch();
  batch.set(studentRef, payload, { merge: true });
  batch.set(firestore.doc(`academies/${academyId}/members/${userId}`), payload, { merge: true });
  await batch.commit();
}

export const syncFinancialAccessAfterChargeChange = onDocumentWritten({ document: "academies/{academyId}/monthlyCharges/{chargeId}", region }, async (event) => {
  const before = event.data?.before.exists ? event.data.before.data() : undefined;
  const after = event.data?.after.exists ? event.data.after.data() : undefined;
  const studentId = typeof after?.studentId === "string" ? after.studentId : typeof before?.studentId === "string" ? before.studentId : "";
  if (!studentId) return;
  await syncStudentFinancialAccess(event.params.academyId, studentId);
});

function addBillingMonths(date: Date, months: number) {
  const next = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(date.getDate(), lastDay));
  return next;
}

function billingIntervalMonths(value: unknown) {
  const label = String(value ?? "Mensal").toLocaleLowerCase("pt-BR");
  if (label.includes("anual") || label.includes("ano")) return 12;
  if (label.includes("semestral") || label.includes("semestre")) return 6;
  if (label.includes("trimestral") || label.includes("trimestre")) return 3;
  return 1;
}

function recurringChargeId(studentId: string, planId: string, dueDate: string) {
  return `recurring-${studentId}-${planId}-${dueDate}`.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 140);
}

/**
 * Gera mensalidades de planos ativos e marca o acesso financeiro do aluno.
 * A catraca ainda não é acionada por esta rotina; o campo accessBlocked fica
 * pronto para a futura integração física.
 */
export const generateRecurringCharges = onSchedule({ schedule: "15 3 * * *", timeZone: "America/Sao_Paulo", region }, async () => {
  const today = todayInSaoPaulo();
  const academySnapshot = await firestore.collection("academies").get();
  let created = 0;
  let blocked = 0;

  for (const academy of academySnapshot.docs) {
    const academyId = academy.id;
    const [studentsSnapshot, plansSnapshot, chargesSnapshot] = await Promise.all([
      firestore.collection(`academies/${academyId}/students`).get(),
      firestore.collection(`academies/${academyId}/plans`).get(),
      firestore.collection(`academies/${academyId}/monthlyCharges`).get(),
    ]);
    const plans = new Map(plansSnapshot.docs.filter((item) => item.data().active !== false).map((item) => [item.id, item.data()]));
    const chargesByStudent = new Map<string, Array<{ id: string; dueDate?: unknown; billingCycleDate?: unknown; status?: unknown; chargeType?: unknown; planId?: unknown; voidedAt?: unknown }>>();
    chargesSnapshot.docs.forEach((item) => {
      const data = item.data();
      const studentId = typeof data.studentId === "string" ? data.studentId : "";
      if (!studentId) return;
      chargesByStudent.set(studentId, [...(chargesByStudent.get(studentId) ?? []), { id: item.id, ...data }]);
    });
    let batch = firestore.batch();
    let writes = 0;
    const flush = async () => {
      if (!writes) return;
      await batch.commit();
      batch = firestore.batch();
      writes = 0;
    };

    for (const studentSnapshot of studentsSnapshot.docs.filter((item) => item.data().active !== false)) {
      const student = studentSnapshot.data();
      const planId = typeof student.planId === "string" ? student.planId : "";
      const plan = planId ? plans.get(planId) : undefined;
      const price = applyDiscount(Number(plan?.price ?? student.planPrice ?? 0), student.discountType, student.discountValue);
      if (!plan || !price || price <= 0) continue;
      const unlinked = typeof student.activationCodeId === "string" ? chargesByStudent.get(student.activationCodeId) : undefined;
      const studentCharges = [...(chargesByStudent.get(studentSnapshot.id) ?? []), ...(unlinked ?? [])];
      const firstDate = dateFromIso(student.nextBillingDate) ?? dateFromIso(student.initialDueDate) ?? dateFromIso(student.planStartedAt) ?? dateFromIso(student.joinedAt) ?? new Date();
      let cursor = firstDate;
      let iterations = 0;
      while (isoDate(cursor)! <= today && iterations < 24) {
        const dueDate = isoDate(cursor)!;
        const existing = studentCharges.some((charge) => {
          const cycle = isoDate(charge.billingCycleDate ?? charge.dueDate);
          return isMonthlyCharge(charge) && (
            (cycle === dueDate && charge.planId === planId) ||
            registrationCoversCycle(student.activationCodeId, charge.id, cycle, dueDate)
          );
        });
        if (!existing) {
          const chargeId = recurringChargeId(studentSnapshot.id, planId, dueDate);
          batch.create(firestore.doc(`academies/${academyId}/monthlyCharges/${chargeId}`), {
            studentId: studentSnapshot.id,
            studentName: String(student.name ?? "Aluno"),
            planId,
            planName: String(plan.name ?? student.plan ?? "Mensalidade"),
            amount: price,
            dueDate,
            status: "pending",
            chargeType: "monthly",
            origin: "recurring_scheduler",
            createdAt: FieldValue.serverTimestamp(),
          });
          studentCharges.push({ id: chargeId, dueDate, status: "pending", chargeType: "monthly", planId });
          writes += 1;
          created += 1;
        }
        cursor = addBillingMonths(cursor, billingIntervalMonths(plan.interval));
        iterations += 1;
        if (writes >= 450) await flush();
      }
      const overdueChargeIds = studentCharges.filter((charge) => !charge.voidedAt && isMonthlyCharge(charge) && charge.status !== "paid" && (isoDate(charge.dueDate) ?? "9999-12-31") < today).map((charge) => charge.id);
      const manualExemptions = Array.isArray(student.accessOverrideChargeIds) ? student.accessOverrideChargeIds.filter((id: unknown): id is string => typeof id === "string") : [];
      const overdue = overdueChargeIds.some((chargeId) => !manualExemptions.includes(chargeId));
      const remainingExemptions = manualExemptions.filter((chargeId: string) => overdueChargeIds.includes(chargeId));
      if (overdue) blocked += 1;
      const nextBillingDate = isoDate(cursor);
      const accessPayload = { nextBillingDate, accessBlocked: overdue, accessBlockReason: overdue ? "cobranca_em_atraso" : null, accessOverrideChargeIds: remainingExemptions, accessStatusUpdatedAt: FieldValue.serverTimestamp() };
      batch.set(studentSnapshot.ref, accessPayload, { merge: true });
      writes += 1;
      const userId = typeof student.userId === "string" ? student.userId : "";
      if (userId) {
        batch.set(firestore.doc(`academies/${academyId}/members/${userId}`), { accessBlocked: overdue, accessBlockReason: overdue ? "cobranca_em_atraso" : null, accessOverrideChargeIds: remainingExemptions, accessStatusUpdatedAt: FieldValue.serverTimestamp() }, { merge: true });
        writes += 1;
      }
      if (writes >= 450) await flush();
    }
    await flush();
  }
  console.info("Cobrança recorrente concluída", { today, created, blocked });
});

function backupValue(value: unknown): unknown {
  if (value === null || value === undefined || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return { __type: "bytes", value: value.toString("base64") };
  if (Array.isArray(value)) return value.map(backupValue);
  if (typeof value === "object" && "toDate" in value && typeof (value as { toDate?: unknown }).toDate === "function") return { __type: "timestamp", value: (value as { toDate: () => Date }).toDate().toISOString() };
  if (typeof value === "object" && "path" in value && typeof (value as { path?: unknown }).path === "string") return { __type: "reference", path: (value as { path: string }).path };
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, backupValue(item)]));
}

async function exportBackupCollection(collectionRef: CollectionReference, output: Array<Record<string, unknown>>) {
  const snapshot = await collectionRef.get();
  for (const item of snapshot.docs) {
    const node: Record<string, unknown> = { path: item.ref.path, data: backupValue(item.data()) };
    const nested = await item.ref.listCollections();
    if (nested.length) {
      const children: Array<Record<string, unknown>> = [];
      for (const child of nested) await exportBackupCollection(child, children);
      node.subcollections = children;
    }
    output.push(node);
  }
}

/** Backup JSON privado diário no Storage do projeto. Mantém uma cópia recuperável sem expor dados no frontend. */
export const backupFirestoreProduction = onSchedule({ schedule: "45 3 * * *", timeZone: "America/Sao_Paulo", region }, async () => {
  const collections = await firestore.listCollections();
  const output: Array<Record<string, unknown>> = [];
  for (const collectionRef of collections) await exportBackupCollection(collectionRef, output);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = getStorage().bucket().file(`firestore-backups/${stamp}.json`);
  await file.save(JSON.stringify({ exportedAt: new Date().toISOString(), project: "orquestra-fit", collections: output }), { resumable: false, contentType: "application/json", metadata: { cacheControl: "private, no-store" } });
  console.info("Backup do Firestore salvo", { path: file.name, collections: output.length });
});

function whatsappPhone(value: unknown) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length < 10) return "";
  return digits.startsWith("55") ? digits : `55${digits}`;
}

/** Processa lembretes agendados quando as credenciais oficiais do WhatsApp Business estiverem configuradas. */
export const processScheduledWhatsApp = onSchedule({ schedule: "every 5 minutes", timeZone: "America/Sao_Paulo", region }, async () => {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const academies = await firestore.collection("academies").get();
  let processed = 0;
  for (const academy of academies.docs) {
    const messages = await firestore.collection(`academies/${academy.id}/scheduledMessages`).get();
    for (const message of messages.docs) {
      const data = message.data();
      if (data.status !== "pending") continue;
      const scheduledAt = data.scheduledAt && typeof data.scheduledAt === "object" && "toDate" in data.scheduledAt && typeof (data.scheduledAt as { toDate?: unknown }).toDate === "function"
        ? (data.scheduledAt as { toDate: () => Date }).toDate().getTime()
        : new Date(String(data.scheduledAt ?? "")).getTime();
      if (!Number.isFinite(scheduledAt) || scheduledAt > Date.now()) continue;
      if (!token || !phoneNumberId) {
        await message.ref.update({ status: "awaiting_provider", error: "Configure WHATSAPP_ACCESS_TOKEN e WHATSAPP_PHONE_NUMBER_ID para envio automático.", attemptedAt: FieldValue.serverTimestamp() });
        continue;
      }
      const to = whatsappPhone(data.phone);
      if (!to || typeof data.body !== "string" || !data.body.trim()) {
        await message.ref.update({ status: "error", error: "Telefone ou mensagem inválidos.", attemptedAt: FieldValue.serverTimestamp() });
        continue;
      }
      try {
        const response = await fetch(`https://graph.facebook.com/v20.0/${phoneNumberId}/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: data.body } }),
        });
        if (!response.ok) throw new Error(`WhatsApp API ${response.status}`);
        await message.ref.update({ status: "sent", sentAt: FieldValue.serverTimestamp(), attemptedAt: FieldValue.serverTimestamp() });
        processed += 1;
      } catch (error) {
        await message.ref.update({ status: "error", error: error instanceof Error ? error.message : "Falha no provedor WhatsApp.", attemptedAt: FieldValue.serverTimestamp() });
      }
    }
  }
  console.info("Mensagens WhatsApp processadas", { processed });
});

export const resetMemberPassword = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para continuar.");
  const data = request.data as ResetPayload;
  const academyId = readString(data.academyId, "a academia");
  const targetUserId = readString(data.targetUserId, "o aluno");
  const temporaryPassword = validatePassword(data.newPassword);
  const actorMembership = await activeMembership(academyId, request.auth.uid);
  if (actorMembership.data()?.role !== "admin") {
    throw new HttpsError("permission-denied", "Somente a gestão pode redefinir senhas.");
  }
  const targetMembership = await activeMembership(academyId, targetUserId);
  if (!["student", "teacher"].includes(targetMembership.data()?.role)) {
    throw new HttpsError("failed-precondition", "Esse perfil não pode receber senha de acesso por esta tela.");
  }
  await auth.updateUser(targetUserId, { password: temporaryPassword });
  await setPasswordChangeRequired(targetUserId, true);
  await audit(academyId, request.auth.uid, "member_password_reset", targetUserId);
  return { ok: true };
});

/**
 * Altera a identificação de acesso de um aluno já ativado.
 * A alteração é aplicada no Firebase Authentication e nos espelhos do aluno,
 * membro, perfil global e convite original. Assim a tela não fica apenas com
 * uma etiqueta diferente enquanto o login real continua apontando para o
 * endereço antigo.
 */
export const updateStudentLogin = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para alterar o login.");
  const payload = (request.data ?? {}) as Record<string, unknown>;
  const academyId = readString(payload.academyId, "a academia");
  const studentId = readString(payload.studentId, "o aluno");
  if ([academyId, studentId].some((id) => id.includes("/"))) throw new HttpsError("invalid-argument", "Cadastro inválido.");
  await requireAdmin(academyId, request.auth.uid, "Somente a gestão pode alterar o login do aluno.");

  const method = studentLoginMethod(payload.loginMethod);
  const username = method === "username" ? studentLoginUsername(payload.username) : null;
  const loginEmail = method === "username" ? null : studentLoginEmail(payload.loginEmail);
  const contactEmail = studentLoginEmail(payload.contactEmail);
  if (!loginEmail && method !== "username") throw new HttpsError("invalid-argument", "Informe o e-mail que o aluno usará para entrar.");
  const studentRef = firestore.doc(`academies/${academyId}/students/${studentId}`);
  const studentSnapshot = await studentRef.get();
  if (!studentSnapshot.exists) throw new HttpsError("not-found", "Aluno não encontrado nesta academia.");
  const student = studentSnapshot.data() ?? {};
  // Cadastros antigos podem guardar o UID em userId, authUid ou uid. Resolva
  // o membro e a conta Auth pelo primeiro identificador realmente existente,
  // em vez de gravar a alteração somente no documento errado.
  const candidateIds = Array.from(new Set([
    student.userId,
    student.authUid,
    student.uid,
    studentId,
  ].filter((value): value is string => typeof value === "string" && value.trim().length > 0)));
  let authUid = "";
  let memberRef = null as ReturnType<typeof firestore.doc> | null;
  let authUser: Awaited<ReturnType<typeof auth.getUser>> | null = null;
  for (const candidate of candidateIds) {
    try {
      const candidateUser = await auth.getUser(candidate);
      const candidateMemberRef = firestore.doc(`academies/${academyId}/members/${candidate}`);
      const candidateMember = await candidateMemberRef.get();
      if (candidateMember.data()?.role === "student" && candidateMember.data()?.active === true) {
        authUid = candidate;
        memberRef = candidateMemberRef;
        authUser = candidateUser;
        break;
      }
    } catch (error) {
      if ((error as { code?: string }).code !== "auth/user-not-found") throw error;
    }
  }
  if (!authUid || !memberRef || !authUser) {
    throw new HttpsError("failed-precondition", "Este cadastro ainda não possui um acesso de aluno ativado.");
  }
  const providers = new Set(authUser.providerData.map((provider) => provider.providerId));
  const targetAuthEmail = method === "username" ? `${username}@accounts.orquestra-fit.local` : loginEmail!;
  const currentAuthEmail = authUser.email?.toLowerCase() ?? null;
  if (method === "google") {
    if (!providers.has("google.com")) throw new HttpsError("failed-precondition", "Este acesso não é uma conta Google. Escolha usuário e senha ou e-mail e senha.");
    if (currentAuthEmail !== targetAuthEmail.toLowerCase()) throw new HttpsError("failed-precondition", "O e-mail da conta Google só pode ser alterado pelo próprio Google.");
  } else if (!providers.has("password")) {
    throw new HttpsError("failed-precondition", "A conta atual usa um provedor externo. Para trocar para senha, o aluno precisa criar primeiro um acesso por e-mail ou usuário.");
  }
  if (currentAuthEmail !== targetAuthEmail.toLowerCase()) {
    try {
      const existing = await auth.getUserByEmail(targetAuthEmail);
      if (existing.uid !== authUid) throw new HttpsError("already-exists", "Este e-mail ou usuário já está vinculado a outra conta.");
    } catch (error) {
      if ((error as { code?: string }).code !== "auth/user-not-found") throw error;
    }
    try {
      await auth.updateUser(authUid, {
        email: targetAuthEmail,
        ...(method === "username" ? { displayName: username } : {}),
      });
    } catch (error) {
      if ((error as { code?: string }).code === "auth/email-already-exists") throw new HttpsError("already-exists", "Este e-mail ou usuário já está vinculado a outra conta.");
      throw error;
    }
  } else if (method === "username" && authUser.displayName !== username) {
    await auth.updateUser(authUid, { displayName: username });
  }

  const activationCodeId = typeof student.activationCodeId === "string" && student.activationCodeId ? student.activationCodeId : null;
  const batch = firestore.batch();
  batch.set(studentRef, {
    loginMethod: method,
    username,
    loginIdentifier: method === "username" ? username : loginEmail,
    email: contactEmail,
    loginUpdatedAt: FieldValue.serverTimestamp(),
    loginUpdatedBy: request.auth.uid,
  }, { merge: true });
  batch.set(memberRef, {
    loginMethod: method,
    username,
    loginIdentifier: method === "username" ? username : loginEmail,
    email: method === "username" ? null : loginEmail,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  batch.set(firestore.doc(`users/${authUid}`), {
    email: method === "username" ? null : loginEmail,
    username,
    loginMethod: method,
    loginIdentifier: method === "username" ? username : loginEmail,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  if (activationCodeId && !activationCodeId.includes("/")) {
    batch.set(firestore.doc(`accessCodes/${activationCodeId}`), {
      loginMethod: method,
      invitedUsername: username,
      invitedEmail: method === "username" ? null : loginEmail,
      contactEmail,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  }
  batch.set(firestore.collection(`academies/${academyId}/auditLogs`).doc(), {
    type: "student_login_updated",
    actorId: request.auth.uid,
    targetUserId: authUid,
    previousLoginMethod: student.loginMethod ?? null,
    previousLoginIdentifier: student.loginIdentifier ?? student.username ?? student.email ?? null,
    loginMethod: method,
    loginIdentifier: method === "username" ? username : loginEmail,
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();
  return { ok: true, loginMethod: method, loginIdentifier: method === "username" ? username : loginEmail };
});

/**
 * Arquiva um cadastro sem apagar histórico, mas libera o CPF para correção
 * ou novo cadastro. A exclusão da claim só pode acontecer no backend.
 */
export const archiveStudent = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para arquivar o cadastro.");
  const payload = (request.data ?? {}) as Record<string, unknown>;
  const academyId = readString(payload.academyId, "a academia");
  const recordId = readString(payload.studentId ?? payload.codeId, "o aluno");
  if ([academyId, recordId].some((id) => id.includes("/"))) throw new HttpsError("invalid-argument", "Cadastro inválido.");
  await requireAdmin(academyId, request.auth.uid, "Somente a gestão pode arquivar alunos.");
  const academy = firestore.doc(`academies/${academyId}`);
  const studentRef = academy.collection("students").doc(recordId);
  const codeRef = firestore.collection("accessCodes").doc(recordId);
  const pendingRef = academy.collection("pendingStudents").doc(recordId);
  const initialStudent = await studentRef.get();
  const initialCode = await codeRef.get();
  const student = initialStudent.data() ?? {};
  const code = initialCode.data() ?? {};
  if (!initialStudent.exists && !(initialCode.exists && code.academyId === academyId)) throw new HttpsError("not-found", "Aluno ou convite não encontrado.");
  const actualCodeId = typeof student.activationCodeId === "string" && student.activationCodeId ? student.activationCodeId : initialStudent.exists ? null : recordId;
  const cpfRaw = typeof student.cpf === "string" && student.cpf ? student.cpf : typeof code.cpf === "string" ? code.cpf : null;
  let cpf: string | null = null;
  if (cpfRaw) {
    try { cpf = normalizeStudentCpf(cpfRaw); } catch { cpf = null; }
  }
  const claimRef = cpf ? cpfClaimRef(academyId, cpf) : null;
  const memberId = typeof student.userId === "string" && student.userId ? student.userId : initialStudent.exists ? recordId : null;
  return firestore.runTransaction(async (transaction) => {
    if (claimRef) {
      const claim = await transaction.get(claimRef);
      if (claim.exists && (!actualCodeId || claim.data()?.codeId === actualCodeId || claim.data()?.codeId === recordId)) transaction.delete(claimRef);
    }
    if (initialStudent.exists) transaction.update(studentRef, { active: false, archived: true, registrationStatus: "archived", cpf: null, archivedAt: FieldValue.serverTimestamp(), archivedBy: request.auth!.uid });
    if (memberId) transaction.set(academy.collection("members").doc(memberId), { active: false, registrationStatus: "archived", archivedAt: FieldValue.serverTimestamp(), archivedBy: request.auth!.uid }, { merge: true });
    if (initialCode.exists && code.academyId === academyId) transaction.set(codeRef, { active: false, registrationStatus: "archived", cpf: null, cpfClaimId: null, archivedAt: FieldValue.serverTimestamp(), archivedBy: request.auth!.uid }, { merge: true });
    if (initialCode.exists && code.academyId === academyId) transaction.delete(pendingRef);
    transaction.set(firestore.collection(`academies/${academyId}/auditLogs`).doc(), { type: "student_archived", actorId: request.auth!.uid, targetUserId: recordId, cpfReleased: Boolean(cpf), createdAt: FieldValue.serverTimestamp() });
    return { ok: true, cpfReleased: Boolean(cpf) };
  });
});

/** Redefine senha de uma conta ainda não ativada vinculada a um convite da academia. */
export const resetPendingStudentPassword = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para continuar.");
  const data = request.data as ResetPayload & { codeId?: unknown };
  const academyId = readString(data.academyId, "a academia");
  const codeId = readString(data.codeId, "o convite");
  if (codeId.includes("/")) throw new HttpsError("invalid-argument", "Convite inválido.");
  const temporaryPassword = validatePassword(data.newPassword);
  const membership = await activeMembership(academyId, request.auth.uid);
  if (membership.data()?.role !== "admin") throw new HttpsError("permission-denied", "Somente a gestão pode redefinir senhas.");
  const inviteRef = firestore.collection("accessCodes").doc(codeId);
  const inviteSnapshot = await inviteRef.get();
  const invitation = inviteSnapshot.data();
  if (!invitation || invitation.academyId !== academyId || invitation.role !== "student" || invitation.active !== true) {
    throw new HttpsError("failed-precondition", "Este convite não está mais aguardando ativação.");
  }
  if (invitation.loginMethod === "google") throw new HttpsError("failed-precondition", "A senha desta conta é gerenciada pelo Google. Oriente o aluno a recuperar a conta Google.");
  const authEmail = invitation.loginMethod === "username" && typeof invitation.invitedUsername === "string"
    ? `${invitation.invitedUsername}@accounts.orquestra-fit.local`
    : typeof invitation.invitedEmail === "string" ? invitation.invitedEmail : null;
  if (!authEmail) throw new HttpsError("failed-precondition", "O convite não tem um login recuperável cadastrado.");
  let user;
  try {
    user = await auth.getUserByEmail(authEmail);
  } catch (error) {
    if ((error as { code?: string }).code === "auth/user-not-found") {
      throw new HttpsError("failed-precondition", "O aluno ainda não criou este acesso. Peça que faça o primeiro cadastro antes de redefinir a senha.");
    }
    throw error;
  }
  await auth.updateUser(user.uid, { password: temporaryPassword });
  await setPasswordChangeRequired(user.uid, true);
  await audit(academyId, request.auth.uid, "pending_student_password_reset", user.uid);
  return { ok: true };
});

export const changeOwnPassword = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para continuar.");
  if (request.auth.token.passwordChangeRequired !== true) {
    throw new HttpsError("failed-precondition", "Não há troca obrigatória de senha pendente.");
  }
  const data = request.data as PasswordPayload;
  const academyId = readString(data.academyId, "a academia");
  const newPassword = validatePassword(data.newPassword);
  await activeMembership(academyId, request.auth.uid);
  await auth.updateUser(request.auth.uid, { password: newPassword });
  await setPasswordChangeRequired(request.auth.uid, false);
  await audit(academyId, request.auth.uid, "own_password_changed", request.auth.uid);
  return { ok: true };
});

export const reserveClass = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para reservar uma aula.");
  if (request.auth.token.passwordChangeRequired) throw new HttpsError("permission-denied", "Atualize sua senha antes de reservar.");
  const data = request.data as ClassReservationPayload;
  const academyId = readString(data.academyId, "a academia");
  const classId = readString(data.classId, "a aula");
  const uid = request.auth.uid;
  const studentName = request.auth.token.name ?? request.auth.token.email ?? "Aluno";
  const membership = await activeMembership(academyId, uid);
  if (membership.data()?.role !== "student") throw new HttpsError("permission-denied", "Somente alunos podem reservar aulas.");
  const [studentByUid, studentByRecord] = await Promise.all([
    firestore.collection(`academies/${academyId}/students`).where("userId", "==", uid).limit(1).get(),
    firestore.doc(`academies/${academyId}/students/${uid}`).get(),
  ]);
  const studentIds = new Set([uid, studentByUid.docs[0]?.id, studentByRecord.exists ? studentByRecord.id : undefined].filter((item): item is string => Boolean(item)));

  const classRef = firestore.doc(`academies/${academyId}/classes/${classId}`);
  const reservationCollection = firestore.collection(`academies/${academyId}/reservations`);
  const reservationQuery = reservationCollection.where("classId", "==", classId).where("status", "==", "active");
  let alreadyReserved = false;
  let reservedCount = 0;

  await firestore.runTransaction(async (transaction) => {
    if (!await studentCanReserve(transaction, academyId, uid)) throw new HttpsError("permission-denied", "Seu acesso está bloqueado. Procure a administração da academia.");
    const classSnapshot = await transaction.get(classRef);
    if (!classSnapshot.exists) throw new HttpsError("not-found", "A aula não foi encontrada.");
    const classData = classSnapshot.data() ?? {};
    if (classData.active === false) throw new HttpsError("failed-precondition", "Essa aula está inativa.");
    if (classData.visibility === "selected" && !Array.isArray(classData.selectedStudentIds)) throw new HttpsError("failed-precondition", "Essa aula ainda não está disponível para seleção.");
    if (classData.visibility === "selected" && !(classData.selectedStudentIds as unknown[]).some((item) => typeof item === "string" && studentIds.has(item))) throw new HttpsError("permission-denied", "Essa aula é restrita aos alunos selecionados.");

    const reservationsSnapshot = await transaction.get(reservationQuery);
    const activeReservations = reservationsSnapshot.docs;
    alreadyReserved = activeReservations.some((item) => item.data().studentId === uid);
    reservedCount = activeReservations.length;
    if (alreadyReserved) return;
    const capacity = Math.max(1, Number(classData.capacity ?? 10));
    if (reservedCount >= capacity) throw new HttpsError("resource-exhausted", "Essa aula está lotada.");

    const reservationRef = reservationCollection.doc();
    transaction.create(reservationRef, {
      classId,
      className: String(classData.name ?? "Aula"),
      studentId: uid,
      studentName,
      status: "active",
      source: "student",
      createdAt: FieldValue.serverTimestamp(),
    });
    transaction.set(classRef, { reservedCount: reservedCount + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    reservedCount += 1;
  });

  return { ok: true, alreadyReserved, reservedCount };
});

export const cancelClassReservation = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para cancelar a reserva.");
  const data = request.data as ClassReservationPayload;
  const academyId = readString(data.academyId, "a academia");
  const classId = readString(data.classId, "a aula");
  const uid = request.auth.uid;
  const membership = await activeMembership(academyId, uid);
  if (membership.data()?.role !== "student") throw new HttpsError("permission-denied", "Somente alunos podem cancelar suas reservas.");

  const classRef = firestore.doc(`academies/${academyId}/classes/${classId}`);
  const reservationCollection = firestore.collection(`academies/${academyId}/reservations`);
  const reservationQuery = reservationCollection.where("classId", "==", classId).where("studentId", "==", uid).where("status", "==", "active");
  const waitlistQuery = firestore.collection(`academies/${academyId}/classWaitlist`).where("classId", "==", classId).where("status", "==", "active");
  let canceled = false;
  await firestore.runTransaction(async (transaction) => {
    const [classSnapshot, reservationSnapshot, waitlistSnapshot] = await Promise.all([transaction.get(classRef), transaction.get(reservationQuery), transaction.get(waitlistQuery)]);
    if (!classSnapshot.exists) throw new HttpsError("not-found", "A aula não foi encontrada.");
    const reservation = reservationSnapshot.docs[0];
    if (!reservation) return;
    const currentCount = Math.max(0, Number(classSnapshot.data()?.reservedCount ?? 1));
    const orderedWaitlist = waitlistSnapshot.docs
      .map((item) => ({ ref: item.ref, data: item.data() as ClassWaitlistRecord }))
      .sort((a, b) => {
        const aTime = typeof a.data.joinedAt === "object" && a.data.joinedAt && "toMillis" in a.data.joinedAt ? (a.data.joinedAt as { toMillis: () => number }).toMillis() : Number.MAX_SAFE_INTEGER;
        const bTime = typeof b.data.joinedAt === "object" && b.data.joinedAt && "toMillis" in b.data.joinedAt ? (b.data.joinedAt as { toMillis: () => number }).toMillis() : Number.MAX_SAFE_INTEGER;
        return aTime - bTime;
      });
    let nextWaitlist: (typeof orderedWaitlist)[number] | undefined;
    if (classSnapshot.data()?.active !== false && classSnapshot.data()?.visibility !== "selected") {
      for (const candidate of orderedWaitlist) {
        if (await studentCanReserve(transaction, academyId, candidate.data.studentId)) {
          nextWaitlist = candidate;
          break;
        }
      }
    }
    transaction.update(reservation.ref, { status: "canceled", canceledAt: FieldValue.serverTimestamp(), canceledBy: uid });
    if (nextWaitlist) {
      const promotedReservation = reservationCollection.doc();
      transaction.create(promotedReservation, {
        classId,
        className: String(classSnapshot.data()?.name ?? "Aula"),
        studentId: nextWaitlist.data.studentId,
        studentName: nextWaitlist.data.studentName ?? "Aluno",
        status: "active",
        source: "waitlist",
        createdAt: FieldValue.serverTimestamp(),
      });
      transaction.update(nextWaitlist.ref, { status: "promoted", promotedAt: FieldValue.serverTimestamp() });
      transaction.set(classRef, { reservedCount: currentCount, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    } else {
      transaction.set(classRef, { reservedCount: Math.max(0, currentCount - 1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    canceled = true;
  });
  return { ok: true, canceled };
});

export const joinClassWaitlist = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para entrar na lista de espera.");
  if (request.auth.token.passwordChangeRequired) throw new HttpsError("permission-denied", "Atualize sua senha antes de reservar.");
  const data = request.data as ClassReservationPayload;
  const academyId = readString(data.academyId, "a academia");
  const classId = readString(data.classId, "a aula");
  const uid = request.auth.uid;
  const studentName = request.auth.token.name ?? request.auth.token.email ?? "Aluno";
  const membership = await activeMembership(academyId, uid);
  if (membership.data()?.role !== "student") throw new HttpsError("permission-denied", "Somente alunos podem entrar na lista de espera.");

  const classRef = firestore.doc(`academies/${academyId}/classes/${classId}`);
  const reservationQuery = firestore.collection(`academies/${academyId}/reservations`).where("classId", "==", classId).where("status", "==", "active");
  const waitlistCollection = firestore.collection(`academies/${academyId}/classWaitlist`);
  const waitlistQuery = waitlistCollection.where("classId", "==", classId).where("status", "==", "active");
  let position = 0;
  let alreadyWaiting = false;
  await firestore.runTransaction(async (transaction) => {
    if (!await studentCanReserve(transaction, academyId, uid)) throw new HttpsError("permission-denied", "Seu acesso está bloqueado. Procure a administração da academia.");
    const [classSnapshot, reservationSnapshot, waitlistSnapshot] = await Promise.all([transaction.get(classRef), transaction.get(reservationQuery), transaction.get(waitlistQuery)]);
    if (!classSnapshot.exists) throw new HttpsError("not-found", "A aula não foi encontrada.");
    const classData = classSnapshot.data() ?? {};
    if (classData.active === false) throw new HttpsError("failed-precondition", "Essa aula está inativa.");
    if (classData.visibility === "selected") throw new HttpsError("permission-denied", "A lista de espera está disponível apenas para aulas abertas.");
    if (reservationSnapshot.docs.some((item) => item.data().studentId === uid)) throw new HttpsError("already-exists", "Você já está reservado nesta aula.");
    alreadyWaiting = waitlistSnapshot.docs.some((item) => item.data().studentId === uid);
    if (alreadyWaiting) {
      position = waitlistSnapshot.size;
      return;
    }
    const capacity = Math.max(1, Number(classData.capacity ?? 10));
    if (reservationSnapshot.size < capacity) throw new HttpsError("failed-precondition", "Ainda há vaga. Faça a reserva diretamente.");
    position = waitlistSnapshot.size + 1;
    const waitlistRef = waitlistCollection.doc();
    transaction.create(waitlistRef, { classId, className: String(classData.name ?? "Aula"), studentId: uid, studentName, status: "active", position, joinedAt: FieldValue.serverTimestamp() });
  });
  return { ok: true, alreadyWaiting, position };
});

export const leaveClassWaitlist = onCall({ region }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para sair da lista de espera.");
  const data = request.data as ClassReservationPayload;
  const academyId = readString(data.academyId, "a academia");
  const classId = readString(data.classId, "a aula");
  const uid = request.auth.uid;
  const membership = await activeMembership(academyId, uid);
  if (membership.data()?.role !== "student") throw new HttpsError("permission-denied", "Somente alunos podem sair da lista de espera.");
  const waitlistQuery = firestore.collection(`academies/${academyId}/classWaitlist`).where("classId", "==", classId).where("studentId", "==", uid).where("status", "==", "active");
  const snapshot = await waitlistQuery.get();
  if (!snapshot.empty) await snapshot.docs[0].ref.update({ status: "canceled", canceledAt: FieldValue.serverTimestamp() });
  return { ok: true, removed: !snapshot.empty };
});

export const uploadExerciseGif = onCall({ region, timeoutSeconds: 120, memory: "512MiB" }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para continuar.");
  const data = request.data as ExerciseGifPayload;
  const academyId = readString(data.academyId, "a academia");
  const exerciseId = readString(data.exerciseId, "o exercício");
  const fileName = readString(data.fileName, "o nome do GIF").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-120);
  const contentType = readString(data.contentType, "o tipo do arquivo");
  const encoded = readString(data.base64, "o conteúdo do GIF").replace(/^data:image\/gif;base64,/, "");
  const profile = data.profile === "feminino" ? "feminino" : "masculino";
  if (contentType !== "image/gif") throw new HttpsError("invalid-argument", "O arquivo precisa ser um GIF.");
  const buffer = Buffer.from(encoded, "base64");
  if (!buffer.length || buffer.length > 10 * 1024 * 1024) throw new HttpsError("invalid-argument", "O GIF precisa ter até 10 MB.");
  await canManageExerciseMedia(academyId, request.auth.uid);
  const exerciseRef = firestore.doc(`academies/${academyId}/exercises/${exerciseId}`);
  if (!(await exerciseRef.get()).exists) throw new HttpsError("not-found", "Exercício não encontrado.");

  const path = `academies/${academyId}/exercise-media/${exerciseId}/${Date.now()}-${randomUUID()}-${fileName}`;
  const bucket = getStorage().bucket();
  const file = bucket.file(path);
  const downloadToken = randomUUID();
  await file.save(buffer, {
    resumable: false,
    metadata: {
      contentType: "image/gif",
      cacheControl: "public,max-age=31536000,immutable",
      metadata: { firebaseStorageDownloadTokens: downloadToken },
    },
  });
  const url = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket.name)}/o/${encodeURIComponent(path)}?alt=media&token=${downloadToken}`;
  const media = profile === "feminino"
    ? { gifFemaleUrl: url, gifFemalePath: path }
    : { gifUrl: url, gifPath: path, gifMaleUrl: url, gifMalePath: path };
  await exerciseRef.set(media, { merge: true });
  const workouts = await firestore.collection(`academies/${academyId}/workouts`).where("exerciseIds", "array-contains", exerciseId).get();
  await Promise.all(workouts.docs.map((workout) => {
    const details = workout.data().exerciseDetails;
    if (!Array.isArray(details)) return Promise.resolve();
    return workout.ref.update({
      exerciseDetails: details.map((detail: Record<string, unknown>) => detail.exerciseId === exerciseId ? { ...detail, ...media } : detail),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }));
  return { ok: true, path, url, ...media };
});

function optimizedGifFields(profile: "masculino" | "feminino", url: string, path: string) {
  return profile === "feminino"
    ? { gifFemaleOptimizedUrl: url, gifFemaleOptimizedPath: path }
    : { gifOptimizedUrl: url, gifOptimizedPath: path, gifMaleOptimizedUrl: url, gifMaleOptimizedPath: path };
}

type StorageFileForUrl = {
  getMetadata: () => Promise<[{ metadata?: Record<string, unknown> }]>;
  setMetadata: (metadata: { metadata: Record<string, string> }) => Promise<unknown>;
  bucket: { name: string };
};

async function storageDownloadUrl(file: StorageFileForUrl, path: string) {
  const [metadata] = await file.getMetadata();
  const tokenValue = metadata.metadata?.firebaseStorageDownloadTokens;
  let token = typeof tokenValue === "string" ? tokenValue.split(",")[0] : undefined;
  if (!token) {
    token = randomUUID();
    const currentMetadata = Object.fromEntries(Object.entries(metadata.metadata ?? {}).map(([key, value]) => [key, String(value)]));
    await file.setMetadata({ metadata: { ...currentMetadata, firebaseStorageDownloadTokens: token } });
  }
  return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(file.bucket.name)}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
}

export const prepareExerciseGif = onCall({ region, timeoutSeconds: 120, memory: "1GiB" }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para preparar a demonstração.");
  const data = (request.data ?? {}) as PrepareExerciseGifPayload;
  const academyId = readString(data.academyId, "a academia");
  const exerciseId = readString(data.exerciseId, "o exercício");
  const profile = data.profile === "feminino" ? "feminino" : "masculino";
  await activeMembership(academyId, request.auth.uid);

  const exerciseRef = firestore.doc(`academies/${academyId}/exercises/${exerciseId}`);
  const snapshot = await exerciseRef.get();
  if (!snapshot.exists) throw new HttpsError("not-found", "Exercício não encontrado.");
  const exercise = snapshot.data() as Record<string, unknown>;
  const existingUrl = profile === "feminino"
    ? (exercise.gifFemaleOptimizedUrl || exercise.gifOptimizedUrl)
    : (exercise.gifMaleOptimizedUrl || exercise.gifOptimizedUrl);
  const existingPath = profile === "feminino"
    ? (exercise.gifFemaleOptimizedPath || exercise.gifOptimizedPath)
    : (exercise.gifMaleOptimizedPath || exercise.gifOptimizedPath);
  if (typeof existingUrl === "string" && existingUrl && typeof existingPath === "string" && existingPath) {
    return { ok: true, url: existingUrl, path: existingPath, profile };
  }

  const sourcePathValue = profile === "feminino"
    ? (exercise.gifFemalePath || exercise.gifPath)
    : (exercise.gifMalePath || exercise.gifPath);
  const isAcademyMedia = typeof sourcePathValue === "string" && sourcePathValue.startsWith(`academies/${academyId}/exercise-media/`);
  const isGlobalLibrary = typeof sourcePathValue === "string" && sourcePathValue.startsWith("gif-library/");
  if (typeof sourcePathValue !== "string" || (!isAcademyMedia && !isGlobalLibrary) || !sourcePathValue.toLowerCase().endsWith(".gif")) {
    throw new HttpsError("failed-precondition", "Este exercício ainda não possui um GIF armazenado para otimizar.");
  }

  const bucket = getStorage().bucket();
  const sourceFile = bucket.file(sourcePathValue);
  const [sourceExists] = await sourceFile.exists();
  if (!sourceExists) throw new HttpsError("not-found", "O arquivo original da demonstração não foi encontrado.");
  const optimizedPath = sourcePathValue.replace(/\.gif$/i, ".optimized.webp");
  const optimizedFile = bucket.file(optimizedPath);
  const [optimizedExists] = await optimizedFile.exists();
  if (!optimizedExists) {
    const [sourceBuffer] = await sourceFile.download();
    const { default: sharp } = await import("sharp");
    const optimizedBuffer = await sharp(sourceBuffer, { animated: true })
      .resize({ width: 560, withoutEnlargement: true })
      .webp({ quality: 60, effort: 1, loop: 0 })
      .toBuffer();
    await optimizedFile.save(optimizedBuffer, {
      resumable: false,
      metadata: {
        contentType: "image/webp",
        cacheControl: "public,max-age=31536000,immutable",
        metadata: { sourcePath: sourcePathValue, optimizedFor: "workout-mobile" },
      },
    });
  }
  const url = await storageDownloadUrl(optimizedFile as unknown as StorageFileForUrl, optimizedPath);
  const media = optimizedGifFields(profile, url, optimizedPath);
  await exerciseRef.set(media, { merge: true });
  return { ok: true, url, path: optimizedPath, profile };
});

/**
 * Envia um retrato comercial sanitizado das academias para o Central Admin do
 * Portal. A chamada exige a conta de plataforma e usa um segredo de Secret
 * Manager; nenhum segredo ou dado bruto do Firestore chega ao navegador.
 */
export const receivePortalCommand = onRequest({ region, secrets: [portalConnectorSecret] }, async (request, response) => {
  if (request.method !== "POST") {
    response.status(405).json({ error: "Método não permitido." });
    return;
  }
  const expectedSecret = portalConnectorSecret.value().trim();
  const authorization = request.get("authorization") || "";
  const receivedSecret = commandText(request.get("x-orquestra-connector-secret") || authorization.replace(/^Bearer\s+/i, ""));
  if (!expectedSecret || !commandSecretMatches(receivedSecret, expectedSecret)) {
    response.status(401).json({ error: "Conector não autorizado." });
    return;
  }

  const body = commandRecord(request.body);
  const commandId = commandText(body.commandId);
  const sourceSystem = commandText(body.sourceSystem);
  const targetSystem = commandText(body.targetSystem);
  const commandType = commandText(body.commandType);
  const externalTenantId = commandText(body.externalTenantId);
  const contract = commandRecord(body.contract);
  if (!commandId || !externalTenantId || sourceSystem !== "orquestra_portal" || targetSystem !== "orquestra_fit" || commandType !== "tenant.updated") {
    response.status(400).json({ error: "Comando contratual inválido." });
    return;
  }

  const academyId = externalTenantId.replace(/^orquestra_fit_/, "");
  const academyRef = firestore.doc(`academies/${academyId}`);
  const commandRef = firestore.doc(`connectorCommands/${commandId}`);
  const plan = commandText(contract.plan);
  const monthlyAmount = contract.monthlyFee === null || contract.monthlyFee === undefined || contract.monthlyFee === "" ? null : Number(contract.monthlyFee);
  const billingDay = contract.billingDay === null || contract.billingDay === undefined || contract.billingDay === "" ? null : Number(contract.billingDay);
  const graceDays = contract.graceDays === null || contract.graceDays === undefined || contract.graceDays === "" ? null : Number(contract.graceDays);
  const startDate = commandDate(contract.startDate);
  const billingDueDate = commandDate(contract.renewalDate || contract.nextDueDate);
  const paymentMethod = commandText(contract.paymentMethod);
  const billingStatus = commandText(contract.billingStatus);
  const subscriptionStatus = commandText(contract.subscriptionStatus).toLowerCase();
  if (monthlyAmount !== null && (!Number.isFinite(monthlyAmount) || monthlyAmount < 0)) { response.status(400).json({ error: "Mensalidade inválida." }); return; }
  if (billingDay !== null && (!Number.isInteger(billingDay) || billingDay < 1 || billingDay > 31)) { response.status(400).json({ error: "Dia de vencimento inválido." }); return; }
  if (graceDays !== null && (!Number.isInteger(graceDays) || graceDays < 0 || graceDays > 60)) { response.status(400).json({ error: "Tolerância inválida." }); return; }
  if ((contract.startDate !== undefined && !startDate) || (contract.renewalDate !== undefined && !billingDueDate) || (contract.nextDueDate !== undefined && !billingDueDate)) { response.status(400).json({ error: "Data contratual inválida." }); return; }

  let duplicate = false;
  try {
    await firestore.runTransaction(async (transaction) => {
      const [commandSnapshot, academySnapshot] = await Promise.all([transaction.get(commandRef), transaction.get(academyRef)]);
      if (commandSnapshot.exists) { duplicate = true; return; }
      if (!academySnapshot.exists) throw new Error("academy_not_found");
      const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
      if (plan) updates.plan = plan;
      if (monthlyAmount !== null) updates.monthlyAmount = monthlyAmount;
      if (billingDay !== null) updates.billingDay = billingDay;
      if (graceDays !== null) updates.billingToleranceDays = graceDays;
      if (billingDueDate) updates.billingDueDate = billingDueDate;
      if (startDate) updates.startDate = startDate;
      if (paymentMethod) updates.paymentMethod = paymentMethod;
      if (billingStatus) updates.billingStatus = billingStatus;
      if (subscriptionStatus) updates.status = subscriptionStatus;
      transaction.update(academyRef, updates);
      const now = new Date().toISOString();
      transaction.create(commandRef, { commandId, commandType, sourceSystem, targetSystem, externalTenantId, status: "applied", fields: Object.keys(updates).filter((field) => field !== "updatedAt"), createdAt: now, appliedAt: now });
      transaction.set(firestore.doc(`academies/${academyId}/auditLogs/${commandId}`), { type: "portal_contract_updated", actorId: "orquestra_portal", targetUserId: "orquestra_portal", createdAt: now });
    });
    response.json({ ok: true, duplicate, academyId });
  } catch (error) {
    if (error instanceof Error && error.message === "academy_not_found") { response.status(404).json({ error: "Academia de origem não encontrada." }); return; }
    console.error("Fit portal command failed", error);
    response.status(500).json({ error: "Não foi possível aplicar o comando no sistema de origem." });
  }
});

async function sendFitPortalSnapshot(): Promise<PortalSyncResponse> {
  const secret = portalConnectorSecret.value().trim();
  if (!secret) throw new Error("portal_connector_not_configured");
  const snapshot = await buildFitPortalSnapshot(firestore);
  const response = await fetch(portalConnectorEndpoint, {
    method: "POST",
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
      "X-Orquestra-Contract-Version": snapshot.summary.contractVersion,
      "X-Orquestra-Source-System": "orquestra_fit",
    },
    body: snapshot.serializedPayload,
  });
  if (!response.ok) {
    console.error("orquestra_fit_portal_sync_failed", { status: response.status, summary: snapshot.summary });
    throw new Error("portal_sync_rejected");
  }

  const syncedAt = FieldValue.serverTimestamp();
  await Promise.all(snapshot.academyIds.map((academyId) => firestore.doc(`academies/${academyId}`).set({
    portalExternalCustomerId: `orquestra_fit_${academyId}`,
    portalLastSyncedAt: syncedAt,
    portalSyncStatus: "success",
    portalSyncError: null,
  }, { merge: true })));
  return { ok: true, summary: snapshot.summary };
}

export const syncPortalSnapshot = onCall<unknown, Promise<PortalSyncResponse>>({
  region,
  timeoutSeconds: 120,
  secrets: [portalConnectorSecret],
}, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Entre novamente para sincronizar o Portal.");
  const actor = await firestore.doc(`users/${request.auth.uid}`).get();
  if (actor.data()?.accountType !== "developer") {
    throw new HttpsError("permission-denied", "Somente o administrador da plataforma pode sincronizar o Portal.");
  }
  try {
    return await sendFitPortalSnapshot();
  } catch (error) {
    if (error instanceof Error && error.message === "portal_connector_not_configured") throw new HttpsError("failed-precondition", "O conector seguro do Portal ainda não foi configurado.");
    throw new HttpsError("internal", "O Portal recusou a sincronização. Tente novamente em instantes.");
  }
});

export const syncPortalSnapshotScheduled = onSchedule({
  region,
  schedule: "every 15 minutes",
  timeZone: "America/Sao_Paulo",
  timeoutSeconds: 120,
  secrets: [portalConnectorSecret],
}, async () => {
  await sendFitPortalSnapshot();
});
