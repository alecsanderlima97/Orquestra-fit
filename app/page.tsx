"use client";
import { InstallAppButton } from "@/components/pwa/install-app";
import { useNewVersion } from "@/components/pwa/new-version-notice";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { galleryEntry, galleryForTeacher, sendActionFor, upsertGalleryEntry } from "@/lib/workouts/gallery";
import { nameForCode, nextFreeCode, openCode } from "@/lib/workouts/codes";
import { compareEntries, compareText, sortByName, sortText, type EntryOrder } from "@/lib/ordering";
import { matchesSearch, normalizeSearch } from "@/lib/search";
import { CompanyFields, maskCompanyDocument, type CompanyFieldsValue } from "@/components/company-fields";
import { EmailAuthProvider, reauthenticateWithCredential, signOut, updatePassword, updateProfile } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { addDoc, arrayUnion, collection, deleteDoc, doc, documentId, getDoc, getDocs, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from "firebase/firestore";
import { getDownloadURL, ref as storageRef, uploadBytes } from "firebase/storage";
import {
  Activity, ArrowLeft, ArrowRight, ArrowUp, Banknote, BarChart3, Bell, CalendarDays, Camera, Check, Footprints,
  ChevronDown, ChevronLeft, ChevronRight, CircleDollarSign, ClipboardList, Clock3, Dumbbell, Flame, Gauge,
  House, LayoutDashboard, LockKeyhole, Menu, MoreHorizontal, Palette, Play, Plus, Printer, Search, Settings,
  Copy, Eye, EyeOff, Pencil, PersonStanding, QrCode, RefreshCw, Share2, ShieldCheck, Shuffle, Sparkles, Trophy, Images, User, UserRoundCheck, Users, WalletCards, MessageCircle, Package, GripVertical, X, Bug,
  CircleAlert,
} from "lucide-react";
import { useAccess } from "@/components/auth/access-context";
import { OrquestraLoader } from "@/components/ui/orquestra-loader";
import { CentralAdminPanel } from "@/components/admin/central-admin-panel";
import type { ExerciseAnatomyData } from "@/components/workouts/exercise-anatomy-view";
import { auth, db, functions, storage } from "@/lib/firebase/client";
import { createSessionClock } from "@/lib/workouts/session-clock";
import { MAX_COMBO, TRAINING_METHODS, comboAt, comboName, comboStep, toggleCombo, trainingMethod } from "@/lib/workouts/methods";
import { parseWorkoutProgress, progressForWorkout, type WorkoutProgress } from "@/lib/workouts/session-progress";
import { nextPendingExercise } from "@/lib/workouts/session-navigation";
import { exerciseMetricLabels, type ExerciseMetricSource } from "@/lib/workouts/exercise-metrics";
import { verifiedFemaleGifUrls } from "@/lib/workouts/verified-female-gifs";
import { describeCatalogGif } from "@/lib/workouts/assistant";
import { AssessmentPhotoComparison, AssessmentPhotoInputs, deleteAssessmentPhotoFiles, uploadAssessmentPhotoFiles, type AssessmentPhotoFiles, type AssessmentPhotoPaths } from "@/components/assessments/assessment-photos";
import { ControlIdConnectionSettings } from "@/components/settings/controlid-connection-settings";

import type { BodyMeasurements } from "@/lib/anatomy-3d/proportions";
const Anatomy3DViewer = dynamic(() => import("@/components/workouts/anatomy-3d-viewer").then((module) => module.Anatomy3DViewer), { ssr: false });
const ExerciseAnatomyView = dynamic(() => import("@/components/workouts/exercise-anatomy-view").then((module) => module.ExerciseAnatomyView), { ssr: false });
const WorkoutSessionView = dynamic(() => import("@/components/workouts/workout-session-view").then((module) => module.WorkoutSessionView), { ssr: false });
const WorkoutShareCard = dynamic(() => import("@/components/workouts/workout-share-card").then((module) => module.WorkoutShareCard), { ssr: false });
const FinanceModule = dynamic(() => import("@/components/finance/finance-module-v2").then((module) => module.FinanceModule), { ssr: false, loading: () => <ModuleLoading label="Carregando financeiro" /> });
const StockModule = dynamic(() => import("@/components/stock/stock-module").then((module) => module.StockModule), { ssr: false, loading: () => <ModuleLoading label="Carregando estoque" /> });
import { announceScreen } from "@/lib/assistant/screen-guides";
import { applyDiscount, normalizeDiscount } from "@/lib/billing/discount";
import { planInstallments, planPartialPayment, suggestInstallments } from "@/lib/billing/charge-payments";
import { chargeBelongsToStudent, isRegistrationCharge } from "@/lib/billing/student-charges";
import { saoPauloToday, subscriptionSituation } from "@/lib/billing/subscription-status";
import { normalizeUsername } from "@/lib/auth/username";
import { cpfChangeNotice, cpfUsedToSignIn, isCpfDigits, normalizeCpfInput } from "@/lib/auth/cpf";
import { errorReference, isSystemFailureMessage, withErrorReference } from "@/lib/errors/presentation";
import { reportClientError } from "@/lib/errors/report-client-error";
import { WorkoutCelebration } from "@/components/workouts/workout-celebration";

function ModuleLoading({ label }: { label: string }) {
  return <div className="workspace-content module-view module-loading"><OrquestraLoader label={label} /></div>;
}

type StudentTab = "inicio" | "treinos" | "evolucao" | "agenda" | "perfil";
type StudentLoginMethod = "email_password" | "google" | "username";
type StudentEditTab = "info" | "access" | "billing" | "security";
type Role = "aluno" | "professor" | "gestao";
type Theme = "bronze" | "prata" | "orquestra";
type StudentRank = "Bronze" | "Prata" | "Ouro" | "Diamante";
const studentRankOrder: StudentRank[] = ["Bronze", "Prata", "Ouro", "Diamante"];
const studentRankProgram: Record<StudentRank, WorkoutLevel> = { Bronze: "Fundação", Prata: "Evolução", Ouro: "Performance", Diamante: "Elite" };
const ORQUESTRA_SUBSCRIPTION_PLAN = "Pró";
const ORQUESTRA_SUBSCRIPTION_PRICE = 350;
const ORQUESTRA_PORTAL_PAYMENTS_URL = process.env.NEXT_PUBLIC_ORQUESTRA_PORTAL_PAYMENTS_URL || "https://portal.orquestracs.com";
type AccountProfile = CompanyFieldsValue & { name?: string; displayName?: string; photoUrl?: string; phone?: string; cnpj?: string; cpf?: string; instagramUrl?: string; siteUrl?: string; whatsappUrl?: string; whatsappGroupUrl?: string };
type AcademyAnnouncement = { id: string; title: string; body: string; senderName?: string; senderId?: string; createdAt?: unknown; updatedAt?: unknown; expiresAt?: unknown; isWelcome?: boolean };
type NotificationItem = { id: string; type: "announcement" | "message" | "workout" | "dueSoon" | "overdue"; title: string; detail: string; createdAt?: unknown };

const FeedbackContext = createContext<(message: string) => void>(() => undefined);

function useFeedback() {
  return useContext(FeedbackContext);
}

function accountName(displayName: string | null, email: string | null) {
  return displayName?.trim() || email?.split("@")[0] || "Usuário";
}

function firstName(displayName: string | null, email: string | null) {
  // Saudação: contas ativadas por CPF têm nome técnico ("CPF 1234") e e-mail interno.
  const name = displayName?.trim();
  const usableName = name && !/^CPF \d{4}$/i.test(name) ? name : null;
  const usableEmail = email && !/@cpf\.accounts\.orquestra-fit\.local$/i.test(email) ? email : null;
  if (!usableName && !usableEmail) return "Aluno";
  return accountName(usableName, usableEmail).split(/\s+/)[0];
}

function displayWorkoutName(name: string) {
  const weekday = /^(segunda|terça|terca|quarta|quinta|sexta|sábado|sabado|domingo)(?:-feira)?$/i;
  const parts = name.split(/\s*[·•|]\s*/).map((part) => part.replace(/\b(?:segunda|terça|terca|quarta|quinta|sexta|sábado|sabado|domingo)(?:-feira)?\b/gi, "").replace(/\s{2,}/g, " ").trim()).filter(Boolean);
  const withoutWeekday = parts.filter((part) => !weekday.test(part));
  return withoutWeekday.join(" · ") || name.trim();
}

function displayWorkoutCardName(name: string) {
  const cleaned = displayWorkoutName(name);
  return cleaned.replace(/^(fundação|evolução|performance|elite)\s*[·•|:-]\s*/i, "").trim() || cleaned;
}

function profileStorageKey(userId: string) {
  return `orquestra-fit:profile:${userId}`;
}

function localCollectionKey(academyId: string, collectionName: string) {
  return `orquestra-fit:${academyId}:${collectionName}`;
}

function contentIsActive(expiresAt: unknown, now = Date.now(), createdAt?: unknown) {
  const expiry = firestoreDate(expiresAt);
  if (expiry) return expiry.getTime() > now;
  const created = firestoreDate(createdAt);
  return !created || now - created.getTime() <= 30 * 24 * 60 * 60 * 1000;
}

function announcementSeenKey(academyId: string, userId: string, announcementId: string) {
  return `orquestra-fit:announcement-seen:${academyId}:${userId}:${announcementId}`;
}

function notificationReadId(userId: string, notificationId: string) {
  return `${userId}-${notificationId}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 140);
}

function workoutProgressKey(academyId: string, userId: string) {
  return `orquestra-fit:${academyId}:workout-in-progress:${userId}:state`;
}

function workoutExerciseKey(workout?: Pick<WorkoutRecord, "exerciseDetails"> | null) {
  return (workout?.exerciseDetails ?? []).map((exercise) => exercise.exerciseId).filter(Boolean).join("|");
}

function readWorkoutProgress(academyId: string, userId: string) {
  try {
    return parseWorkoutProgress(window.localStorage.getItem(workoutProgressKey(academyId, userId)));
  } catch {
    return null;
  }
}

function writeWorkoutProgress(academyId: string, userId: string, progress: WorkoutProgress | null) {
  try {
    if (progress) window.localStorage.setItem(workoutProgressKey(academyId, userId), JSON.stringify(progress));
    else window.localStorage.removeItem(workoutProgressKey(academyId, userId));
  } catch { /* aparelho sem espaço ou armazenamento bloqueado: o treino segue na tela */ }
}

/** Leva o foco ao primeiro campo do formulário ao lado da lista vazia (telas de cadastro). */
function focusSiblingForm(event: React.MouseEvent<HTMLElement>) {
  const field = event.currentTarget.closest("section")?.querySelector<HTMLElement>(".plan-form-panel :is(select, input, textarea)");
  field?.scrollIntoView({ behavior: "smooth", block: "center" });
  field?.focus({ preventScroll: true });
}

function readLocalCollection<T>(academyId: string, collectionName: string): T[] {
  try {
    const stored = window.localStorage.getItem(localCollectionKey(academyId, collectionName));
    return stored ? JSON.parse(stored) as T[] : [];
  } catch {
    return [];
  }
}

function writeLocalCollection<T>(academyId: string, collectionName: string, records: T[]) {
  window.localStorage.setItem(localCollectionKey(academyId, collectionName), JSON.stringify(records));
  window.dispatchEvent(new Event("orquestra-fit:collection-updated"));
}

function normalizeWhatsappLink(value?: string) {
  const raw = value?.trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || !(host === "wa.me" || host.endsWith(".whatsapp.com") || host === "whatsapp.com")) return "";
    return url.toString();
  } catch {
    return "";
  }
}

function whatsappMessageHref(phone: string | null | undefined, message: string) {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 10) return "";
  const destination = digits.startsWith("55") ? digits : `55${digits}`;
  return `https://wa.me/${destination}?text=${encodeURIComponent(message)}`;
}

function accessWhatsappMessage(academyName: string, appUrl: string, loginInstruction: string, activationCode: string) {
  return `ORQUESTRA FIT — ${academyName}\n\nAcesse: ${appUrl}\n${loginInstruction}\n\nCÓDIGO DE ATIVAÇÃO\n${activationCode}\n\nNo primeiro acesso, crie uma senha exclusiva do Orquestra Fit. Ela não é a senha do seu e-mail e nunca é enviada pelo WhatsApp. O código acima é de uso único.`;
}

function useAcademyDisplayName(academyId: string) {
  const [academyName, setAcademyName] = useState("nossa academia");
  useEffect(() => {
    if (!db) { setAcademyName("Dama de Ferro Academia"); return; }
    getDoc(doc(db, "academies", academyId)).then((snapshot) => {
      const name = snapshot.data()?.name;
      if (typeof name === "string" && name.trim()) setAcademyName(name.trim());
    }).catch(() => undefined);
  }, [academyId]);
  return academyName;
}

type AuditEventInput = {
  academyId: string;
  userId: string;
  userName?: string | null;
  userEmail?: string | null;
  role?: string | null;
  action: string;
  label: string;
  details?: string | null;
};

async function recordAuditEvent(event: AuditEventInput) {
  const payload = { ...event, createdAt: new Date().toISOString() };
  if (!db) {
    const current = readLocalCollection<AuditEventInput & { id: string; createdAt: unknown }>(event.academyId, "auditLogs");
    writeLocalCollection(event.academyId, "auditLogs", [{ id: `local-audit-${Date.now()}-${Math.random().toString(36).slice(2)}`, ...payload }, ...current].slice(0, 200));
    return;
  }
  try {
    if (!functions) return;
    await httpsCallable(functions, "recordAuditEvent")({
      academyId: event.academyId,
      action: event.action,
      details: event.details ?? null,
    });
  } catch (error) {
    console.warn("Não foi possível registrar a auditoria.", error);
  }
}

type ErrorVaultIncident = {
  id: string;
  code: string;
  summary: string;
  category: "acesso" | "cadastro" | "conexão" | "permissão" | "sistema";
  role: string;
  userId: string;
  screen: string;
  createdAt?: unknown;
};

function errorVaultCategory(message: string): ErrorVaultIncident["category"] {
  if (/permission|permissão|acesso negado|não tem permissão/i.test(message)) return "permissão";
  if (/senha|login|autentica|credencial|convite/i.test(message)) return "acesso";
  if (/cadastro|cpf|aluno|formulário|campo/i.test(message)) return "cadastro";
  if (/conexão|conectar|indisponível|rede|timeout/i.test(message)) return "conexão";
  return "sistema";
}

function safeErrorSummary(message: string) {
  return message
    .replace(/Código do erro:.*$/i, "")
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, "[e-mail]")
    .replace(/\b\d{3}[.\s]?\d{3}[.\s]?\d{3}-?\d{2}\b/g, "[documento]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240) || "Falha não especificada";
}

function errorVaultCode(message: string) {
  return message.match(/Código do erro:\s*([A-Z0-9/_-]+)/i)?.[1] ?? errorReference(message);
}

function recordErrorVault(input: { academyId: string; userId: string; role: string; screen: string; message: string }) {
  const code = errorVaultCode(input.message);
  const summary = safeErrorSummary(input.message);
  const dedupeKey = `orquestra-fit:error-vault:${input.academyId}:${code}:${summary}`;
  try {
    const last = Number(window.sessionStorage.getItem(dedupeKey) ?? 0);
    if (last && Date.now() - last < 60_000) return;
    window.sessionStorage.setItem(dedupeKey, String(Date.now()));
  } catch {
    // O registro continua mesmo sem sessionStorage.
  }
  const incident: Omit<ErrorVaultIncident, "id" | "createdAt"> = {
    code, summary, category: errorVaultCategory(input.message), role: input.role, userId: input.userId, screen: input.screen,
  };
  if (!db) {
    const current = readLocalCollection<ErrorVaultIncident>(input.academyId, "errorVault");
    writeLocalCollection(input.academyId, "errorVault", [{ id: `local-error-${Date.now()}-${Math.random().toString(36).slice(2)}`, ...incident, createdAt: new Date().toISOString() }, ...current].slice(0, 200));
    return;
  }
  void addDoc(collection(db, "academies", input.academyId, "errorVault"), { ...incident, createdAt: serverTimestamp() }).catch(() => undefined);
}

function navigateWorkspace(module: string, studentId?: string, search?: string) {
  window.dispatchEvent(new CustomEvent("orquestra-fit:navigate", { detail: { module, studentId, search } }));
}

function localStudentId(academyId: string, userId: string) {
  if (userId !== "local-demo") return userId;
  return readLocalCollection<{ id: string }>(academyId, "students")[0]?.id ?? userId;
}

function calculateAge(birthDate?: string | null, referenceDate = new Date()) {
  if (!birthDate) return null;
  const [year, month, day] = birthDate.split("-").map(Number);
  if (!year || !month || !day) return null;
  let age = referenceDate.getFullYear() - year;
  if (referenceDate.getMonth() + 1 < month || (referenceDate.getMonth() + 1 === month && referenceDate.getDate() < day)) age -= 1;
  return age >= 0 ? age : null;
}

function birthdayCountdown(birthDate?: string | null, referenceDate = new Date()) {
  if (!birthDate) return null;
  const [, month, day] = birthDate.split("-").map(Number);
  if (!month || !day) return null;
  const today = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  let nextBirthday = new Date(today.getFullYear(), month - 1, day);
  if (nextBirthday < today) nextBirthday = new Date(today.getFullYear() + 1, month - 1, day);
  return Math.round((nextBirthday.getTime() - today.getTime()) / 86400000);
}

function scrollToContent(selector: string, focus = false) {
  window.setTimeout(() => {
    const target = document.querySelector<HTMLElement>(selector);
    if (!target) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
    if (focus) {
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    }
  }, 60);
}

function brazilGreeting() {
  const hour = Number(new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false }).format(new Date()));
  return hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
}

function brazilLongDate() {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "numeric", month: "long" }).format(new Date()).toLocaleUpperCase("pt-BR");
}

function useRegisteredProfile() {
  const access = useAccess();
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  useEffect(() => {
    if (!db) {
      const syncLocalProfile = () => {
        try {
          const stored = window.localStorage.getItem(profileStorageKey(access.userId));
          setProfile(stored ? JSON.parse(stored) as AccountProfile : null);
        } catch {
          setProfile(null);
        }
      };
      syncLocalProfile();
      window.addEventListener("orquestra-fit:profile-updated", syncLocalProfile);
      return () => window.removeEventListener("orquestra-fit:profile-updated", syncLocalProfile);
    }
    return onSnapshot(doc(db, "users", access.userId), (snapshot) => setProfile(snapshot.exists() ? snapshot.data() as AccountProfile : null));
  }, [access.userId]);
  return profile;
}

function BirthdayGreeting() {
  const access = useAccess();
  const [student, setStudent] = useState<{ name?: string; birthDate?: string } | null>(null);
  const [visible, setVisible] = useState(false);
  const daysUntilBirthday = birthdayCountdown(student?.birthDate);
  useEffect(() => {
    const studentId = localStudentId(access.academyId, access.userId);
    if (!db) {
      setStudent(readLocalCollection<{ id: string; name?: string; birthDate?: string }>(access.academyId, "students").find((item) => item.id === studentId) ?? null);
      return;
    }
    return onSnapshot(doc(db, "academies", access.academyId, "students", studentId), (snapshot) => setStudent(snapshot.exists() ? snapshot.data() as { name?: string; birthDate?: string } : null));
  }, [access.academyId, access.userId]);
  useEffect(() => {
    if (!student?.birthDate) return;
    const today = new Date();
    const [, month, day] = student.birthDate.split("-").map(Number);
    const annualKey = `orquestra-fit:birthday:${access.academyId}:${access.userId}:${today.getFullYear()}`;
    if (today.getMonth() + 1 === month && today.getDate() === day && !window.localStorage.getItem(annualKey)) {
      setVisible(true);
      window.localStorage.setItem(annualKey, "shown");
    }
  }, [access.academyId, access.userId, student]);
  if (!student?.birthDate || daysUntilBirthday === null || daysUntilBirthday > 7) return visible ? <div className="birthday-backdrop" role="dialog" aria-modal="true" aria-label="Mensagem de aniversário"><section className="birthday-card"><Sparkles /><small>DAMA DE FERRO ACADEMIA</small><h2>Feliz aniversário, {firstName(student?.name ?? null, null)}!</h2><p>Que seu novo ciclo venha com muita saúde, força e conquistas. É um prazer ter você treinando com a gente.</p><button type="button" onClick={() => setVisible(false)}>Começar meu dia</button></section></div> : null;
  return <>
    <div className="birthday-upcoming" role="status"><Sparkles /><div><small>{daysUntilBirthday === 0 ? "ANIVERSÁRIO HOJE" : "ANIVERSÁRIO SE APROXIMANDO"}</small><strong>{daysUntilBirthday === 0 ? `Feliz aniversário, ${firstName(student.name ?? null, null)}!` : `Faltam ${daysUntilBirthday} ${daysUntilBirthday === 1 ? "dia" : "dias"} para o seu aniversário`}</strong><span>Prepare-se para celebrar mais um ciclo com a equipe da academia.</span></div></div>
    {visible && <div className="birthday-backdrop" role="dialog" aria-modal="true" aria-label="Mensagem de aniversário"><section className="birthday-card"><Sparkles /><small>DAMA DE FERRO ACADEMIA</small><h2>Feliz aniversário, {firstName(student?.name ?? null, null)}!</h2><p>Que seu novo ciclo venha com muita saúde, força e conquistas. É um prazer ter você treinando com a gente.</p><button type="button" onClick={() => setVisible(false)}>Começar meu dia</button></section></div>}
  </>;
}

async function logout() {
  if (!auth) {
    window.dispatchEvent(new Event("orquestra-fit:local-logout"));
    return;
  }
  try {
    await signOut(auth);
  } finally {
    window.location.reload();
  }
}

const navItems = [
  ["inicio", House, "Início"],
  ["treinos", Dumbbell, "Treinos"],
  ["evolucao", BarChart3, "Evolução"],
  ["agenda", CalendarDays, "Agenda"],
  ["perfil", User, "Perfil"],
] as const;

const workoutPlan = [
  { name: "Agachamento livre", group: "Quadríceps", sets: 4, reps: "10", load: "32", rest: "75 s", anatomyRegion: undefined, instructions: undefined, videoUrl: undefined },
  { name: "Leg press 45°", group: "Pernas", sets: 4, reps: "12", load: "80", rest: "60 s", anatomyRegion: undefined, instructions: undefined, videoUrl: undefined },
  { name: "Afundo com halteres", group: "Glúteos", sets: 3, reps: "10", load: "12", rest: "60 s", anatomyRegion: undefined, instructions: undefined, videoUrl: undefined },
  { name: "Panturrilha em pé", group: "Panturrilhas", sets: 4, reps: "15", load: "24", rest: "45 s", anatomyRegion: undefined, instructions: undefined, videoUrl: undefined },
];

const starterExercises = [
  ["Supino reto com barra", "Peito", "Tríceps, ombros", "Peitoral"],
  ["Supino inclinado com halteres", "Peito", "Tríceps, ombros", "Peitoral superior"],
  ["Crucifixo na máquina", "Peito", "Ombros", "Peitoral"],
  ["Puxada frontal", "Costas", "Bíceps", "Dorsais"],
  ["Remada baixa", "Costas", "Bíceps", "Dorsais e região central das costas"],
  ["Remada unilateral com halter", "Costas", "Bíceps", "Dorsais"],
  ["Desenvolvimento com halteres", "Ombros", "Tríceps", "Ombros"],
  ["Elevação lateral", "Ombros", "Trapézio", "Ombros"],
  ["Face pull", "Ombros", "Costas, bíceps", "Ombro posterior"],
  ["Rosca direta com barra", "Bíceps", "Antebraço", "Parte frontal do braço"],
  ["Rosca alternada com halteres", "Bíceps", "Antebraço", "Parte frontal do braço"],
  ["Rosca martelo", "Bíceps", "Antebraço", "Bíceps e antebraço"],
  ["Tríceps na polia", "Tríceps", "Ombros", "Parte posterior do braço"],
  ["Tríceps francês", "Tríceps", "Ombros", "Parte posterior do braço"],
  ["Rosca de punho", "Antebraço", "Bíceps", "Antebraços"],
  ["Agachamento livre", "Quadríceps", "Glúteos, posteriores", "Coxas e glúteos"],
  ["Leg press 45°", "Quadríceps", "Glúteos, posteriores", "Coxas"],
  ["Cadeira extensora", "Quadríceps", "", "Parte frontal da coxa"],
  ["Mesa flexora", "Posteriores", "Glúteos", "Parte posterior da coxa"],
  ["Levantamento terra romeno", "Posteriores", "Glúteos, lombar", "Posteriores da coxa"],
  ["Hip thrust", "Glúteos", "Posteriores", "Glúteos"],
  ["Panturrilha em pé", "Panturrilhas", "", "Panturrilhas"],
  ["Prancha abdominal", "Core", "Abdômen, ombros", "Abdômen e tronco"],
  ["Abdominal na máquina", "Abdômen", "Core", "Abdômen"],
  ["Flexão de braços", "Peito", "Tríceps, ombros", "Peitoral"],
  ["Agachamento com peso corporal", "Quadríceps", "Glúteos, posteriores", "Coxas e glúteos"],
  ["Avanço com peso corporal", "Quadríceps", "Glúteos, posteriores", "Coxas e glúteos"],
  ["Alongamento de peitoral", "Peito", "Ombros", "Peitoral"],
  ["Alongamento de quadríceps", "Quadríceps", "", "Parte frontal da coxa"],
  ["Mobilidade de quadril", "Mobilidade", "Glúteos, adutores", "Quadril"],
  ["Bicicleta ergométrica", "Cardio", "Pernas", "Condicionamento cardiovascular"],
  ["Esteira", "Cardio", "Pernas", "Condicionamento cardiovascular"],
  ["Elíptico", "Cardio", "Pernas, braços", "Condicionamento cardiovascular"]
  ,["Supino declinado com barra", "Peito", "Tríceps, ombros", "Peitoral inferior"]
  ,["Crossover na polia", "Peito", "Ombros", "Peitoral"]
  ,["Pullover com halter", "Peito", "Dorsais, tríceps", "Peitoral e dorsais"]
  ,["Barra fixa", "Costas", "Bíceps", "Dorsais"]
  ,["Remada curvada com barra", "Costas", "Bíceps, lombar", "Dorsais e região central das costas"]
  ,["Remada cavalinho", "Costas", "Bíceps", "Dorsais"]
  ,["Pulldown com braços estendidos", "Costas", "Tríceps", "Dorsais"]
  ,["Encolhimento com halteres", "Trapézio", "Ombros", "Trapézio"]
  ,["Desenvolvimento militar com barra", "Ombros", "Tríceps", "Ombros"]
  ,["Elevação frontal", "Ombros", "Peitoral superior", "Ombro anterior"]
  ,["Crucifixo inverso", "Ombros", "Costas", "Ombro posterior"]
  ,["Rosca Scott", "Bíceps", "Antebraço", "Parte frontal do braço"]
  ,["Rosca concentrada", "Bíceps", "Antebraço", "Parte frontal do braço"]
  ,["Rosca na polia", "Bíceps", "Antebraço", "Parte frontal do braço"]
  ,["Tríceps testa", "Tríceps", "Ombros", "Parte posterior do braço"]
  ,["Tríceps coice", "Tríceps", "Ombros", "Parte posterior do braço"]
  ,["Mergulho nas paralelas", "Tríceps", "Peito, ombros", "Parte posterior do braço"]
  ,["Agachamento sumô", "Glúteos", "Adutores, quadríceps", "Glúteos e coxas"]
  ,["Agachamento búlgaro", "Quadríceps", "Glúteos, posteriores", "Coxas e glúteos"]
  ,["Hack squat", "Quadríceps", "Glúteos", "Parte frontal da coxa"]
  ,["Cadeira adutora", "Adutores", "Glúteos", "Parte interna da coxa"]
  ,["Cadeira abdutora", "Abdutores", "Glúteos", "Parte externa da coxa"]
  ,["Stiff com halteres", "Posteriores", "Glúteos, lombar", "Posteriores da coxa"]
  ,["Cadeira flexora", "Posteriores", "Glúteos", "Parte posterior da coxa"]
  ,["Glúteo na polia", "Glúteos", "Posteriores", "Glúteos"]
  ,["Panturrilha sentada", "Panturrilhas", "", "Panturrilhas"]
  ,["Abdominal supra", "Abdômen", "Core", "Abdômen"]
  ,["Abdominal infra", "Abdômen", "Core", "Abdômen inferior"]
  ,["Abdominal oblíquo", "Abdômen", "Core", "Laterais do abdômen"]
  ,["Prancha lateral", "Core", "Ombros, oblíquos", "Região central lateral"]
  ,["Elevação de pernas", "Abdômen", "Flexores do quadril", "Abdômen inferior"]
  ,["Burpee", "Cardio", "Corpo inteiro", "Condicionamento cardiovascular"]
  ,["Corda naval", "Cardio", "Ombros, core", "Condicionamento cardiovascular"]
  ,["Remo ergométrico", "Cardio", "Costas, pernas", "Condicionamento cardiovascular"]
  ,["Escada ergométrica", "Cardio", "Pernas, glúteos", "Condicionamento cardiovascular"]
  ,["Mobilidade de ombros", "Mobilidade", "Ombros, peitoral", "Ombros"]
  ,["Mobilidade de tornozelo", "Mobilidade", "Panturrilhas", "Tornozelos"]
  ,["Alongamento de posteriores", "Posteriores", "Lombar", "Parte posterior da coxa"]
  ,["Alongamento de panturrilha", "Panturrilhas", "", "Panturrilhas"]
  ,["Alongamento de dorsais", "Costas", "Ombros", "Dorsais"]
  ,["Supino reto na máquina", "Peito", "Tríceps, ombros", "Peitoral"]
  ,["Supino inclinado na máquina", "Peito", "Tríceps, ombros", "Peitoral superior"]
  ,["Chest press articulado", "Peito", "Tríceps, ombros", "Peitoral"]
  ,["Crucifixo com halteres", "Peito", "Ombros", "Peitoral"]
  ,["Crucifixo na polia baixa", "Peito", "Ombros", "Peitoral superior"]
  ,["Crucifixo na polia alta", "Peito", "Ombros", "Peitoral inferior"]
  ,["Flexão inclinada", "Peito", "Tríceps, ombros", "Peitoral inferior"]
  ,["Flexão declinada", "Peito", "Tríceps, ombros", "Peitoral superior"]
  ,["Puxada neutra na máquina", "Costas", "Bíceps", "Dorsais"]
  ,["Puxada supinada", "Costas", "Bíceps", "Dorsais"]
  ,["Remada articulada", "Costas", "Bíceps", "Dorsais e romboides"]
  ,["Remada alta na polia", "Trapézio", "Ombros, bíceps", "Trapézio"]
  ,["Remada máquina com apoio", "Costas", "Bíceps", "Dorsais"]
  ,["Graviton barra assistida", "Costas", "Bíceps", "Dorsais"]
  ,["Pullover na máquina", "Costas", "Peito, tríceps", "Dorsais"]
  ,["Desenvolvimento na máquina", "Ombros", "Tríceps", "Ombros"]
  ,["Desenvolvimento Arnold", "Ombros", "Tríceps", "Ombros"]
  ,["Elevação lateral na máquina", "Ombros", "Trapézio", "Ombro lateral"]
  ,["Elevação lateral na polia", "Ombros", "Trapézio", "Ombro lateral"]
  ,["Elevação frontal com anilha", "Ombros", "Peitoral superior", "Ombro anterior"]
  ,["Crucifixo inverso na máquina", "Ombros", "Costas", "Ombro posterior"]
  ,["Rotação externa na polia", "Ombros", "Manguito rotador", "Ombro posterior"]
  ,["Rosca bíceps na máquina", "Bíceps", "Antebraço", "Parte frontal do braço"]
  ,["Rosca Scott na máquina", "Bíceps", "Antebraço", "Parte frontal do braço"]
  ,["Rosca inclinada com halteres", "Bíceps", "Antebraço", "Parte frontal do braço"]
  ,["Rosca 21", "Bíceps", "Antebraço", "Parte frontal do braço"]
  ,["Rosca inversa com barra", "Antebraço", "Bíceps", "Antebraços"]
  ,["Extensão de punho", "Antebraço", "", "Antebraços"]
  ,["Flexão de punho", "Antebraço", "", "Antebraços"]
  ,["Farmer walk", "Antebraço", "Trapézio, core", "Antebraços"]
  ,["Tríceps na máquina", "Tríceps", "Ombros", "Parte posterior do braço"]
  ,["Tríceps corda", "Tríceps", "Ombros", "Parte posterior do braço"]
  ,["Tríceps unilateral na polia", "Tríceps", "Ombros", "Parte posterior do braço"]
  ,["Mergulho no banco", "Tríceps", "Peito, ombros", "Parte posterior do braço"]
  ,["Leg press horizontal", "Quadríceps", "Glúteos, posteriores", "Coxas"]
  ,["Leg press vertical", "Quadríceps", "Glúteos, posteriores", "Coxas"]
  ,["Agachamento no Smith", "Quadríceps", "Glúteos, posteriores", "Coxas e glúteos"]
  ,["Passada no Smith", "Quadríceps", "Glúteos, posteriores", "Coxas e glúteos"]
  ,["Extensão de quadril na máquina", "Glúteos", "Posteriores", "Glúteos"]
  ,["Coice na máquina", "Glúteos", "Posteriores", "Glúteos"]
  ,["Glúteo quatro apoios", "Glúteos", "Posteriores", "Glúteos"]
  ,["Elevação pélvica na máquina", "Glúteos", "Posteriores", "Glúteos"]
  ,["Flexora em pé unilateral", "Posteriores", "Glúteos", "Parte posterior da coxa"]
  ,["Bom dia com barra", "Posteriores", "Glúteos, lombar", "Posteriores da coxa"]
  ,["Panturrilha no leg press", "Panturrilhas", "", "Panturrilhas"]
  ,["Panturrilha no Smith", "Panturrilhas", "", "Panturrilhas"]
  ,["Abdominal na polia", "Abdômen", "Core", "Abdômen"]
  ,["Abdominal no banco declinado", "Abdômen", "Core", "Abdômen"]
  ,["Abdominal remador", "Abdômen", "Flexores do quadril", "Abdômen"]
  ,["Woodchopper na polia", "Core", "Oblíquos", "Região central lateral"]
  ,["Hiperextensão lombar", "Lombar", "Glúteos, posteriores", "Região lombar"]
  ,["Sled push", "Cardio", "Pernas, ombros", "Condicionamento cardiovascular"]
  ,["Air bike", "Cardio", "Pernas, braços", "Condicionamento cardiovascular"]
  ,["Afundo com halteres", "Quadríceps", "Glúteos, posteriores", "Coxas e glúteos"]
  ,["Levantamento terra com barra", "Posteriores", "Glúteos, lombar", "Posteriores da coxa e lombar"]
  ,["Levantamento terra sumô com barra", "Glúteos", "Adutores, quadríceps, posteriores", "Glúteos e coxas"]
  ,["Agachamento frontal com barra", "Quadríceps", "Glúteos, core", "Parte frontal da coxa"]
  ,["Agachamento goblet com halter", "Quadríceps", "Glúteos, core", "Coxas e glúteos"]
  ,["Step-up com halteres", "Quadríceps", "Glúteos, posteriores", "Coxas e glúteos"]
  ,["Puxada unilateral na polia", "Costas", "Bíceps", "Dorsais"]
  ,["Remada alta com barra", "Trapézio", "Ombros, bíceps", "Trapézio e ombros"]
  ,["Supino fechado com barra", "Tríceps", "Peito, ombros", "Parte posterior do braço"]
  ,["Tríceps acima da cabeça na polia", "Tríceps", "Ombros", "Parte posterior do braço"]
] as const;

function starterClassification(name: string, muscleGroup: string): { bodyRegion: BodyRegion; phase: ExercisePhase; exerciseType: ExerciseType } {
  const normalizedName = name.toLocaleLowerCase("pt-BR");
  if (normalizedName.includes("alongamento") || normalizedName.includes("mobilidade")) return { bodyRegion: ["Peito"].includes(muscleGroup) ? "Tronco anterior" : ["Costas"].includes(muscleGroup) ? "Tronco posterior" : ["Mobilidade"].includes(muscleGroup) && normalizedName.includes("ombro") ? "Membros superiores" : "Membros inferiores", phase: "Preparação", exerciseType: "Alongamento" };
  if (muscleGroup === "Cardio") return { bodyRegion: "Membros inferiores", phase: "Cardio", exerciseType: "Cardio" };
  if (["Core", "Abdômen"].includes(muscleGroup)) return { bodyRegion: "Região central", phase: "Treino principal", exerciseType: normalizedName.includes("prancha") ? "Peso corporal" : "Força" };
  if (["Flexão de braços", "Agachamento com peso corporal", "Avanço com peso corporal"].includes(name)) return { bodyRegion: muscleGroup === "Peito" ? "Tronco anterior" : "Membros inferiores", phase: "Treino principal", exerciseType: "Peso corporal" };
  if (["Costas", "Trapézio", "Lombar"].includes(muscleGroup)) return { bodyRegion: "Tronco posterior", phase: "Treino principal", exerciseType: "Força" };
  if (muscleGroup === "Peito") return { bodyRegion: "Tronco anterior", phase: "Treino principal", exerciseType: "Força" };
  if (["Ombros", "Bíceps", "Tríceps", "Antebraço"].includes(muscleGroup)) return { bodyRegion: "Membros superiores", phase: "Treino principal", exerciseType: "Força" };
  return { bodyRegion: "Membros inferiores", phase: "Treino principal", exerciseType: normalizedName.includes("peso corporal") ? "Peso corporal" : "Força" };
}

type GifLibraryExpansionSeed = {
  name: string;
  muscleGroup: string;
  secondaryMuscles: string;
  anatomyRegion: string;
  file: string;
  bodyRegion: BodyRegion;
  phase: ExercisePhase;
  exerciseType: ExerciseType;
};

// Expansão curada a partir do catálogo local. Cada movimento aponta para um arquivo
// existente no pacote, com tradução e classificação revisadas para evitar vínculos
// automáticos ambíguos.
const gifLibraryExpansionSeeds: GifLibraryExpansionSeed[] = [
  { name: "Rotação sentada com barra", muscleGroup: "Core", secondaryMuscles: "Oblíquos", anatomyRegion: "Região central", file: "EXERCÍCIOS COM BARRAS/ABDOMINAIS/Barbell-Seated-Twist_Waist_converted.gif", bodyRegion: "Região central", phase: "Treino principal", exerciseType: "Força" },
  { name: "Inclinação lateral no cabo", muscleGroup: "Core", secondaryMuscles: "Oblíquos", anatomyRegion: "Região central lateral", file: "EXERCÍCIOS NO CABO  OU POLIA/ABDOMINAIS/Cable-Side-Bend_Waist_converted.gif", bodyRegion: "Região central", phase: "Treino principal", exerciseType: "Força" },
  { name: "Encolhimento com barra", muscleGroup: "Trapézio", secondaryMuscles: "Ombros", anatomyRegion: "Trapézio", file: "EXERCÍCIOS COM BARRAS/TRAPÉZIO/Barbell-Shrug_Back_converted.gif", bodyRegion: "Tronco posterior", phase: "Treino principal", exerciseType: "Força" },
  { name: "Elevação frontal sentada com barra", muscleGroup: "Ombros", secondaryMuscles: "Peitoral superior", anatomyRegion: "Ombro anterior", file: "EXERCÍCIOS COM BARRAS/OMBROS/Barbell-Seated-Front-Raise_Shoulders__converted.gif", bodyRegion: "Membros superiores", phase: "Treino principal", exerciseType: "Força" },
  { name: "Step-up lateral com halter", muscleGroup: "Quadríceps", secondaryMuscles: "Glúteos, posteriores", anatomyRegion: "Coxas e glúteos", file: "EXERCÍCIOS COM HALTERES/PERNA/Dumbbell-Lateral-Step-up-(male)_Thighs__converted.gif", bodyRegion: "Membros inferiores", phase: "Treino principal", exerciseType: "Força" },
  { name: "Good morning sentado com barra", muscleGroup: "Posteriores", secondaryMuscles: "Glúteos, lombar", anatomyRegion: "Posteriores da coxa", file: "EXERCÍCIOS COM BARRAS/PERNA/Barbell-Seated-Good-morning_Hips_converted.gif", bodyRegion: "Membros inferiores", phase: "Treino principal", exerciseType: "Força" },
  { name: "Swing com kettlebell", muscleGroup: "Cardio", secondaryMuscles: "Glúteos, posteriores", anatomyRegion: "Condicionamento cardiovascular", file: "KETTLEBELL/PERNA/Kettlebell-Swing_Hips-FIX2__converted.gif", bodyRegion: "Membros inferiores", phase: "Finalização", exerciseType: "Cardio" },
  { name: "Agachamento dividido com barra", muscleGroup: "Quadríceps", secondaryMuscles: "Glúteos, posteriores", anatomyRegion: "Coxas e glúteos", file: "EXERCÍCIOS COM BARRAS/PERNA/Barbell-Split-Squat_Thighs__converted.gif", bodyRegion: "Membros inferiores", phase: "Treino principal", exerciseType: "Força" },
  { name: "Crucifixo inverso no cabo", muscleGroup: "Ombros", secondaryMuscles: "Costas", anatomyRegion: "Ombro posterior", file: "EXERCÍCIOS NO CABO  OU POLIA/COSTAS/Cable-One-Arm-Reverse-Fly-(male)_Shoulders__converted.gif", bodyRegion: "Tronco posterior", phase: "Treino principal", exerciseType: "Força" },
  { name: "Abdominal lateral na máquina", muscleGroup: "Abdômen", secondaryMuscles: "Oblíquos", anatomyRegion: "Região central lateral", file: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/ABDOMINAIS/45-degree-Side-Bend_Waist-FIX__converted.gif", bodyRegion: "Região central", phase: "Treino principal", exerciseType: "Força" },
  { name: "Elevação frontal com halter", muscleGroup: "Ombros", secondaryMuscles: "Peitoral superior", anatomyRegion: "Ombro anterior", file: "EXERCÍCIOS COM HALTERES/OMBRO/Dumbbell-Learning-Front-Raise-(male)_Shoulders__converted.gif", bodyRegion: "Membros superiores", phase: "Treino principal", exerciseType: "Força" },
  { name: "Step-up com halteres (variação 2)", muscleGroup: "Quadríceps", secondaryMuscles: "Glúteos, posteriores", anatomyRegion: "Coxas e glúteos", file: "EXERCÍCIOS COM HALTERES/PERNA/Dumbbell-Step-up-(VERSION-2)-(male)_Thighs__converted.gif", bodyRegion: "Membros inferiores", phase: "Treino principal", exerciseType: "Força" },
];

type StarterExerciseSeed = readonly [string, string, string, string];
const allStarterExerciseSeeds: readonly StarterExerciseSeed[] = [
  ...starterExercises,
  ...gifLibraryExpansionSeeds.map((seed) => [seed.name, seed.muscleGroup, seed.secondaryMuscles, seed.anatomyRegion] as const),
];

function exerciseArtwork(name: string, group: string, bodyRegion?: BodyRegion) {
  const normalized = name.toLocaleLowerCase("pt-BR");
  if (normalized.includes("rosca martelo")) return "/exercise-art/hammer-curl-anatomy-v1.png";
  if (["supino", "crucifixo", "crossover", "flexão", "pullover"].some((term) => normalized.includes(term))) return "/exercise-art/chest-press-anatomy-v1.png";
  if (["puxada", "remada", "barra fixa", "pulldown", "face pull"].some((term) => normalized.includes(term))) return "/exercise-art/back-row-anatomy-v1.png";
  if (["prancha", "abdominal", "elevação de pernas"].some((term) => normalized.includes(term)) || ["Core", "Abdômen"].includes(group)) return "/exercise-art/plank-anatomy-v1.png";
  if (["agachamento", "leg press", "afundo", "avanço", "cadeira", "mesa flexora", "terra", "stiff", "hip thrust", "glúteo", "panturrilha", "hack squat"].some((term) => normalized.includes(term)) || bodyRegion === "Membros inferiores") return "/exercise-art/squat-anatomy-v1.png";
  if (bodyRegion === "Tronco posterior") return "/anatomy-body-back.png";
  return "/anatomy-body-base.png";
}

function gifCatalogQuery(name: string, muscleGroup: string) {
  const normalized = `${name} ${muscleGroup}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (normalized.includes("rosca martelo")) return "hammer curl";
  if (normalized.includes("rosca scott")) return "preacher curl";
  if (normalized.includes("rosca concentrada")) return "concentration curl";
  if (normalized.includes("rosca alternada")) return "alternate biceps curl";
  if (normalized.includes("rosca direta")) return "barbell curl";
  if (normalized.includes("rosca inversa")) return "reverse curl";
  if (normalized.includes("rosca") || normalized.includes("biceps")) return "curl";
  if (normalized.includes("supino reto com barra")) return "barbell bench press";
  if (normalized.includes("supino reto")) return "bench press";
  if (normalized.includes("supino inclinado")) return normalized.includes("halter") ? "dumbbell incline bench press" : "incline bench press";
  if (normalized.includes("supino declinado")) return "decline bench press";
  if (normalized.includes("crucifixo na maquina")) return "pec deck fly";
  if (normalized.includes("crucifixo inverso")) return "rear delt fly";
  if (normalized.includes("crucifixo")) return "fly chest";
  if (normalized.includes("face pull")) return "face pull";
  if (normalized.includes("remada unilateral")) return "one arm row";
  if (normalized.includes("remada baixa")) return "seated row";
  if (normalized.includes("remada")) return "row";
  if (normalized.includes("puxada")) return "pulldown";
  if (normalized.includes("agachamento")) return "squat";
  if (normalized.includes("leg press 45")) return "45 degrees leg press";
  if (normalized.includes("leg press")) return "leg press";
  if (normalized.includes("extensora")) return "leg extension";
  if (normalized.includes("flexora")) return "leg curl";
  if (normalized.includes("panturrilha")) return "calf raise";
  if (normalized.includes("triceps")) return "triceps";
  if (normalized.includes("ombro") || normalized.includes("elevacao") || normalized.includes("desenvolvimento")) return "shoulder";
  if (normalized.includes("peito") || normalized.includes("peitoral")) return "chest";
  if (normalized.includes("costas") || normalized.includes("dorsais")) return "back";
  if (normalized.includes("quadriceps") || normalized.includes("perna")) return "thighs";
  if (normalized.includes("quadril") || normalized.includes("gluteo")) return "hip";
  if (normalized.includes("abdominal") || normalized.includes("core")) return "abs";
  return muscleGroup;
}

function gifCatalogFilters(name: string, muscleGroup: string) {
  const normalized = `${name} ${muscleGroup}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const equipment = normalized.includes("halter") || normalized.includes("arnold") ? "EXERCÍCIOS COM HALTERES"
    : normalized.includes("barra") ? "EXERCÍCIOS COM BARRAS"
    : normalized.includes("polia") || normalized.includes("crossover") || normalized.includes("face pull") || normalized.includes("woodchopper") ? "EXERCÍCIOS NO CABO  OU POLIA"
    : normalized.includes("maquina") || normalized.includes("cadeira") || normalized.includes("leg press") || normalized.includes("hack") || normalized.includes("smith") || normalized.includes("graviton") ? "EXERCÍCIOS NA MAQUINA - HACK - BANCO"
    : normalized.includes("kettlebell") ? "KETTLEBELL"
    : normalized.includes("eliptico") || normalized.includes("esteira") || normalized.includes("bicicleta") || normalized.includes("remo ergometrico") || normalized.includes("escada") || normalized.includes("air bike") ? "CARDIO"
    : "";
  const muscle = normalized.includes("peito") || normalized.includes("peitoral") ? "PEITO"
    : normalized.includes("costas") || normalized.includes("dorsais") ? "COSTAS"
    : normalized.includes("ombro") || normalized.includes("elevacao") || normalized.includes("desenvolvimento") || normalized.includes("face pull") ? "OMBRO"
    : normalized.includes("triceps") ? "TRICEPS"
    : normalized.includes("biceps") ? "BICEPS"
    : normalized.includes("antebraco") || normalized.includes("punho") ? "ANTEBRAÇO"
    : normalized.includes("panturrilha") ? "PANTURRILHA"
    : normalized.includes("abdominal") || normalized.includes("prancha") || normalized.includes("woodchopper") ? "ABDOMINAIS"
    : normalized.includes("quadriceps") || normalized.includes("gluteo") || normalized.includes("posterior") || normalized.includes("agachamento") || normalized.includes("leg press") || normalized.includes("stiff") || normalized.includes("afundo") ? "PERNA"
    : "";
  return { equipment, muscle };
}

type VerifiedExerciseGif = { maleFile: string; femaleUrl?: string; match?: "exact" | "equivalent" };

// Esta lista contém somente movimentos revisados manualmente pelo nome, equipamento e grupo muscular.
// Os demais permanecem sem vínculo automático para nunca exibir uma execução incorreta ao aluno.
const verifiedExerciseGifs: Record<string, VerifiedExerciseGif> = {
  "supino reto com barra": { maleFile: "EXERCÍCIOS COM BARRAS/PEITO/Barbell-Bench-Press_Chest-FIX2__converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1B5w3919f20qo0gDarihzlkLXQGxPvC2Z&export=download&confirm=t" },
  "supino inclinado com halteres": { maleFile: "EXERCÍCIOS COM HALTERES/PEITO/Dumbbell-Palms-In-Incline-Bench-Press_converted.gif" },
  "crucifixo na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PEITO/Lever-Pec-Deck-Fly_Chest__converted.gif" },
  "remada curvada com barra": { maleFile: "EXERCÍCIOS COM BARRAS/COSTAS/Barbell-Bent-Over-Row_Back__converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1K0h1jwWznAaU0dk0W3nh0L9lQsNOy98f&export=download&confirm=t" },
  "pulldown com bracos estendidos": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/COSTAS/Cable-Straight-Arm-Pulldown_Back-FIX__converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1NEK5GY2HinQBD-IPuuHBRMYqRXLQjjYO&export=download&confirm=t" },
  "encolhimento com halteres": { maleFile: "EXERCÍCIOS COM HALTERES/TRAPÉZIO/Dumbbell-Shrug_Back-FIX__converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1uZvW_-5BhBMgDLC86BhxMUvLUDcL6SFt&export=download&confirm=t" },
  "rosca direta com barra": { maleFile: "EXERCÍCIOS COM BARRAS/BICEPS/Barbell-Curl_Upper-Arms-FIX2__converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1rl7woNEiGKv6tFmt01MR5VFjjKFB8e9N&export=download&confirm=t" },
  "rosca martelo": { maleFile: "EXERCÍCIOS COM HALTERES/BICEPS/Dumbbell-Alternate-Hammer-Srtict-Curl_Upper-Arms__converted.gif" },
  "rosca scott": { maleFile: "EXERCÍCIOS COM BARRAS/BICEPS/Barbell-Preacher-Curl_Upper-Arms_converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1c3FTQIri8otvYqzoDZLgKbx9LYWiAgEN&export=download&confirm=t" },
  "rosca concentrada": { maleFile: "EXERCÍCIOS COM HALTERES/BICEPS/Dumbbell-Concentration-Curl_Upper-Arms-FIX__converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1XPrSOuVXvymdzsQxtLZ2oeesbIfRswNt&export=download&confirm=t" },
  "rosca na polia": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/BICEPS/Cable-Curl-(male)_Upper-Arms-FIX__converted.gif" },
  "triceps na polia": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/TRICEPS/Cable-Pushdown_Upper-Arms-FIX__converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=13LYDVKuyYfcK9QRgQ81v-volkDohN6b_&export=download&confirm=t" },
  "triceps testa": { maleFile: "EXERCÍCIOS COM BARRAS/TRICEPS/Barbell-Lying-Triceps-Extension-Skull-Crusher_Upper-Arms_converted.gif" },
  "agachamento sumo": { maleFile: "EXERCÍCIOS COM BARRAS/PERNA/Barbell-sumo-squat_Thighs_converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1kRha3M7tDvdiHpgE6ZPB3mU2QHRlpBqa&export=download&confirm=t" },
  "agachamento bulgaro": { maleFile: "EXERCÍCIOS COM HALTERES/PERNA/Dumbbell-Bulgarian-Split-Squat-with-Support-(male)_converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1-GgjI3AlcYSkY6v59PvS-IgcWTUWjnqk&export=download&confirm=t" },
  "stiff com halteres": { maleFile: "EXERCÍCIOS COM HALTERES/PERNA/Dumbbell-Stiff-Leg-Deadlift_Hips_converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1nPGfstmqWEWOO0AjUdjZ-IsUh6TX-Aid&export=download&confirm=t" },
  "hip thrust": { maleFile: "EXERCÍCIOS COM BARRAS/PERNA/Barbell-Hip-Thrust_Hips-FIX__converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1qzWAHHXJj32jPXQQt03KFZQELrL-pTUh&export=download&confirm=t" },
  "cadeira extensora": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Lever-Leg-Extension_Thighs_converted.gif" },
  "leg press 45°": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Sled-45-degrees-Leg-Press_Hips-FIX__converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1Yq6sh731TA9h-coZG2s-QxXlAjFT4i-I&export=download&confirm=t" },
  "panturrilha sentada": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PANTURRILHA/Lever-Seated-Calf-Raise-(plate-loaded)_converted.gif" },
  "desenvolvimento na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/OMBRO/Lever-Seated-Shoulder-Press_Shoulders-FIX__converted.gif" },
  "elevacao lateral na polia": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/OMBRO/Cable-Lateral-Raise_shoulder_converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1CyC5l7_Yul5vg5C2fePAGZvoMmL73R8Y&export=download&confirm=t" },
  "levantamento terra romeno": { maleFile: "EXERCÍCIOS COM BARRAS/PERNA/Barbell-Romanian-Deadlift_Hips-FIX__converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1evvMOr_8_se0qGOKK2pcqnmh6XKw-TcM&export=download&confirm=t" },
  "leg press horizontal": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Lever-Horizontal-Leg-Press_Thighs__converted.gif" },
  "leg press vertical": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Lever-Vertical-Leg-Press-(male)_Thighs__converted.gif" },
  "agachamento no smith": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Smith-Squat_Hips__converted.gif" },
  "panturrilha no leg press": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PANTURRILHA/Sled-Calf-Press-On-Leg-Press_Calves-FIX__converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1tPXzwX9JVQs_lI446QCE6jfJtCD_C0FB&export=download&confirm=t" },
  "supino declinado com barra": { maleFile: "EXERCÍCIOS COM BARRAS/PEITO/Barbell-Decline-Bench-Press_Chest-FIX__converted.gif" },
  "pullover com halter": { maleFile: "EXERCÍCIOS COM HALTERES/PEITO/Dumbbell-Pullover_Chest_converted.gif" },
  "supino reto na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PEITO/Lever-Chest-Press_Chest-FIX__converted.gif" },
  "supino inclinado na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PEITO/Lever-Incline-Chest-Press_Chest-FIX2__converted.gif" },
  "crucifixo na polia baixa": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/PEITO/Cable-Low-Fly_Chest-FIX2__converted.gif" },
  "flexao inclinada": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PEITO/Incline-Push-up-on-a-Smith-Bar-(male)_Chest__converted.gif" },
  "remada articulada": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/COSTAS/Lever-Seated-Row_Back_converted.gif" },
  "remada maquina com apoio": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/COSTAS/Lever-High-Row-(plate-loaded)_Back_converted.gif" },
  "graviton barra assistida": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/COSTAS/Assisted-Pull-up_Back_converted.gif" },
  "pullover na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PEITO/Lever-Pullover-(plate-loaded)_Back__converted.gif" },
  "elevacao lateral na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/OMBRO/Lever-Lateral-Raise_shoulder_converted.gif" },
  "crucifixo inverso": { maleFile: "EXERCÍCIOS COM HALTERES/TRAPÉZIO/Dumbbell-Rear-Delt-Raise_Shoulders_converted.gif" },
  "rosca biceps na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/BICEPS/Lever-Biceps-Curl_Upper-Arms__converted.gif" },
  "rosca inversa com barra": { maleFile: "EXERCÍCIOS COM BARRAS/ANTEBRAÇO/Barbell-Reverse-Curl_Forearm_converted.gif" },
  "extensao de punho": { maleFile: "EXERCÍCIOS COM BARRAS/ANTEBRAÇO/Barbell-Standing-Wrist-Reverse-Curl_Forearms__converted.gif" },
  "flexao de punho": { maleFile: "EXERCÍCIOS COM BARRAS/ANTEBRAÇO/Barbell-Palms-Down-Wrist-Curl-Over-A-Bench_Forearms_converted.gif" },
  "farmer walk": { maleFile: "EXERCÍCIOS COM HALTERES/PERNA/Farmers-walk_Cardio-FIX__converted.gif" },
  "triceps na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/TRICEPS/Lever-Triceps-Extension_Upper-Arms_converted.gif" },
  "triceps corda": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/TRICEPS/Cable-Pushdown-(with-rope-attachment)_Upper-Arms-FIX__converted.gif" },
  "mergulho no banco": { maleFile: "EXERCÍCIOS COM HALTERES/TRICEPS/Dumbbell-Bench-Dip_Upper-Arms__converted.gif" },
  "extensao de quadril na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Lever-Hip-Extension-(VERSION-2)_Hips__converted.gif" },
  "elevacao pelvica na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Lever-Hip-Thrust-(plate-loaded)-(male)_Hips__converted.gif" },
  "flexora em pe unilateral": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/PERNA/Cable-Standing-Leg-Curl_Thighs__converted.gif" },
  "bom dia com barra": { maleFile: "EXERCÍCIOS COM BARRAS/PERNA/Barbell-Good-Morning_Thighs-FIX__converted.gif" },
  "remada baixa": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/COSTAS/Cable-Seated-Row_Back-FIX__converted.gif" },
  "remada unilateral com halter": { maleFile: "EXERCÍCIOS COM HALTERES/COSTAS/Dumbbell-Bent-Over-Row_Back-FIX__converted.gif" },
  "rosca de punho": { maleFile: "EXERCÍCIOS COM BARRAS/ANTEBRAÇO/Barbell-Wrist-Curl-(VERSION-2)_Forearms-FIX2__converted.gif" },
  "mesa flexora": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Lever-Lying-Leg-Curl_Thighs-FIX__converted.gif" },
  "panturrilha em pe": { maleFile: "EXERCÍCIOS COM HALTERES/PANTURRILHAS/Dumbbell-Standing-Calf-Raise_Calves-FIX__converted.gif" },
  "remada cavalinho": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/COSTAS/Lever-Lying-T-bar-Row_Back_converted.gif" },
  "chest press articulado": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PEITO/Lever-Chest-Press_Chest-FIX__converted.gif" },
  "crucifixo com halteres": { maleFile: "EXERCÍCIOS COM HALTERES/PEITO/Hyght-Dumbbell-Fly_Chest__converted.gif" },
  "rosca scott na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/BICEPS/Lever-Preacher-Curl_Upper-Arms-FIX__converted.gif" },
  "rosca inclinada com halteres": { maleFile: "EXERCÍCIOS COM HALTERES/BICEPS/Dumbbell-Incline-Curl_Upper-Arms-FIX__converted.gif" },
  "panturrilha no smith": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PANTURRILHA/Smith-Calf-Raise-(version-2)_Calves-FIX__converted.gif" },
  "abdominal no banco declinado": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/ABDOMINAIS/Decline-Crunch_Waist_converted.gif" },
  "woodchopper na polia": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/ABDOMINAIS/Cable-High-to-Low-Woodchopper-(male)_Waist__converted.gif" },
  "hiperextensao lombar": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/ABDOMINAIS/Lever-Back-Extension_Waist_converted.gif" },
  "remo ergometrico": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Rowing-(with-rowing-machine)_Cardio_converted.gif" },
  "eliptico": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Lever-Elliptical-Static-Walk_Cardio_converted.gif" },
  "puxada frontal": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/COSTAS/Cable-Lat-Pulldown-Full-Range-Of-Motion_Back__converted.gif" },
  "face pull": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/COSTAS/Cable-Standing-Face-Pull_Shoulders__converted.gif" },
  "elevacao frontal": { maleFile: "EXERCÍCIOS COM HALTERES/OMBRO/Dumbbell-One-Arm-Front-Raise_Shoulders__converted.gif" },
  "desenvolvimento militar com barra": { maleFile: "EXERCÍCIOS COM BARRAS/OMBROS/Barbell-Standing-Military-Press-(without-rack)_Shoulders_converted.gif" },
  "triceps coice": { maleFile: "EXERCÍCIOS COM HALTERES/TRICEPS/Dumbbell-Kickback_Upper-Arms_converted.gif" },
  "hack squat": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Sled-Hack-Squat_Hips_converted.gif" },
  "cadeira adutora": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Lever-Seated-Hip-Adduction_Thighs_converted.gif" },
  "cadeira abdutora": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Lever-Seated-Hip-Abduction_Hips-FIX__converted.gif" },
  "desenvolvimento com halteres": { maleFile: "EXERCÍCIOS COM HALTERES/OMBRO/Dumbbell-Alternate-Shoulder-Press-(male)_Shoulders_converted.gif" },
  "elevacao lateral": { maleFile: "EXERCÍCIOS COM HALTERES/OMBRO/Dumbbell-One-Arm-Lateral-Raise_Shoulder_converted.gif" },
  "rosca alternada com halteres": { maleFile: "EXERCÍCIOS COM HALTERES/BICEPS/Dumbbell-Alternate-Biceps-Curl_Upper-Arms-FIX__converted.gif" },
  "triceps frances": { maleFile: "EXERCÍCIOS COM HALTERES/TRICEPS/Dumbbell-Standing-French-Press_Upper-Arms__converted.gif" },
  "agachamento livre": { maleFile: "EXERCÍCIOS COM BARRAS/PERNA/Barbell-Full-Squat_Thighs-FIX__converted.gif" },
  "flexao de bracos": { maleFile: "EXERCÍCIOS COM HALTERES/PEITO/Deep-Push-Up_Chest_converted.gif" },
  "crossover na polia": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/PEITO/Cable-Standing-Crossover-(male)_Chest__converted.gif" },
  "puxada neutra na maquina": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/COSTAS/Cable-Neutral-Grip-Lat-Pulldown-(male)_Back__converted.gif" },
  "puxada supinada": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/COSTAS/Cable-Underhand-Pulldown_Back_converted.gif" },
  "remada alta na polia": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/TRAPÉZIO/Cable-Upright-Row_shoulder_converted.gif" },
  "desenvolvimento arnold": { maleFile: "EXERCÍCIOS COM HALTERES/PEITO/Dumbbell-Seated-Reverse-Arnold-Press-(male)_Should_converted.gif" },
  "cadeira flexora": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Lever-Seated-Leg-Curl_Thighs-FIX__converted.gif" },
  "gluteo na polia": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/PERNA/Cable-Donkey-Kickback-(male)_Hips__converted.gif" },
  "abdominal na polia": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/ABDOMINAIS/Cable-Kneeling-Crunch_Waist-FIX2__converted.gif" },
  "abdominal supra": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/ABDOMINAIS/Decline-Crunch_Waist_converted.gif" },
  "abdominal na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/ABDOMINAIS/Lever-Seated-Crunch_Waist_converted.gif" },
  "barra fixa": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/COSTAS/Pull-up_Back-FIX2__converted.gif" },
  "mergulho nas paralelas": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/TRICEPS/Chest-Dip_Chest_converted.gif" },
  "abdominal infra": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/ABDOMINAIS/Decline-Bent-Leg-Reverse-Crunch_Waist_converted.gif" },
  "elevacao de pernas": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/ABDOMINAIS/Hanging-Straight-Leg-Raise_Hips-FIX__converted.gif" },
  "alongamento de dorsais": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/COSTAS/Hangback-Bar-Stretch_Stretching__converted.gif" },
  "crucifixo na polia alta": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/PEITO/Cable-Kneeling-High-to-Low-Fly-(male)_Chest__converted.gif" },
  "crucifixo inverso na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/COSTAS/Lever-Seated-Reverse-Fly_Shoulders-FIX__converted.gif" },
  "rotacao externa na polia": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/COSTAS/Cable-Standing-Shoulder-External-Rotation_Back-FIX_converted.gif" },
  "triceps unilateral na polia": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/TRICEPS/Cable-One-Arm-Tricep-Pushdown_Upper-Arms__converted.gif" },
  "passada no smith": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Smith-Rear-Lunge-(version-2)-(male)_Thighs__converted.gif" },
  "coice na maquina": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/PERNA/Lever-Standing-Rear-Kick_Hips_converted.gif" },
  "afundo com halteres": { maleFile: "EXERCÍCIOS COM HALTERES/PERNA/Dumbbell-Lunge_Hips-FIX2__converted.gif" },
  "levantamento terra com barra": { maleFile: "EXERCÍCIOS COM BARRAS/PERNA/Barbell-Deadlift_Hips-FIX_converted.gif" },
  "levantamento terra sumo com barra": { maleFile: "EXERCÍCIOS COM BARRAS/PERNA/Barbell-Sumo-Deadlift_Hips-FIX__converted.gif" },
  "agachamento frontal com barra": { maleFile: "EXERCÍCIOS COM BARRAS/PERNA/Barbell-Front-Squat_Hips-FIX__converted.gif" },
  "agachamento goblet com halter": { maleFile: "EXERCÍCIOS COM HALTERES/PERNA/Dumbbell-Goblet-Squat_Thighs-FIX__converted.gif" },
  "step-up com halteres": { maleFile: "EXERCÍCIOS COM HALTERES/PERNA/Dumbbell-Step-up_Hips__converted.gif" },
  "puxada unilateral na polia": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/COSTAS/Cable-One-Arm-Pulldown_Back__converted.gif" },
  "remada alta com barra": { maleFile: "EXERCÍCIOS COM BARRAS/OMBROS/Barbell-Upright-Row_shoulder_converted.gif" },
  "supino fechado com barra": { maleFile: "EXERCÍCIOS COM BARRAS/PEITO/Barbell-Close-Grip-Bench-Press_Upper-Arms-FIX__converted.gif" },
  "triceps acima da cabeca na polia": { maleFile: "EXERCÍCIOS NO CABO  OU POLIA/TRICEPS/Cable-Overhead-Triceps-Extension-(rope-attachment)_Upper-Arms-FIX__converted.gif" },
  "agachamento com peso corporal": { maleFile: "FUNCIONAL/PESO CORPORAL/PERNA/Bodyweight-Squat-(male)_Thighs-FRONT-POV__converted.gif" },
  "avanco com peso corporal": { maleFile: "FUNCIONAL/PESO CORPORAL/PERNA/Bodyweight-Forward-Lunge-(Smaller-Stance-Upright-Torso)_Thighs__converted.gif" },
  "alongamento de peitoral": { maleFile: "FUNCIONAL/ALONGAMENTO/Dynamic-Chest-Stretch-(male)_Chest_converted.gif" },
  "alongamento de quadriceps": { maleFile: "FUNCIONAL/ALONGAMENTO/Double-Lean-Back-Quadriceps-Stretch_Thighs__converted.gif" },
  "mobilidade de quadril": { maleFile: "FUNCIONAL/MOBILIDADE/QUADRIL/Full-Squat-Mobility_Thighs__converted.gif" },
  "bicicleta ergometrica": { maleFile: "FUNCIONAL/CARDIO/Stationary-Bike-Run-(version-4)_Cardio_converted.gif" },
  "esteira": { maleFile: "FUNCIONAL/CARDIO/Walking-on-Treadmill_Cardio_converted.gif" },
  "abdominal obliquo": { maleFile: "FUNCIONAL/ABDOMINAIS/Alternate-Oblique-Crunch_Waist__converted.gif" },
  "burpee": { maleFile: "FUNCIONAL/PESO CORPORAL/BURPEE/Burpee_Cardio-FIX__converted.gif" },
  "corda naval": { maleFile: "FUNCIONAL/CORDA NAVAL/Battling-Ropes_converted.gif" },
  "escada ergometrica": { maleFile: "FUNCIONAL/CARDIO/Walking-on-Stepmill_Cardio_converted.gif" },
  "mobilidade de ombros": { maleFile: "FUNCIONAL/MOBILIDADE/OMBRO/Arm-Circles_Shoulders_converted.gif" },
  "mobilidade de tornozelo": { maleFile: "FUNCIONAL/MOBILIDADE/TORNOZELO/Ankle-Circles_Calves__converted.gif" },
  "alongamento de posteriores": { maleFile: "FUNCIONAL/MOBILIDADE/QUADRIL/Low-Lunge-to-Hamstring-Stretch-(male)_Stretching__converted.gif" },
  "alongamento de panturrilha": { maleFile: "FUNCIONAL/ALONGAMENTO/Crouching-Heel-Back-Calf-Stretch_Calves__converted.gif" },
  "gluteo quatro apoios": { maleFile: "FUNCIONAL/PESO CORPORAL/PERNA/Bent-Leg-Kickback-(kneeling)-(male)_Hips-FIX__converted.gif" },
  "air bike": { maleFile: "FUNCIONAL/CARDIO/Assault-Bike-Run_Cardio__converted.gif" },
  "prancha abdominal": { maleFile: "KETTLEBELL/ABDOMINAIS/Kettlebell-Plank-Pass-Through_Waist__converted.gif", match: "equivalent" },
  "prancha lateral": { maleFile: "KETTLEBELL/ABDOMINAIS/Kettlebell-Side-Plank-(male)_Waist__converted.gif", match: "equivalent" },
  "flexao declinada": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/TRICEPS/Decline-Diamond-Push-up_Chest__converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1aa0qvtjRk_N8BnxE44AhjZv3YGqgohih&export=download&confirm=t", match: "equivalent" },
  "elevacao frontal com anilha": { maleFile: "EXERCÍCIOS COM BARRAS/OMBROS/Barbell-Front-Raise_Shoulders_converted.gif", femaleUrl: "https://drive.usercontent.google.com/download?id=1bWrqGQJxOzw8AYG3UcTUU_8wO1atsGsi&export=download&confirm=t", match: "equivalent" },
  "rosca 21": { maleFile: "EXERCÍCIOS COM BARRAS/BICEPS/Barbell-Curl_Upper-Arms-FIX2__converted.gif", match: "equivalent" },
  "abdominal remador": { maleFile: "EXERCÍCIOS NA MAQUINA - HACK - BANCO/ABDOMINAIS/Vertical-Sit-Up-(male)_Waist__converted.gif", match: "equivalent" },
};

function exerciseGifKey(name: string) {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();
}

function packagedGifUrl(file: string) {
  if (typeof window !== "undefined" && !["localhost", "127.0.0.1"].includes(window.location.hostname)) return "";
  return `/exercise-gifs/${file.split("/").map((part) => encodeURIComponent(part)).join("/")}`;
}

const verifiedFemaleGifIds = new Set(
  Object.values(verifiedFemaleGifUrls).flatMap((url) => {
    try {
      const id = new URL(url).searchParams.get("id");
      return id ? [id] : [];
    } catch {
      return [];
    }
  }),
);

function proxiedFemaleGifUrl(url: string) {
  try {
    const parsed = new URL(url);
    const id = parsed.searchParams.get("id");
    return parsed.hostname === "drive.usercontent.google.com" && id && verifiedFemaleGifIds.has(id)
      ? `/api/catalog-gif?id=${encodeURIComponent(id)}`
      : url;
  } catch {
    return url;
  }
}

function verifiedExerciseGif(name: string, profile: "masculino" | "feminino" = "masculino") {
  const key = exerciseGifKey(name);
  const gif = verifiedGifDefinition(name);
  if (!gif) return "";
  return profile === "feminino"
    ? proxiedFemaleGifUrl(verifiedFemaleGifUrls[key] || gif.femaleUrl || packagedGifUrl(gif.maleFile))
    : packagedGifUrl(gif.maleFile);
}

function verifiedGifDefinition(name: string): VerifiedExerciseGif | undefined {
  const key = exerciseGifKey(name);
  return verifiedExerciseGifs[key] ?? (() => {
    const expansion = gifLibraryExpansionSeeds.find((seed) => exerciseGifKey(seed.name) === key);
    return expansion ? { maleFile: expansion.file, match: "exact" as const } : undefined;
  })();
}

function exerciseGifSource(exercise: Pick<ExerciseRecord, "name" | "gifUrl" | "gifMaleUrl" | "gifFemaleUrl" | "gifMalePath" | "gifFemalePath" | "gifOptimizedUrl" | "gifOptimizedPath" | "gifMaleOptimizedUrl" | "gifMaleOptimizedPath" | "gifFemaleOptimizedUrl" | "gifFemaleOptimizedPath">, profile: "masculino" | "feminino" = "masculino") {
  const saved = profile === "feminino"
    ? (exercise.gifFemaleOptimizedUrl || exercise.gifOptimizedUrl || exercise.gifFemaleUrl || exercise.gifUrl)
    : (exercise.gifMaleOptimizedUrl || exercise.gifOptimizedUrl || exercise.gifMaleUrl || exercise.gifUrl);
  if (saved) return profile === "feminino" ? proxiedFemaleGifUrl(saved) : saved;
  const path = profile === "masculino" ? exercise.gifMalePath : exercise.gifFemalePath;
  return (path ? packagedGifUrl(path) : "") || verifiedExerciseGif(exercise.name, profile)
    || (profile === "masculino" ? exercise.gifFemaleOptimizedUrl || exercise.gifFemaleUrl && proxiedFemaleGifUrl(exercise.gifFemaleUrl) : exercise.gifMaleOptimizedUrl || exercise.gifMaleUrl) || "";
}

type ExerciseGifFields = Pick<ExerciseRecord, "name" | "gifUrl" | "gifPath" | "gifMaleUrl" | "gifMalePath" | "gifFemaleUrl" | "gifFemalePath" | "gifOptimizedUrl" | "gifOptimizedPath" | "gifMaleOptimizedUrl" | "gifMaleOptimizedPath" | "gifFemaleOptimizedUrl" | "gifFemaleOptimizedPath">;

async function downloadExerciseGif(path: string | undefined) {
  if (!storage || !path) return "";
  try {
    return await getDownloadURL(storageRef(storage, path));
  } catch {
    return "";
  }
}

/**
 * Garante que uma ficha publicada carregue a URL do GIF mesmo quando o
 * exercício antigo guardou somente o caminho do arquivo no Storage.
 */
async function resolveExerciseGifMedia(exercise: ExerciseGifFields): Promise<Partial<ExerciseGifFields>> {
  const fallbackFile = !exercise.gifUrl && !exercise.gifMaleUrl && !exercise.gifMalePath
    ? verifiedGifDefinition(exercise.name)?.maleFile
    : undefined;
  const genericPath = exercise.gifPath || exercise.gifMalePath || (fallbackFile ? gifLibraryStoragePath(fallbackFile) : "");
  const malePath = exercise.gifMalePath || genericPath;
  const femalePath = exercise.gifFemalePath || genericPath;
  const [genericUrl, maleUrl, femaleUrl] = await Promise.all([
    exercise.gifUrl ? Promise.resolve(exercise.gifUrl) : downloadExerciseGif(genericPath),
    exercise.gifMaleUrl ? Promise.resolve(exercise.gifMaleUrl) : downloadExerciseGif(malePath),
    exercise.gifFemaleUrl ? Promise.resolve(exercise.gifFemaleUrl) : downloadExerciseGif(femalePath),
  ]);
  return {
    gifUrl: exercise.gifUrl || genericUrl || undefined,
    gifPath: exercise.gifPath || (genericUrl ? genericPath : undefined),
    gifMaleUrl: exercise.gifMaleUrl || maleUrl || genericUrl || undefined,
    gifMalePath: exercise.gifMalePath || (maleUrl || genericUrl ? malePath : undefined),
    gifFemaleUrl: exercise.gifFemaleUrl || femaleUrl || genericUrl || undefined,
    gifFemalePath: exercise.gifFemalePath || (femaleUrl || genericUrl ? femalePath : undefined),
  };
}

function machineCode(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function equipmentForExercise(name: string) {
  const normalized = name.toLocaleLowerCase("pt-BR");
  if (normalized.includes("smith")) return "Máquina Smith";
  if (normalized.includes("polia")) return "Estação de polias";
  if (normalized.includes("leg press 45")) return "Leg press 45°";
  if (normalized.includes("leg press horizontal")) return "Leg press horizontal";
  if (normalized.includes("leg press vertical")) return "Leg press vertical";
  if (normalized.includes("hack squat")) return "Máquina Hack squat";
  if (normalized.includes("graviton")) return "Máquina Graviton";
  if (normalized.includes("cadeira extensora")) return "Cadeira extensora";
  if (normalized.includes("cadeira flexora")) return "Cadeira flexora";
  if (normalized.includes("cadeira adutora")) return "Cadeira adutora";
  if (normalized.includes("cadeira abdutora")) return "Cadeira abdutora";
  if (normalized.includes("mesa flexora")) return "Mesa flexora";
  if (normalized.includes("máquina") || normalized.includes("articulad")) return name.replace(/^(rosca bíceps|rosca scott|supino reto|supino inclinado|desenvolvimento|tríceps|pullover|remada)\s+(na|no)\s+/i, "Máquina de ");
  if (normalized.includes("halter")) return "Halteres";
  if (normalized.includes("barra")) return "Barra livre e anilhas";
  if (normalized.includes("esteira")) return "Esteira ergométrica";
  if (normalized.includes("bicicleta")) return "Bicicleta ergométrica";
  if (normalized.includes("elíptico")) return "Elíptico";
  if (normalized.includes("remo ergométrico")) return "Remo ergométrico";
  if (normalized.includes("escada ergométrica")) return "Escada ergométrica";
  if (normalized.includes("air bike")) return "Air bike";
  if (normalized.includes("corda naval")) return "Corda naval";
  if (normalized.includes("banco")) return "Banco de exercícios";
  return "Área livre / peso corporal";
}

export default function Home() {
  const access = useAccess();
  const accountRole: Role = access.role === "admin" ? "gestao" : access.role === "teacher" ? "professor" : "aluno";
  const [demoRole, setDemoRole] = useState<Role>(accountRole);
  const role = access.accountType === "developer" ? demoRole : accountRole;
  const [theme, setTheme] = useState<Theme>("bronze");
  const themeRestoredRef = useRef(false);
  const [activeTab, setActiveTab] = useState<StudentTab>("inicio");
  const [, startStudentNavigation] = useTransition();
  const [menuOpen, setMenuOpen] = useState(false);
  const [sessionOpen, setSessionOpen] = useState(false);
  const [activeWorkout, setActiveWorkout] = useState<WorkoutRecord | null>(null);
  const [activeWorkoutId, setActiveWorkoutId] = useState<string | null>(null);
  const [resumeWorkoutId, setResumeWorkoutId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canSwitchRole = access.accountType === "developer";

  useEffect(() => {
    const guardId = `orquestra-fit-navigation-${Date.now()}`;
    const guardedState = { ...(window.history.state ?? {}), orquestraFitGuard: guardId };
    window.history.pushState(guardedState, document.title, window.location.href);
    const handleBrowserBack = () => {
      window.history.pushState(guardedState, document.title, window.location.href);
      setFeedback("Use a navegação do aplicativo para sair desta tela com segurança.");
      window.setTimeout(() => setFeedback(null), 2600);
    };
    window.addEventListener("popstate", handleBrowserBack);
    return () => {
      window.removeEventListener("popstate", handleBrowserBack);
      if (window.history.state?.orquestraFitGuard === guardId) window.history.back();
    };
  }, []);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem("orquestra_fit_theme");
    const restoredTheme: Theme = savedTheme === "prata" || savedTheme === "ferro" ? "prata" : savedTheme === "orquestra" ? "orquestra" : "bronze";
    const restoreTheme = window.setTimeout(() => { themeRestoredRef.current = true; setTheme(restoredTheme); }, 0);
    return () => window.clearTimeout(restoreTheme);
  }, []);

  useEffect(() => {
    // Só grava depois de ler o tema salvo, para não sobrescrevê-lo com o padrão.
    if (themeRestoredRef.current) window.localStorage.setItem("orquestra_fit_theme", theme);
  }, [theme]);

  useEffect(() => {
    if (role !== "aluno" || sessionOpen) return;
    announceScreen({ role, screen: activeTab });
  }, [role, activeTab, sessionOpen]);

  useEffect(() => {
    const progress = readWorkoutProgress(access.academyId, access.userId);
    setActiveWorkoutId(progress?.workoutId ?? null);
    setResumeWorkoutId(progress?.open ? progress.workoutId : null);
  }, [access.academyId, access.userId]);

  function announce(message: string) {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    const failure = isSystemFailureMessage(message);
    const visibleMessage = failure && !/Código(?: do erro)?:/i.test(message) ? withErrorReference(message, message) : message;
    if (failure) void recordErrorVault({ academyId: access.academyId, userId: access.userId, role, screen: role === "aluno" ? activeTab : "workspace", message: visibleMessage });
    setFeedback(visibleMessage);
    feedbackTimer.current = failure ? null : setTimeout(() => setFeedback(null), 2600);
  }

  function startStudentWorkout(workout?: WorkoutRecord) {
    if (workout?.isLocked) return;
    setActiveWorkout(workout ?? null);
    setActiveWorkoutId(workout?.id ?? null);
    setResumeWorkoutId(null);
    setSessionOpen(true);
  }

  function finishStudentWorkout() {
    writeWorkoutProgress(access.academyId, access.userId, null);
    setActiveWorkoutId(null);
    setActiveWorkout(null);
    setSessionOpen(false);
  }

  function leaveStudentWorkout() {
    const progress = readWorkoutProgress(access.academyId, access.userId);
    if (progress) writeWorkoutProgress(access.academyId, access.userId, { ...progress, open: false });
    setSessionOpen(false);
    navigateStudentTab("treinos");
  }

  function navigateStudentTab(tab: StudentTab) {
    setResumeWorkoutId(null);
    startStudentNavigation(() => setActiveTab(tab));
  }

  useEffect(() => {
    if (sessionOpen) return;
    document.querySelector<HTMLElement>(".student-scroll")?.scrollTo({ top: 0, behavior: "auto" });
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [activeTab, sessionOpen]);

  return (
    <FeedbackContext.Provider value={announce}>
      <main
        className={role === "aluno" ? "v3-page" : "v3-page desktop-mode"}
        data-theme={theme === "prata" ? "ferro" : theme === "orquestra" ? "orquestra" : "forja"}
      >
        {canSwitchRole && !sessionOpen && (
          <RoleSwitcher role={demoRole} onChange={(nextRole) => { setDemoRole(nextRole); setSessionOpen(false); setMenuOpen(false); }} />
        )}
        {role === "aluno" && (
        <section className={sessionOpen ? "student-app session-active" : "student-app"}>
          <StudentFinancialGate>
          <BirthdayGreeting />
          {sessionOpen ? (
            <WorkoutSession
              workout={activeWorkout ?? undefined}
              onBack={leaveStudentWorkout}
              onCompleted={finishStudentWorkout}
            />
          ) : (
            <>
              <StudentHeader />
              <div className="student-scroll">
                {activeTab === "inicio" && <StudentHome resumeWorkoutId={resumeWorkoutId} onStart={startStudentWorkout} onEvolution={() => navigateStudentTab("evolucao")} onViewWorkouts={() => navigateStudentTab("treinos")} />}
                {activeTab === "treinos" && <WorkoutLibrary activeWorkoutId={activeWorkout?.id ?? activeWorkoutId} onStart={startStudentWorkout} />}
                {activeTab === "evolucao" && <Evolution />}
                {activeTab === "agenda" && <Agenda />}
                {activeTab === "perfil" && <Profile onNavigate={navigateStudentTab} theme={theme} onThemeChange={setTheme} />}
              </div>
              <StudentNav activeTab={activeTab} onChange={navigateStudentTab} />
              <AcademyFooter />
            </>
          )}
          {menuOpen && <StudentDrawer onClose={() => setMenuOpen(false)} onChange={navigateStudentTab} />}
          </StudentFinancialGate>
        </section>
      )}
        {role === "professor" && <ProfessorWorkspace theme={theme} onThemeChange={setTheme} />}
        {role === "gestao" && <AdminWorkspace theme={theme} onThemeChange={setTheme} />}
        {feedback && <div className="action-feedback" role={isSystemFailureMessage(feedback) ? "alert" : "status"}>{feedback}{isSystemFailureMessage(feedback) && <button type="button" aria-label="Fechar mensagem de erro" onClick={() => setFeedback(null)}>Fechar</button>}</div>}
      </main>
    </FeedbackContext.Provider>
  );
}

function ThemeSwitcher({ theme, onChange }: { theme: Theme; onChange: (theme: Theme) => void }) {
  const themes: { id: Theme; label: string }[] = [
    { id: "bronze", label: "Escuro" },
    { id: "prata", label: "Claro" },
    { id: "orquestra", label: "Orquestra" },
  ];
  return (
    <div className="theme-switcher" aria-label="Escolher tema">
      <Palette aria-hidden="true" />
      {themes.map((item) => (
        <button
          key={item.id}
          className={theme === item.id ? `theme-choice ${item.id} active` : `theme-choice ${item.id}`}
          aria-label={item.label}
          title={item.label}
          onClick={() => onChange(item.id)}
        >
          <i aria-hidden="true" />
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}

function RoleSwitcher({ role, onChange }: { role: Role; onChange: (role: Role) => void }) {
  return (
    <div className="role-switcher" aria-label="Alternar área">
      {(["aluno", "professor", "gestao"] as Role[]).map((item) => (
        <button key={item} className={role === item ? "active" : ""} onClick={() => onChange(item)}>
          {item === "gestao" ? "Gestão" : item[0].toUpperCase() + item.slice(1)}
        </button>
      ))}
    </div>
  );
}

function StudentHeader() {
  return (
    <header className="student-header">
      <AcademyBrand />
      <div className="header-actions">
        <NotificationBell scope="student" className="icon-button" />
      </div>
    </header>
  );
}

function AcademyBrand() {
  return (
    <div className="academy-brand">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/dama-de-ferro.jpeg" alt="Dama de Ferro Academia" />
      <div><span>Dama de Ferro</span><small>Academia</small></div>
    </div>
  );
}

function normalizePublishedWorkout(id: string, data: Omit<WorkoutRecord, "id">): WorkoutRecord {
  return { id, ...data, workoutCode: normalizeWorkoutCode(data.workoutCode, data.name), exerciseIds: data.exerciseIds ?? [], exerciseDetails: data.exerciseDetails ?? [], status: "published" };
}

function normalizeTemplateForStudent(template: WorkoutTemplateRecord, studentId: string, studentName: string): WorkoutRecord {
  return { id: `general-template-${template.id}`, name: template.name, studentId, studentName, workoutCode: normalizeWorkoutCode(template.workoutCode, template.name), recommendedDay: "Flexível", level: template.level, audience: template.audience, focusLabel: template.focusLabel, sourceTemplateId: template.id, exerciseIds: template.exerciseIds ?? [], exerciseDetails: template.exerciseDetails ?? [], createdAt: template.createdAt ?? template.updatedAt, status: "published" };
}

function deduplicateStudentWorkouts(workouts: WorkoutRecord[]) {
  const seen = new Set<string>();
  return workouts.filter((workout) => {
    const key = workout.sourceTemplateId || workout.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function useStudentPublishedWorkouts(enabled = true) {
  const access = useAccess();
  const [workouts, setWorkouts] = useState<WorkoutRecord[]>([]);
  const [loading, setLoading] = useState(Boolean(db));
  const [previewStudent, setPreviewStudent] = useState<{ id: string; userId?: string | null; name: string } | null>(null);

  useEffect(() => {
    if (!db || access.role === "student") {
      setPreviewStudent(null);
      return;
    }
    return onSnapshot(query(collection(db, "academies", access.academyId, "students"), where("active", "==", true)), (snapshot) => {
      const first = snapshot.docs[0];
      if (!first) { setPreviewStudent(null); return; }
      const data = first.data() as { name?: string; userId?: string | null; authUid?: string | null; uid?: string | null };
      setPreviewStudent({ id: first.id, userId: data.userId ?? data.authUid ?? data.uid ?? first.id, name: data.name ?? "Aluno" });
    }, () => setPreviewStudent(null));
  }, [access.academyId, access.role]);

  useEffect(() => {
    if (!enabled) { setLoading(false); return; }
    if (!db) {
      const syncLocalWorkouts = () => {
        const studentId = localStudentId(access.academyId, access.userId);
        const studentName = accountName(access.user.displayName, access.user.email);
        const assigned = readLocalCollection<WorkoutRecord>(access.academyId, "workouts").filter((item) => (item.studentId === studentId || item.studentRecordId === studentId || item.studentUserId === access.userId) && item.status === "published");
        const availableTemplates = readLocalCollection<WorkoutTemplateRecord>(access.academyId, "workoutTemplates").filter((item) => (item.audience === "Personalizado" && item.targetStudentId === studentId)).map((item) => normalizeTemplateForStudent(item, studentId, studentName));
        const uniqueAssigned = deduplicateStudentWorkouts(assigned);
        const unlockedTemplateIds = new Set(uniqueAssigned.map((item) => item.sourceTemplateId).filter((item): item is string => Boolean(item)));
        const visibleTemplates = availableTemplates.filter((item) => !unlockedTemplateIds.has(item.sourceTemplateId ?? ""));
        setWorkouts(deduplicateStudentWorkouts([...uniqueAssigned, ...visibleTemplates]).map((item) => item.audience === "Geral" ? { ...item, isLocked: !item.sourceTemplateId || !unlockedTemplateIds.has(item.sourceTemplateId) } : item));
        setLoading(false);
      };
      syncLocalWorkouts();
      window.addEventListener("orquestra-fit:collection-updated", syncLocalWorkouts);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocalWorkouts);
    }
    const previewingStudent = access.role !== "student" && Boolean(previewStudent);
    const targetStudentId = previewStudent?.userId ?? previewStudent?.id ?? access.userId;
    const targetStudentName = previewStudent?.name ?? accountName(access.user.displayName, access.user.email);
    setLoading(true);
    const workoutsQuery = previewingStudent
      ? query(collection(db, "academies", access.academyId, "workouts"), where("status", "==", "published"))
      : query(collection(db, "academies", access.academyId, "workouts"), where("studentId", "==", access.userId), where("status", "==", "published"));
    const workoutsByUserQuery = previewingStudent ? null : query(collection(db, "academies", access.academyId, "workouts"), where("studentUserId", "==", access.userId));

    const personalizedTemplatesQuery = query(collection(db, "academies", access.academyId, "workoutTemplates"), where("targetStudentId", "==", targetStudentId));
    let assignedWorkouts: WorkoutRecord[] = [];
    let assignedWorkoutsByUser: WorkoutRecord[] = [];

    let personalizedWorkouts: WorkoutRecord[] = [];
    const publishWorkouts = () => {
      const uniqueAssigned = deduplicateStudentWorkouts([...assignedWorkouts, ...assignedWorkoutsByUser]);
      const unlockedTemplateIds = new Set(uniqueAssigned.map((item) => item.sourceTemplateId).filter((item): item is string => Boolean(item)));
      const visibleTemplateWorkouts = personalizedWorkouts.filter((item) => !unlockedTemplateIds.has(item.sourceTemplateId ?? ""));
      setWorkouts(deduplicateStudentWorkouts([...uniqueAssigned, ...visibleTemplateWorkouts]).map((item) => item.audience === "Geral" ? { ...item, isLocked: !item.sourceTemplateId || !unlockedTemplateIds.has(item.sourceTemplateId) } : item));
    };
    const unsubscribeWorkouts = onSnapshot(workoutsQuery, (snapshot) => {
      assignedWorkouts = snapshot.docs.filter((workout) => !previewingStudent || [targetStudentId, previewStudent?.id].includes(workout.data().studentId) || [targetStudentId, previewStudent?.id].includes(workout.data().studentUserId) || [targetStudentId, previewStudent?.id].includes(workout.data().studentRecordId)).map((workout) => normalizePublishedWorkout(workout.id, workout.data() as Omit<WorkoutRecord, "id">));
      publishWorkouts();
      setLoading(false);
    }, (error) => {
      console.error("Não foi possível carregar os treinos.", error);
      setLoading(false);
    });
    const unsubscribeWorkoutsByUser = workoutsByUserQuery ? onSnapshot(workoutsByUserQuery, (snapshot) => {
      assignedWorkoutsByUser = snapshot.docs.filter((workout) => workout.data().status === "published").map((workout) => normalizePublishedWorkout(workout.id, workout.data() as Omit<WorkoutRecord, "id">));
      publishWorkouts();
      setLoading(false);
    }, (error) => {
      // A consulta é um índice de compatibilidade para fichas antigas. A consulta principal continua funcionando mesmo sem esse campo.
      console.warn("Não foi possível consultar o vínculo alternativo do treino.", error);
    }) : () => undefined;

    const unsubscribePersonalizedTemplates = onSnapshot(personalizedTemplatesQuery, (snapshot) => {
      personalizedWorkouts = snapshot.docs.filter((template) => (template.data().audience as string | undefined) === "Personalizado").map((template) => normalizeTemplateForStudent({ id: template.id, ...(template.data() as Omit<WorkoutTemplateRecord, "id">), exerciseIds: (template.data().exerciseIds as string[] | undefined) ?? [], exerciseDetails: (template.data().exerciseDetails as WorkoutExerciseDetail[] | undefined) ?? [] }, targetStudentId, targetStudentName));
      publishWorkouts();
      setLoading(false);
    }, (error) => {
      console.error("Não foi possível carregar o programa personalizado.", error);
      setLoading(false);
    });
    return () => { unsubscribeWorkouts(); unsubscribeWorkoutsByUser(); unsubscribePersonalizedTemplates(); };
  }, [access.academyId, access.role, access.userId, enabled, previewStudent]);

  return { workouts, loading };
}

function useStudentWorkoutExecutions() {
  const access = useAccess();
  const [executions, setExecutions] = useState<WorkoutExecution[]>([]);
  useEffect(() => {
    if (!db) {
      const syncLocal = () => {
        const studentId = localStudentId(access.academyId, access.userId);
        setExecutions(readLocalCollection<WorkoutExecution>(access.academyId, "workoutExecutions").filter((item) => item.studentId === studentId).sort((a, b) => workoutExecutionTime(b.completedAt) - workoutExecutionTime(a.completedAt)));
      };
      syncLocal();
      window.addEventListener("orquestra-fit:collection-updated", syncLocal);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocal);
    }
    return onSnapshot(query(collection(db, "academies", access.academyId, "workoutExecutions"), where("studentId", "==", access.userId)), (snapshot) => setExecutions(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<WorkoutExecution, "id">) })).sort((a, b) => workoutExecutionTime(b.completedAt) - workoutExecutionTime(a.completedAt))));
  }, [access.academyId, access.userId]);
  return executions;
}

function useStudentApprovedRank() {
  const access = useAccess();
  const [rank, setRank] = useState<StudentRank>("Bronze");
  useEffect(() => {
    if (!db) {
      const syncLocalRank = () => {
        const student = readLocalCollection<RegisteredStudent>(access.academyId, "students").find((item) => item.id === access.userId || item.userId === access.userId);
        setRank(normalizeStudentRank(student?.approvedRank));
      };
      syncLocalRank();
      window.addEventListener("orquestra-fit:collection-updated", syncLocalRank);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocalRank);
    }
    return onSnapshot(doc(db, "academies", access.academyId, "students", access.userId), (snapshot) => {
      setRank(normalizeStudentRank(snapshot.data()?.approvedRank));
    }, (error) => console.error("Não foi possível carregar o rank aprovado.", error));
  }, [access.academyId, access.userId]);
  return rank;
}

function completedSessionsForWorkout(executions: WorkoutExecution[], workout: WorkoutRecord) {
  const revision = workout.exerciseRevision ?? 1;
  return executions.filter((execution) => execution.workoutId === workout.id &&
    (execution.workoutRevision ?? 1) === revision &&
    Number(execution.totalSets) > 0 && Number(execution.completedSets) >= Number(execution.totalSets)).length;
}

function normalizeStudentRank(value: unknown): StudentRank {
  return studentRankOrder.includes(value as StudentRank) ? value as StudentRank : "Bronze";
}

function useAcademyAnnouncements() {
  const access = useAccess();
  const [announcements, setAnnouncements] = useState<AcademyAnnouncement[]>([]);
  useEffect(() => {
    if (!db) {
      const syncLocal = () => setAnnouncements(readLocalCollection<AcademyAnnouncement>(access.academyId, "announcements")
        .filter((item) => contentIsActive(item.expiresAt, Date.now(), item.createdAt))
        .sort((a, b) => (firestoreDate(b.createdAt)?.getTime() ?? 0) - (firestoreDate(a.createdAt)?.getTime() ?? 0)));
      syncLocal();
      window.addEventListener("orquestra-fit:collection-updated", syncLocal);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocal);
    }
    return onSnapshot(collection(db, "academies", access.academyId, "announcements"), (snapshot) => {
      setAnnouncements(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<AcademyAnnouncement, "id">) }))
        .filter((item) => contentIsActive(item.expiresAt, Date.now(), item.createdAt))
        .sort((a, b) => (firestoreDate(b.createdAt)?.getTime() ?? 0) - (firestoreDate(a.createdAt)?.getTime() ?? 0)));
    }, (error) => console.error("Não foi possível carregar os comunicados.", error));
  }, [access.academyId]);
  useEffect(() => {
    const timer = window.setInterval(() => setAnnouncements((current) => current.filter((item) => contentIsActive(item.expiresAt, Date.now(), item.createdAt))), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return announcements;
}

function useStudentNotificationItems(includeStudentData = true) {
  const access = useAccess();
  const announcements = useAcademyAnnouncements();
  const { workouts } = useStudentPublishedWorkouts(includeStudentData);
  const [messages, setMessages] = useState<InternalMessage[]>([]);
  const [charges, setCharges] = useState<MonthlyCharge[]>([]);
  useEffect(() => {
    if (!db) {
      const syncLocal = () => {
        const studentId = localStudentId(access.academyId, access.userId);
        setMessages(includeStudentData ? readLocalCollection<InternalMessage>(access.academyId, "messages").filter((item) => item.studentId === studentId) : []);
        const allCharges = readLocalCollection<MonthlyCharge>(access.academyId, "monthlyCharges");
        setCharges(includeStudentData ? allCharges.filter((item) => activeCharge(item) && item.studentId === studentId) : access.role === "admin" ? allCharges.filter(activeCharge) : []);
      };
      syncLocal();
      window.addEventListener("orquestra-fit:collection-updated", syncLocal);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocal);
    }
    const unsubscribeMessages = includeStudentData ? onSnapshot(query(collection(db, "academies", access.academyId, "messages"), where("studentId", "==", access.userId)), (snapshot) => setMessages(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<InternalMessage, "id">) })))) : () => undefined;
    const chargesQuery = includeStudentData ? query(collection(db, "academies", access.academyId, "monthlyCharges"), where("studentId", "==", access.userId)) : collection(db, "academies", access.academyId, "monthlyCharges");
    const unsubscribeCharges = (!includeStudentData && access.role !== "admin") ? () => undefined : onSnapshot(chargesQuery, (snapshot) => setCharges(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<MonthlyCharge, "id">), amount: Number(item.data().amount ?? 0), status: (item.data().status === "paid" ? "paid" : "pending") as MonthlyCharge["status"] })).filter(activeCharge)));
    return () => { unsubscribeMessages(); unsubscribeCharges(); };
  }, [access.academyId, access.role, access.userId, includeStudentData]);
  const items: NotificationItem[] = [
    ...charges.filter((charge) => chargeViewStatus(charge) === "overdue").map((charge) => ({ id: `charge-${charge.id}`, type: "overdue" as const, title: includeStudentData ? "Mensalidade vencida" : `Vencimento em atraso · ${charge.studentName}`, detail: `${charge.planName} venceu em ${formatDate(charge.dueDate)}.` })),
    ...charges.filter((charge) => chargeViewStatus(charge) === "dueSoon").map((charge) => ({ id: `charge-${charge.id}`, type: "dueSoon" as const, title: includeStudentData ? "Vencimento próximo" : `Mensalidade próxima · ${charge.studentName}`, detail: `${charge.planName} vence em ${Math.max(daysUntil(charge.dueDate), 0)} dia(s).` })),
    ...announcements.map((item) => ({ id: `announcement-${item.id}`, type: "announcement" as const, title: item.title, detail: item.body, createdAt: item.createdAt })),
    ...messages.filter((item) => contentIsActive(item.expiresAt, Date.now(), item.createdAt)).map((item) => ({ id: `message-${item.id}`, type: "message" as const, title: `Mensagem de ${item.senderName}`, detail: item.body, createdAt: item.createdAt })),
    ...workouts.map((item) => ({ id: `workout-${item.id}`, type: "workout" as const, title: "Novo treino disponível", detail: `${item.name} foi publicado para você.`, createdAt: item.createdAt ?? item.publishedAt ?? item.updatedAt })),
  ];
  return items.sort((first, second) => (firestoreDate(second.createdAt)?.getTime() ?? 0) - (firestoreDate(first.createdAt)?.getTime() ?? 0));
}

function formatNotificationDate(value: unknown) {
  const date = firestoreDate(value);
  return date ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(date) : "";
}

function NotificationBell({ scope, className }: { scope: "student" | "workspace"; className?: string }) {
  const items = useStudentNotificationItems(scope === "student");
  const access = useAccess();
  const [open, setOpen] = useState(false);
  const seenKey = `orquestra-fit:notifications-seen:${access.userId}`;
  const [seen, setSeen] = useState<string[]>([]);
  useEffect(() => {
    let localSeen: string[] = [];
    try { localSeen = JSON.parse(window.localStorage.getItem(seenKey) ?? "[]") as string[]; } catch { localSeen = []; }
    setSeen(localSeen);
    if (!db) return;
    return onSnapshot(query(collection(db, "academies", access.academyId, "notificationReads"), where("userId", "==", access.userId)), (snapshot) => {
      const remoteSeen = snapshot.docs.map((item) => (item.data() as { notificationId?: string }).notificationId).filter((item): item is string => Boolean(item));
      setSeen((current) => [...new Set([...current, ...remoteSeen])]);
    }, (error) => console.error("Não foi possível carregar o estado das notificações.", error));
  }, [access.academyId, access.userId, seenKey]);
  const newVersion = useNewVersion();
  const unread = items.filter((item) => !seen.includes(item.id)).length + (newVersion ? 1 : 0);
  const toggle = () => {
    setOpen((current) => !current);
    if (!open) {
      const ids = items.map((item) => item.id);
      setSeen((current) => [...new Set([...current, ...ids])]);
      window.localStorage.setItem(seenKey, JSON.stringify([...new Set([...seen, ...ids])]));
      if (db) {
        void Promise.all(items.filter((item) => !seen.includes(item.id)).map((item) => setDoc(doc(db!, "academies", access.academyId, "notificationReads", notificationReadId(access.userId, item.id)), { userId: access.userId, notificationId: item.id, readAt: serverTimestamp() }, { merge: true }))).catch((error) => console.error("Não foi possível salvar notificações lidas.", error));
      } else {
        const current = readLocalCollection<{ id: string; userId: string; notificationId: string; readAt: string }>(access.academyId, "notificationReads");
        const next = [...current];
        ids.forEach((notificationId) => { if (!next.some((item) => item.userId === access.userId && item.notificationId === notificationId)) next.push({ id: notificationReadId(access.userId, notificationId), userId: access.userId, notificationId, readAt: new Date().toISOString() }); });
        writeLocalCollection(access.academyId, "notificationReads", next);
      }
    }
  };
  return <div className={`notification-anchor ${scope}`}>
    <button aria-label={unread ? `Notificações, ${unread} nova(s)` : "Notificações"} className={className} onClick={toggle}><Bell size={20} />{unread > 0 && <b className="notification-count">{Math.min(unread, 9)}</b>}</button>
    {open && <aside className="notification-panel" aria-label="Central de notificações"><header><div><span>CENTRAL</span><strong>Notificações</strong></div><button aria-label="Fechar notificações" onClick={() => setOpen(false)}><X /></button></header><div>{newVersion && <article className="version"><i /> <div><strong>Nova versão disponível</strong><p>Termine e salve o que estiver fazendo antes de atualizar.</p><button type="button" className="new-version-update" onClick={() => window.location.reload()}><RefreshCw size={16} aria-hidden="true" /> Atualizar</button></div></article>}{items.length ? items.slice(0, 12).map((item) => <article className={item.type} key={item.id}><i /> <div><strong>{item.title}</strong><p>{item.detail}</p>{formatNotificationDate(item.createdAt) && <time>{formatNotificationDate(item.createdAt)}</time>}</div></article>) : !newVersion && <div className="notification-empty"><Bell /><span>Nenhuma novidade no momento.</span></div>}</div></aside>}
  </div>;
}

function escapePrintText(value: string | number | undefined) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character] ?? character);
}

/** Rótulos curtos para as colunas caberem na impressora térmica de 80 mm. */
function shortPrintLabel(label: string) {
  return ({ "Séries": "Sér.", "Blocos": "Blocos", "Repetições": "Rep.", "Tempo": "Tempo", "Carga": "Carga", "Intensidade": "Int.", "Velocidade": "Veloc.", "Descanso": "Desc.", "Recuperação": "Recup." } as Record<string, string>)[label] ?? label;
}

function printWorkoutSheet(workout: WorkoutRecord, audienceLabel = "ALUNO", onPrintRequested?: (workout: WorkoutRecord) => void) {
  const printWindow = window.open("", "_blank", "width=900,height=720");
  if (!printWindow) return;
  onPrintRequested?.(workout);
  const exercises = workout.exerciseDetails ?? [];
  const exerciseRows = exercises.length > 0
    ? exercises.map((exercise, index) => { const metrics = exerciseMetricLabels(exercise); const reps = exercise.reps ? `${exercise.reps} ${metrics.repsUnit}` : "—"; const load = exercise.load ? `${exercise.load}${metrics.loadUnit ? ` ${metrics.loadUnit}` : ""}` : "—"; const combo = comboAt(exercises, index); const technique = [combo ? `${combo.name} ${combo.position}/${combo.size}` : "", trainingMethod(exercise.method)?.label ?? ""].filter(Boolean).join(" · "); return `<tr><td><b>${index + 1}. ${escapePrintText(exercise.name)}</b>${technique ? `<small><b>${escapePrintText(technique)}</b></small>` : ""}${exercise.muscleGroup ? `<small>${escapePrintText(exercise.muscleGroup)}</small>` : ""}</td><td>${escapePrintText(exercise.sets)}</td><td>${escapePrintText(reps)}</td><td>${escapePrintText(load)}</td><td>${combo && !combo.isLast ? "direto" : `${escapePrintText(exercise.rest)}s`}</td></tr>`; }).join("")
    : `<tr><td colspan="5">Exercícios vinculados: ${workout.exerciseIds.length}</td></tr>`;
  const printedAt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date());
  const printableWorkoutName = displayWorkoutName(workout.name);
  const primaryMetrics = exerciseMetricLabels(exercises[0] ?? { name: "", exerciseType: "Força", equipmentName: "", muscleGroup: "" });
  printWindow.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escapePrintText(printableWorkoutName)} - ${escapePrintText(workout.studentName)}</title><style>@page{margin:5mm}*{box-sizing:border-box}body{margin:0 auto;max-width:190mm;color:#111;background:#fff;font-family:Arial,sans-serif;font-size:10pt}header{text-align:center;border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:10px}header img{width:42mm;max-width:100%;height:auto;display:block;margin:0 auto 4px;image-rendering:pixelated}header strong{display:block;font-family:Georgia,serif;font-size:16pt}header span{display:block;font-size:8pt;letter-spacing:.18em;margin-top:2px}h1{font-family:Georgia,serif;font-size:15pt;margin:0 0 3px}.student{margin:0 0 12px;font-size:9pt}.student b{display:block;font-size:11pt}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border-bottom:1px solid #bbb;padding:6px 3px;text-align:center;vertical-align:top}th{font-size:7pt;text-transform:uppercase;letter-spacing:0;white-space:normal;overflow-wrap:anywhere;line-height:1.15}th:first-child,td:first-child{text-align:left;width:48%}td b,td small{display:block}td small{font-size:7.5pt;line-height:1.3;margin-top:2px;color:#000}footer{margin-top:12px;padding-top:8px;border-top:1px dashed #777;text-align:center;font-size:7.5pt}.no-print{display:block;width:100%;margin:16px 0;padding:10px;border:0;background:#111;color:#fff;font-weight:bold}@media print{.no-print{display:none}}@media(max-width:90mm){body{font-size:8pt}header strong{font-size:13pt}h1{font-size:12pt}th,td{padding:4px 2px}th:first-child,td:first-child{width:44%}}</style></head><body><header><img src="/print/dama-de-ferro-termica.png" alt="Dama de Ferro Academia"><strong>DAMA DE FERRO</strong><span>ACADEMIA · ORQUESTRA FIT</span></header><main><h1>${escapePrintText(printableWorkoutName)}</h1><p class="student"><span>${escapePrintText(audienceLabel)}</span><b>${escapePrintText(workout.studentName)}</b></p><table><thead><tr><th>Exercício</th><th>${escapePrintText(shortPrintLabel(primaryMetrics.sets))}</th><th>${escapePrintText(shortPrintLabel(primaryMetrics.reps))}</th><th>${escapePrintText(shortPrintLabel(primaryMetrics.load))}</th><th>${escapePrintText(shortPrintLabel(primaryMetrics.rest))}</th></tr></thead><tbody>${exerciseRows}</tbody></table></main><footer>Impresso em ${escapePrintText(printedAt)} · Tempos, velocidades e cargas podem ser ajustados pelo professor.</footer><button class="no-print" onclick="window.print()">Imprimir treino</button></body></html>`);
  printWindow.document.close();
  printWindow.focus();
  // Espera a logo carregar para ela não sair em branco na impressora.
  const logo = printWindow.document.querySelector("img");
  const print = () => window.setTimeout(() => printWindow.print(), 150);
  if (!logo || logo.complete) print(); else { logo.addEventListener("load", print, { once: true }); logo.addEventListener("error", print, { once: true }); }
}

function usePrintedWorkoutAttendance(onFeedback?: (message: string) => void) {
  const access = useAccess();
  return useCallback((workout: WorkoutRecord) => {
    if (access.role === "student") return;
    const studentId = workout.studentRecordId ?? workout.studentId ?? workout.studentUserId;
    if (!studentId) { onFeedback?.("A ficha foi aberta, mas não está vinculada a um aluno."); return; }
    const date = todayIso();
    const record: AttendanceRecord = {
      id: `signal-printed-${studentId}-${date}`,
      studentId,
      studentName: workout.studentName || "Aluno",
      classId: null,
      className: "Ficha impressa pela academia",
      date,
      time: new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date()),
      status: "present",
      source: "printed",
      sourceRef: `${workout.id}-${date}`,
      sourceLabel: "Ficha impressa pela academia",
    };
    if (!db) {
      const current = readLocalCollection<AttendanceRecord>(access.academyId, "attendance").filter((item) => item.id !== record.id);
      writeLocalCollection(access.academyId, "attendance", [record, ...current]);
      onFeedback?.("A impressão foi registrada como presença.");
      return;
    }
    if (!functions) { onFeedback?.("A ficha foi aberta, mas o registro de presença está indisponível."); return; }
    void httpsCallable(functions, "recordPrintedWorkoutAttendance")({ academyId: access.academyId, studentId, workoutId: workout.id, date })
      .then(() => onFeedback?.("A impressão foi registrada como presença."))
      .catch((error) => onFeedback?.(`A ficha foi aberta, mas a presença não foi registrada${error instanceof Error && error.message ? `: ${error.message}` : "."}`));
  }, [access, onFeedback]);
}

/** Nome do aluno como a academia cadastrou (o nome da conta de login pode ser técnico, como "CPF 1234"). */
function useMemberDisplayName() {
  const access = useAccess();
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    if (!db || !access.academyId || !access.userId) return;
    return onSnapshot(doc(db, "academies", access.academyId, "members", access.userId), (snapshot) => {
      const value = snapshot.data()?.displayName;
      setName(typeof value === "string" && value.trim() ? value.trim() : null);
    }, () => undefined);
  }, [access.academyId, access.userId]);
  return name;
}

function StudentHome({ resumeWorkoutId, onStart, onEvolution, onViewWorkouts }: { resumeWorkoutId: string | null; onStart: (workout?: WorkoutRecord) => void; onEvolution: () => void; onViewWorkouts: () => void }) {
  const access = useAccess();
  const memberName = useMemberDisplayName();
  const { workouts, loading } = useStudentPublishedWorkouts();
  const executions = useStudentWorkoutExecutions();
  const inProgressId = typeof window === "undefined" ? null : readWorkoutProgress(access.academyId, access.userId)?.workoutId ?? null;
  // O celular encerrou o app no meio do treino (ligação, mensagem): volta direto para ele.
  const resumeWorkout = resumeWorkoutId ? workouts.find((item) => item.id === resumeWorkoutId && !item.isLocked) : undefined;
  useEffect(() => {
    if (resumeWorkout) onStart(resumeWorkout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeWorkout?.id]);
  const orderedStudentWorkouts = [...workouts].sort(compareWorkoutsByCode);
  const completedWorkoutIds = new Set(executions.map((execution) => execution.workoutId));
  const workout = orderedStudentWorkouts.find((item) => item.id === inProgressId && !item.isLocked) ?? orderedStudentWorkouts.find((item) => !item.isLocked && !completedWorkoutIds.has(item.id)) ?? orderedStudentWorkouts.find((item) => !item.isLocked);
  const exerciseCount = workout?.exerciseDetails?.length || workout?.exerciseIds.length || 0;
  const totalSets = workout?.exerciseDetails?.reduce((total, exercise) => total + (Number(exercise.sets) || 0), 0) ?? 0;
  const estimatedMinutes = totalSets ? Math.max(20, Math.round(totalSets * 2.1 / 5) * 5) : 0;
  const weekStart = useMemo(() => {
    const date = new Date();
    const mondayOffset = (date.getDay() + 6) % 7;
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - mondayOffset);
    return date.getTime();
  }, []);
  const weekExecutions = executions.filter((execution) => workoutExecutionTime(execution.completedAt) >= weekStart);
  const streakDays = currentWorkoutStreak(executions);
  const weeklyGoal = Math.max(1, Math.min(5, orderedStudentWorkouts.filter((item) => !item.isLocked).length || 4));
  const weeklyPercentage = Math.min(100, Math.round(weekExecutions.length / weeklyGoal * 100));
  const completedToday = weekExecutions.filter((execution) => new Date(workoutExecutionTime(execution.completedAt)).toDateString() === new Date().toDateString()).length;
  return (
    <div className="student-view home-view">
      <section className="welcome-row">
        <div><p>{brazilLongDate()}</p><h1>{brazilGreeting()}, {firstName(memberName || access.user.displayName, access.user.email)}.</h1><span>Seu ritmo começa aqui.</span></div>
        <div className="streak" aria-label="Sequência de treinos"><Flame size={20} /><strong>{executions.length ? streakDays : "—"}</strong><small>{executions.length ? `${streakDays === 1 ? "dia" : "dias"} de sequência` : "sem histórico"}</small></div>
      </section>

      <article className={`today-workout${!loading && !workout ? " is-empty" : ""}`}>
        <div className="workout-copy">
          <div className="eyebrow"><span /> PRÓXIMO TREINO</div>
          <small className="today-workout-program">{workout ? `Treino ${normalizeWorkoutCode(workout.workoutCode, workout.name)}` : "Sua sequência atual"}</small>
          <h2>{loading ? "Carregando seu treino" : workout ? displayWorkoutCardName(workout.name) : "Treino em preparação"}</h2>
          {loading ? <p>Buscando suas fichas disponíveis.</p> : workout ? (workout.focusLabel && workout.focusLabel.trim().toLowerCase() !== displayWorkoutCardName(workout.name).trim().toLowerCase() ? <p>{workout.focusLabel}</p> : null) : <p>Seu professor está montando seu treino.</p>}
          <div className="workout-meta">
            <span><Dumbbell size={16} /> {workout ? `${exerciseCount} exercícios` : "Aguardando"}</span>
            <span><Activity size={16} /> {workout ? `${totalSets || "—"} séries` : "Sem séries"}</span>
            {estimatedMinutes > 0 && <span><Clock3 size={16} /> ~{estimatedMinutes} min</span>}
          </div>
          <div className="student-workout-actions"><button disabled={loading || !workout} onClick={() => workout && onStart(workout)}>{loading ? "Carregando..." : inProgressId === workout?.id ? "Continuar treino" : workout ? "Iniciar treino" : "Aguardando liberação"} <ArrowRight size={19} /></button><button className="workout-secondary-action" type="button" onClick={onViewWorkouts}><Dumbbell size={17} /> Ver treinos</button></div>
        </div>
        <div className="workout-art" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/dama-de-ferro.jpeg" alt="" />
        </div>
        <span className="steel-number">01</span>
      </article>

      <section className="status-grid">
        <StudentPaymentStatus />
        <article role="button" tabIndex={0} onClick={() => onEvolution()}>
          <span className="status-icon"><Activity /></span>
          <div><small>Frequência</small><strong>{weekExecutions.length ? `${weekExecutions.length} treino${weekExecutions.length === 1 ? "" : "s"}` : "Sem registros"}</strong><p>{completedToday ? "Você já treinou hoje." : "Seu próximo treino está disponível."}</p></div>
          <div className="mini-progress"><i style={{ width: `${weeklyPercentage}%` }} /></div>
        </article>
      </section>

      <section className="section-block">
        <div className="section-heading">
          <div><span>SEU DESEMPENHO</span><h2>Semana em movimento</h2></div><button onClick={onEvolution}>Ver detalhes</button>
        </div>
        <article className="weekly-card">
          <div className="week-bars">
            {Array.from({ length: 7 }).map((_, index) => {
              const day = new Date(weekStart + index * 86400000);
              const count = weekExecutions.filter((execution) => new Date(workoutExecutionTime(execution.completedAt)).toDateString() === day.toDateString()).length;
              return <div key={index}><i style={{ height: `${count ? Math.min(100, 35 + count * 35) : 8}%` }} className={count ? "peak" : ""} /><span>{["S", "T", "Q", "Q", "S", "S", "D"][index]}</span></div>;
            })}
          </div>
          <div className="weekly-score"><Gauge size={24} /><div><strong>{weekExecutions.length} de {weeklyGoal} treinos concluídos</strong><span>{weeklyPercentage}% da meta semanal</span></div></div>
        </article>
      </section>

      <StudentMessagesInbox />

      <StudentAnnouncementCard />
      <StudentAcademyWhatsAppCard />
      <AcademyHoursCard />
    </div>
  );
}

function StudentPaymentStatus() {
  const access = useAccess();
  const feedback = useFeedback();
  const [charges, setCharges] = useState<MonthlyCharge[]>([]);

  useEffect(() => {
    if (!db) {
      const syncLocalCharges = () => {
        const studentId = localStudentId(access.academyId, access.userId);
        setCharges(readLocalCollection<MonthlyCharge>(access.academyId, "monthlyCharges").filter((item) => activeCharge(item) && item.studentId === studentId));
      };
      syncLocalCharges();
      window.addEventListener("orquestra-fit:collection-updated", syncLocalCharges);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocalCharges);
    }
    return onSnapshot(query(collection(db, "academies", access.academyId, "monthlyCharges"), where("studentId", "==", access.userId)), (snapshot) => {
      setCharges(snapshot.docs.map((charge) => {
        const data = charge.data() as Omit<MonthlyCharge, "id">;
        const status: MonthlyCharge["status"] = data.status === "paid" ? "paid" : "pending";
        return { id: charge.id, ...data, amount: Number(data.amount ?? 0), status };
      }).filter(activeCharge).sort((a, b) => a.dueDate.localeCompare(b.dueDate)));
    }, (error) => console.error("Não foi possível carregar o status financeiro do aluno.", error));
  }, [access.academyId, access.userId]);

  const charge = charges.find((item) => item.status !== "paid") ?? charges[0];
  const status = charge ? chargeViewStatus(charge) : "paid";
  const detail = !charge ? "Nenhuma cobrança registrada" : status === "paid" ? "Nenhuma pendência no momento" : status === "overdue" ? `Vencida há ${Math.abs(daysUntil(charge.dueDate))} dias` : daysUntil(charge.dueDate) === 0 ? "Vence hoje" : `Vence em ${daysUntil(charge.dueDate)} dias`;

  return (
    <article className={`student-payment-status ${status}`} role="button" tabIndex={0} onClick={() => feedback(charge ? `${charge.planName}: ${chargeStatusLabel(status)}.` : "A academia ainda não lançou uma mensalidade.")}>
      <span className="status-icon"><ShieldCheck /></span>
      <div><small>Mensalidade</small><strong>{charge ? chargeStatusLabel(status) : "Sem cobrança"}</strong><p>{detail}</p></div><ChevronRight />
    </article>
  );
}

function StudentFinancialGate({ children }: { children: React.ReactNode }) {
  const access = useAccess();
  const [state, setState] = useState<"checking" | "active" | "blocked" | "error">("checking");
  const [pendingCharge, setPendingCharge] = useState<MonthlyCharge | null>(null);

  useEffect(() => {
    if (access.role !== "student") {
      setState("active");
      return;
    }
    setState("checking");
    setPendingCharge(null);
    if (!db) {
      const syncLocal = () => {
        const student = readLocalCollection<RegisteredStudent>(access.academyId, "students").find((item) => item.id === access.userId || item.userId === access.userId);
        const member = readLocalCollection<DeveloperMember & { accessBlocked?: boolean }>(access.academyId, "members").find((item) => item.id === access.userId || item.userId === access.userId);
        setState(student?.accessBlocked || member?.accessBlocked ? "blocked" : "active");
        const pending = readLocalCollection<MonthlyCharge>(access.academyId, "monthlyCharges").filter((item) => activeCharge(item) && (item.studentId === access.userId || item.studentId === student?.id) && (item.chargeType === "monthly" || (!item.chargeType && Boolean(item.planId))) && item.status !== "paid").sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
        setPendingCharge(pending ?? null);
      };
      syncLocal();
      window.addEventListener("orquestra-fit:collection-updated", syncLocal);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocal);
    }

    let memberReady = false;
    let studentReady = false;
    let memberBlocked = false;
    let studentBlocked = false;
    const updateState = () => {
      if (memberReady && studentReady) setState(memberBlocked || studentBlocked ? "blocked" : "active");
    };
    const memberUnsubscribe = onSnapshot(doc(db, "academies", access.academyId, "members", access.userId), (snapshot) => {
      memberReady = true;
      memberBlocked = snapshot.data()?.accessBlocked === true;
      updateState();
    }, () => setState("error"));
    const studentUnsubscribe = onSnapshot(doc(db, "academies", access.academyId, "students", access.userId), (snapshot) => {
      studentReady = true;
      studentBlocked = snapshot.data()?.accessBlocked === true;
      updateState();
    }, () => setState("error"));
    const chargeUnsubscribe = onSnapshot(query(collection(db, "academies", access.academyId, "monthlyCharges"), where("studentId", "==", access.userId)), (snapshot) => {
      const pending = snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<MonthlyCharge, "id">), amount: Number(item.data().amount ?? 0), status: item.data().status === "paid" ? "paid" as const : "pending" as const })).filter((item) => activeCharge(item) && (item.chargeType === "monthly" || (!item.chargeType && Boolean(item.planId))) && item.status !== "paid").sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
      setPendingCharge(pending ?? null);
    }, () => undefined);
    return () => { memberUnsubscribe(); studentUnsubscribe(); chargeUnsubscribe(); };
  }, [access.academyId, access.role, access.userId]);

  if (state === "active") return children;
  if (state === "checking") return <div className="student-financial-check"><OrquestraLoader label="Verificando situação da conta" /></div>;
  return <main className="student-financial-lock" role="alert"><section><span className="student-financial-lock-icon"><LockKeyhole /></span><small>ACESSO ÀS ATIVIDADES</small><h1>{state === "error" ? "Não foi possível confirmar seu acesso" : "Acesso temporariamente bloqueado"}</h1><p>{state === "error" ? "Atualize a página ou fale com a administração da academia para confirmar sua situação." : "Identificamos uma pendência financeira. Para continuar usando treinos e atividades, converse com a administração da academia e regularize sua situação."}</p>{pendingCharge && <div className="student-financial-lock-charge"><span>{pendingCharge.planName} · vencimento {formatDate(pendingCharge.dueDate)}</span><strong>R$ {pendingCharge.amount.toFixed(2).replace(".", ",")}</strong></div>}<p className="student-financial-lock-help">Depois que o pagamento for confirmado pela academia, seu acesso será liberado automaticamente. Se você já pagou, entre em contato para a equipe conferir.</p><StudentAcademyWhatsAppCard /></section></main>;
}

function StudentMessagesInbox() {
  const access = useAccess();
  const [messages, setMessages] = useState<InternalMessage[]>([]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!db) {
      const syncLocalMessages = () => {
        const studentId = localStudentId(access.academyId, access.userId);
        setMessages(readLocalCollection<InternalMessage>(access.academyId, "messages").filter((item) => item.studentId === studentId && contentIsActive(item.expiresAt, Date.now(), item.createdAt)));
      };
      syncLocalMessages();
      window.addEventListener("orquestra-fit:collection-updated", syncLocalMessages);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocalMessages);
    }
    return onSnapshot(query(collection(db, "academies", access.academyId, "messages"), where("studentId", "==", access.userId)), (snapshot) => {
      setMessages(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<InternalMessage, "id">) })).filter((item) => contentIsActive(item.expiresAt, Date.now(), item.createdAt)).sort((a, b) => (firestoreDate(b.createdAt)?.getTime() ?? 0) - (firestoreDate(a.createdAt)?.getTime() ?? 0)));
    });
  }, [access.academyId, access.userId]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const message = messages.find((item) => contentIsActive(item.expiresAt, now, item.createdAt));
  if (!message) return null;
  return <article className="student-message-inbox"><div className="student-message-inbox-icon"><MessageCircle /></div><div><small>COMUNICADO DA EQUIPE</small><strong>{message.senderName}</strong><p>{message.body}</p></div></article>;
}

function StudentAnnouncementCard() {
  const access = useAccess();
  const announcements = useAcademyAnnouncements();
  const latest = announcements[0];
  const announcement = latest ?? { id: "welcome", title: "Boas-vindas à Dama de Ferro", body: "Seu espaço de treino e evolução começa aqui." };
  const [dismissed, setDismissed] = useState(false);
  const seenKey = announcementSeenKey(access.academyId, access.userId, announcement.id);
  useEffect(() => {
    try { setDismissed(window.localStorage.getItem(seenKey) === "1"); } catch { setDismissed(false); }
  }, [seenKey]);
  if (dismissed) return null;
  function dismiss() {
    try { window.localStorage.setItem(seenKey, "1"); } catch { /* armazenamento opcional */ }
    setDismissed(true);
  }
  return <article className="academy-note">
    <div className="note-mark">DF</div>
    <div><span>COMUNICADO DA ACADEMIA</span><h3>{announcement.title}</h3><p>{announcement.body}</p></div>
    <button type="button" className="academy-note-dismiss" onClick={dismiss} aria-label="Ocultar comunicado"><X size={15} /></button>
  </article>;
}

const academyWeekdayLabels: Record<string, string> = { monday: "Segunda", tuesday: "Terça", wednesday: "Quarta", thursday: "Quinta", friday: "Sexta", saturday: "Sábado", sunday: "Domingo" };

function AcademyHoursCard() {
  const access = useAccess();
  const [settings, setSettings] = useState({ openingDays: Object.keys(academyWeekdayLabels), openingTime: "06:00", closingTime: "22:00" });
  useEffect(() => {
    function apply(data: { openingDays?: unknown; openingTime?: string; closingTime?: string } | null | undefined) {
      const openingDays = Array.isArray(data?.openingDays) ? data.openingDays.filter((item): item is string => typeof item === "string") : [];
      setSettings({ openingDays: openingDays.length ? openingDays : Object.keys(academyWeekdayLabels), openingTime: data?.openingTime || "06:00", closingTime: data?.closingTime || "22:00" });
    }
    if (!db) {
      const syncLocal = () => {
        try { apply(JSON.parse(window.localStorage.getItem(`orquestra-fit:${access.academyId}:academy-settings`) ?? "null") as { openingDays?: unknown; openingTime?: string; closingTime?: string } | null); } catch { apply(null); }
      };
      syncLocal();
      window.addEventListener("orquestra-fit:collection-updated", syncLocal);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocal);
    }
    return onSnapshot(doc(db, "academies", access.academyId), (snapshot) => apply(snapshot.data() as { openingDays?: unknown; openingTime?: string; closingTime?: string } | undefined));
  }, [access.academyId]);
  return <article className="academy-hours-card"><div className="academy-hours-card-mark"><Clock3 size={18} /></div><div><small>FUNCIONAMENTO DA ACADEMIA</small><strong>{settings.openingTime} – {settings.closingTime}</strong><p>{settings.openingDays.map((day) => academyWeekdayLabels[day]).filter(Boolean).join(" · ")}</p></div></article>;
}

function WorkoutLibrary({ onStart, activeWorkoutId }: { onStart: (workout?: WorkoutRecord) => void; activeWorkoutId?: string | null }) {
  const { workouts: publishedWorkouts, loading } = useStudentPublishedWorkouts();
  const [workoutSearch, setWorkoutSearch] = useState("");
  const executions = useStudentWorkoutExecutions();
  const [levelFilter, setLevelFilter] = useState<"Todos" | WorkoutLevel>("Todos");
  const executionsByWorkout = useMemo(() => {
    const grouped = new Map<string, WorkoutExecution[]>();
    executions.forEach((execution) => {
      const history = grouped.get(execution.workoutId) ?? [];
      history.push(execution);
      grouped.set(execution.workoutId, history);
    });
    return grouped;
  }, [executions]);
  const currentProgram = publishedWorkouts.find((workout) => workout.id === activeWorkoutId)?.level ?? publishedWorkouts.find((workout) => !workout.isLocked)?.level ?? "Fundação";
  const orderedWorkouts = useMemo(() => [...publishedWorkouts].sort((first, second) => {
    const programDifference = Number((first.level ?? "Fundação") !== currentProgram) - Number((second.level ?? "Fundação") !== currentProgram);
    if (programDifference !== 0) return programDifference;
    const levelDifference = workoutLevelOrder.indexOf(first.level ?? "Fundação") - workoutLevelOrder.indexOf(second.level ?? "Fundação");
    if (levelDifference !== 0) return levelDifference;
    return compareWorkoutsByCode(first, second);
  }), [currentProgram, publishedWorkouts]);
  const workoutCodes = useMemo(() => {
    const programCounts = new Map<string, number>();
    return new Map(orderedWorkouts.map((workout) => {
      const level = workout.level ?? "Fundação";
      const index = programCounts.get(level) ?? 0;
      programCounts.set(level, index + 1);
      return [workout.id, normalizeWorkoutCode(workout.workoutCode, workout.name) || String.fromCharCode(65 + (index % 26))];
    }));
  }, [orderedWorkouts]);
  const visibleWorkouts = useMemo(() => orderedWorkouts.filter((workout) => (levelFilter === "Todos" || (workout.level ?? "Fundação") === levelFilter) && matchesSearch(workoutSearch, workout.name, workout.level, `Treino ${workoutCodes.get(workout.id)}`)), [levelFilter, orderedWorkouts, workoutCodes, workoutSearch]);
  const nextWorkoutId = orderedWorkouts.find((workout) => !workout.isLocked && !executionsByWorkout.has(workout.id))?.id ?? orderedWorkouts.find((workout) => !workout.isLocked)?.id;
  return (
    <div className="student-view workouts-view">
      <PageIntro kicker="MEU PROGRAMA ATUAL" title="Seus treinos" copy="Comece pelo treino recomendado e escolha outra ficha quando precisar." />
      <label className="workspace-search"><Search /><input type="search" aria-label="Buscar treino" placeholder="Buscar treino ou programa…" value={workoutSearch} onChange={(event) => setWorkoutSearch(event.target.value)} /></label><div className="student-workout-toolbar"><div><small>PROGRAMA ATUAL</small><strong>{currentProgram}</strong><span>{publishedWorkouts.filter((workout) => (workout.level ?? "Fundação") === currentProgram && !workout.isLocked).length} treino(s) liberado(s)</span></div><label>Filtrar por programa<select value={levelFilter} onChange={(event) => setLevelFilter(event.target.value as "Todos" | WorkoutLevel)}><option value="Todos">Todos os programas</option><option>Fundação</option><option>Evolução</option><option>Performance</option><option>Elite</option></select></label></div>
      <div className="program-summary">
        <div><small>ORIENTAÇÃO DA ACADEMIA</small><strong>Seu próximo passo é o programa {currentProgram}</strong></div><span>ESCOLHA LIVRE</span>
        <div className="program-line"><i /></div>
      </div>
      <div className="workout-state-legend" aria-label="Legenda dos estados dos treinos">
        <span className="legend-in-progress"><i /> Em andamento</span>
        <span className="legend-completed"><i /> Concluído</span>
        <span className="legend-next"><i /> Próximo</span>
        <span className="legend-locked"><LockKeyhole size={11} /> Liberado pelo professor</span>
      </div>
      <div className="workout-list">
        {visibleWorkouts.length > 0 ? visibleWorkouts.map((workout, index) => (
          (() => {
            const history = executionsByWorkout.get(workout.id) ?? [];
            const latest = history[0];
            const previous = history[1];
            const isLocked = Boolean(workout.isLocked);
            const isInProgress = !isLocked && activeWorkoutId === workout.id;
            const isCompleted = !isLocked && Boolean(latest) && !isInProgress;
            const stateClass = isLocked ? "is-locked" : isInProgress ? "is-in-progress" : isCompleted ? "is-completed" : "is-next";
            const stateLabel = isLocked ? "NÍVEL BLOQUEADO" : isCompleted ? "TREINO CONCLUÍDO" : isInProgress ? "TREINO EM EXECUÇÃO" : workout.id === nextWorkoutId ? "PRÓXIMO TREINO" : "TREINO PROGRAMADO";
            const workoutCode = workoutCodes.get(workout.id);
            const level = workout.level ?? "Fundação";
            const estimatedDuration = estimatedWorkoutDurationLabel(workout.exerciseDetails ?? [], workout.exerciseIds.length);
            const audience = workout.audience === "Geral" ? "Geral" : "Personalizado";
            const durationDelta = previous ? latest.durationSeconds - previous.durationSeconds : null;
            const stars = latest ? previous ? Math.max(1, Math.min(5, 3 + (durationDelta !== null && durationDelta <= 0 ? 1 : 0) + ((latest.maxLoad ?? 0) > (previous.maxLoad ?? 0) || (latest.maxReps ?? 0) > (previous.maxReps ?? 0) ? 1 : 0))) : 1 : 0;
            const previousLevel = index > 0 ? visibleWorkouts[index - 1].level ?? "Fundação" : null;
            const isCurrentProgram = level === currentProgram;
            return <div className="student-program-group" key={workout.id}>{previousLevel !== level && <div className="student-program-heading"><small>{isCurrentProgram ? "MEU PROGRAMA ATUAL" : "OUTROS TREINOS DISPONÍVEIS"}</small><strong>Programa {level}</strong></div>}<article className={`workout-library-card ${stateClass}`} data-level={machineCode(level)}>
            <button className="workout-open" type="button" disabled={isLocked} aria-disabled={isLocked} onClick={() => !isLocked && onStart(workout)}><span className="workout-index">{isLocked ? <LockKeyhole size={16} /> : isCompleted ? <Check size={17} /> : workoutCode}</span><div className="workout-card-main"><small className="workout-state-text">{stateLabel} · Treino {workoutCode}</small><div className="published-template-meta student-workout-meta"><span className={`template-chip template-chip-level level-${machineCode(level)}`}><Trophy size={12} /> {level}</span><span className="template-chip template-chip-duration"><Clock3 size={12} /> {estimatedDuration}</span><span className={audience === "Personalizado" ? "template-chip template-chip-audience personalized" : "template-chip template-chip-audience"}><Users size={12} /> {audience}</span></div><strong>{displayWorkoutCardName(workout.name)}</strong><p>{isLocked ? "Liberação feita pelo professor conforme sua evolução." : `${workout.exerciseIds.length} exercícios · ${workout.exerciseDetails?.reduce((total, exercise) => total + (Number(exercise.sets) || 0), 0) || "—"} séries${latest ? ` · ${formatWorkoutDuration(latest.durationSeconds)} na última vez` : ""}`}</p></div><span className="play-button">{isLocked ? <LockKeyhole size={17} /> : isCompleted ? <Check size={18} /> : <Play size={18} fill="currentColor" />}</span></button>
            {latest && <div className="workout-card-progress"><span aria-label={`${stars} de 5 estrelas`}>{"★".repeat(stars)}{"☆".repeat(5 - stars)}</span><small>{previous && durationDelta !== null ? durationDelta === 0 ? "Mesmo tempo da última vez" : `${durationDelta > 0 ? "+" : "−"}${formatWorkoutDuration(Math.abs(durationDelta))} comparado ao treino anterior` : "Primeiro resultado salvo"}</small></div>}
            {!isLocked && <details className="workout-card-menu"><summary aria-label="Mais ações"><MoreHorizontal size={18} /></summary><div><button className="workout-print" type="button" onClick={() => printWorkoutSheet(workout)}><Printer size={15} /> Imprimir ficha</button></div></details>}
          </article></div>;
          })()
        )) : <div className="directory-empty"><Dumbbell /><p>{loading ? "Carregando seus treinos..." : publishedWorkouts.length ? "Nenhum treino encontrado neste nível." : "Nenhum treino publicado ainda."}</p></div>}
      </div>
    </div>
  );
}

function Evolution() {
  const access = useAccess();
  const currentRank = useStudentApprovedRank();
  const { workouts: publishedWorkouts } = useStudentPublishedWorkouts();
  const [assessments, setAssessments] = useState<AssessmentRecord[]>([]);
  const [executions, setExecutions] = useState<WorkoutExecution[]>([]);
  const [period, setPeriod] = useState<7 | 30 | 90 | 365>(30);
  const [currentAssessmentId, setCurrentAssessmentId] = useState("");
  const [comparisonAssessmentId, setComparisonAssessmentId] = useState("");
  const [selectedAssessmentMetric, setSelectedAssessmentMetric] = useState<"weight" | "bodyFat" | ExtraMeasureKey | "biceps" | "waist" | "chest" | "thigh">("weight");
  const [selectedExercise, setSelectedExercise] = useState("");
  useEffect(() => {
    if (!db) {
      const syncLocalEvolution = () => {
        const studentId = localStudentId(access.academyId, access.userId);
        setAssessments(readLocalCollection<AssessmentRecord>(access.academyId, "assessments").filter((item) => item.studentId === studentId).sort((a, b) => b.date.localeCompare(a.date)));
        setExecutions(readLocalCollection<WorkoutExecution>(access.academyId, "workoutExecutions").filter((item) => item.studentId === studentId));
      };
      syncLocalEvolution();
      window.addEventListener("orquestra-fit:collection-updated", syncLocalEvolution);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocalEvolution);
    }
    const assessmentQuery = query(collection(db, "academies", access.academyId, "assessments"), where("studentId", "==", access.userId));
    const executionQuery = query(collection(db, "academies", access.academyId, "workoutExecutions"), where("studentId", "==", access.userId));
    const unsubscribeAssessments = onSnapshot(assessmentQuery, (snapshot) => {
      setAssessments(snapshot.docs.map((item) => { const data = item.data() as Omit<AssessmentRecord, "id">; return { id: item.id, ...data }; }).sort((a, b) => b.date.localeCompare(a.date)));
    }, (error) => console.error("Não foi possível carregar a avaliação.", error));
    const unsubscribeExecutions = onSnapshot(executionQuery, (snapshot) => {
       setExecutions(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<WorkoutExecution, "id">) })).sort((a, b) => workoutExecutionTime(b.completedAt) - workoutExecutionTime(a.completedAt)));
    }, (error) => console.error("Não foi possível carregar o histórico de treinos.", error));
    return () => { unsubscribeAssessments(); unsubscribeExecutions(); };
  }, [access.academyId, access.userId]);
  useEffect(() => {
    if (!currentAssessmentId && assessments[0]) setCurrentAssessmentId(assessments[0].id);
    if (!comparisonAssessmentId && assessments[1]) setComparisonAssessmentId(assessments[1].id);
  }, [assessments, comparisonAssessmentId, currentAssessmentId]);
  const periodStart = Date.now() - period * 86400000;
  const periodExecutions = executions.filter((item) => workoutExecutionTime(item.completedAt) >= periodStart);
  const previousPeriodExecutions = executions.filter((item) => {
    const timestamp = workoutExecutionTime(item.completedAt);
    return timestamp >= periodStart - period * 86400000 && timestamp < periodStart;
  });
  const latestAssessment = assessments.find((item) => item.id === currentAssessmentId) ?? assessments[0] ?? null;
  const previousAssessment = assessments.find((item) => item.id === comparisonAssessmentId) ?? assessments[1] ?? null;
  const totalWorkoutSeconds = periodExecutions.reduce((total, item) => total + (item.durationSeconds || 0), 0);
  const totalVolume = periodExecutions.reduce((total, item) => total + (item.totalVolume || 0), 0);
  const previousVolume = previousPeriodExecutions.reduce((total, item) => total + (item.totalVolume || 0), 0);
  const activeDays = new Set(periodExecutions.map((item) => new Date(workoutExecutionTime(item.completedAt)).toDateString())).size;
  const frequencyPercentage = Math.round(activeDays / Math.max(1, period) * 100);
  const workoutDelta = previousPeriodExecutions.length ? Math.round((periodExecutions.length - previousPeriodExecutions.length) / previousPeriodExecutions.length * 100) : null;
  const comparisonMetrics: Array<{ label: string; key: "weight" | "bodyFat" | "biceps" | "waist" | "chest" | "thigh" | ExtraMeasureKey; unit: string }> = [
    { label: "Peso", key: "weight", unit: "kg" },
    { label: "Gordura corporal", key: "bodyFat", unit: "%" },
    { label: "Ombro", key: "shoulder", unit: "cm" },
    { label: "Peito", key: "chest", unit: "cm" },
    { label: "Bíceps D", key: "biceps", unit: "cm" },
    { label: "Bíceps E", key: "bicepsLeft", unit: "cm" },
    { label: "Cintura", key: "waist", unit: "cm" },
    { label: "Abdômen", key: "abdomen", unit: "cm" },
    { label: "Glúteo", key: "glute", unit: "cm" },
    { label: "Coxa D", key: "thigh", unit: "cm" },
    { label: "Coxa E", key: "thighLeft", unit: "cm" },
    { label: "Panturrilha D", key: "calfRight", unit: "cm" },
    { label: "Panturrilha E", key: "calfLeft", unit: "cm" }
  ];
  function assessmentValue(assessment: AssessmentRecord | null, key: typeof comparisonMetrics[number]["key"]) {
    const value = assessment?.[key];
    return value ? Number(value.replace(",", ".")) : null;
  }
  function assessmentDelta(key: typeof comparisonMetrics[number]["key"]) {
    if (!latestAssessment || !previousAssessment || latestAssessment.id === previousAssessment.id) return null;
    const current = assessmentValue(latestAssessment, key);
    const previous = assessmentValue(previousAssessment, key);
    if (current === null || previous === null) return null;
    return current - previous;
  }
  const selectedMetric = comparisonMetrics.find((metric) => metric.key === selectedAssessmentMetric) ?? comparisonMetrics[0];
  const assessmentChartData = [...assessments].sort((a, b) => a.date.localeCompare(b.date)).map((assessment) => ({ id: assessment.id, date: assessment.date, value: assessmentValue(assessment, selectedMetric.key) })).filter((item): item is { id: string; date: string; value: number } => item.value !== null);
  const chartValues = assessmentChartData.map((item) => item.value);
  const chartMin = chartValues.length ? Math.min(...chartValues) : 0;
  const chartMax = chartValues.length ? Math.max(...chartValues) : 0;
  const chartRange = chartMax - chartMin || 1;
  const chartPoints = assessmentChartData.map((item, index) => ({ ...item, x: assessmentChartData.length > 1 ? (index / (assessmentChartData.length - 1)) * 100 : 50, y: 90 - ((item.value - chartMin) / chartRange) * 72 }));
  const bestLoads = Array.from(executions.flatMap((execution) => execution.sets ?? []).reduce((records, item) => {
    const load = Number(item.load.replace(",", ".")) || 0;
    const current = records.get(item.exerciseName);
    if (!current || load > current.load) records.set(item.exerciseName, { ...item, load });
    return records;
  }, new Map<string, { exerciseName: string; setNumber: number; load: number; reps: string }>()).values()).slice(0, 3);
  const exerciseNames = Array.from(new Set(executions.flatMap((execution) => (execution.sets ?? []).map((item) => item.exerciseName)))).sort((a, b) => a.localeCompare(b, "pt-BR"));
  useEffect(() => {
    if (!selectedExercise && exerciseNames[0]) setSelectedExercise(exerciseNames[0]);
    if (selectedExercise && !exerciseNames.includes(selectedExercise)) setSelectedExercise(exerciseNames[0] ?? "");
  }, [exerciseNames, selectedExercise]);
  const selectedExerciseHistory = executions.filter((execution) => (execution.sets ?? []).some((item) => item.exerciseName === selectedExercise)).map((execution) => {
    const sets = (execution.sets ?? []).filter((item) => item.exerciseName === selectedExercise);
    return { id: execution.id, date: workoutExecutionTime(execution.completedAt), load: Math.max(...sets.map((item) => Number(item.load.replace(",", ".")) || 0)), reps: Math.max(...sets.map((item) => Number(item.reps.replace(",", ".")) || 0)) };
  }).sort((a, b) => b.date - a.date);
  const currentRankIndex = studentRankOrder.indexOf(currentRank);
  const nextRank = studentRankOrder[currentRankIndex + 1];
  const rankStyleLevel = studentRankProgram[currentRank];
  const rankWorkouts = publishedWorkouts.filter((workout) => !workout.isLocked && (workout.level ?? "Fundação") === rankStyleLevel);
  const rankWorkoutProgress = rankWorkouts.map((workout) => ({ workout, count: completedSessionsForWorkout(executions, workout) }));
  const rankReferenceProgress = rankWorkoutProgress.length ? Math.round(rankWorkoutProgress.reduce((sum, item) => sum + Math.min(1, item.count / 3), 0) / rankWorkoutProgress.length * 100) : 0;
  return (
    <div className="student-view">
      <PageIntro kicker="ACOMPANHAMENTO" title="Sua evolução" copy="Consistência que aparece nos números." />
      <section className={`evolution-level-card level-${machineCode(rankStyleLevel)}`} aria-label={`Rank atual ${currentRank}`}>
        <div className="evolution-level-copy"><span>RANK APROVADO PELO PROFESSOR</span><h2>{currentRank}</h2><strong>Programa {rankStyleLevel}</strong><p>Seu professor analisa seu histórico e decide quando você está pronto para avançar{nextRank ? ` para ${nextRank}` : ""}.</p></div>
        <div className="evolution-level-medal"><Trophy size={28} /><small>{currentRankIndex + 1}/{studentRankOrder.length}</small></div>
        <div className="evolution-level-progress"><div><span>Referência de prática · 3 vezes por ficha</span><strong>{rankWorkouts.length ? `${rankWorkoutProgress.filter((item) => item.count >= 3).length} de ${rankWorkouts.length} fichas com 3 ou mais conclusões completas` : `Aguardando fichas do programa ${rankStyleLevel}`}</strong></div><i><b style={{ width: `${rankReferenceProgress}%` }} /></i><small>É uma referência, não uma obrigação nem uma aprovação automática.</small></div>
        {rankWorkoutProgress.length > 0 && <div className="evolution-rank-workouts">{rankWorkoutProgress.map(({ workout, count }) => <span key={workout.id}><strong>{displayWorkoutName(workout.name)}</strong><small>{count} {count === 1 ? "conclusão completa" : "conclusões completas"} · referência 3</small></span>)}</div>}
      </section>
      <div className="evolution-period" role="group" aria-label="Período da evolução">{([7, 30, 90, 365] as const).map((days) => <button type="button" key={days} className={period === days ? "active" : ""} onClick={() => setPeriod(days)}>{days === 7 ? "7 dias" : days === 30 ? "30 dias" : days === 90 ? "3 meses" : "1 ano"}</button>)}</div>
      <div className="evolution-hero"><span>TREINOS CONCLUÍDOS</span><strong>{periodExecutions.length}</strong><p>{workoutDelta === null ? "Ainda não há período anterior para comparação." : `${workoutDelta >= 0 ? "↑" : "↓"} ${Math.abs(workoutDelta)}% em relação ao período anterior`}</p><div><i style={{ width: `${Math.min(periodExecutions.length * 16, 100)}%` }} /></div></div>
      <section className="evolution-grid">
        <article><Trophy /><small>Último treino</small><strong>{periodExecutions[0] ? displayWorkoutName(periodExecutions[0].workoutName) : "—"}</strong><p>{periodExecutions[0] ? `${periodExecutions[0].completedSets} séries concluídas` : "Nenhuma execução no período"}</p></article>
        <article><Activity /><small>Séries concluídas</small><strong>{periodExecutions.reduce((total, item) => total + item.completedSets, 0)}</strong><p>Registradas no período selecionado</p></article>
        <article><Clock3 /><small>Tempo acumulado</small><strong>{formatWorkoutDuration(totalWorkoutSeconds)}</strong><p>Somado nas execuções salvas</p></article>
        <article><Dumbbell /><small>Volume total</small><strong>{totalVolume > 0 ? `${totalVolume.toLocaleString("pt-BR")} kg` : "—"}</strong><p>{previousVolume > 0 && totalVolume > previousVolume ? `+${(totalVolume - previousVolume).toLocaleString("pt-BR")} kg no período` : "Calculado pelas cargas registradas"}</p></article>
        <article><CalendarDays /><small>Frequência</small><strong>{frequencyPercentage}%</strong><p>{activeDays} {activeDays === 1 ? "dia" : "dias"} com treino no período</p></article>
      </section>
      <section className="assessment-comparison">
        <div className="section-heading"><div><span>AVALIAÇÃO FÍSICA</span><h2>Seu progresso</h2></div><small>{latestAssessment ? formatDate(latestAssessment.date) : "Sem avaliação"}</small></div>
        {!latestAssessment ? <div className="directory-empty"><Activity /><p>Faça uma avaliação física para acompanhar suas medidas.</p></div> : <>
          {assessments.length > 1 && <div className="assessment-selector"><label>Atual<select value={latestAssessment.id} onChange={(event) => setCurrentAssessmentId(event.target.value)}>{assessments.map((assessment) => <option key={assessment.id} value={assessment.id}>{formatDate(assessment.date)}</option>)}</select></label><label>Comparar com<select value={previousAssessment?.id ?? ""} onChange={(event) => setComparisonAssessmentId(event.target.value)}>{assessments.filter((assessment) => assessment.id !== latestAssessment.id).map((assessment) => <option key={assessment.id} value={assessment.id}>{formatDate(assessment.date)}</option>)}</select></label></div>}
          <div className="assessment-summary"><strong>{latestAssessment.weight} kg</strong><span>Peso atual</span><p>{previousAssessment && previousAssessment.id !== latestAssessment.id ? `Comparação com ${formatDate(previousAssessment.date)}` : "Primeira avaliação registrada"}</p></div>
          <div className="comparison-list">{comparisonMetrics.map((metric) => {
            const current = assessmentValue(latestAssessment, metric.key);
            const delta = assessmentDelta(metric.key);
            return <div className="comparison-row" key={metric.key}><div><strong>{metric.label}</strong><small>{current === null ? "Não informado" : `${current} ${metric.unit}`}</small></div><span className={delta === null ? "comparison-neutral" : delta > 0 ? "comparison-up" : delta < 0 ? "comparison-down" : "comparison-neutral"}>{delta === null ? "Sem comparação" : `${delta > 0 ? "+" : ""}${delta.toFixed(1)} ${metric.unit}`}</span></div>;
          })}</div>
          <AssessmentPhotoComparison firebaseStorage={storage} current={latestAssessment} previous={previousAssessment} audience="student" /><div className="assessment-chart"><header><div><small>HISTÓRICO DE MEDIDA</small><strong>{selectedMetric.label}</strong></div><select value={selectedAssessmentMetric} onChange={(event) => setSelectedAssessmentMetric(event.target.value as typeof selectedAssessmentMetric)} aria-label="Métrica do gráfico de evolução">{comparisonMetrics.map((metric) => <option key={metric.key} value={metric.key}>{metric.label}</option>)}</select></header>{assessmentChartData.length < 2 ? <p>Registre pelo menos duas avaliações com esta medida para visualizar a tendência.</p> : <><div className="assessment-chart-stage"><svg viewBox="0 0 100 100" role="img" aria-label={`Evolução de ${selectedMetric.label}`} preserveAspectRatio="none"><line x1="0" y1="90" x2="100" y2="90" /><line x1="0" y1="54" x2="100" y2="54" /><line x1="0" y1="18" x2="100" y2="18" /><polyline points={chartPoints.map((point) => `${point.x},${point.y}`).join(" ")} /></svg>{chartPoints.map((point) => <span className="assessment-chart-point" key={point.id} style={{ left: `${point.x}%`, top: `${point.y}%` }} title={`${formatDate(point.date)}: ${point.value} ${selectedMetric.unit}`} />)}</div><div className="assessment-chart-axis">{chartPoints.map((point) => <span key={point.id}>{formatDate(point.date)}</span>)}</div><small className="assessment-chart-range">Menor registro: {chartMin} {selectedMetric.unit} · Maior registro: {chartMax} {selectedMetric.unit}</small></>}</div>
        </>}
      </section>
      <section className="history-panel">
        <div className="section-heading"><div><span>DESEMPENHO</span><h2>Suas melhores cargas</h2><p>Mostra o maior peso registrado em cada exercício concluído.</p></div></div>
        {exerciseNames.length > 0 && <div className="exercise-history-controls"><label>Ver histórico por exercício<select value={selectedExercise} onChange={(event) => setSelectedExercise(event.target.value)}>{exerciseNames.map((exercise) => <option key={exercise} value={exercise}>{exercise}</option>)}</select></label>{selectedExerciseHistory.length > 0 && <div className="exercise-history-list">{selectedExerciseHistory.map((entry) => <div key={entry.id}><span>{entry.date ? formatDate(new Date(entry.date).toISOString()) : "Data não informada"}</span><strong>{entry.load > 0 ? `${entry.load} kg` : "Sem carga"}</strong><small>{entry.reps > 0 ? `${entry.reps} repetições máximas` : "Repetições não informadas"}</small></div>)}</div>}</div>}
        {bestLoads.length === 0 ? <div className="directory-empty"><Dumbbell /><p>Conclua um treino para ver suas cargas registradas aqui.</p></div> : bestLoads.map((item) => (
          <div className="history-row" key={item.exerciseName}><span>{item.exerciseName}</span><strong>{item.load > 0 ? `${item.load} kg` : "Sem carga"}</strong><small>{item.reps} rep · melhor carga</small></div>
        ))}
      </section>
      <article className="latest-assessment"><span>ALTURA REGISTRADA</span>{latestAssessment ? <><strong>{latestAssessment.height} cm</strong><p>{latestAssessment.notes || "Medidas registradas pela equipe."}</p></> : <><strong>Ainda não registrada</strong><p>Peça uma avaliação física à equipe da academia.</p></>}</article>
    </div>
  );
}

function Agenda() {
  const access = useAccess();
  const feedback = useFeedback();
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [reservationIds, setReservationIds] = useState<string[]>([]);
  const [waitlistClassIds, setWaitlistClassIds] = useState<string[]>([]);
  const [attendanceIds, setAttendanceIds] = useState<string[]>([]);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState(todayIso());
  useEffect(() => {
    if (!db) {
      const studentId = localStudentId(access.academyId, access.userId);
      setClasses(readLocalCollection<ClassRecord>(access.academyId, "classes").filter((item) => item.active));
      setReservationIds(readLocalCollection<{ classId: string; studentId: string; status: string }>(access.academyId, "reservations").filter((item) => item.studentId === studentId && item.status === "active").map((item) => item.classId));
      setWaitlistClassIds(readLocalCollection<ClassWaitlistRecord>(access.academyId, "classWaitlist").filter((item) => item.studentId === studentId && item.status === "active").map((item) => item.classId));
      setAttendanceIds(readLocalCollection<{ classId: string; studentId: string }>(access.academyId, "attendance").filter((item) => item.studentId === studentId).map((item) => item.classId));
      return;
    }
    const unsubscribeClasses = onSnapshot(collection(db, "academies", access.academyId, "classes"), (snapshot) => {
      setClasses(snapshot.docs.map((item) => { const data = item.data() as Partial<ClassRecord>; return { id: item.id, name: data.name ?? "Aula", instructor: data.instructor ?? "Equipe", date: data.date ?? "", time: data.time ?? "", capacity: Number(data.capacity ?? 10), reservedCount: typeof data.reservedCount === "number" ? Math.max(0, data.reservedCount) : undefined, active: data.active !== false, status: data.status === "cancelled" ? "cancelled" as const : "scheduled" as const, visibility: data.visibility === "selected" ? "selected" as const : "open" as const, selectedStudentIds: Array.isArray(data.selectedStudentIds) ? data.selectedStudentIds : [] }; }).filter((item) => item.active));
    });
    const reservationQuery = query(collection(db, "academies", access.academyId, "reservations"), where("studentId", "==", access.userId), where("status", "==", "active"));
    const unsubscribeReservations = onSnapshot(reservationQuery, (snapshot) => setReservationIds(snapshot.docs.map((item) => (item.data() as { classId: string }).classId)));
    const waitlistQuery = query(collection(db, "academies", access.academyId, "classWaitlist"), where("studentId", "==", access.userId), where("status", "==", "active"));
    const unsubscribeWaitlist = onSnapshot(waitlistQuery, (snapshot) => setWaitlistClassIds(snapshot.docs.map((item) => (item.data() as { classId: string }).classId)));
    const attendanceQuery = query(collection(db, "academies", access.academyId, "attendance"), where("studentId", "==", access.userId));
    const unsubscribeAttendance = onSnapshot(attendanceQuery, (snapshot) => setAttendanceIds(snapshot.docs.map((item) => (item.data() as { classId: string }).classId)));
    return () => { unsubscribeClasses(); unsubscribeReservations(); unsubscribeWaitlist(); unsubscribeAttendance(); };
  }, [access.academyId, access.userId]);

  async function reserve(item: ClassRecord) {
    if (!db) {
      const studentId = localStudentId(access.academyId, access.userId);
      const reservations = readLocalCollection<{ id: string; classId: string; studentId: string; status: string }>(access.academyId, "reservations");
      const reservedCount = reservations.filter((reservation) => reservation.classId === item.id && reservation.status === "active").length;
      if (reservedCount >= item.capacity) { feedback("Essa aula está lotada."); return; }
      writeLocalCollection(access.academyId, "reservations", [...reservations, { id: `local-reservation-${Date.now()}`, classId: item.id, studentId, status: "active" }]);
      const nextClasses = readLocalCollection<ClassRecord>(access.academyId, "classes").map((current) => current.id === item.id ? { ...current, reservedCount: reservedCount + 1 } : current);
      writeLocalCollection(access.academyId, "classes", nextClasses);
      const waitlists = readLocalCollection<ClassWaitlistRecord>(access.academyId, "classWaitlist");
      writeLocalCollection(access.academyId, "classWaitlist", waitlists.filter((entry) => !(entry.classId === item.id && entry.studentId === studentId && entry.status === "active")));
      setWaitlistClassIds((current) => current.filter((id) => id !== item.id));
      setReservationIds((current) => [...current, item.id]);
      feedback("Reserva confirmada no modo local.");
      return;
    }
    try {
      if (!functions) throw new Error("Função de reservas indisponível.");
      const reserveClass = httpsCallable(functions, "reserveClass");
      const result = await reserveClass({ academyId: access.academyId, classId: item.id });
      const payload = result.data as { alreadyReserved?: boolean };
      if (payload.alreadyReserved) { feedback("Você já está inscrito nesta aula."); return; }
      feedback("Reserva confirmada.");
    } catch (error) { feedback(error instanceof Error && error.message.includes("lotada") ? "Essa aula está lotada." : "Não foi possível reservar esta aula."); }
  }

  async function cancel(item: ClassRecord) {
    if (!db) {
      const studentId = localStudentId(access.academyId, access.userId);
      const reservations = readLocalCollection<{ id: string; classId: string; studentId: string; status: string }>(access.academyId, "reservations");
      const canceled = reservations.some((reservation) => reservation.classId === item.id && reservation.studentId === studentId && reservation.status === "active");
      const nextReservations = reservations.map((reservation) => reservation.classId === item.id && reservation.studentId === studentId && reservation.status === "active" ? { ...reservation, status: "canceled" } : reservation);
      let reservedCount = nextReservations.filter((reservation) => reservation.classId === item.id && reservation.status === "active").length;
      writeLocalCollection(access.academyId, "reservations", nextReservations);
      const waitlists = readLocalCollection<ClassWaitlistRecord>(access.academyId, "classWaitlist");
      const nextWaitlist = waitlists.filter((entry) => entry.classId === item.id && entry.status === "active").sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER))[0];
      if (nextWaitlist) {
        nextReservations.push({ id: `local-reservation-${Date.now()}-waitlist`, classId: item.id, studentId: nextWaitlist.studentId, status: "active" });
        writeLocalCollection(access.academyId, "reservations", nextReservations);
        writeLocalCollection(access.academyId, "classWaitlist", waitlists.map((entry) => entry.id === nextWaitlist.id ? { ...entry, status: "promoted" as const } : entry));
        reservedCount += 1;
      }
      const nextClasses = readLocalCollection<ClassRecord>(access.academyId, "classes").map((current) => current.id === item.id ? { ...current, reservedCount } : current);
      writeLocalCollection(access.academyId, "classes", nextClasses);
      setReservationIds((current) => current.filter((id) => id !== item.id));
      feedback(canceled ? "Reserva cancelada no modo local." : "Essa reserva já estava cancelada.");
      return;
    }
    try {
      if (!functions) throw new Error("Função de reservas indisponível.");
      const cancelClassReservation = httpsCallable(functions, "cancelClassReservation");
      await cancelClassReservation({ academyId: access.academyId, classId: item.id });
      feedback("Reserva cancelada.");
    } catch { feedback("Não foi possível cancelar a reserva."); }
  }

  async function joinWaitlist(item: ClassRecord) {
    if (!db) {
      const studentId = localStudentId(access.academyId, access.userId);
      const waitlists = readLocalCollection<ClassWaitlistRecord>(access.academyId, "classWaitlist");
      if (waitlists.some((entry) => entry.classId === item.id && entry.studentId === studentId && entry.status === "active")) { feedback("Você já está na lista de espera."); return; }
      const reservations = readLocalCollection<{ classId: string; studentId: string; status: string }>(access.academyId, "reservations");
      const reservedCount = reservations.filter((reservation) => reservation.classId === item.id && reservation.status === "active").length;
      if (reservedCount < item.capacity) { feedback("Ainda há vaga. Faça a reserva diretamente."); return; }
      const position = waitlists.filter((entry) => entry.classId === item.id && entry.status === "active").length + 1;
      const entry: ClassWaitlistRecord = { id: `local-waitlist-${Date.now()}`, classId: item.id, className: item.name, studentId, studentName: accountName(access.user.displayName, access.user.email), status: "active", position };
      writeLocalCollection(access.academyId, "classWaitlist", [...waitlists, entry]);
      setWaitlistClassIds((current) => [...current, item.id]);
      feedback(`Você entrou na lista de espera em ${position}º lugar.`);
      return;
    }
    try {
      if (!functions) throw new Error("Função de lista de espera indisponível.");
      const join = httpsCallable(functions, "joinClassWaitlist");
      const result = await join({ academyId: access.academyId, classId: item.id });
      const payload = result.data as { alreadyWaiting?: boolean; position?: number };
      feedback(payload.alreadyWaiting ? "Você já está na lista de espera." : `Você entrou na lista de espera em ${payload.position ?? ""}º lugar.`);
    } catch (error) { feedback(error instanceof Error && error.message.includes("Ainda há vaga") ? "Ainda há vaga. Faça a reserva diretamente." : "Não foi possível entrar na lista de espera."); }
  }

  async function leaveWaitlist(item: ClassRecord) {
    if (!db) {
      const studentId = localStudentId(access.academyId, access.userId);
      const waitlists = readLocalCollection<ClassWaitlistRecord>(access.academyId, "classWaitlist");
      writeLocalCollection(access.academyId, "classWaitlist", waitlists.map((entry) => entry.classId === item.id && entry.studentId === studentId && entry.status === "active" ? { ...entry, status: "canceled" as const } : entry));
      setWaitlistClassIds((current) => current.filter((id) => id !== item.id));
      feedback("Você saiu da lista de espera.");
      return;
    }
    try {
      if (!functions) throw new Error("Função de lista de espera indisponível.");
      const leave = httpsCallable(functions, "leaveClassWaitlist");
      await leave({ academyId: access.academyId, classId: item.id });
      feedback("Você saiu da lista de espera.");
    } catch { feedback("Não foi possível sair da lista de espera."); }
  }

  async function checkIn(item: ClassRecord) {
    if (!reservationIds.includes(item.id) || attendanceIds.includes(item.id)) return;
    if (!db) {
      const studentId = localStudentId(access.academyId, access.userId);
      const attendance = readLocalCollection<{ id: string; classId: string; studentId: string }>(access.academyId, "attendance");
      writeLocalCollection(access.academyId, "attendance", [...attendance, { id: `local-attendance-${Date.now()}`, classId: item.id, studentId }]);
      setAttendanceIds((current) => [...current, item.id]);
      feedback("Presença registrada no modo local.");
      return;
    }
    try {
      await addDoc(collection(db, "academies", access.academyId, "attendance"), { classId: item.id, className: item.name, studentId: access.userId, studentName: accountName(access.user.displayName, access.user.email), date: item.date, time: item.time, createdAt: serverTimestamp() });
      feedback("Presença registrada.");
    } catch { feedback("Não foi possível registrar sua presença."); }
  }

  const visibleClasses = classes.filter((item) => item.visibility !== "selected" || reservationIds.includes(item.id));
  const calendarYear = calendarMonth.getFullYear();
  const calendarMonthIndex = calendarMonth.getMonth();
  const firstWeekday = (new Date(calendarYear, calendarMonthIndex, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(calendarYear, calendarMonthIndex + 1, 0).getDate();
  const calendarCellCount = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  const calendarCells = Array.from({ length: calendarCellCount }, (_, index) => {
    const dayNumber = index - firstWeekday + 1;
    return dayNumber >= 1 && dayNumber <= daysInMonth ? new Date(calendarYear, calendarMonthIndex, dayNumber) : null;
  });
  const localDateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const selectedClasses = (selectedDate ? visibleClasses.filter((item) => item.date === selectedDate) : [...visibleClasses]).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`) || compareText(a.name, b.name));
  const selectedDateLabel = selectedDate ? new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" }).format(new Date(`${selectedDate}T12:00:00`)) : "Todas as aulas";
  function classStatus(item: ClassRecord, reserved: boolean) {
    if (item.status === "cancelled") return { key: "cancelled", label: "CANCELADA" };
    const timestamp = Date.parse(`${item.date}T${item.time || "23:59"}`);
    if (Number.isFinite(timestamp) && timestamp < Date.now()) return { key: "completed", label: "CONCLUÍDA" };
    if (reserved) return { key: "reserved", label: "RESERVADA" };
    if (waitlistClassIds.includes(item.id)) return { key: "waitlist", label: "LISTA DE ESPERA" };
    if (typeof item.reservedCount === "number" && item.reservedCount >= item.capacity) return { key: "full", label: "LOTADA" };
    return { key: "available", label: "DISPONÍVEL" };
  }
  return (
    <div className="student-view">
      <PageIntro kicker="AULAS E RESERVAS" title="Sua agenda" copy="Organize a semana sem perder o ritmo." />
      <section className="agenda-calendar" aria-label="Calendário mensal da academia">
        <div className="agenda-calendar-toolbar">
          <button type="button" aria-label="Mês anterior" onClick={() => setCalendarMonth(new Date(calendarYear, calendarMonthIndex - 1, 1))}><ChevronLeft /></button>
          <strong>{new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(calendarMonth)}</strong>
          <button type="button" aria-label="Próximo mês" onClick={() => setCalendarMonth(new Date(calendarYear, calendarMonthIndex + 1, 1))}><ChevronRight /></button>
          <button className="agenda-calendar-today" type="button" onClick={() => { const now = new Date(); setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1)); setSelectedDate(todayIso()); }}>Hoje</button>
        </div>
        <div className="agenda-calendar-weekdays" aria-hidden="true">{["SEG", "TER", "QUA", "QUI", "SEX", "SÁB", "DOM"].map((day) => <span key={day}>{day}</span>)}</div>
        <div className="agenda-calendar-grid">{calendarCells.map((day, index) => {
          if (!day) return <span className="agenda-calendar-empty" key={`empty-${index}`} aria-hidden="true" />;
          const dateKey = localDateKey(day);
          const hasClass = visibleClasses.some((item) => item.date === dateKey);
          const isToday = dateKey === todayIso();
          const isSelected = dateKey === selectedDate;
          return <button type="button" className={`${isSelected ? "is-selected " : ""}${isToday ? "is-today " : ""}${hasClass ? "has-class" : ""}`} key={dateKey} onClick={() => setSelectedDate(dateKey)}><span>{day.getDate()}</span>{hasClass && <i aria-label="Há aulas neste dia" />}</button>;
        })}</div>
        <div className="agenda-calendar-legend"><span><i className="legend-today" /> Hoje</span><span><i className="legend-class" /> Aula disponível</span></div>
      </section>
      <div className="agenda-selected-heading"><small>AULAS DO DIA</small><strong>{selectedDateLabel}</strong></div>
      {selectedClasses.length === 0 ? <div className="empty-agenda"><CalendarDays /><h3>{visibleClasses.length === 0 ? "Nenhuma aula disponível" : "Nenhuma aula neste dia"}</h3><p>{visibleClasses.length === 0 ? "As próximas turmas da academia aparecerão aqui." : "Escolha outra data no calendário para consultar as aulas."}</p></div> : selectedClasses.map((item) => { const reserved = reservationIds.includes(item.id); const checkedIn = attendanceIds.includes(item.id); const status = classStatus(item, reserved); const isCompleted = status.key === "completed"; const isCancelled = status.key === "cancelled"; const isFull = status.key === "full"; const isWaitlist = status.key === "waitlist"; const spotsLeft = typeof item.reservedCount === "number" ? Math.max(0, item.capacity - item.reservedCount) : item.capacity; return <article className="class-card" key={item.id}><div className="class-time"><strong>{item.time}</strong><span>{isCancelled ? "Sem reservas" : isFull || isWaitlist ? "Sem vagas" : `${spotsLeft} ${spotsLeft === 1 ? "vaga" : "vagas"}`}</span></div><div><div className="class-card-heading"><small>{item.name.toUpperCase()}</small><span className={`agenda-class-status ${status.key}`}>{status.label}</span></div><h2>{item.name}</h2><p>{item.instructor} · {item.date}</p></div><div className="class-card-actions"><button disabled={isCompleted || isCancelled} onClick={() => { if (isCompleted || isCancelled) return; if (reserved) void cancel(item); else if (isWaitlist) void leaveWaitlist(item); else if (isFull) void joinWaitlist(item); else void reserve(item); }}>{isCancelled ? "Aula cancelada" : isCompleted ? "Aula encerrada" : reserved ? "Cancelar reserva" : isWaitlist ? "Sair da lista" : isFull ? "Entrar na lista de espera" : "Reservar"}</button>{reserved && !isCompleted && !isCancelled && <button className="secondary-action" disabled={checkedIn} onClick={() => void checkIn(item)}>{checkedIn ? "Presença registrada" : "Registrar presença"}</button>}</div></article>; })}
    </div>
  );
}

function PasswordUpdateForm() {
  const access = useAccess();
  const feedback = useFeedback();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const hasPasswordAccess = access.user.providerData?.some((provider) => provider.providerId === "password") === true;
  const socialProvider = access.user.providerData?.find((provider) => ["microsoft.com", "google.com", "facebook.com"].includes(provider.providerId))?.providerId;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || !access.user.email) {
      feedback("A troca de senha fica disponível no acesso real da academia.");
      return;
    }
    if (newPassword.length < 10 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      feedback("Use uma senha com ao menos 10 caracteres, incluindo letras e números.");
      return;
    }
    if (newPassword !== confirmation) {
      feedback("A confirmação da nova senha não confere.");
      return;
    }
    setSubmitting(true);
    try {
      await reauthenticateWithCredential(access.user, EmailAuthProvider.credential(access.user.email, currentPassword));
      await updatePassword(access.user, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmation("");
      feedback("Senha atualizada com segurança.");
    } catch (error) {
      const code = (error as { code?: string }).code;
      feedback(code === "auth/wrong-password" || code === "auth/invalid-credential"
        ? "A senha atual não confere."
        : "Não foi possível atualizar a senha. Entre novamente e tente de novo.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!hasPasswordAccess) {
    const providerDescription = socialProvider === "microsoft.com" ? "a Microsoft" : socialProvider === "google.com" ? "o Google" : socialProvider === "facebook.com" ? "o Facebook" : "um provedor externo";
    const title = socialProvider === "microsoft.com" ? "Entrada pela Microsoft" : socialProvider === "google.com" ? "Entrada pelo Google" : socialProvider === "facebook.com" ? "Entrada pelo Facebook" : "Acesso sem senha local";
    return <div className="password-access-note"><strong>{title}</strong><span>Esta conta usa {providerDescription} e não possui uma senha separada no Orquestra Fit.</span></div>;
  }

  return <form className="password-update-form" onSubmit={submit}>
    <strong>Atualizar senha</strong>
    <span>Use uma senha nova com pelo menos 10 caracteres, letras e números.</span>
    <label>Senha atual<input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" required /></label>
    <label>Nova senha<input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={10} required /></label>
    <label>Confirmar nova senha<input type="password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="new-password" minLength={10} required /></label>
    <button className="detail-save" type="submit" disabled={submitting}>{submitting ? "Atualizando..." : "Atualizar senha"}</button>
  </form>;
}

function Profile({ onNavigate, theme, onThemeChange }: { onNavigate: (tab: StudentTab) => void; theme: Theme; onThemeChange: (theme: Theme) => void }) {
  const access = useAccess();
  const profile = useRegisteredProfile();
  const rank = useStudentApprovedRank();
  const [openPanel, setOpenPanel] = useState<string | null>(null);
  const links = [
    { icon: User, label: "Dados pessoais" },
    { icon: House, label: "Minha academia" },
    { icon: WalletCards, label: "Plano e mensalidades" },
    { icon: Activity, label: "Avaliações físicas" },
    { icon: ShieldCheck, label: "Privacidade e segurança" },
    { icon: Palette, label: "Aparência" },
  ];
  function handleLink(label: string) {
    if (label === "Avaliações físicas") {
      onNavigate("evolucao");
      return;
    }
    setOpenPanel((current) => current === label ? null : label);
  }
  return (
    <div className="student-view profile-view">
      <div className="profile-identity"><StudentProfilePhoto profile={profile} rank={rank} /><small>ALUNO</small><h1>{accountName(profile?.name || profile?.displayName || access.user.displayName, access.user.email)}</h1><p>Conta vinculada à academia</p></div>
      {links.map(({ icon: Icon, label }) => <div key={label}><button className="profile-link" type="button" onClick={() => handleLink(label)}><Icon /><span>{label}</span><ChevronRight className={openPanel === label ? "profile-chevron-open" : ""} /></button>{openPanel === label && <div className="profile-detail-card">{label === "Dados pessoais" && <><strong>{accountName(access.user.displayName, access.user.email)}</strong><span>{access.user.email?.endsWith("@accounts.orquestra-fit.local") ? `Login: ${access.user.displayName ?? "usuário da academia"}` : access.user.email || "E-mail não informado"}</span><small>Esses dados são vinculados à sua conta da academia.</small></>}{label === "Minha academia" && <StudentAcademyPanel />}{label === "Plano e mensalidades" && <StudentPlanPanel />}{label === "Privacidade e segurança" && <><strong>Acesso protegido</strong><span>O acesso é protegido pelo Firebase. Sua senha nunca é salva no aplicativo.</span><PasswordUpdateForm /></>}{label === "Aparência" && <><strong>Tema do ambiente</strong><ThemeSwitcher theme={theme} onChange={onThemeChange} /></>}</div>}</div>)}
      <InstallAppButton />
      <div className="powered-by"><span>Plataforma</span><strong>Orquestra Fit</strong><small>acesso protegido por código</small></div>
      <button className="profile-link" type="button" onClick={() => void logout()}><ShieldCheck /><span>Sair com segurança</span><ChevronRight /></button>
    </div>
  );
}

type SessionExercise = Omit<WorkoutExerciseDetail, "exerciseId" | "sets" | "rest"> & { group: string; sets: number; rest: string; metricMode?: ExerciseMetricMode; gifLoading?: boolean };

function normalizeMachineQr(rawValue: string) {
  const value = rawValue.trim();
  try {
    const url = new URL(value);
    const code = url.searchParams.get("machine") || url.searchParams.get("maquina");
    if (code) return machineCode(code);
  } catch { /* O QR pode conter apenas o código interno. */ }
  return machineCode(value.replace(/^OF[|:/-]+/i, "").split("|").at(-1) || value);
}

function MachineQrReader({ exercises, onClose, onSelect }: { exercises: SessionExercise[]; onClose: () => void; onSelect: (index: number) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerRef = useRef<{ stop: () => void; destroy: () => void } | null>(null);
  const [manualCode, setManualCode] = useState("");
  const [scannedCode, setScannedCode] = useState("");
  const [cameraError, setCameraError] = useState("");
  const compatible = useMemo(() => exercises.map((exercise, index) => ({ exercise, index })).filter(({ exercise }) => {
    const code = exercise.machineCode || machineCode(exercise.equipmentName || equipmentForExercise(exercise.name));
    return scannedCode && code === scannedCode;
  }), [exercises, scannedCode]);

  useEffect(() => {
    let disposed = false;
    async function startScanner() {
      if (!videoRef.current) return;
      try {
        const { default: QrScanner } = await import("qr-scanner");
        if (disposed || !videoRef.current) return;
        const scanner = new QrScanner(videoRef.current, (result) => setScannedCode(normalizeMachineQr(typeof result === "string" ? result : result.data)), {
          preferredCamera: "environment",
          highlightScanRegion: true,
          highlightCodeOutline: true,
          returnDetailedScanResult: true,
        });
        scannerRef.current = scanner;
        await scanner.start();
      } catch {
        setCameraError("Não foi possível abrir a câmera. Digite o código impresso abaixo do QR.");
      }
    }
    void startScanner();
    return () => {
      disposed = true;
      scannerRef.current?.stop();
      scannerRef.current?.destroy();
    };
  }, []);

  function submitManual(event: React.FormEvent) {
    event.preventDefault();
    if (manualCode.trim()) setScannedCode(normalizeMachineQr(manualCode));
  }

  return <div className="machine-reader-backdrop" role="dialog" aria-modal="true" aria-label="Leitor de QR da máquina">
    <section className="machine-reader">
      <header><div><small>ESTAÇÃO INTELIGENTE</small><h2>Qual é esta máquina?</h2></div><button type="button" aria-label="Fechar leitor" onClick={onClose}><X /></button></header>
      {!scannedCode && <><div className="machine-camera"><video ref={videoRef} muted playsInline /><span><QrCode /> Aponte para o QR da máquina</span></div>{cameraError && <p className="machine-camera-error">{cameraError}</p>}</>}
      <form className="machine-code-form" onSubmit={submitManual}><label>Código da máquina<input value={manualCode} onChange={(event) => setManualCode(event.target.value)} placeholder="Ex.: leg-press-45" /></label><button type="submit">Consultar</button></form>
      {scannedCode && <div className="machine-result"><small>MÁQUINA IDENTIFICADA</small><h3>{compatible[0]?.exercise.equipmentName || scannedCode.replace(/-/g, " ")}</h3>{compatible.length ? <><p>Exercícios disponíveis no seu treino:</p>{compatible.map(({ exercise, index }) => <button type="button" key={`${exercise.name}-${index}`} onClick={() => onSelect(index)}><Dumbbell /><span><strong>{exercise.name}</strong><small>{exercise.sets} séries · {exercise.reps} repetições</small></span><ChevronRight /></button>)}</> : <p>Nenhum exercício do seu treino atual usa esta máquina.</p>}<button className="machine-scan-again" type="button" onClick={() => setScannedCode("")}>Ler outro QR</button></div>}
    </section>
  </div>;
}

function WorkoutSession({ workout, onBack, onCompleted }: { workout?: WorkoutRecord; onBack: () => void; onCompleted: () => void }) {
  const access = useAccess();
  const feedback = useFeedback();
  const persistedProgress = useMemo(() => typeof window === "undefined" ? null : progressForWorkout(readWorkoutProgress(access.academyId, access.userId), workout?.id, workoutExerciseKey(workout)), [access.academyId, access.userId, workout]);
  const [clock] = useState(() => createSessionClock(persistedProgress?.seconds ?? 0));
  const [completedSets, setCompletedSets] = useState<string[]>(() => persistedProgress?.completedSets ?? []);
  const [machineReaderOpen, setMachineReaderOpen] = useState(false);
  const [setValues, setSetValues] = useState<Record<string, { load: string; reps: string }>>(() => persistedProgress?.setValues ?? {});
  const [saving, setSaving] = useState(false);
  const [anatomyExercise, setAnatomyExercise] = useState<ExerciseAnatomyData | null>(null);
  const [anatomyProfile, setAnatomyProfile] = useState<"masculino" | "feminino">("masculino");
  const [bodyWeightKg, setBodyWeightKg] = useState<number | null>(null);
  const [exerciseMedia, setExerciseMedia] = useState<Record<string, Pick<ExerciseRecord, "name" | "gifUrl" | "gifMaleUrl" | "gifFemaleUrl" | "gifMalePath" | "gifFemalePath" | "gifPath" | "gifOptimizedUrl" | "gifOptimizedPath" | "gifMaleOptimizedUrl" | "gifMaleOptimizedPath" | "gifFemaleOptimizedUrl" | "gifFemaleOptimizedPath">>>({});
  const [gifPreparation, setGifPreparation] = useState<Record<string, "loading" | "ready" | "failed">>({});
  const sessionMounted = useRef(true);
  const [openExerciseIndex, setOpenExerciseIndex] = useState<number | null>(() => persistedProgress?.openIndex ?? null);
  const [restTimer, setRestTimer] = useState<WorkoutProgress["rest"]>(() => persistedProgress?.rest ?? null);
  const [completionSummary, setCompletionSummary] = useState<WorkoutCompletionSummary | null>(null);
  const closeAnatomy = useCallback(() => setAnatomyExercise(null), []);
  useEffect(() => () => { sessionMounted.current = false; }, []);
  const exerciseIdsKey = workoutExerciseKey(workout);
  const exercises = useMemo<SessionExercise[]>(() => workout?.exerciseDetails?.length ? workout.exerciseDetails.map((exercise) => { const currentMedia = exerciseMedia[exercise.exerciseId] ?? {}; const metricMode = exerciseMetricLabels(exercise).mode; const defaults = defaultExerciseDetails(exercise); const merged = { ...exercise, ...currentMedia, name: exercise.name }; const directGif = exerciseGifSource(merged, anatomyProfile); const hasStoredGif = Boolean(merged.gifPath || merged.gifMalePath || merged.gifFemalePath || currentMedia.gifPath); const preparation = gifPreparation[exercise.exerciseId]; const gifLoading = Boolean(db && functions && hasStoredGif && !directGif && !merged.gifOptimizedUrl && !merged.gifMaleOptimizedUrl && !merged.gifFemaleOptimizedUrl && preparation !== "failed"); return { name: exercise.name, comboId: exercise.comboId, method: exercise.method, group: exercise.muscleGroup || "Treino", secondaryMuscles: exercise.secondaryMuscles, anatomyRegion: exercise.anatomyRegion, bodyRegion: exercise.bodyRegion, instructions: exercise.instructions, videoUrl: exercise.videoUrl, gifUrl: directGif, gifLoading, equipmentName: exercise.equipmentName || equipmentForExercise(exercise.name), machineCode: exercise.machineCode, metricMode, sets: Number(exercise.sets) || Number(defaults.sets) || 1, reps: exercise.reps || defaults.reps, load: exercise.load || defaults.load, rest: `${exercise.rest || defaults.rest} s` }; }) : workoutPlan.map((exercise) => ({ ...exercise, metricMode: exerciseMetricLabels(exercise).mode })), [workout, exerciseMedia, anatomyProfile, gifPreparation]);
  const totalSets = exercises.reduce((sum, item) => sum + item.sets, 0);
  const previousExecutions = useStudentWorkoutExecutions();
  const previousSets = useMemo(() => {
    const latest = previousExecutions.filter((execution) => execution.workoutId === workout?.id).sort((a, b) => workoutExecutionTime(b.completedAt) - workoutExecutionTime(a.completedAt))[0];
    return Object.fromEntries((latest?.sets ?? []).map((item) => [item.exerciseName, { load: item.load, reps: item.reps }]));
  }, [previousExecutions, workout?.id]);
  useEffect(() => {
    if (completionSummary) clock.stop();
  }, [completionSummary, clock]);
  useEffect(() => {
    if (!workout) return;
    // Treino concluído e registrado: apaga, para não reabrir e gravar duas vezes.
    if (completionSummary) { writeWorkoutProgress(access.academyId, access.userId, null); return; }
    const persist = () => writeWorkoutProgress(access.academyId, access.userId, { workoutId: workout.id, exerciseKey: exerciseIdsKey, completedSets, setValues, seconds: clock.getSeconds(), openIndex: openExerciseIndex, rest: restTimer, open: true, savedAt: Date.now() });
    persist();
    const timer = window.setInterval(persist, 5000);
    window.addEventListener("pagehide", persist);
    return () => { window.clearInterval(timer); window.removeEventListener("pagehide", persist); };
  }, [access.academyId, access.userId, completedSets, completionSummary, exerciseIdsKey, openExerciseIndex, restTimer, setValues, workout, clock]);
  useEffect(() => {
    const studentId = localStudentId(access.academyId, access.userId);
    const setProfile = (value?: string) => setAnatomyProfile(value === "feminino" ? "feminino" : "masculino");
    if (!db) {
      setProfile(readLocalCollection<RegisteredStudent>(access.academyId, "students").find((student) => student.id === studentId)?.anatomyProfile);
      return;
    }
    return onSnapshot(doc(db, "academies", access.academyId, "students", studentId), (snapshot) => setProfile(snapshot.data()?.anatomyProfile));
  }, [access.academyId, access.userId]);
  useEffect(() => {
    const studentId = localStudentId(access.academyId, access.userId);
    const setLatestWeight = (items: AssessmentRecord[]) => {
      const latest = [...items].filter((item) => item.studentId === studentId).sort((a, b) => b.date.localeCompare(a.date))[0];
      const weight = Number(String(latest?.weight ?? "").replace(",", "."));
      setBodyWeightKg(Number.isFinite(weight) && weight > 0 ? weight : null);
    };
    if (!db) {
      setLatestWeight(readLocalCollection<AssessmentRecord>(access.academyId, "assessments"));
      return;
    }
    return onSnapshot(query(collection(db, "academies", access.academyId, "assessments"), where("studentId", "==", studentId)), (snapshot) => {
      setLatestWeight(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<AssessmentRecord, "id">) })));
    });
  }, [access.academyId, access.userId]);
  useEffect(() => {
    const exerciseIds = Array.from(new Set(exerciseIdsKey.split("|").filter(Boolean)));
    if (!db) {
      const exerciseIdSet = new Set(exerciseIds);
      setExerciseMedia(Object.fromEntries(readLocalCollection<ExerciseRecord>(access.academyId, "exercises")
        .filter((exercise) => exerciseIdSet.size === 0 || exerciseIdSet.has(exercise.id))
        .map((exercise) => [exercise.id, { name: exercise.name, gifUrl: exercise.gifUrl, gifMaleUrl: exercise.gifMaleUrl, gifFemaleUrl: exercise.gifFemaleUrl, gifPath: exercise.gifPath, gifMalePath: exercise.gifMalePath, gifFemalePath: exercise.gifFemalePath, gifOptimizedUrl: exercise.gifOptimizedUrl, gifOptimizedPath: exercise.gifOptimizedPath, gifMaleOptimizedUrl: exercise.gifMaleOptimizedUrl, gifMaleOptimizedPath: exercise.gifMaleOptimizedPath, gifFemaleOptimizedUrl: exercise.gifFemaleOptimizedUrl, gifFemaleOptimizedPath: exercise.gifFemaleOptimizedPath }])));
      return;
    }
    if (!exerciseIds.length) {
      setExerciseMedia({});
      return;
    }
    const mediaById = new Map<string, Pick<ExerciseRecord, "name" | "gifUrl" | "gifMaleUrl" | "gifFemaleUrl" | "gifPath" | "gifMalePath" | "gifFemalePath" | "gifOptimizedUrl" | "gifOptimizedPath" | "gifMaleOptimizedUrl" | "gifMaleOptimizedPath" | "gifFemaleOptimizedUrl" | "gifFemaleOptimizedPath">>();
    const unsubscribers = [] as Array<() => void>;
    for (let start = 0; start < exerciseIds.length; start += 30) {
      const chunk = exerciseIds.slice(start, start + 30);
      unsubscribers.push(onSnapshot(query(collection(db, "academies", access.academyId, "exercises"), where(documentId(), "in", chunk)), (snapshot) => {
        snapshot.docs.forEach((item) => {
          const data = item.data() as Omit<ExerciseRecord, "id">;
          mediaById.set(item.id, { name: data.name ?? "Exercício", gifUrl: data.gifUrl, gifMaleUrl: data.gifMaleUrl, gifFemaleUrl: data.gifFemaleUrl, gifPath: data.gifPath, gifMalePath: data.gifMalePath, gifFemalePath: data.gifFemalePath, gifOptimizedUrl: data.gifOptimizedUrl, gifOptimizedPath: data.gifOptimizedPath, gifMaleOptimizedUrl: data.gifMaleOptimizedUrl, gifMaleOptimizedPath: data.gifMaleOptimizedPath, gifFemaleOptimizedUrl: data.gifFemaleOptimizedUrl, gifFemaleOptimizedPath: data.gifFemaleOptimizedPath });
        });
        setExerciseMedia(Object.fromEntries(mediaById));
      }));
    }
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [access.academyId, exerciseIdsKey]);
  useEffect(() => {
    if (!workout || !storage || !workout.exerciseDetails?.length) return;
    let active = true;
    const details = workout.exerciseDetails;
    void Promise.all(details.map(async (detail) => {
      const current = exerciseMedia[detail.exerciseId] ?? {};
      const merged = { ...detail, ...current, name: detail.name };
      if (merged.gifUrl || merged.gifMaleUrl || merged.gifFemaleUrl || merged.gifOptimizedUrl || merged.gifMaleOptimizedUrl || merged.gifFemaleOptimizedUrl) return null;
      const resolved = await resolveExerciseGifMedia(merged);
      const media = Object.fromEntries(Object.entries(resolved).filter(([, value]) => Boolean(value))) as Partial<ExerciseGifFields>;
      return Object.keys(media).length ? { id: detail.exerciseId, media } : null;
    })).then((resolved) => {
      if (!active) return;
      const additions = resolved.filter((item): item is { id: string; media: Partial<ExerciseGifFields> } => Boolean(item));
      if (!additions.length) return;
      setExerciseMedia((current) => {
        const next = { ...current };
        let changed = false;
        additions.forEach(({ id, media }) => {
          const previous = next[id] ?? {};
          const merged = { ...previous, ...media };
          if (JSON.stringify(previous) !== JSON.stringify(merged)) {
            next[id] = merged;
            changed = true;
          }
        });
        return changed ? next : current;
      });
    });
    return () => { active = false; };
  }, [exerciseMedia, workout]);
  useEffect(() => {
    if (!db || !functions || !workout) return;
    const targetIndex = openExerciseIndex ?? 0;
    const detail = workout.exerciseDetails?.[targetIndex];
    if (!detail?.exerciseId) return;
    const currentMedia = exerciseMedia[detail.exerciseId] ?? {};
    const merged = { ...detail, ...currentMedia };
    const sourcePath = anatomyProfile === "feminino" ? (merged.gifFemalePath || merged.gifPath) : (merged.gifMalePath || merged.gifPath);
    const optimizedUrl = anatomyProfile === "feminino" ? (merged.gifFemaleOptimizedUrl || merged.gifOptimizedUrl) : (merged.gifMaleOptimizedUrl || merged.gifOptimizedUrl);
    if (!sourcePath || optimizedUrl || gifPreparation[detail.exerciseId]) return;
    setGifPreparation((current) => ({ ...current, [detail.exerciseId]: "loading" }));
    const prepare = httpsCallable<{ academyId: string; exerciseId: string; profile: "masculino" | "feminino" }, { ok: boolean; url: string; path: string; profile: "masculino" | "feminino" }>(functions, "prepareExerciseGif");
    void prepare({ academyId: access.academyId, exerciseId: detail.exerciseId, profile: anatomyProfile }).then(({ data }) => {
      if (!sessionMounted.current) return;
      const media = data.profile === "feminino"
        ? { gifFemaleOptimizedUrl: data.url, gifFemaleOptimizedPath: data.path }
        : { gifOptimizedUrl: data.url, gifOptimizedPath: data.path, gifMaleOptimizedUrl: data.url, gifMaleOptimizedPath: data.path };
      setExerciseMedia((current) => ({ ...current, [detail.exerciseId]: { ...current[detail.exerciseId], name: detail.name, ...media } }));
      setGifPreparation((current) => ({ ...current, [detail.exerciseId]: "ready" }));
    }).catch(() => {
      if (sessionMounted.current) setGifPreparation((current) => ({ ...current, [detail.exerciseId]: "failed" }));
    });
  }, [access.academyId, anatomyProfile, exerciseMedia, gifPreparation, openExerciseIndex, workout]);
  useEffect(() => {
    if (!restTimer) return;
    const timer = window.setTimeout(() => {
      setRestTimer((current) => current?.endsAt === restTimer.endsAt ? null : current);
      try { navigator.vibrate?.([220, 120, 220]); } catch { /* vibração indisponível */ }
      feedback("Descanso concluído. Bora para a próxima série.");
    }, Math.max(0, restTimer.endsAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [restTimer, feedback]);
  function startRest(exerciseIndex: number) {
    const configuredSeconds = Math.max(1, Number(String(exercises[exerciseIndex].rest).replace(/[^0-9]/g, "")) || 60);
    setRestTimer({ exerciseIndex, total: configuredSeconds, endsAt: Date.now() + configuredSeconds * 1000 });
  }
  function toggleSet(exerciseIndex: number, setIndex: number) {
    const id = `${exerciseIndex}-${setIndex}`;
    const done = completedSets.includes(id);
    const completedBefore = Array.from({ length: exercises[exerciseIndex].sets }).filter((_, index) => completedSets.includes(`${exerciseIndex}-${index}`)).length;
    setCompletedSets((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
    if (!done) {
      const step = comboStep(exercises, [...completedSets, id], exerciseIndex, setIndex);
      if (step?.rest === false) setRestTimer(null);
      else startRest(step?.restFrom ?? exerciseIndex);
      if (step && step.next !== null) {
        setOpenExerciseIndex(step.next);
        scrollToContent(`[data-workout-index="${step.next}"]`, true);
      } else if (completedBefore + 1 === exercises[exerciseIndex].sets) {
        const nextIndex = nextPendingExercise(exercises, [...completedSets, id], exerciseIndex);
        setOpenExerciseIndex(nextIndex);
        scrollToContent(nextIndex === null ? ".workout-dock-progress button" : `[data-workout-index="${nextIndex}"]`, true);
      }
    }
  }

  async function finishWorkout() {
    if (completedSets.length < totalSets || saving) return;
    const seconds = clock.getSeconds();
    const sets = exercises.flatMap((exercise, exerciseIndex) => Array.from({ length: exercise.sets }).map((_, setIndex) => {
      const id = `${exerciseIndex}-${setIndex}`;
      const value = setValues[id] ?? { load: exercise.load, reps: exercise.reps };
      return { exerciseName: exercise.name, setNumber: setIndex + 1, load: value.load, reps: value.reps, metricMode: exercise.metricMode };
    }));
    const maxLoad = sets.reduce((max, item) => item.metricMode === "strength" ? Math.max(max, Number(item.load.replace(",", ".")) || 0) : max, 0);
    const maxReps = sets.reduce((max, item) => Math.max(max, Number(item.reps.replace(",", ".")) || 0), 0);
    const totalVolume = sets.reduce((total, item) => {
      if (item.metricMode !== "strength") return total;
      const load = Number(item.load.replace(",", ".")) || 0;
      const reps = Number(item.reps.replace(",", ".")) || 0;
      return total + load * reps;
    }, 0);
    const previousExecution = previousExecutions.filter((execution) => execution.workoutId === workout?.id).sort((a, b) => workoutExecutionTime(b.completedAt) - workoutExecutionTime(a.completedAt))[0];
    const comparison = previousExecution ? {
      durationDelta: seconds - previousExecution.durationSeconds,
      volumeDelta: totalVolume > 0 && (previousExecution.totalVolume ?? 0) > 0 ? totalVolume - (previousExecution.totalVolume ?? 0) : undefined,
      maxLoadDelta: maxLoad > 0 && (previousExecution.maxLoad ?? 0) > 0 ? maxLoad - (previousExecution.maxLoad ?? 0) : undefined,
      repsDelta: maxReps > 0 && (previousExecution.maxReps ?? 0) > 0 ? maxReps - (previousExecution.maxReps ?? 0) : undefined,
    } : undefined;
    const calories = estimateWorkoutCalories(bodyWeightKg, seconds, exercises);
    const weekStart = new Date();
    weekStart.setHours(0, 0, 0, 0);
    weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
    const weekDoneBefore = previousExecutions.filter((execution) => workoutExecutionTime(execution.completedAt) >= weekStart.getTime()).length;
    const trainedToday = previousExecutions.some((execution) => dateKeyFromValue(execution.completedAt) === localDateKey(new Date()));
    const streakDays = currentWorkoutStreak(previousExecutions) + (trainedToday ? 0 : 1);
    const summary: WorkoutCompletionSummary = { durationSeconds: seconds, exerciseCount: exercises.length, calories, maxLoad, maxReps, totalVolume, comparison, maxMetricLabel: "Maior carga", maxMetricUnit: "kg", completedSets: completedSets.length, totalSets, weekDoneBefore, streakDays };
    if (!workout || !db) {
      if (workout) {
        const execution: WorkoutExecution = { id: `local-execution-${Date.now()}`, workoutId: workout.id, workoutName: workout.name, studentId: access.userId === "local-demo" ? localStudentId(access.academyId, access.userId) : access.userId, workoutRevision: workout.exerciseRevision ?? 1, durationSeconds: seconds, completedSets: completedSets.length, totalSets, sets, totalVolume, maxLoad, maxReps, calories, completedAt: new Date().toISOString() };
        const executions = readLocalCollection<WorkoutExecution>(access.academyId, "workoutExecutions");
        writeLocalCollection(access.academyId, "workoutExecutions", [execution, ...executions]);
      }
      setCompletionSummary(summary);
      return;
    }
    // Gestão e professor veem a área do aluno só como prévia: as regras do banco
    // aceitam execução apenas do próprio aluno, então mostramos o final sem gravar.
    if (access.role !== "student") {
      setCompletionSummary({ ...summary, preview: true });
      return;
    }
    setSaving(true);
    try {
      await addDoc(collection(db, "academies", access.academyId, "workoutExecutions"), {
        workoutId: workout.id,
        workoutName: workout.name,
        studentId: access.userId,
        workoutRevision: workout.exerciseRevision ?? 1,
        durationSeconds: seconds,
        completedSets: completedSets.length,
        totalSets,
        sets,
        totalVolume,
        maxLoad,
        maxReps,
        ...(calories ? { calories } : {}),
        completedAt: serverTimestamp(),
      });
      setCompletionSummary(summary);
    } catch (error) {
      // Mostra e registra o motivo real (ex.: firestore/permission-denied) em vez de um código aleatório.
      const rawCode = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
      const code = /^[a-z][a-z0-9_-]*$/i.test(rawCode) ? `firestore/${rawCode}` : errorReference(error);
      reportClientError("screen", code);
      feedback(`Não foi possível salvar este treino. Tente novamente. Código do erro: ${code}.`);
    } finally {
      setSaving(false);
    }
  }

  function currentPrescriptionValue(exerciseIndex: number, field: "load" | "reps", fallback: string) {
    const current = exercises[exerciseIndex];
    const values = Array.from({ length: current.sets }, (_, setIndex) => setValues[`${exerciseIndex}-${setIndex}`]?.[field] || fallback).filter(Boolean);
    const unique = Array.from(new Set(values));
    if (unique.length <= 2) return unique.join(" · ") || fallback;
    return `${unique[0]}–${unique[unique.length - 1]}`;
  }

  return <>
    <WorkoutSessionView
      name={displayWorkoutName(workout?.name ?? "Pernas e estabilidade")}
      clock={clock}
      exercises={exercises}
      completedSets={completedSets}
      openIndex={openExerciseIndex}
      setValues={setValues}
      restTimer={restTimer}
      saving={saving}
      previousSets={previousSets}
      onBack={onBack}
      onOpen={setOpenExerciseIndex}
      onToggleSet={toggleSet}
      onValueChange={(id, field, value, exercise) => {
        setSetValues((current) => ({ ...current, [id]: { load: current[id]?.load ?? exercise.load, reps: current[id]?.reps ?? exercise.reps, [field]: value } }));
        setAnatomyExercise((current) => current?.name === exercise.name ? { ...current, [field]: value } : current);
      }}
      onRest={startRest}
      onStopRest={() => setRestTimer(null)}
      onAnatomy={(index) => {
        const exercise = exercises[index];
        setAnatomyExercise({ name: exercise.name, primaryMuscle: exercise.anatomyRegion || exercise.group, secondaryMuscles: "secondaryMuscles" in exercise ? exercise.secondaryMuscles : undefined, anatomyProfile, sets: exercise.sets, reps: currentPrescriptionValue(index, "reps", exercise.reps), load: currentPrescriptionValue(index, "load", exercise.load), metricMode: exercise.metricMode, rest: exercise.rest });
      }}
      onScan={() => setMachineReaderOpen(true)}
      onFinish={() => void finishWorkout()}
    />
    {anatomyExercise && <ExerciseAnatomyView exercise={anatomyExercise} onClose={closeAnatomy} />}
     {machineReaderOpen && <MachineQrReader exercises={exercises as SessionExercise[]} onClose={() => setMachineReaderOpen(false)} onSelect={(index) => { setOpenExerciseIndex(index); setMachineReaderOpen(false); window.setTimeout(() => document.querySelectorAll(".workout-exercise")[index]?.scrollIntoView({ behavior: "smooth", block: "start" }), 80); }} />}
     {completionSummary && <WorkoutCompletionSummary workoutId={workout?.id} name={workout?.name ?? "Treino"} summary={completionSummary} onClose={onCompleted} />}
   </>;
 }

function WorkoutCompletionSummary({ workoutId, name, summary, onClose }: { workoutId?: string; name: string; summary: WorkoutCompletionSummary; onClose: () => void }) {
  const access = useAccess();
  const profile = useRegisteredProfile();
  const feedback = useFeedback();
  const [stage, setStage] = useState<"celebrate" | "share" | "summary">("celebrate");
  const { workouts: publishedWorkouts } = useStudentPublishedWorkouts();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [feedbackSaved, setFeedbackSaved] = useState(false);
  const [savingFeedback, setSavingFeedback] = useState(false);
  const studentName = accountName(profile?.name || profile?.displayName || access.user.displayName, access.user.email);
  const profilePhoto = profile?.photoUrl || access.user.photoURL || "";
  async function saveFeedback() {
    if (!rating) {
      feedback("Escolha uma nota de 1 a 5 estrelas para salvar sua avaliação.");
      return;
    }
    if (summary.preview) {
      feedback("Modo de visualização: a avaliação não é gravada.");
      return;
    }
    const trimmedComment = comment.trim();
    if (trimmedComment.length > 800) {
      feedback("O comentário pode ter no máximo 800 caracteres.");
      return;
    }
    const record: WorkoutFeedbackRecord = { id: `local-feedback-${Date.now()}`, workoutId: workoutId ?? "unknown", workoutName: name, studentId: access.userId, rating, comment: trimmedComment, createdAt: new Date().toISOString() };
    setSavingFeedback(true);
    try {
      if (!db) {
        const current = readLocalCollection<WorkoutFeedbackRecord>(access.academyId, "workoutFeedback");
        writeLocalCollection(access.academyId, "workoutFeedback", [record, ...current]);
      } else {
        await addDoc(collection(db, "academies", access.academyId, "workoutFeedback"), { workoutId: record.workoutId, workoutName: record.workoutName, studentId: record.studentId, rating: record.rating, comment: record.comment, createdAt: serverTimestamp() });
      }
      setFeedbackSaved(true);
      feedback("Avaliação salva. Obrigado por compartilhar sua evolução.");
    } catch {
      feedback("Não foi possível salvar sua avaliação. Tente novamente.");
    } finally {
      setSavingFeedback(false);
    }
  }
  if (stage === "celebrate") {
    const weekGoal = Math.max(1, Math.min(5, publishedWorkouts.filter((item) => !item.isLocked).length || 4));
    return <WorkoutCelebration firstName={firstName(profile?.name || profile?.displayName || access.user.displayName, access.user.email)} workoutName={displayWorkoutName(name)} durationLabel={formatWorkoutDuration(summary.durationSeconds)} completedSets={summary.completedSets} weekDoneBefore={summary.weekDoneBefore ?? 0} weekGoal={weekGoal} streakDays={summary.streakDays ?? 0} preview={summary.preview} onShare={() => setStage("share")} onContinue={() => setStage("summary")} />;
  }
  if (stage === "share") return <WorkoutShareCard workoutName={displayWorkoutName(name)} studentName={studentName} profilePhoto={profilePhoto} summary={summary} onClose={() => setStage("summary")} />;
  return <div className="workout-completion-backdrop" role="dialog" aria-modal="true" aria-labelledby="workout-completion-title">
    <section className="workout-completion-card"><div className="workout-completion-mark"><Trophy size={25} /></div><small>{summary.preview ? "MODO DE VISUALIZAÇÃO" : "CONQUISTA REGISTRADA"}</small><h2 id="workout-completion-title">Treino concluído</h2><p>{summary.preview ? `${displayWorkoutName(name)} não foi gravado: só o aluno registra treino.` : `${displayWorkoutName(name)} foi salvo no seu progresso pessoal.`}</p>
      <div className="workout-completion-metrics"><div><Clock3 size={17} /><small>Tempo total</small><strong>{formatWorkoutDuration(summary.durationSeconds)}</strong></div><div><Activity size={17} /><small>Séries concluídas</small><strong>{summary.completedSets}</strong></div>{summary.totalVolume > 0 && <div><Dumbbell size={17} /><small>Volume total</small><strong>{summary.totalVolume.toLocaleString("pt-BR")} kg</strong></div>}{typeof summary.calories === "number" && summary.calories > 0 && <div><Flame size={17} /><small>Calorias estimadas</small><strong>{summary.calories} kcal</strong></div>}{summary.maxLoad > 0 && <div><Dumbbell size={17} /><small>{summary.maxMetricLabel ?? "Maior carga"}</small><strong>{summary.maxLoad}{summary.maxMetricUnit ? ` ${summary.maxMetricUnit}` : " kg"}</strong></div>}</div>
      <p className="workout-completion-note">{summary.completedSets} de {summary.totalSets} séries {summary.preview ? "marcadas na prévia." : <>registradas. Este resultado aparecerá em <b>Sua evolução</b>.</>}</p>{summary.comparison && <div className="workout-completion-comparison"><small>COMPARAÇÃO COM O ÚLTIMO TREINO</small>{summary.comparison.volumeDelta !== undefined && <span>{summary.comparison.volumeDelta >= 0 ? "+" : "−"}{Math.abs(summary.comparison.volumeDelta).toLocaleString("pt-BR")} kg de volume</span>}{summary.comparison.maxLoadDelta !== undefined && <span>{summary.comparison.maxLoadDelta >= 0 ? "+" : "−"}{Math.abs(summary.comparison.maxLoadDelta)} kg na maior carga</span>}{summary.comparison.repsDelta !== undefined && <span>{summary.comparison.repsDelta >= 0 ? "+" : "−"}{Math.abs(summary.comparison.repsDelta)} repetições máximas</span>}{summary.comparison.durationDelta !== 0 && <span>{summary.comparison.durationDelta > 0 ? "+" : "−"}{formatWorkoutDuration(Math.abs(summary.comparison.durationDelta))} de duração</span>}</div>}{feedbackSaved ? <p className="workout-feedback-saved"><Check size={15} /> Avaliação registrada no seu histórico.</p> : <div className="workout-feedback"><div><small>COMO FOI ESTE TREINO?</small><span>Sua avaliação ajuda a acompanhar sua evolução.</span></div><div className="workout-rating" aria-label="Avalie este treino de 1 a 5 estrelas">{[1, 2, 3, 4, 5].map((value) => <button key={value} type="button" className={value <= rating ? "is-selected" : ""} aria-label={`${value} ${value === 1 ? "estrela" : "estrelas"}`} onClick={() => setRating(value)}>★</button>)}</div><textarea value={comment} onChange={(event) => setComment(event.target.value)} maxLength={800} placeholder="Comentário opcional sobre o treino" /><button type="button" className="workout-feedback-save" onClick={() => void saveFeedback()} disabled={savingFeedback}>{savingFeedback ? "Salvando..." : "Salvar avaliação"}</button></div>}<div className="workout-completion-actions"><button type="button" className="workout-share-open" onClick={() => setStage("share")}><Share2 />Compartilhar conquista</button><button type="button" className="detail-save" onClick={onClose}>Voltar para meus treinos</button></div>
    </section>
  </div>;
}

 const workspaceNav = [
  ["Visão geral", LayoutDashboard],
  ["Alunos", Users],
  ["Professores", UserRoundCheck],
  ["Financeiro", WalletCards],
  ["Estoque", Package],
  ["Treinos", Dumbbell],
  ["Imprimir treino", Printer],
  ["Aulas e reservas", CalendarDays],
  ["Avaliações", BarChart3],
  ["Cofre de erros", Bug],
] as const;

type RegisteredStudent = {
  id: string;
  userId?: string | null;
  name: string;
  email?: string | null;
  loginEmail?: string | null;
  username?: string | null;
  loginMethod?: StudentLoginMethod | null;
  loginIdentifier?: string | null;
  cpfLogin?: boolean;
  phone?: string | null;
  cpf?: string | null;
  birthDate?: string | null;
  plan: string;
  planId?: string | null;
  registrationFee?: number;
  address?: string | null;
  planPrice?: number | null;
  discountType?: "amount" | "percent" | null;
  discountValue?: number | null;
  weeklyVisitLimit?: number | null;
  dailyEntryLimit?: number | null;
  allowedWeekdays?: number[] | null;
  planInterval?: string | null;
  initialDueDate?: string | null;
  planEndsAt?: string | null;
  nextBillingDate?: string | null;
  accessBlocked?: boolean;
  controlIdAccessUnlimited?: boolean;
  accessOverrideChargeIds?: string[];
  joinedAt?: string | null;
  planStartedAt?: string | null;
  teacherId?: string | null;
  anatomyProfile?: "masculino" | "feminino";
  approvedRank?: StudentRank;
  rankApprovedAt?: unknown;
  rankApprovedBy?: string | null;
  rankReviewNote?: string | null;
  controlIdUserId?: number | null;
  controlIdGatewayId?: string | null;
  faceEnrolled?: boolean;
  controlIdSyncStatus?: "queued" | "synced" | string | null;
  lastAccessAt?: unknown;
  activationCodeId?: string | null;
  activationExpiresAt?: string | null;
  activationExpired?: boolean;
  pendingActivation?: boolean;
  registrationStatus?: "active" | "activation_pending" | "pending_completion" | "inactive" | "archived" | string;
  activationConfirmedAt?: unknown;
  archived?: boolean;
  active?: boolean;
};

type StudentLifecycleStatus = "active" | "activation_pending" | "pending_completion" | "inactive" | "archived";
function studentLifecycleStatus(student: Pick<RegisteredStudent, "registrationStatus" | "pendingActivation" | "archived" | "active">): StudentLifecycleStatus {
  if (student.archived || student.registrationStatus === "archived") return "archived";
  if (student.registrationStatus === "inactive" || student.active === false) return "inactive";
  if (student.registrationStatus === "pending_completion") return "pending_completion";
  if (student.pendingActivation || student.registrationStatus === "activation_pending") return "activation_pending";
  return "active";
}
function studentLifecycleLabel(status: StudentLifecycleStatus) {
  return status === "activation_pending" ? "Ativação pendente" : status === "pending_completion" ? "Aguardando cadastro" : status === "inactive" ? "Inativo" : status === "archived" ? "Arquivado" : "Ativo";
}
function controlIdStudentStatus(student: Pick<RegisteredStudent, "controlIdUserId" | "controlIdSyncStatus" | "faceEnrolled">) {
  if (Number.isInteger(student.controlIdUserId) && (student.controlIdSyncStatus === "synced" || student.controlIdSyncStatus === "linked")) {
    return student.faceEnrolled === true
      ? `Vinculada · ID ${student.controlIdUserId} · Face cadastrada`
      : `ID ${student.controlIdUserId} · Face pendente`;
  }
  if (student.controlIdSyncStatus === "queued" || student.controlIdSyncStatus === "pending_confirmation") return "Sincronização pendente";
  return "Não vinculada";
}
type InternalMessage = { id: string; studentId: string; senderId: string; senderName: string; body: string; createdAt?: unknown; expiresAt?: unknown };

type RegisteredTeacher = {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  cpf?: string | null;
  address?: string | null;
  birthDate?: string | null;
  cref?: string | null;
  specialty?: string | null;
  controlIdUserId?: number | null;
  controlIdSyncStatus?: "queued" | "synced" | string | null;
  active?: boolean;
};

function controlIdTeacherStatus(teacher: Pick<RegisteredTeacher, "controlIdUserId" | "controlIdSyncStatus">) {
  if (Number.isInteger(teacher.controlIdUserId) && (teacher.controlIdSyncStatus === "synced" || teacher.controlIdSyncStatus === "linked")) return `Vinculado · ID ${teacher.controlIdUserId}`;
  if (teacher.controlIdSyncStatus === "queued" || teacher.controlIdSyncStatus === "pending_confirmation") return "Sincronização pendente";
  return "Não vinculado";
}

function WorkspaceShell({ children, profile, theme, onThemeChange, onNewStudent }: { children: React.ReactNode; profile: "Gestão" | "Professor"; theme?: Theme; onThemeChange?: (theme: Theme) => void; onNewStudent?: () => void }) {
  const access = useAccess();
  const workspaceStateKey = `orquestra-fit:${access.academyId}:workspace:${profile.toLowerCase()}`;
  const registeredProfile = useRegisteredProfile();
  const operatorName = registeredProfile?.name?.trim() || registeredProfile?.displayName?.trim() || accountName(access.user.displayName, access.user.email);
  const operatorInitials = operatorName.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const feedback = useFeedback();
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeModule, setActiveModule] = useState(() => {
    if (typeof window === "undefined") return "Visão geral";
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(workspaceStateKey) ?? "null") as { module?: unknown } | null;
      return typeof stored?.module === "string" && stored.module.trim() ? stored.module : "Visão geral";
    } catch {
      return "Visão geral";
    }
  });
  const [, startWorkspaceNavigation] = useTransition();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [profileOpen, setProfileOpen] = useState(false);
  const [focusStudentId, setFocusStudentId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(workspaceStateKey) ?? "null") as { studentId?: unknown } | null;
      return typeof stored?.studentId === "string" && stored.studentId ? stored.studentId : null;
    } catch {
      return null;
    }
  });
  const [focusSearch, setFocusSearch] = useState(() => {
    if (typeof window === "undefined") return "";
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(workspaceStateKey) ?? "null") as { search?: unknown } | null;
      return typeof stored?.search === "string" ? stored.search : "";
    } catch {
      return "";
    }
  });
  function navigateToModule(module: string, studentId?: string) {
    if (profile === "Professor" && module === "Financeiro") {
      feedback("O módulo financeiro é exclusivo da gestão.");
      return;
    }
    if (profile === "Professor" && module === "Cofre de erros") {
      feedback("O cofre de erros é exclusivo da gestão.");
      return;
    }
    setFocusStudentId(studentId ?? null);
    setFocusSearch("");
    startWorkspaceNavigation(() => setActiveModule(module));
    if (!studentId) window.requestAnimationFrame(() => scrollToContent(".workspace-content", true));
  }
  useEffect(() => {
    const handleNavigation = (event: Event) => {
      const detail = (event as CustomEvent<{ module?: string; studentId?: string; search?: string }>).detail;
      if (!detail?.module) return;
      const targetModule = detail.module;
      if (profile === "Professor" && targetModule === "Financeiro") {
        feedback("O módulo financeiro é exclusivo da gestão.");
        return;
      }
      if (profile === "Professor" && targetModule === "Cofre de erros") {
        feedback("O cofre de erros é exclusivo da gestão.");
        return;
      }
      setFocusStudentId(detail.studentId ?? null);
      setFocusSearch(detail.search ?? "");
      startWorkspaceNavigation(() => setActiveModule(targetModule));
      if (!detail.studentId) window.requestAnimationFrame(() => scrollToContent(".workspace-content", true));
    };
    window.addEventListener("orquestra-fit:navigate", handleNavigation);
    return () => window.removeEventListener("orquestra-fit:navigate", handleNavigation);
  }, [feedback, profile]);
  useEffect(() => {
    if (profile === "Professor" && activeModule === "Financeiro") setActiveModule("Visão geral");
    if (profile === "Professor" && activeModule === "Cofre de erros") setActiveModule("Visão geral");
  }, [activeModule, profile]);
  useEffect(() => {
    try {
      window.sessionStorage.setItem(workspaceStateKey, JSON.stringify({ module: activeModule, studentId: focusStudentId, search: focusSearch }));
    } catch {
      // A sessão sem storage não deve impedir a navegação.
    }
  }, [activeModule, focusSearch, focusStudentId, workspaceStateKey]);
  useEffect(() => {
    announceScreen({ role: profile === "Professor" ? "professor" : "gestao", screen: activeModule });
  }, [activeModule, profile]);
  const visibleNav = profile === "Professor"
    ? workspaceNav.filter(([label]) => ["Visão geral", "Alunos", "Treinos", "Imprimir treino", "Aulas e reservas", "Avaliações"].includes(label))
    // O cofre de erros fica em Configurações, fora do menu lateral.
    : workspaceNav.filter(([label]) => label !== "Cofre de erros");
  return (
    <section className="workspace-shell" data-access-role={access.role}>
      <aside className="workspace-rail">
        <AcademyBrand />
        <nav>
          {visibleNav.map(([label, Icon]) => (
            <button key={label} className={activeModule === label ? "active" : ""} onClick={() => navigateToModule(label)}><Icon /><span>{label}</span></button>
          ))}
        </nav>
        {(profile === "Gestão" || profile === "Professor") && <button className="rail-settings" onClick={() => profile === "Gestão" ? setPermissionsOpen(true) : setAppearanceOpen(true)}><Settings /><span>Configurações</span></button>}
        <div className="rail-powered"><small>PLATAFORMA</small><strong>Orquestra Fit</strong></div>
      </aside>
      <div className="workspace-main">
        <header className="workspace-topbar">
          <div className="workspace-heading"><button className="workspace-mobile-menu" aria-label="Abrir menu" onClick={() => setMobileMenuOpen(true)}><Menu /></button>{activeModule !== "Visão geral" && <button className="workspace-back-button" type="button" aria-label="Voltar para a visão geral" title="Voltar" onClick={() => navigateToModule("Visão geral")}><ArrowLeft size={18} /></button>}<div><span>DAMA DE FERRO ACADEMIA</span><h1>{activeModule === "Visão geral" ? (profile === "Gestão" ? "Visão geral" : "Área do professor") : activeModule}</h1></div></div>
          <div className="workspace-actions">
            {searchOpen && <form className="workspace-search-inline" onSubmit={(event) => { event.preventDefault(); const term = searchTerm.trim(); if (!term) { feedback("Digite algo para pesquisar."); return; } navigateWorkspace("Alunos", undefined, term); setSearchOpen(false); }}><input autoFocus value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Pesquisar alunos" aria-label="Pesquisar alunos" /></form>}
            <button aria-label="Buscar" onClick={() => setSearchOpen((open) => !open)}><Search /></button>
            <NotificationBell scope="workspace" />
            <button className="operator" type="button" onClick={() => setProfileOpen(true)} title="Abrir perfil"><span>{registeredProfile?.photoUrl ? <img src={registeredProfile.photoUrl} alt="" /> : operatorInitials}</span><div><strong>{operatorName}</strong><small>{profile}</small></div></button>
          </div>
        </header>
        {activeModule === "Visão geral" ? children : activeModule === "Alunos" ? <StudentsModule onNewStudent={onNewStudent} onFeedback={feedback} onNavigate={navigateToModule} initialSearch={focusSearch} initialStudentId={focusStudentId ?? ""} /> : activeModule === "Professores" ? <TeachersModule onFeedback={feedback} /> : activeModule === "Financeiro" ? <FinanceModule onFeedback={feedback} billing={<BillingModule onFeedback={feedback} initialStudentId={focusStudentId ?? ""} />} /> : activeModule === "Estoque" ? <StockModule onFeedback={feedback} /> : activeModule === "Treinos" ? <TrainingModule onFeedback={feedback} initialStudentId={focusStudentId ?? ""} /> : activeModule === "Imprimir treino" ? <PrintWorkoutsModule /> : activeModule === "Aulas e reservas" ? <ClassesModule onFeedback={feedback} /> : activeModule === "Avaliações" ? <AssessmentsModule onFeedback={feedback} initialStudentId={focusStudentId ?? ""} /> : activeModule === "Cofre de erros" ? <ErrorVaultModule /> : <WorkspaceModule title={activeModule} profile={profile} onFeedback={feedback} />}
        <AcademyFooter />
      </div>
      <WorkspaceMobileNav profile={profile} activeModule={activeModule} onNavigate={navigateToModule} onMore={() => setMobileMenuOpen(true)} />
      {mobileMenuOpen && <WorkspaceMobileDrawer profile={profile} visibleNav={visibleNav} activeModule={activeModule} onNavigate={navigateToModule} onClose={() => setMobileMenuOpen(false)} operatorName={operatorName} operatorInitials={operatorInitials} onSettings={() => { setMobileMenuOpen(false); if (profile === "Gestão") setPermissionsOpen(true); else setAppearanceOpen(true); }} />}
      {appearanceOpen && theme && onThemeChange && <AppearancePanel theme={theme} onThemeChange={onThemeChange} onClose={() => setAppearanceOpen(false)} />}
      {permissionsOpen && theme && onThemeChange && <PermissionsPanel theme={theme} onThemeChange={onThemeChange} onClose={() => setPermissionsOpen(false)} onFeedback={feedback} />}
      {profileOpen && <ManagerProfilePanel profile={registeredProfile} workspaceProfile={profile} onClose={() => setProfileOpen(false)} onFeedback={feedback} />}
    </section>
  );
}

async function compressProfilePhoto(file: File) {
  if (!file.type.startsWith("image/")) throw new Error("invalid-image");
  if (file.size > 6 * 1024 * 1024) throw new Error("image-too-large");
  const source = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = reject;
    element.src = source;
  });
  const size = 360;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas-unavailable");
  const scale = Math.max(size / image.width, size / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
  return canvas.toDataURL("image/jpeg", .78);
}

function StudentProfilePhoto({ profile, rank }: { profile: AccountProfile | null; rank: StudentRank }) {
  const access = useAccess();
  const feedback = useFeedback();
  const [preview, setPreview] = useState(profile?.photoUrl || access.user.photoURL || "");
  const [saving, setSaving] = useState(false);
  useEffect(() => setPreview(profile?.photoUrl || access.user.photoURL || ""), [access.user.photoURL, profile?.photoUrl]);
  async function selectPhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setSaving(true);
    try {
      const photoUrl = await compressProfilePhoto(file);
      if (db) await setDoc(doc(db, "users", access.userId), { photoUrl }, { merge: true });
      else {
        window.localStorage.setItem(profileStorageKey(access.userId), JSON.stringify({ ...(profile ?? {}), photoUrl }));
        window.dispatchEvent(new Event("orquestra-fit:profile-updated"));
      }
      if (auth?.currentUser) await updateProfile(auth.currentUser, { photoURL: photoUrl });
      setPreview(photoUrl);
      feedback("Foto do perfil atualizada.");
    } catch (error) {
      feedback((error as Error).message === "image-too-large" ? "Escolha uma imagem com até 6 MB." : "Não foi possível salvar essa imagem.");
    } finally {
      setSaving(false);
    }
  }
  const initials = firstName(profile?.name || profile?.displayName || access.user.displayName, access.user.email).slice(0, 2).toUpperCase();
  return <div className={`student-profile-photo rank-${machineCode(rank)}`}><span>{preview ? <img src={preview} alt="Foto do aluno" /> : initials}</span><strong className="student-profile-rank-badge"><Trophy size={12} /> Rank {rank}</strong><label className={saving ? "saving" : ""}><Camera /><em>{saving ? "Salvando..." : "Alterar foto"}</em><input type="file" accept="image/jpeg,image/png,image/webp" onChange={selectPhoto} disabled={saving} /></label></div>;
}

function WorkspaceMobileNav({ profile, activeModule, onNavigate, onMore }: { profile: "Gestão" | "Professor"; activeModule: string; onNavigate: (module: string) => void; onMore: () => void }) {
  const items = profile === "Professor"
    ? [["Visão geral", LayoutDashboard], ["Alunos", Users], ["Treinos", Dumbbell], ["Aulas e reservas", CalendarDays]] as const
    : [["Visão geral", LayoutDashboard], ["Alunos", Users], ["Professores", UserRoundCheck], ["Financeiro", WalletCards], ["Estoque", Package]] as const;
  return <nav className="workspace-mobile-nav" aria-label="Acessos rápidos">{items.map(([label, Icon]) => <button key={label} className={activeModule === label ? "active" : ""} onClick={() => onNavigate(label)}><Icon /><span>{label === "Visão geral" ? "Início" : label}</span></button>)}<button onClick={onMore}><MoreHorizontal /><span>Mais</span></button></nav>;
}

function WorkspaceMobileDrawer({ profile, visibleNav, activeModule, onNavigate, onClose, operatorName, operatorInitials, onSettings }: { profile: "Gestão" | "Professor"; visibleNav: ReadonlyArray<readonly [string, React.ElementType]>; activeModule: string; onNavigate: (module: string) => void; onClose: () => void; operatorName: string; operatorInitials: string; onSettings: () => void }) {
  return (
    <div className="workspace-drawer-backdrop" role="presentation" onClick={onClose}>
      <aside className="workspace-mobile-drawer" role="dialog" aria-modal="true" aria-label="Menu principal" onClick={(event) => event.stopPropagation()}>
        <header><AcademyBrand /><button aria-label="Fechar menu" onClick={onClose}><X /></button></header>
        <div className="workspace-drawer-profile"><span>{operatorInitials}</span><div><strong>{operatorName}</strong><small>{profile}</small></div></div>
        <nav>{visibleNav.map(([label, Icon]) => <button key={label} className={activeModule === label ? "active" : ""} onClick={() => { onNavigate(label); onClose(); }}><Icon /><span>{label}</span><ChevronRight /></button>)}</nav>
        <button className="workspace-drawer-settings" onClick={onSettings}><Settings /><span>Configurações</span><ChevronRight /></button>
        <button className="workspace-drawer-logout" onClick={() => void logout()}><User /><span>Sair da conta</span></button>
        <div className="drawer-footer"><small>PLATAFORMA</small><strong>Orquestra Fit</strong></div>
      </aside>
    </div>
  );
}

function StudentPlanPanel() {
  const access = useAccess();
  const [student, setStudent] = useState<{ plan?: string; planStartedAt?: string; planEndsAt?: string } | null>(null);
  const [charges, setCharges] = useState<MonthlyCharge[]>([]);
  useEffect(() => {
    if (!db) {
      const syncLocalPlan = () => {
        const studentId = localStudentId(access.academyId, access.userId);
        const localStudent = readLocalCollection<{ id: string; plan?: string; planStartedAt?: string; planEndsAt?: string }>(access.academyId, "students").find((item) => item.id === studentId);
        setStudent(localStudent ?? null);
        setCharges(readLocalCollection<MonthlyCharge>(access.academyId, "monthlyCharges").filter((item) => activeCharge(item) && item.studentId === studentId).sort((a, b) => a.dueDate.localeCompare(b.dueDate)));
      };
      syncLocalPlan();
      window.addEventListener("orquestra-fit:collection-updated", syncLocalPlan);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocalPlan);
    }
    const unsubscribeStudent = onSnapshot(doc(db, "academies", access.academyId, "students", access.userId), (snapshot) => setStudent(snapshot.exists() ? snapshot.data() as { plan?: string; planStartedAt?: string; planEndsAt?: string } : null));
    const unsubscribeCharges = onSnapshot(query(collection(db, "academies", access.academyId, "monthlyCharges"), where("studentId", "==", access.userId)), (snapshot) => {
      setCharges(snapshot.docs.map((item) => { const data = item.data() as Omit<MonthlyCharge, "id">; return { id: item.id, ...data, amount: Number(data.amount ?? 0), status: (data.status === "paid" ? "paid" : "pending") as MonthlyCharge["status"] }; }).filter(activeCharge).sort((a, b) => a.dueDate.localeCompare(b.dueDate)));
    });
    return () => { unsubscribeStudent(); unsubscribeCharges(); };
  }, [access.academyId, access.userId]);
  const nextCharge = charges.find((charge) => charge.status !== "paid") ?? charges[charges.length - 1];
  const paidTotal = charges.filter((charge) => charge.status === "paid").reduce((total, charge) => total + charge.amount, 0);
  const start = student?.planStartedAt ? formatDate(student.planStartedAt) : "Ainda não informado";
  const end = student?.planEndsAt ? formatDate(student.planEndsAt) : nextCharge ? formatDate(nextCharge.dueDate) : "Ainda não informado";
  return <div className="student-plan-detail"><strong>{student?.plan || nextCharge?.planName || "Plano ainda não definido"}</strong><div className="student-plan-grid"><div><small>Pago</small><b>R$ {paidTotal.toFixed(2).replace(".", ",")}</b></div><div><small>Dias restantes</small><b>{nextCharge ? Math.max(daysUntil(nextCharge.dueDate), 0) : "—"}</b></div><div><small>Início</small><b>{start}</b></div><div><small>Válido até</small><b>{end}</b></div></div><small>{nextCharge ? `Próximo vencimento: ${formatDate(nextCharge.dueDate)} · ${chargeStatusLabel(chargeViewStatus(nextCharge))}` : "A academia ainda não lançou cobranças para este aluno."}</small></div>;
}

function StudentAcademyPanel() {
  const access = useAccess();
  const [academy, setAcademy] = useState<{ name?: string; phone?: string; address?: string; openingDays?: string[]; openingTime?: string; closingTime?: string }>({});
  useEffect(() => {
    function apply(data?: { name?: string; phone?: string; address?: string; openingDays?: unknown; openingTime?: string; closingTime?: string } | null) {
      setAcademy({ name: data?.name || "Dama de Ferro Academia", phone: data?.phone, address: data?.address, openingDays: Array.isArray(data?.openingDays) ? data.openingDays.filter((item): item is string => typeof item === "string") : [], openingTime: data?.openingTime, closingTime: data?.closingTime });
    }
    if (!db) {
      const syncLocal = () => {
        try { apply(JSON.parse(window.localStorage.getItem(`orquestra-fit:${access.academyId}:academy-settings`) ?? "null") as { name?: string; phone?: string; address?: string; openingDays?: unknown; openingTime?: string; closingTime?: string } | null); } catch { apply(null); }
      };
      syncLocal();
      window.addEventListener("orquestra-fit:collection-updated", syncLocal);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocal);
    }
    return onSnapshot(doc(db, "academies", access.academyId), (snapshot) => apply(snapshot.data() as { name?: string; phone?: string; address?: string; openingDays?: unknown; openingTime?: string; closingTime?: string } | undefined));
  }, [access.academyId]);
  const days = (academy.openingDays ?? []).map((day) => academyWeekdayLabels[day] ?? day).join(" · ");
  return <div className="student-academy-detail"><strong>{academy.name}</strong>{academy.address && <span>{academy.address}</span>}{academy.phone && <span>{academy.phone}</span>}<div><small>Funcionamento</small><b>{academy.openingTime && academy.closingTime ? `${academy.openingTime} – ${academy.closingTime}` : "Horário ainda não informado"}</b><span>{days || "Dias ainda não informados"}</span></div></div>;
}

const controlAccessWeekdays = [[1, "Segunda"], [2, "Terça"], [3, "Quarta"], [4, "Quinta"], [5, "Sexta"], [6, "Sábado"], [0, "Domingo"]] as const;
type AcademyPlan = { id: string; name: string; price: number; interval: string; active: boolean; registrationFee?: number; weeklyVisitLimit?: number | null; dailyEntryLimit?: number | null; allowedWeekdays?: number[] | null };
type BillingStudent = { id: string; name: string; active: boolean; userId?: string | null; teacherId?: string | null; birthDate?: string | null; anatomyProfile?: "masculino" | "feminino"; pendingActivation?: boolean; registrationStatus?: string | null };
type BillingPlan = { id: string; name: string; price: number; interval?: string; active: boolean; registrationFee?: number; weeklyVisitLimit?: number | null; dailyEntryLimit?: number | null; allowedWeekdays?: number[] | null };
type PaymentMethod = "pix" | "cartao_credito" | "cartao_debito" | "maquininha" | "dinheiro" | "cheque" | "outros" | "transferencia" | "boleto";
type ChargeType = "monthly" | "registration" | "service";
type StudentSaleRecord = { id: string; studentId: string; description: string; amount: number; paymentMethod: string | null; date: string };
type MonthlyCharge = { id: string; studentId: string; studentName: string; planName: string; amount: number; dueDate: string; status: "pending" | "paid"; paymentMethod?: PaymentMethod; paymentBreakdown?: Array<{ method: PaymentMethod; amount: number }>; paymentNote?: string; chargeType?: ChargeType; planId?: string | null; accessCodeId?: string | null; origin?: string; originalAmount?: number; receivedAmount?: number; basePlanName?: string; installmentGroupId?: string; billingCycleDate?: string; parentChargeId?: string; voidedAt?: unknown; voidedBy?: string | null; restoredAt?: unknown; restoredBy?: string | null; voidHistory?: Array<{ action: "void" | "restore"; at: string; by: string }> };
const activeCharge = (charge: { voidedAt?: unknown }) => !charge.voidedAt;
function moneyBRL(value: number) { return `R$ ${value.toFixed(2).replace(".", ",")}`; }
function paymentMethodLabel(method?: PaymentMethod) { return method === "cartao_credito" ? "Cartão de crédito" : method === "cartao_debito" ? "Cartão de débito" : method === "maquininha" ? "Cartão (registro antigo)" : method === "pix" ? "Pix" : method === "dinheiro" ? "Dinheiro" : method === "cheque" ? "Cheque" : method === "outros" ? "Outro meio" : method === "transferencia" ? "Transferência" : method === "boleto" ? "Boleto" : method || ""; }
function chargePaymentLabel(charge: { paymentMethod?: PaymentMethod; paymentBreakdown?: Array<{ method: PaymentMethod; amount: number }> }) {
  return charge.paymentBreakdown?.length ? charge.paymentBreakdown.map((part) => `${paymentMethodLabel(part.method)} ${moneyBRL(part.amount)}`).join(" + ") : paymentMethodLabel(charge.paymentMethod);
}
type BodyRegion = "Membros superiores" | "Tronco anterior" | "Tronco posterior" | "Região central" | "Membros inferiores";
type ExercisePhase = "Preparação" | "Treino principal" | "Cardio" | "Finalização";
type ExerciseType = "Força" | "Peso corporal" | "Alongamento" | "Cardio";
type ExerciseRecord = { id: string; name: string; muscleGroup: string; secondaryMuscles?: string; anatomyRegion?: string; instructions?: string; videoUrl?: string; gifUrl?: string; gifPath?: string; gifMaleUrl?: string; gifMalePath?: string; gifFemaleUrl?: string; gifFemalePath?: string; gifOptimizedUrl?: string; gifOptimizedPath?: string; gifMaleOptimizedUrl?: string; gifMaleOptimizedPath?: string; gifFemaleOptimizedUrl?: string; gifFemaleOptimizedPath?: string; gifMatch?: "exact" | "equivalent"; equipmentName?: string; machineCode?: string; recommendedLevels?: WorkoutLevel[]; bodyRegion?: BodyRegion; phase?: ExercisePhase; exerciseType?: ExerciseType };
type WorkoutExerciseDetail = { exerciseId: string; name: string; sets: string; reps: string; load: string; rest: string; comboId?: string; method?: string; muscleGroup?: string; secondaryMuscles?: string; anatomyRegion?: string; instructions?: string; videoUrl?: string; gifUrl?: string; gifPath?: string; gifMaleUrl?: string; gifMalePath?: string; gifFemaleUrl?: string; gifFemalePath?: string; gifOptimizedUrl?: string; gifOptimizedPath?: string; gifMaleOptimizedUrl?: string; gifMaleOptimizedPath?: string; gifFemaleOptimizedUrl?: string; gifFemaleOptimizedPath?: string; equipmentName?: string; machineCode?: string; recommendedLevels?: WorkoutLevel[]; bodyRegion?: BodyRegion; phase?: ExercisePhase; exerciseType?: ExerciseType };

type ExerciseMetricMode = "strength" | "cardio" | "timed";
function defaultExerciseDetails(exercise: ExerciseMetricSource) {
  const labels = exerciseMetricLabels(exercise);
  return labels.mode === "cardio" ? { sets: "1", reps: "20", load: "6", rest: "60" } : labels.mode === "timed" ? { sets: "3", reps: "30", load: "0", rest: "60" } : { sets: "3", reps: "10", load: "0", rest: "60" };
}

function StudentAcademyWhatsAppCard() {
  const access = useAccess();
  const profile = useRegisteredProfile();
  const [settings, setSettings] = useState<{ name?: string; phone?: string; whatsappUrl?: string; whatsappGroupUrl?: string }>({});
  useEffect(() => {
    function apply(data?: { name?: string; phone?: string; whatsappUrl?: string; whatsappGroupUrl?: string } | null) {
      setSettings({ name: data?.name, phone: data?.phone, whatsappUrl: data?.whatsappUrl, whatsappGroupUrl: data?.whatsappGroupUrl });
    }
    if (!db) {
      const syncLocal = () => {
        try { apply(JSON.parse(window.localStorage.getItem(`orquestra-fit:${access.academyId}:academy-settings`) ?? "null") as { name?: string; phone?: string; whatsappUrl?: string; whatsappGroupUrl?: string } | null); } catch { apply(null); }
      };
      syncLocal();
      window.addEventListener("orquestra-fit:collection-updated", syncLocal);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocal);
    }
    return onSnapshot(doc(db, "academies", access.academyId), (snapshot) => apply(snapshot.data() as { name?: string; phone?: string; whatsappUrl?: string; whatsappGroupUrl?: string } | undefined));
  }, [access.academyId]);
  const academyPhone = settings.phone || (access.role === "admin" ? profile?.phone : "") || "";
  const phoneDigits = academyPhone.replace(/\D/g, "");
  const phoneHref = phoneDigits.length >= 10 ? `https://wa.me/${phoneDigits.startsWith("55") ? phoneDigits : `55${phoneDigits}`}` : "";
  const directHref = normalizeWhatsappLink(settings.whatsappUrl) || phoneHref;
  const groupHref = normalizeWhatsappLink(settings.whatsappGroupUrl);
  if (!directHref && !groupHref) return null;
  return <section className="academy-whatsapp-card" aria-label="WhatsApp da academia"><span className="academy-whatsapp-mark"><MessageCircle size={19} /></span><span className="academy-whatsapp-copy"><small>CONTATO E COMUNIDADE</small><strong>Fale com a academia</strong><p>{settings.name || "Tire dúvidas, receba avisos e participe da comunidade."}</p></span><div className="academy-whatsapp-actions">{directHref && <a href={directHref} target="_blank" rel="noreferrer"><MessageCircle size={15} /> WhatsApp <ArrowRight size={14} /></a>}{groupHref && <a href={groupHref} target="_blank" rel="noreferrer"><Users size={15} /> Entrar no grupo <ArrowRight size={14} /></a>}</div></section>;
}

function estimatedWorkoutDurationLabel(details: WorkoutExerciseDetail[], exerciseCount: number) {
  const estimatedSeconds = details.length ? details.reduce((total, exercise, index) => {
    const metrics = exerciseMetricLabels(exercise);
    const sets = Math.max(1, Number(exercise.sets) || 1);
    const reps = Math.max(0, Number(exercise.reps) || 0);
    const combo = comboAt(details, index);
    const rest = combo && !combo.isLast ? 0 : Math.max(0, Number(exercise.rest) || 60);
    const activeSecondsPerSet = metrics.mode === "cardio" ? reps * 60 : metrics.mode === "timed" ? reps : reps * 4;
    return total + (activeSecondsPerSet * sets) + (Math.max(0, sets - 1) * rest);
  }, 0) : Math.max(1, exerciseCount) * 330;
  const minutes = Math.max(1, Math.round(estimatedSeconds / 60));
  return minutes >= 60 ? `≈ ${Math.floor(minutes / 60)}h ${minutes % 60}min` : `≈ ${minutes}min`;
}

type WorkoutRecord = { id: string; name: string; studentId: string; studentName: string; studentRecordId?: string | null; studentUserId?: string | null; workoutCode?: string; sequenceOrder?: number | null; recommendedDay?: WorkoutTemplateDay; level?: WorkoutLevel; audience?: WorkoutTemplateAudience; focusLabel?: string; sourceTemplateId?: string | null; isLocked?: boolean; exerciseRevision?: number; exerciseIds: string[]; exerciseDetails?: WorkoutExerciseDetail[]; createdAt?: unknown; publishedAt?: unknown; updatedAt?: unknown; status: "draft" | "published" };
type WorkoutLevel = "Fundação" | "Evolução" | "Performance" | "Elite";
type WorkoutTemplateAudience = "Geral" | "Personalizado";
type WorkoutTemplateDay = "Flexível" | "Segunda-feira" | "Terça-feira" | "Quarta-feira" | "Quinta-feira" | "Sexta-feira" | "Sábado" | "Domingo";
const workoutCodeOptions = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"] as const;
function normalizeWorkoutCode(value: unknown, name = "") {
  const explicit = String(value ?? "").trim().toUpperCase().match(/^[A-Z]$/)?.[0];
  if (explicit) return explicit;
  const fromName = name.match(/(?:treino|ficha)\s*([A-Z])\b/i)?.[1]?.toUpperCase();
  return fromName || "A";
}
function workoutCodeIndex(workout: { workoutCode?: string; name?: string }) {
  const code = normalizeWorkoutCode(workout.workoutCode, workout.name ?? "");
  const index = workoutCodeOptions.indexOf(code as (typeof workoutCodeOptions)[number]);
  return index >= 0 ? index : workoutCodeOptions.length;
}
function workoutSequenceIndex(workout: { sequenceOrder?: number | null; workoutCode?: string; name?: string }) {
  return typeof workout.sequenceOrder === "number" && Number.isFinite(workout.sequenceOrder)
    ? workout.sequenceOrder
    : workoutCodeIndex(workout);
}
function compareWorkoutsByCode(first: { sequenceOrder?: number | null; workoutCode?: string; name?: string }, second: { sequenceOrder?: number | null; workoutCode?: string; name?: string }) {
  return workoutSequenceIndex(first) - workoutSequenceIndex(second) || workoutCodeIndex(first) - workoutCodeIndex(second) || (first.name ?? "").localeCompare(second.name ?? "", "pt-BR");
}
function nextWorkoutCode(rows: Array<{ workoutCode?: string; name?: string }>) {
  return nextFreeCode(rows.map((row) => normalizeWorkoutCode(row.workoutCode, row.name ?? "")), workoutCodeOptions);
}
const workoutLevelOrder: WorkoutLevel[] = ["Fundação", "Evolução", "Performance", "Elite"];
type WorkoutTemplateRecord = { id: string; name: string; level?: WorkoutLevel; audience?: WorkoutTemplateAudience; workoutCode?: string; scheduleDay?: WorkoutTemplateDay; focusLabel?: string; targetStudentId?: string | null; targetStudentName?: string | null; seedKey?: string; exerciseIds: string[]; exerciseDetails: WorkoutExerciseDetail[]; createdBy: string; createdAt?: unknown; updatedAt?: unknown };
type ClassRecord = { id: string; name: string; instructor: string; instructorId?: string | null; date: string; time: string; capacity: number; reservedCount?: number; active: boolean; status?: "scheduled" | "cancelled"; visibility?: "open" | "selected"; selectedStudentIds?: string[] };
type ClassReservation = { id: string; classId: string; className?: string; studentId: string; studentName?: string; status: "active" | "canceled"; source?: "staff" | "student" };
type ClassWaitlistRecord = { id: string; classId: string; className?: string; studentId: string; studentName?: string; status: "active" | "canceled" | "promoted"; position?: number; joinedAt?: unknown };
type AttendanceRecord = { id: string; classId?: string | null; className?: string | null; studentId: string; studentName: string; date: string; time?: string | null; status?: "present" | "absent"; source?: string | null; sourceLabel?: string | null; sourceRef?: string | null; note?: string | null };
type ExtraMeasureKey = "shoulder" | "bicepsLeft" | "abdomen" | "glute" | "thighLeft" | "calfRight" | "calfLeft";
const emptyExtraMeasures: Record<ExtraMeasureKey, string> = { shoulder: "", bicepsLeft: "", abdomen: "", glute: "", thighLeft: "", calfRight: "", calfLeft: "" };
type AssessmentRecord = { id: string; studentId: string; studentName: string; date: string; weight: string; height: string; bodyFat: string; biceps?: string; waist?: string; chest?: string; thigh?: string; shoulder?: string; bicepsLeft?: string; abdomen?: string; glute?: string; thighLeft?: string; calfRight?: string; calfLeft?: string; notes: string; photos?: AssessmentPhotoPaths; photoConsentConfirmed?: boolean; photoConsentAt?: unknown; photoConsentBy?: string };
type AnamnesisRecord = { id: string; studentId: string; studentName: string; goal: string; healthConditions: string; medications: string; injuries: string; surgeries: string; medicalClearance: string; emergencyName: string; emergencyPhone: string; consent: boolean; updatedAt?: unknown; updatedBy?: string };
type WorkoutExecution = { id: string; workoutId: string; workoutName: string; studentId: string; workoutRevision?: number; durationSeconds: number; completedSets: number; totalSets: number; sets: Array<{ exerciseName: string; setNumber: number; load: string; reps: string; metricMode?: ExerciseMetricMode }>; calories?: number; totalVolume?: number; maxLoad?: number; maxReps?: number; completedAt?: { toDate?: () => Date } | string | Date };
type WorkoutFeedbackRecord = { id: string; workoutId: string; workoutName: string; studentId: string; rating: number; comment: string; createdAt?: unknown };

function workoutExecutionTime(value: WorkoutExecution["completedAt"]) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") return new Date(value).getTime();
  return value?.toDate?.().getTime() ?? 0;
}

function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateKeyFromValue(value: unknown) {
  const date = firestoreDate(value);
  return date ? localDateKey(date) : null;
}

function currentWorkoutStreak(executions: WorkoutExecution[]) {
  const days = new Set(executions.map((execution) => dateKeyFromValue(execution.completedAt)).filter((value): value is string => Boolean(value)));
  const cursor = new Date();
  const today = localDateKey(cursor);
  if (!days.has(today)) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (days.has(localDateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function formatWorkoutDuration(seconds: number) {
  const safeSeconds = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(safeSeconds / 60)}min ${String(safeSeconds % 60).padStart(2, "0")}s`;
}

function estimateWorkoutCalories(weightKg: number | null, durationSeconds: number, exercises: SessionExercise[]) {
  if (!weightKg || weightKg <= 0 || durationSeconds < 60) return undefined;
  const activeModes = exercises.map((exercise) => exercise.metricMode).filter(Boolean);
  const hasCardio = activeModes.includes("cardio");
  const hasTimed = activeModes.includes("timed");
  const met = hasCardio ? 7.5 : hasTimed ? 6.5 : 5.0;
  return Math.max(1, Math.round((met * 3.5 * weightKg / 200) * (durationSeconds / 60)));
}

type WorkoutSummaryComparison = { durationDelta: number; volumeDelta?: number; maxLoadDelta?: number; repsDelta?: number };
type WorkoutCompletionSummary = { durationSeconds: number; exerciseCount: number; calories?: number; totalVolume: number; maxLoad: number; maxReps: number; comparison?: WorkoutSummaryComparison; maxMetricLabel?: string; maxMetricUnit?: string; completedSets: number; totalSets: number; weekDoneBefore?: number; streakDays?: number; preview?: boolean };

type ChargeViewStatus = "paid" | "overdue" | "dueSoon" | "pending";

function todayIso() {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function planIntervalMonths(interval?: string | null) {
  const label = String(interval ?? "Mensal").toLocaleLowerCase("pt-BR");
  if (label.includes("anual") || label.includes("ano")) return 12;
  if (label.includes("semestral") || label.includes("semestre")) return 6;
  if (label.includes("trimestral") || label.includes("trimestre")) return 3;
  return 1;
}

function addPlanMonthsIso(startDate: string, months: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return "";
  const [year, month, day] = startDate.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1, 1));
  target.setUTCMonth(target.getUTCMonth() + Math.max(0, months));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}-${String(target.getUTCDate()).padStart(2, "0")}`;
}

function CpfChangeNotice({ text }: { text: string | null }) {
  return <small className="cpf-change-notice" role="status">{text}</small>;
}

function maskCpf(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 11);
  return digits.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2");
}

function maskPhone(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 2) return digits.length ? `(${digits}` : "";
  if (digits.length <= 7) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  const split = digits.length === 11 ? 7 : 6;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, split)}-${digits.slice(split)}`;
}

function maskCnpj(value: string) { return maskCompanyDocument(value); }

function capitalizeName(value: string) {
  return value.toLocaleLowerCase("pt-BR").replace(/(^|[\s'-])(\p{L})/gu, (_, separator: string, letter: string) => `${separator}${letter.toLocaleUpperCase("pt-BR")}`);
}

function maskCurrency(value: string) {
  const digits = value.replace(/\D/g, "");
  if (!digits) return "";
  return (Number(digits) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function parseCurrency(value: string) {
  const digits = value.replace(/\D/g, "");
  return digits ? Number(digits) / 100 : 0;
}

function validEmail(value: string) {
  return !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function daysUntil(dateString: string) {
  if (!dateString) return 0;
  const [year, month, day] = dateString.split("-").map(Number);
  const due = Date.UTC(year, (month || 1) - 1, day || 1);
  const today = todayIso().split("-").map(Number);
  return Math.round((due - Date.UTC(today[0], today[1] - 1, today[2])) / 86400000);
}

function chargeViewStatus(charge: Pick<MonthlyCharge, "status" | "dueDate">): ChargeViewStatus {
  if (charge.status === "paid") return "paid";
  const days = daysUntil(charge.dueDate);
  if (days < 0) return "overdue";
  if (days <= 7) return "dueSoon";
  return "pending";
}

function chargeStatusLabel(status: ChargeViewStatus) {
  return status === "paid" ? "Paga" : status === "overdue" ? "Vencida" : status === "dueSoon" ? "Vence em breve" : "Pendente";
}

function formatDate(dateString: string) {
  if (!dateString) return "Sem vencimento";
  const [year, month, day] = dateString.split("-");
  return `${day}/${month}/${year}`;
}

function formatMonth(dateString?: string | null) {
  if (!dateString) return "Não informado";
  const [year, month] = dateString.split("-").map(Number);
  if (!year || !month) return "Não informado";
  return new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(new Date(year, month - 1, 1));
}

function AssessmentsModule({ onFeedback, initialStudentId = "" }: { onFeedback: (message: string) => void; initialStudentId?: string }) {
  const access = useAccess();
  const [students, setStudents] = useState<BillingStudent[]>([]);
  const [assessments, setAssessments] = useState<AssessmentRecord[]>([]);
  const [studentId, setStudentId] = useState(initialStudentId);
  const [selectedStudentId, setSelectedStudentId] = useState(initialStudentId);
  const [date, setDate] = useState("");
  const [weight, setWeight] = useState("");
  const [height, setHeight] = useState("");
  const [bodyFat, setBodyFat] = useState("");
  const [biceps, setBiceps] = useState("");
  const [waist, setWaist] = useState("");
  const [chest, setChest] = useState("");
  const [thigh, setThigh] = useState("");
  const [extraMeasures, setExtraMeasures] = useState<Record<ExtraMeasureKey, string>>(emptyExtraMeasures);
  const [notes, setNotes] = useState("");
  const [photoFiles, setPhotoFiles] = useState<AssessmentPhotoFiles>({});
  const [photoConsentConfirmed, setPhotoConsentConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [assessmentStep, setAssessmentStep] = useState(0);
  const [historySearch, setHistorySearch] = useState("");
  const [historyFrom, setHistoryFrom] = useState("");
  const [historyTo, setHistoryTo] = useState("");

  useEffect(() => {
    if (!db) {
      setStudents(readLocalCollection<BillingStudent>(access.academyId, "students"));
      setAssessments(readLocalCollection<AssessmentRecord>(access.academyId, "assessments").sort((a, b) => b.date.localeCompare(a.date)));
      return;
    }
    const studentsRef = collection(db, "academies", access.academyId, "students");
    const unsubscribeStudents = onSnapshot(studentsRef, (snapshot) => setStudents(snapshot.docs.map((student) => { const data = student.data() as { name?: string; active?: boolean; birthDate?: string | null; anatomyProfile?: "masculino" | "feminino" }; return { id: student.id, name: data.name ?? "Aluno sem nome", birthDate: data.birthDate ?? null, active: data.active !== false, anatomyProfile: data.anatomyProfile }; })));
    const unsubscribeAssessments = onSnapshot(collection(db, "academies", access.academyId, "assessments"), (snapshot) => setAssessments(snapshot.docs.map((item) => { const data = item.data() as Omit<AssessmentRecord, "id">; return { id: item.id, ...data }; }).sort((a, b) => b.date.localeCompare(a.date))));
    return () => { unsubscribeStudents(); unsubscribeAssessments(); };
  }, [access.academyId, access.role, access.userId]);

  async function createAssessment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!studentId || !date || !weight || !height) { setAssessmentStep(0); onFeedback("Selecione o aluno e informe data, peso e altura."); return; }
    if (assessmentStep < 2) { setAssessmentStep(assessmentStep + 1); return; }
    const student = students.find((item) => item.id === studentId);
    if (!student) { onFeedback("Aluno não encontrado."); return; }
    const hasPhotos = Object.values(photoFiles).some(Boolean);
    if (hasPhotos && !photoConsentConfirmed) { onFeedback("Confirme que o aluno autorizou o registro das fotos."); return; }
    if (!db) {
      if (hasPhotos) { onFeedback("As fotos privadas precisam de uma conexão ativa com o Firebase. As medidas podem ser salvas sem fotos."); return; }
      const nextAssessment: AssessmentRecord = { id: `local-assessment-${Date.now()}`, studentId, studentName: student.name, date, weight, height, bodyFat, biceps, waist, chest, thigh, ...extraMeasures, notes };
      const nextAssessments = [nextAssessment, ...assessments].sort((a, b) => b.date.localeCompare(a.date));
      setAssessments(nextAssessments);
      writeLocalCollection(access.academyId, "assessments", nextAssessments);
      setStudentId(""); setDate(""); setWeight(""); setHeight(""); setBodyFat(""); setBiceps(""); setWaist(""); setChest(""); setThigh(""); setExtraMeasures(emptyExtraMeasures); setNotes(""); setAssessmentStep(0);
      onFeedback("Avaliação física registrada no modo local.");
      return;
    }
    setSaving(true);
    let uploadedPhotos: AssessmentPhotoPaths = {};
    try {
      const assessmentRef = doc(collection(db, "academies", access.academyId, "assessments"));
      if (hasPhotos) {
        if (!storage) throw new Error("assessment_photo_storage_unavailable");
        uploadedPhotos = await uploadAssessmentPhotoFiles(storage, access.academyId, studentId, assessmentRef.id, photoFiles);
      }
      await setDoc(assessmentRef, {
        studentId, studentName: student.name, date, weight, height, bodyFat, biceps, waist, chest, thigh, ...extraMeasures, notes,
        ...(hasPhotos ? { photos: uploadedPhotos, photoConsentConfirmed: true, photoConsentAt: serverTimestamp(), photoConsentBy: access.userId } : {}),
        createdBy: access.userId, createdAt: serverTimestamp(),
      });
      setStudentId(""); setDate(""); setWeight(""); setHeight(""); setBodyFat(""); setBiceps(""); setWaist(""); setChest(""); setThigh(""); setExtraMeasures(emptyExtraMeasures); setNotes(""); setPhotoFiles({}); setPhotoConsentConfirmed(false); setAssessmentStep(0);
      onFeedback("Avaliação física registrada.");
    } catch {
      if (storage && Object.keys(uploadedPhotos).length) await deleteAssessmentPhotoFiles(storage, uploadedPhotos).catch(() => undefined);
      onFeedback("Não foi possível registrar a avaliação. Confira a conexão e as permissões das fotos.");
    }
    finally { setSaving(false); }
  }

  const visibleAssessments = assessments.filter((item) => (!selectedStudentId || item.studentId === selectedStudentId) && (!historySearch.trim() || matchesSearch(historySearch, item.studentName, item.date, item.weight, item.height, item.bodyFat, item.notes)) && (!historyFrom || item.date >= historyFrom) && (!historyTo || item.date <= historyTo));
  const selectedAssessments = assessments.filter((item) => item.studentId === selectedStudentId);
  const selectedStudentProfile = students.find((item) => item.id === (selectedStudentId || studentId));
  const selectedStudentAge = calculateAge(selectedStudentProfile?.birthDate);
  const selectedLatest = selectedAssessments[0] ?? null;
  const selectedPrevious = selectedAssessments[1] ?? null;
  const selectedDelta = (key: "weight" | "bodyFat" | "biceps" | "waist" | "chest" | "thigh") => {
    const current = selectedLatest?.[key] ? Number(selectedLatest[key]!.replace(",", ".")) : null;
    const previous = selectedPrevious?.[key] ? Number(selectedPrevious[key]!.replace(",", ".")) : null;
    return current !== null && previous !== null ? current - previous : null;
  };
  useEffect(() => { if (selectedStudentId && selectedLatest && selectedStudentId !== initialStudentId) scrollToContent(".staff-assessment-detail", true); }, [selectedStudentId, selectedLatest?.id, initialStudentId]);

  return (
    <div className="workspace-content module-view">
      <section className="workspace-intro"><div><span>EVOLUÇÃO · GESTÃO</span><h2>Avaliações físicas</h2><p>{selectedStudentProfile ? `${selectedStudentProfile.name} · ${selectedStudentAge !== null ? `${selectedStudentAge} anos` : "data de nascimento não informada"}` : "Registre medidas básicas e acompanhe a evolução dos alunos."}</p></div></section>
      <section className="assessment-layout"><article className="workspace-panel plan-form-panel"><header><div><span>NOVA AVALIAÇÃO</span><h3>Registrar medidas</h3></div></header><form className="student-detail-form assessment-wizard" onSubmit={createAssessment}><ol className="wizard-steps" aria-label="Etapas da avaliação">{["Medidas", "Fotos", "Resumo"].map((label, index) => <li key={label} className={index === assessmentStep ? "current" : index < assessmentStep ? "done" : ""} aria-current={index === assessmentStep ? "step" : undefined}><span>{index < assessmentStep ? <Check size={12} /> : index + 1}</span>{label}</li>)}</ol>{assessmentStep === 0 && <><label>Aluno<select value={studentId} onChange={(event) => { setStudentId(event.target.value); setPhotoFiles({}); setPhotoConsentConfirmed(false); }} required><option value="">Selecione um aluno</option>{sortByName(students.filter((student) => student.active)).map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}</select></label><label>Data<input type="date" value={date} onChange={(event) => setDate(event.target.value)} required /></label><div className="measurement-grid"><label>Peso (kg)<input value={weight} onChange={(event) => setWeight(event.target.value)} inputMode="decimal" placeholder="72,5" required /></label><label>Altura (cm)<input value={height} onChange={(event) => setHeight(event.target.value)} inputMode="numeric" placeholder="175" required /></label><label>Gordura (%)<input value={bodyFat} onChange={(event) => setBodyFat(event.target.value)} inputMode="decimal" placeholder="Opcional" /></label>{measureInput("Ombro", extraMeasures.shoulder, (value) => setExtraMeasures({ ...extraMeasures, shoulder: value }))}{measureInput("Peito", chest, setChest)}{measureInput("Bíceps D", biceps, setBiceps)}{measureInput("Bíceps E", extraMeasures.bicepsLeft, (value) => setExtraMeasures({ ...extraMeasures, bicepsLeft: value }))}{measureInput("Cintura", waist, setWaist)}{measureInput("Abdômen", extraMeasures.abdomen, (value) => setExtraMeasures({ ...extraMeasures, abdomen: value }))}{measureInput("Glúteo", extraMeasures.glute, (value) => setExtraMeasures({ ...extraMeasures, glute: value }))}{measureInput("Coxa D", thigh, setThigh)}{measureInput("Coxa E", extraMeasures.thighLeft, (value) => setExtraMeasures({ ...extraMeasures, thighLeft: value }))}{measureInput("Panturrilha D", extraMeasures.calfRight, (value) => setExtraMeasures({ ...extraMeasures, calfRight: value }))}{measureInput("Panturrilha E", extraMeasures.calfLeft, (value) => setExtraMeasures({ ...extraMeasures, calfLeft: value }))}</div><AssessmentAnatomyReference profile={selectedStudentProfile?.anatomyProfile} measurements={{ biceps: parseMeasure(biceps), chest: parseMeasure(chest), waist: parseMeasure(waist), thigh: parseMeasure(thigh) }} /></>}{assessmentStep === 1 && <><AssessmentPhotoInputs files={photoFiles} onChange={setPhotoFiles} consentConfirmed={photoConsentConfirmed} onConsentChange={setPhotoConsentConfirmed} disabled={saving} /><label>Observações<textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Observações do professor" /></label></>}{assessmentStep === 2 && <AssessmentDraftSummary studentName={students.find((item) => item.id === studentId)?.name ?? "Aluno"} date={date} previous={assessments.find((item) => item.studentId === studentId && item.date <= date) ?? null} draft={{ weight, height, bodyFat, biceps, waist, chest, thigh, ...extraMeasures }} photoCount={Object.values(photoFiles).filter(Boolean).length} />}<div className="assessment-wizard-actions">{assessmentStep > 0 && <button type="button" className="secondary-action" onClick={() => setAssessmentStep(assessmentStep - 1)} disabled={saving}>Voltar</button>}<button className="detail-save" type="submit" disabled={saving}>{assessmentStep < 2 ? "Continuar" : saving ? "Salvando..." : "Salvar avaliação"}</button></div></form></article><article className="workspace-panel plans-list-panel"><header><div><span>HISTÓRICO</span><h3>{visibleAssessments.length} de {assessments.length} avaliações</h3></div></header><label className="assessment-filter">Ver evolução de<select value={selectedStudentId} onChange={(event) => setSelectedStudentId(event.target.value)}><option value="">Todos os alunos</option>{sortByName(students).map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}</select></label><div className="finance-account-filters"><input type="search" aria-label="Buscar avaliações" placeholder="Aluno, data ou medida" value={historySearch} onChange={(event) => setHistorySearch(event.target.value)} /><label>De<input type="date" value={historyFrom} onChange={(event) => setHistoryFrom(event.target.value)} /></label><label>Até<input type="date" value={historyTo} onChange={(event) => setHistoryTo(event.target.value)} /></label></div><div className="assessment-list">{visibleAssessments.length === 0 ? <div className="directory-empty"><Activity /><p>{assessments.length === 0 ? "Nenhuma avaliação registrada ainda." : "Nenhuma avaliação encontrada para esses filtros."}</p>{assessments.length === 0 && <><small className="directory-empty-hint">Registre a primeira avaliação para acompanhar a evolução do aluno.</small><button type="button" className="directory-empty-cta" onClick={focusSiblingForm}>Começar avaliação</button></>}</div> : visibleAssessments.map((item) => <button className="assessment-row assessment-row-button" key={item.id} onClick={() => setSelectedStudentId(item.studentId)}><div><strong>{item.studentName}</strong><small>{item.date} · {item.weight} kg · {item.height} cm{item.biceps ? ` · Bíceps ${item.biceps} cm` : ""}</small></div><span>{item.bodyFat ? `${item.bodyFat}% gordura` : "Medidas básicas"}</span></button>)}</div>{selectedLatest && <div className="staff-assessment-detail"><span>COMPARAÇÃO DO ALUNO</span><strong>{selectedLatest.studentName}</strong><small>{selectedPrevious ? `${formatDate(selectedPrevious.date)} → ${formatDate(selectedLatest.date)}` : "Primeira avaliação registrada"}</small><div className="staff-measure-grid">{([ ["Peso", "weight", "kg"], ["Gordura", "bodyFat", "%"], ["Bíceps", "biceps", "cm"], ["Cintura", "waist", "cm"] ] as const).map(([label, key, unit]) => { const value = selectedLatest[key] ? `${selectedLatest[key]} ${unit}` : "Não informado"; const delta = selectedDelta(key); return <div key={key}><small>{label}</small><strong>{value}</strong><span>{delta === null ? "Sem comparação" : `${delta > 0 ? "+" : ""}${delta.toFixed(1)} ${unit}`}</span></div>; })}</div><AssessmentPhotoComparison firebaseStorage={storage} current={selectedLatest} previous={selectedPrevious} audience="staff" /></div>}</article></section>
    </div>
  );
}

function ClassesModule({ onFeedback }: { onFeedback: (message: string) => void }) {
  const access = useAccess();
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [waitlists, setWaitlists] = useState<ClassWaitlistRecord[]>([]);
  const [students, setStudents] = useState<RegisteredStudent[]>([]);
  const [teachers, setTeachers] = useState<RegisteredTeacher[]>([]);
  const [reservations, setReservations] = useState<ClassReservation[]>([]);
  const [reservationCounts, setReservationCounts] = useState<Record<string, number>>({});
  const [attendanceCounts, setAttendanceCounts] = useState<Record<string, number>>({});
  const [name, setName] = useState("");
  const [instructorId, setInstructorId] = useState(access.role === "teacher" ? access.userId : "");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [capacity, setCapacity] = useState("10");
  const [visibility, setVisibility] = useState<"open" | "selected">("open");
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [editingClassId, setEditingClassId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [listSearch, setListSearch] = useState("");
  const [listStatus, setListStatus] = useState("Todas");

  useEffect(() => {
    if (!db) {
      setClasses(readLocalCollection<ClassRecord>(access.academyId, "classes"));
      const localStudents = readLocalCollection<RegisteredStudent>(access.academyId, "students").filter((student) => student.active !== false);
      setStudents(localStudents);
      const localReservations = readLocalCollection<ClassReservation>(access.academyId, "reservations");
      setReservations(localReservations);
      return;
    }
    return onSnapshot(collection(db, "academies", access.academyId, "classes"), (snapshot) => {
      setClasses(snapshot.docs.map((item) => {
        const data = item.data() as Partial<ClassRecord>;
        return { id: item.id, name: data.name ?? "Aula", instructor: data.instructor ?? "Equipe", instructorId: data.instructorId ?? null, date: data.date ?? "", time: data.time ?? "", capacity: Number(data.capacity ?? 10), reservedCount: typeof data.reservedCount === "number" ? Math.max(0, data.reservedCount) : undefined, active: data.active !== false, status: data.status === "cancelled" ? "cancelled" as const : "scheduled" as const, visibility: data.visibility === "selected" ? "selected" as const : "open" as const, selectedStudentIds: Array.isArray(data.selectedStudentIds) ? data.selectedStudentIds : [] };
      }).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`)));
    }, (error) => console.error("Não foi possível carregar as aulas.", error));
  }, [access.academyId, access.role, access.userId]);

  useEffect(() => {
    if (!db) {
      setWaitlists(readLocalCollection<ClassWaitlistRecord>(access.academyId, "classWaitlist"));
      return;
    }
    return onSnapshot(collection(db, "academies", access.academyId, "classWaitlist"), (snapshot) => {
      setWaitlists(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<ClassWaitlistRecord, "id">) })));
    }, (error) => console.error("Não foi possível carregar a fila de espera.", error));
  }, [access.academyId]);

  useEffect(() => {
    if (!db) return;
    const studentsRef = collection(db, "academies", access.academyId, "students");
    return onSnapshot(studentsRef, (snapshot) => setStudents(snapshot.docs.map((item) => {
      const data = item.data() as Partial<RegisteredStudent> & { authUid?: string | null };
      return { id: item.id, userId: data.userId ?? data.authUid ?? item.id, name: data.name ?? "Aluno sem nome", email: data.email ?? null, username: data.username ?? null, loginMethod: data.loginMethod ?? null, loginIdentifier: data.loginIdentifier ?? data.username ?? data.email ?? null, phone: data.phone ?? null, cpf: data.cpf ?? null, birthDate: data.birthDate ?? null, plan: data.plan ?? "Sem plano", teacherId: data.teacherId ?? null, anatomyProfile: data.anatomyProfile === "feminino" ? "feminino" as const : "masculino" as const, active: data.active !== false };
    }).filter((student) => student.active !== false)), (error) => console.error("Não foi possível carregar alunos para a agenda.", error));
  }, [access.academyId, access.role, access.userId]);

  useEffect(() => {
    if (!db) {
      const localTeachers = readLocalCollection<RegisteredTeacher>(access.academyId, "teachers").filter((teacher) => teacher.active !== false);
      setTeachers(access.role === "teacher" ? localTeachers.filter((teacher) => teacher.id === access.userId || teacher.email === access.user.email) : localTeachers);
      return;
    }
    if (access.role === "teacher") {
      setTeachers([{ id: access.userId, name: accountName(access.user.displayName, access.user.email), email: access.user.email, active: true }]);
      return;
    }
    return onSnapshot(collection(db, "academies", access.academyId, "teachers"), (snapshot) => setTeachers(snapshot.docs.map((item) => {
      const data = item.data() as Partial<RegisteredTeacher>;
      return { id: item.id, name: data.name ?? "Professor sem nome", email: data.email ?? null, active: data.active !== false };
    }).filter((teacher) => teacher.active !== false)), (error) => console.error("Não foi possível carregar professores para a agenda.", error));
  }, [access.academyId, access.role, access.user.email, access.user.displayName, access.userId]);

  useEffect(() => {
    if (!db) return;
    return onSnapshot(collection(db, "academies", access.academyId, "attendance"), (snapshot) => {
      const counts: Record<string, number> = {};
      snapshot.docs.forEach((item) => {
        const classId = String(item.data().classId ?? "");
        if (classId) counts[classId] = (counts[classId] ?? 0) + 1;
      });
      setAttendanceCounts(counts);
    }, (error) => console.error("Não foi possível carregar as presenças.", error));
  }, [access.academyId]);

  useEffect(() => {
    if (!db) {
      const localReservations = readLocalCollection<ClassReservation>(access.academyId, "reservations");
      setReservations(localReservations);
      const counts: Record<string, number> = {};
      localReservations.filter((item) => item.status === "active").forEach((item) => { counts[item.classId] = (counts[item.classId] ?? 0) + 1; });
      setReservationCounts(counts);
      return;
    }
    return onSnapshot(query(collection(db, "academies", access.academyId, "reservations"), where("status", "==", "active")), (snapshot) => {
      const counts: Record<string, number> = {};
      const nextReservations: ClassReservation[] = [];
      snapshot.docs.forEach((item) => {
        const data = item.data();
        const classId = String(data.classId ?? "");
        nextReservations.push({ id: item.id, classId, className: data.className, studentId: String(data.studentId ?? ""), studentName: data.studentName, status: "active", source: data.source === "staff" ? "staff" : "student" });
        if (classId) counts[classId] = (counts[classId] ?? 0) + 1;
      });
      setReservations(nextReservations);
      setReservationCounts(counts);
    }, (error) => console.error("Não foi possível carregar as reservas.", error));
  }, [access.academyId]);

  function studentAccessId(student: RegisteredStudent) { return student.userId || student.id; }

  async function syncStaffReservations(classId: string, className: string, selectedIds: string[]) {
    const selected = new Set(visibility === "selected" ? selectedIds : []);
    if (!db) {
      const current = readLocalCollection<ClassReservation>(access.academyId, "reservations");
      const next = current.map((reservation) => reservation.classId === classId && reservation.source === "staff" && reservation.status === "active" && !selected.has(reservation.studentId) ? { ...reservation, status: "canceled" as const } : reservation);
      students.filter((student) => selected.has(studentAccessId(student))).forEach((student) => {
        const studentId = studentAccessId(student);
        if (!next.some((reservation) => reservation.classId === classId && reservation.studentId === studentId && reservation.status === "active")) next.push({ id: `local-reservation-${crypto.randomUUID()}`, classId, className, studentId, studentName: student.name, status: "active", source: "staff" });
      });
      writeLocalCollection(access.academyId, "reservations", next);
      setReservations(next);
      if (visibility === "selected") {
        const nextClasses = readLocalCollection<ClassRecord>(access.academyId, "classes").map((item) => item.id === classId ? { ...item, reservedCount: next.filter((reservation) => reservation.classId === classId && reservation.status === "active").length } : item);
        writeLocalCollection(access.academyId, "classes", nextClasses);
        setClasses(nextClasses);
      }
      return;
    }
    const existing = reservations.filter((reservation) => reservation.classId === classId && reservation.source === "staff" && reservation.status === "active");
    await Promise.all(existing.filter((reservation) => !selected.has(reservation.studentId)).map((reservation) => updateDoc(doc(db!, "academies", access.academyId, "reservations", reservation.id), { status: "canceled", updatedAt: serverTimestamp(), updatedBy: access.userId })));
    await Promise.all(students.filter((student) => selected.has(studentAccessId(student)) && !existing.some((reservation) => reservation.studentId === studentAccessId(student))).map((student) => addDoc(collection(db!, "academies", access.academyId, "reservations"), { classId, className, studentId: studentAccessId(student), studentName: student.name, status: "active", source: "staff", createdBy: access.userId, createdAt: serverTimestamp() })));
    if (visibility === "selected") await updateDoc(doc(db, "academies", access.academyId, "classes", classId), { reservedCount: selected.size, updatedAt: serverTimestamp(), updatedBy: access.userId });
  }

  async function createClass(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !date || !time) { onFeedback("Informe o nome, a data e o horário da aula."); return; }
    if (visibility === "selected" && selectedStudentIds.length === 0) { onFeedback("Selecione pelo menos um aluno ou deixe a aula aberta para todos."); return; }
    const selectedInstructor = teachers.find((teacher) => teacher.id === instructorId);
    const instructorName = selectedInstructor?.name || (access.role === "teacher" ? accountName(access.user.displayName, access.user.email) : "Equipe da academia");
    if (!db) {
      const localClass: ClassRecord = { id: editingClassId ?? `local-class-${Date.now()}`, name: capitalizeName(name.trim()), instructor: capitalizeName(instructorName), instructorId: instructorId || null, date, time, capacity: Number(capacity) || 10, reservedCount: editingClassId ? (classes.find((item) => item.id === editingClassId)?.reservedCount ?? 0) : 0, active: true, status: editingClassId ? classes.find((item) => item.id === editingClassId)?.status ?? "scheduled" : "scheduled", visibility, selectedStudentIds: visibility === "selected" ? selectedStudentIds : [] };
      const nextClasses = (editingClassId ? classes.map((item) => item.id === editingClassId ? localClass : item) : [...classes, localClass]).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
      setClasses(nextClasses);
      writeLocalCollection(access.academyId, "classes", nextClasses);
      await syncStaffReservations(localClass.id, localClass.name, selectedStudentIds);
      clearForm();
      onFeedback(editingClassId ? "Aula atualizada no modo local." : "Aula criada no modo local.");
      return;
    }
    setSaving(true);
    try {
      const data = { name: name.trim(), instructor: instructorName, instructorId: instructorId || null, date, time, capacity: Number(capacity) || 10, reservedCount: editingClassId ? (classes.find((item) => item.id === editingClassId)?.reservedCount ?? 0) : 0, status: editingClassId ? classes.find((item) => item.id === editingClassId)?.status ?? "scheduled" : "scheduled", visibility, selectedStudentIds: visibility === "selected" ? selectedStudentIds : [], updatedBy: access.userId, updatedAt: serverTimestamp() };
      let classId = editingClassId;
      if (editingClassId) {
        await updateDoc(doc(db, "academies", access.academyId, "classes", editingClassId), data);
        onFeedback("Aula atualizada na agenda.");
      } else {
        const created = await addDoc(collection(db, "academies", access.academyId, "classes"), { ...data, active: true, createdBy: access.userId, createdAt: serverTimestamp() });
        classId = created.id;
        onFeedback("Aula criada na agenda.");
      }
      if (classId) await syncStaffReservations(classId, name.trim(), selectedStudentIds);
      clearForm();
    } catch { onFeedback("Não foi possível criar a aula."); }
    finally { setSaving(false); }
  }

  function editClass(item: ClassRecord) {
    setEditingClassId(item.id); setName(item.name); setInstructorId(item.instructorId ?? teachers.find((teacher) => teacher.name === item.instructor)?.id ?? (access.role === "teacher" ? access.userId : "")); setDate(item.date); setTime(item.time); setCapacity(String(item.capacity));
    setVisibility(item.visibility === "selected" ? "selected" : "open");
    setSelectedStudentIds(reservations.filter((reservation) => reservation.classId === item.id && reservation.status === "active" && reservation.source === "staff").map((reservation) => reservation.studentId));
    scrollToContent(".classes-layout .plan-form-panel");
  }

  function clearForm() {
    setEditingClassId(null); setName(""); setInstructorId(access.role === "teacher" ? access.userId : ""); setDate(""); setTime(""); setCapacity("10"); setVisibility("open"); setSelectedStudentIds([]);
  }

  const filteredClasses = classes.filter((item) => matchesSearch(listSearch, item.name, item.instructor, item.date, item.time) && (listStatus === "Todas" || (listStatus === "Ativas" ? item.active : listStatus === "Inativas" ? !item.active : item.status === "cancelled")));

  async function removeClass(item: ClassRecord) {
    if (access.role !== "admin") return;
    if (!window.confirm(`Excluir a aula "${item.name}"?`)) return;
    if (!db) {
      const nextClasses = classes.filter((current) => current.id !== item.id);
      setClasses(nextClasses);
      writeLocalCollection(access.academyId, "classes", nextClasses);
      if (editingClassId === item.id) clearForm();
      onFeedback("Aula excluída no modo local.");
      return;
    }
    try { await deleteDoc(doc(db, "academies", access.academyId, "classes", item.id)); onFeedback("Aula excluída."); if (editingClassId === item.id) clearForm(); }
    catch { onFeedback("Não foi possível excluir a aula."); }
  }

  async function toggleClass(item: ClassRecord) {
    if (!db) {
      const nextClasses = classes.map((current) => current.id === item.id ? { ...current, active: !current.active } : current);
      setClasses(nextClasses);
      writeLocalCollection(access.academyId, "classes", nextClasses);
      onFeedback(item.active ? "Aula desativada no modo local." : "Aula reativada no modo local.");
      return;
    }
    try { await updateDoc(doc(db, "academies", access.academyId, "classes", item.id), { active: !item.active }); onFeedback(item.active ? "Aula desativada." : "Aula reativada."); }
    catch { onFeedback("Não foi possível alterar a aula."); }
  }

  async function toggleCancellation(item: ClassRecord) {
    const nextStatus: ClassRecord["status"] = item.status === "cancelled" ? "scheduled" : "cancelled";
    if (!db) {
      const nextClasses = classes.map((current) => current.id === item.id ? { ...current, status: nextStatus } : current);
      setClasses(nextClasses);
      writeLocalCollection(access.academyId, "classes", nextClasses);
      onFeedback(nextStatus === "cancelled" ? "Aula marcada como cancelada no modo local." : "Aula reativada no modo local.");
      return;
    }
    try {
      await updateDoc(doc(db, "academies", access.academyId, "classes", item.id), { status: nextStatus, updatedAt: serverTimestamp(), updatedBy: access.userId });
      onFeedback(nextStatus === "cancelled" ? "Aula marcada como cancelada." : "Aula reativada.");
    } catch { onFeedback("Não foi possível alterar o status da aula."); }
  }

  return (
    <div className="workspace-content module-view">
      <section className="workspace-intro"><div><span>AGENDA · {access.role === "teacher" ? "PROFESSOR" : "GESTÃO"}</span><h2>Aulas e reservas</h2><p>Organize horários, vagas e reservas dos alunos.</p></div></section>
      <section className="classes-layout"><article className="workspace-panel plan-form-panel"><header><div><span>{editingClassId ? "EDITAR AULA" : "NOVA AULA"}</span><h3>{editingClassId ? "Atualizar turma" : "Criar turma"}</h3></div></header><form className="student-detail-form" onSubmit={createClass}><label>Nome da aula<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Funcional" required /></label><label>Professor cadastrado<select value={instructorId} onChange={(event) => setInstructorId(event.target.value)}><option value="">Equipe da academia</option>{sortByName(teachers).map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.name}{teacher.email ? ` · ${teacher.email}` : ""}</option>)}</select><small>Selecione um professor já cadastrado na academia.</small></label><label>Data<input type="date" value={date} onChange={(event) => setDate(event.target.value)} required /></label><label>Horário<input type="time" value={time} onChange={(event) => setTime(event.target.value)} required /></label><label>Vagas<input type="number" min="1" max="200" value={capacity} onChange={(event) => setCapacity(event.target.value)} required /></label><fieldset className="class-audience-picker"><legend>Quem pode reservar</legend><label><input type="radio" name="class-visibility" checked={visibility === "open"} onChange={() => { setVisibility("open"); setSelectedStudentIds([]); }} /> Aula aberta para todos os alunos</label><label><input type="radio" name="class-visibility" checked={visibility === "selected"} onChange={() => setVisibility("selected")} /> Somente alunos selecionados</label>{visibility === "selected" && <div className="class-student-options">{students.length === 0 ? <small>Nenhum aluno ativo disponível.</small> : sortByName(students).map((student) => { const id = studentAccessId(student); return <label key={student.id}><input type="checkbox" checked={selectedStudentIds.includes(id)} onChange={() => setSelectedStudentIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])} /><span>{student.name}<small>{student.plan}</small></span></label>; })}</div>}</fieldset><div className="form-actions"><button className="detail-save" type="submit" disabled={saving}>{saving ? "Salvando..." : editingClassId ? "Salvar alterações" : "Criar aula"}</button>{editingClassId && <button className="secondary-action" type="button" onClick={clearForm}>Cancelar</button>}</div></form></article><article className="workspace-panel plans-list-panel"><header><div><span>AGENDA DA ACADEMIA</span><h3>{filteredClasses.length} de {classes.length} aulas</h3></div></header><div className="finance-account-filters"><input type="search" aria-label="Buscar aulas" placeholder="Aula, professor, data ou horário" value={listSearch} onChange={(event) => setListSearch(event.target.value)} /><select aria-label="Filtrar situação das aulas" value={listStatus} onChange={(event) => setListStatus(event.target.value)}><option>Todas</option><option>Ativas</option><option>Inativas</option><option>Canceladas</option></select></div><div className="plans-list">{filteredClasses.length === 0 ? <div className="directory-empty"><CalendarDays /><p>{classes.length ? "Nenhuma aula encontrada para esses filtros." : "Nenhuma aula cadastrada ainda."}</p>{!classes.length && <><small className="directory-empty-hint">Crie a primeira turma com horário e vagas para os alunos reservarem.</small><button type="button" className="directory-empty-cta" onClick={focusSiblingForm}>Criar primeira aula</button></>}</div> : filteredClasses.map((item) => { const reserved = reservationCounts[item.id] ?? 0; const present = attendanceCounts[item.id] ?? 0; const activeWaitlist = waitlists.filter((entry) => entry.classId === item.id && entry.status === "active").sort((a, b) => (a.position ?? Number.MAX_SAFE_INTEGER) - (b.position ?? Number.MAX_SAFE_INTEGER)); return <div className="plan-row" key={item.id}><div><strong>{item.name}</strong><small>{item.date} às {item.time} · {item.instructor}</small><small>{item.status === "cancelled" ? "CANCELADA · " : ""}{item.visibility === "selected" ? `Restrita · ${item.selectedStudentIds?.length ?? reservations.filter((reservation) => reservation.classId === item.id && reservation.status === "active" && reservation.source === "staff").length} alunos selecionados` : "Aberta para todos os alunos"}</small><small>{reserved} {reserved === 1 ? "reserva" : "reservas"} de {item.capacity} vagas · {present} {present === 1 ? "presença" : "presenças"}</small>{activeWaitlist.length > 0 && <small className="class-waitlist-inline">Fila de espera: {activeWaitlist.length} · {activeWaitlist.slice(0, 3).map((entry) => entry.studentName || "Aluno").join(", ")}{activeWaitlist.length > 3 ? "…" : ""}</small>}</div><div className="row-actions"><button type="button" className={item.active ? "plan-enable" : "plan-disable"} onClick={() => toggleClass(item)}>{item.active ? "Ativa" : "Inativa"}</button><button type="button" className={item.status === "cancelled" ? "plan-enable" : "plan-disable"} onClick={() => toggleCancellation(item)}>{item.status === "cancelled" ? "Reativar" : "Cancelar aula"}</button><button type="button" className="plan-edit" onClick={() => editClass(item)}>Editar</button>{access.role === "admin" && <button type="button" className="plan-delete" onClick={() => removeClass(item)}>Excluir</button>}</div></div>; })}</div></article></section>
    </div>
  );
}

const exercisePhaseOrder: ExercisePhase[] = ["Preparação", "Treino principal", "Cardio", "Finalização"];
const exerciseRegionOrder: BodyRegion[] = ["Membros superiores", "Tronco anterior", "Tronco posterior", "Região central", "Membros inferiores"];

function exercisePhaseIcon(phase: ExercisePhase) {
  if (phase === "Preparação") return <Activity />;
  if (phase === "Cardio") return <Gauge />;
  if (phase === "Finalização") return <Footprints />;
  return <Dumbbell />;
}

function exerciseRegionIcon(region: BodyRegion) {
  return <BodyRegionIcon region={region} />;
}

type AssessmentDraft = Pick<AssessmentRecord, "weight" | "height" | "bodyFat" | "biceps" | "waist" | "chest" | "thigh" | ExtraMeasureKey>;

function AssessmentDraftSummary({ studentName, date, previous, draft, photoCount }: { studentName: string; date: string; previous: AssessmentRecord | null; draft: AssessmentDraft; photoCount: number }) {
  const rows = ([["Peso", "weight", "kg"], ["Altura", "height", "cm"], ["Gordura", "bodyFat", "%"], ["Ombro", "shoulder", "cm"], ["Peito", "chest", "cm"], ["Bíceps D", "biceps", "cm"], ["Bíceps E", "bicepsLeft", "cm"], ["Cintura", "waist", "cm"], ["Abdômen", "abdomen", "cm"], ["Glúteo", "glute", "cm"], ["Coxa D", "thigh", "cm"], ["Coxa E", "thighLeft", "cm"], ["Panturrilha D", "calfRight", "cm"], ["Panturrilha E", "calfLeft", "cm"]] as const).filter(([, key]) => draft[key] || previous?.[key]);
  const toNumber = (value?: string | null) => { const parsed = value ? Number(value.replace(",", ".")) : NaN; return Number.isFinite(parsed) ? parsed : null; };
  return <div className="assessment-summary">
    <strong>{studentName}</strong>
    <small>{previous ? `Comparando com ${formatDate(previous.date)} → ${date ? formatDate(date) : "hoje"}` : "Primeira avaliação deste aluno"} · {photoCount ? `${photoCount} ${photoCount === 1 ? "foto" : "fotos"}` : "sem fotos"}</small>
    <table><thead><tr><th scope="col">Medida</th><th scope="col">Antes</th><th scope="col">Agora</th><th scope="col">Diferença</th></tr></thead><tbody>{rows.map(([label, key, unit]) => { const now = toNumber(draft[key]); const before = toNumber(previous?.[key]); const delta = now !== null && before !== null ? now - before : null; return <tr key={key}><th scope="row">{label}</th><td>{before !== null ? `${previous?.[key]} ${unit}` : "—"}</td><td>{now !== null ? `${draft[key]} ${unit}` : "—"}</td><td>{delta === null ? "—" : `${delta > 0 ? "+" : ""}${delta.toFixed(1).replace(".", ",")} ${unit}`}</td></tr>; })}</tbody></table>
  </div>;
}

function measureInput(label: string, value: string, onChange: (value: string) => void) {
  return <label key={label}>{label} (cm)<input value={value} onChange={(event) => onChange(event.target.value)} inputMode="decimal" placeholder="Opcional" /></label>;
}

function parseMeasure(value: string) {
  const parsed = Number(value.replace(",", "."));
  return value.trim() && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function AssessmentAnatomyReference({ profile, measurements }: { profile?: "masculino" | "feminino"; measurements?: BodyMeasurements }) {
  const bodies2d = <div className="assessment-anatomy-bodies"><figure><img src={profile === "feminino" ? "/anatomy-body-feminine.png" : "/anatomy-body-base.png"} alt="Corpo anatômico visto de frente" /><figcaption>Frente</figcaption></figure><figure><img src="/anatomy-body-back.png" alt="Corpo anatômico visto de costas" /><figcaption>Costas</figcaption></figure></div>;
  return <section className="assessment-anatomy-reference" aria-label="Referência anatômica para medidas">
    <header><div><span>REFERÊNCIA ANATÔMICA</span><strong>Pontos de medição</strong></div><small>Arraste para girar · pinça para zoom</small></header>
    <Anatomy3DViewer profile={profile === "feminino" ? "feminino" : "masculino"} className="assessment-anatomy-3d" label="Corpo anatômico 3D para referência de medidas" fallback={bodies2d} measurements={measurements} />
    {measurements && Object.values(measurements).some(Boolean) && <small className="assessment-anatomy-note">O corpo acompanha as medidas digitadas · representação aproximada.</small>}
    <p>Peito na linha dos mamilos · cintura na menor circunferência · bíceps no centro do braço · coxa no ponto médio.</p>
  </section>;
}

function BodyRegionIcon({ region }: { region: BodyRegion }) {
  const active = (part: BodyRegion) => region === part ? "body-region-active" : "body-region-muted";
  return <svg className="body-region-icon" viewBox="0 0 28 32" aria-hidden="true">
    <circle className="body-region-outline" cx="14" cy="4" r="2.6" />
    <path className={active("Tronco anterior")} d="M10.4 8.1c1.1-.8 6.1-.8 7.2 0l1.2 8.7H9.2z" />
    {region === "Tronco posterior" && <path className="body-region-active" d="M10.4 8.1h7.2l1.2 8.7H9.2zm3.6.5v7.6" />}
    <path className={active("Membros superiores")} d="M9.8 8.7 6.9 11 4.6 20l2 .6 3.2-8.1m8.4-3.8 2.9 2.3 2.3 9-2 .6-3.2-8.1" />
    <path className={active("Região central")} d="M10 14.5h8l-.4 4.4-3.6 1.4-3.6-1.4z" />
    <path className={active("Membros inferiores")} d="m10.5 19 3.5 1.2 3.5-1.2 2 10.2-2.4.4-3.1-7-3.1 7-2.4-.4z" />
  </svg>;
}

function exercisePhaseGuide(phase: ExercisePhase) {
  if (phase === "Preparação") return { label: "Aquecimento e mobilidade", detail: "Selecione de 1 a 3 exercícios antes da parte principal." };
  if (phase === "Cardio") return { label: "Condicionamento cardiovascular", detail: "Escolha a modalidade e ajuste o volume conforme o objetivo do aluno." };
  if (phase === "Finalização") return { label: "Desaceleração e recuperação", detail: "Use para alongamento leve ou exercícios de encerramento." };
  return { label: "Força e musculação", detail: "Escolha primeiro a região do corpo, depois o grupo muscular e o movimento." };
}

function ExerciseLevelSelector({ value, onChange }: { value: WorkoutLevel[]; onChange: (value: WorkoutLevel[]) => void }) {
  return <fieldset className="exercise-level-selector"><legend>Níveis recomendados</legend><p>Avalie estabilidade, coordenação e controle técnico exigidos. Não use só o músculo ou o nome como critério; se houver dúvida, deixe sem marcação para revisão.</p><div>{workoutLevelOrder.map((level) => <label key={level}><input type="checkbox" checked={value.includes(level)} onChange={(event) => onChange(event.target.checked ? [...value, level] : value.filter((item) => item !== level))} />{level}</label>)}</div></fieldset>;
}

type GalleryWorkout = {
  id: string; name: string; category: string; createdBy: string; workoutCode?: string; scheduleDay: WorkoutTemplateDay;
  level: WorkoutLevel; exerciseIds: string[]; exerciseDetails: WorkoutExerciseDetail[];
};

function PublishedWorkoutGallery({ gallery, onEdit, onRemove }: { gallery: GalleryWorkout[]; onEdit: (item: GalleryWorkout) => void; onRemove: (item: GalleryWorkout) => void }) {
  const [search, setSearch] = useState("");
  const shown = gallery.filter((item) => matchesSearch(search, item.name, item.category, item.workoutCode)).sort((first, second) => first.name.localeCompare(second.name, "pt-BR"));
  return <details className="workspace-panel published-workouts training-collapsible-card training-gallery-history">
    <summary className="training-card-summary"><span><small>MODELOS SALVOS</small><strong>Galeria de treinos ({gallery.length})</strong><em>Edite os modelos antes de reutilizá-los para outros alunos.</em></span><ChevronDown /></summary>
    <div className="training-card-content"><label className="workspace-search"><Search /><input type="search" placeholder="Buscar modelo ou categoria" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <div className="gallery-history-list">{shown.length ? shown.map((item) => <article key={item.id} className="gallery-history-row"><div><strong>{item.name}</strong><small>{item.category} · Treino {normalizeWorkoutCode(item.workoutCode, item.name)} · {item.exerciseIds.length} exercícios</small></div><div className="gallery-history-actions"><button type="button" className="detail-secondary" onClick={() => onEdit(item)}>Editar modelo</button><button type="button" className="gallery-delete-action" onClick={() => onRemove(item)}>Excluir</button></div></article>) : <p className="published-list-empty">Nenhum modelo de treino encontrado.</p>}</div>
    </div>
  </details>;
}

type MovementOption = { exercise: ExerciseRecord; gif?: GifCatalogItem };
let movementCatalog: Promise<MovementOption[]> | undefined;

async function loadMovements() {
  if (!movementCatalog) {
    movementCatalog = Promise.all(["masculino", "feminino"].map(async (profile) => {
      const response = await fetch(profile === "masculino" ? "/gif-catalog.json" : "/gif-catalog-feminine.json");
      if (!response.ok) throw new Error("Catálogo indisponível");
      const items: GifCatalogItem[] = await response.json();
      return items.map((source): MovementOption => {
        const gif: GifCatalogItem = profile === "masculino" ? { ...source, profile, audience: profile }
          : { ...source, profile: "feminino", audience: classifyFemaleCatalogItem(source) };
        return { gif, exercise: { ...describeCatalogGif(gif), id: "gif-" + profile + "-" + gif.id, gifUrl: catalogGifFallback(gif), equipmentName: gif.equipment } };
      });
    })).then((groups) => groups.flat()).catch((error) => { movementCatalog = undefined; throw error; });
  }
  return movementCatalog;
}

function MovementPicker({ exercises, selected, workoutCode, replacing, comboPosition, onClose, onAdd }: {
  exercises: ExerciseRecord[]; selected: string[]; workoutCode: string; replacing?: ExerciseRecord; comboPosition?: number;
  onClose: () => void; onAdd: (exercise: ExerciseRecord, params: ReturnType<typeof defaultExerciseDetails>) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<MovementOption[]>([]);
  const [status, setStatus] = useState("Carregando GIFs…");
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  const [page, setPage] = useState(0);
  const [choice, setChoice] = useState<MovementOption | null>(null);
  const [params, setParams] = useState(() => defaultExerciseDetails({ name: "" }));
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    let active = true;
    void loadMovements().then((rows) => {
      if (active) { setItems(rows); setStatus(""); }
    }).catch(() => { if (active) setStatus("Catálogo indisponível. Você pode usar os exercícios cadastrados."); });
    return () => { active = false; dialog.close(); };
  }, []);
  const options = useMemo<MovementOption[]>(() => {
    const files = new Map(items.map(row => [row.gif?.file, row.gif]));
    const ready: MovementOption[] = [], other: MovementOption[] = [];
    const used = new Set<string>();
    for (const exercise of exercises) {
      const file = reviewedFile(exercise);
      const gif = file ? files.get(file) : undefined;
      if (gif) used.add(gif.file);
      (gif || exerciseGifSource(exercise) ? ready : other).push({ exercise, gif });
    }
    return [...ready, ...items.filter(row => !used.has(row.gif?.file ?? "")), ...other].sort((a, b) => compareText(a.exercise.name, b.exercise.name));
  }, [items, exercises]);
  const groups = useMemo(() => Array.from(new Set(options.map(({ exercise }) => exercise.muscleGroup).filter(Boolean))).sort((a,b) => a.localeCompare(b,"pt-BR")), [options]);
  const indexed = useMemo(() => options.map(({ exercise, gif }) => ({
    exercise, gif, text: normalizeSearch([exercise.name, exercise.muscleGroup, exercise.secondaryMuscles,
      exercise.equipmentName, exercise.phase, exercise.exerciseType, gif?.name, gif?.muscle,
      gifCatalogQuery(exercise.name, exercise.muscleGroup)].join(" ")),
  })), [options]);
  const filtered = useMemo(() => {
    return indexed.filter(({ exercise, text }) => (!group || exercise.muscleGroup === group) && matchesSearch(search, text));
  }, [indexed, group, search]);
  const pages = Math.ceil(filtered.length / 12);
  const index = Math.min(page, Math.max(0, pages - 1));
  const busy = Boolean(choice?.gif && previewUrl === null);
  function confirm() {
    if (!choice || busy) return;
    const exercise = { ...choice.exercise, name: choice.exercise.name.trim(), muscleGroup: choice.exercise.muscleGroup.trim() };
    if (choice.gif && previewUrl) {
      exercise.gifUrl = previewUrl;
      exercise.gifPath = gifLibraryStoragePath(choice.gif.file);
    }
    onAdd(exercise, params);
  }
  const metrics = choice && exerciseMetricLabels(choice.exercise);
  return <dialog ref={modal} aria-label="Adicionar exercício" className="movement-dialog" onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header><div><small>Treino {workoutCode}{comboPosition ? ` · Combinado, exercício ${comboPosition}` : ""}</small><h3>{choice ? "Ajustar exercício" : replacing ? "Substituir " + replacing.name : comboPosition ? `Escolha o ${comboPosition}º exercício` : "Adicionar exercício"}</h3></div>
      <button type="button" aria-label="Fechar" onClick={onClose}><X /></button></header>
    {choice && metrics ? <>
      <div className="movement-fields">
        {!choice.gif && exerciseGifSource(choice.exercise) && <HoverGifPreview className="library-exercise-gif" src={exerciseGifSource(choice.exercise)} alt={choice.exercise.name} />}
        {choice.gif && <CatalogGifPreview item={choice.gif} onSource={setPreviewUrl} />}
        {choice.gif && previewUrl === "" && <small role="status">GIF indisponível. Volte para escolher outro ou adicione só as informações do exercício.</small>}
        {([["name", "Exercício"], ["muscleGroup", "Músculo principal"], ["secondaryMuscles", "Músculos secundários"]] as const).map(([key, label]) =>
          <label key={key}>{label}<input value={choice.exercise[key] ?? ""} onChange={(e) => setChoice({ ...choice, exercise: { ...choice.exercise, [key]: e.target.value } })} /></label>)}
        <div className="movement-numbers">
          {([["sets", metrics.sets], ["reps", metrics.reps], ["load", metrics.load + (metrics.loadUnit ? " (" + metrics.loadUnit + ")" : "")], ["rest", metrics.rest + " (s)"]] as const).map(([key,label]) =>
            <label key={key}>{label}<input inputMode={key === "load" ? metrics.loadInputMode : key === "reps" ? metrics.repsInputMode : "numeric"} value={params[key]} onChange={(e) => setParams({ ...params, [key]: e.target.value })} /></label>)}
        </div>
      </div>
      <footer><button type="button" className="icon-back-button" aria-label="Voltar para a lista de exercícios" title="Voltar" onClick={() => { setChoice(null); setPreviewUrl(null); }}><ArrowLeft size={18} /></button>
        <button type="button" className="detail-save" disabled={busy || !choice.exercise.name.trim() || !choice.exercise.muscleGroup.trim() || !params.sets.trim() || !params.reps.trim()} onClick={confirm}>{busy ? "Carregando GIF…" : choice.gif && previewUrl === "" ? "Continuar sem GIF" : replacing ? "Confirmar troca" : "Adicionar ao treino"}</button></footer>
    </> : <>
      <div className="movement-filters">
        <input type="search" aria-label="Buscar exercício ou GIF" placeholder="Exercício, músculo ou equipamento" value={search} onChange={(e) => { setPage(0); setSearch(e.target.value); }} />
        <select aria-label="Grupo muscular" value={group} onChange={(e) => { setPage(0); setGroup(e.target.value); }}><option value="">Todos os músculos</option>{groups.map((name) => <option key={name}>{name}</option>)}</select>
      </div>
      <div className="movement-results" key={JSON.stringify([group,search,index])}>
        {status && <small role="status">{status}</small>}
        {!status && !filtered.length && <p>Nenhum exercício encontrado. Tente outro nome ou músculo.</p>}
        {filtered.slice(index * 12, index * 12 + 12).map(({ exercise, gif }) => {
          const taken = selected.includes(exercise.id);
          const src = !gif && exerciseGifSource(exercise);
          return <button key={exercise.id} type="button" disabled={taken} onClick={() => { setChoice({ exercise, gif }); setParams(defaultExerciseDetails(exercise)); }}>
            {gif ? <CatalogGifPreview item={gif} /> : src ? <img loading="lazy" src={src} alt="" /> : <Dumbbell />}
            <span><strong>{exercise.name}</strong><small>{exercise.muscleGroup} · {gif ? gifAudienceLabel(gif.audience) : "Academia"}</small></span>
            {taken ? <Check size={16} /> : <Plus size={16} />}
          </button>;
        })}
      </div>
      <footer><button type="button" disabled={!index} onClick={() => setPage(index - 1)}>Anterior</button><span>{pages ? index + 1 : 0} / {pages}</span><button type="button" disabled={index + 1 >= pages} onClick={() => setPage(index + 1)}>Próxima</button></footer>
    </>}
  </dialog>;
}



function ExercisePreviewModal({ exercise, detail, onClose }: { exercise: ExerciseRecord; detail?: Omit<WorkoutExerciseDetail, "exerciseId" | "name">; onClose: () => void }) {
  const preview = exerciseGifSource(exercise);
  const sets = Math.max(1, Math.min(12, Number(detail?.sets ?? 3) || 3));
  const metrics = exerciseMetricLabels(exercise);
  const defaults = defaultExerciseDetails(exercise);
  const reps = detail?.reps ?? defaults.reps;
  const load = detail?.load ?? defaults.load;
  return <div className="training-preview-backdrop" role="dialog" aria-modal="true" aria-labelledby="exercise-preview-title"><section className="training-preview-panel exercise-preview-panel"><header><div><span>PRÉVIA DO ALUNO</span><h2 id="exercise-preview-title">Como este exercício aparecerá</h2><p>Esta visualização não altera nem salva a ficha.</p></div><button type="button" aria-label="Fechar prévia" onClick={onClose}><X /></button></header><div className="student-exercise-preview"><div className="student-exercise-preview-media">{preview ? <img src={preview} alt={`Demonstração de ${exercise.name}`} /> : <span>GIF ainda não vinculado</span>}</div><div className="student-exercise-preview-copy"><small>{exercise.phase ?? "Treino principal"} · {exercise.muscleGroup}</small><h3>{exercise.name}</h3><p>{exercise.instructions || "A orientação de execução será adicionada pelo professor."}</p>{exercise.equipmentName && <span className="student-preview-equipment">{exercise.equipmentName}</span>}</div><div className="student-preview-metrics"><div><small>{metrics.sets.toUpperCase()}</small><strong>{sets}</strong></div><div><small>{metrics.reps.toUpperCase()}</small><strong>{reps} {metrics.repsUnit}</strong></div><div><small>{metrics.load.toUpperCase()}</small><strong>{load}{metrics.loadUnit ? ` ${metrics.loadUnit}` : ""}</strong></div><div><small>{metrics.rest.toUpperCase()}</small><strong>{detail?.rest ?? defaults.rest} s</strong></div></div><div className="student-preview-series">{Array.from({ length: sets }, (_, index) => <div key={index}><span>{index + 1}</span><strong>{reps} {metrics.repsUnit}</strong><small>{load}{metrics.loadUnit ? ` ${metrics.loadUnit}` : ""}</small><em>Não concluída</em></div>)}</div><button className="detail-save" type="button" onClick={onClose}>Fechar prévia</button></div></section></div>;
}

function moveWorkoutExerciseBefore(ids: string[], sourceId: string | null, targetId: string | null) {
  if (!sourceId || !targetId || sourceId === targetId) return ids;
  const sourceIndex = ids.indexOf(sourceId);
  if (sourceIndex < 0) return ids;
  const next = ids.filter((id) => id !== sourceId);
  const targetIndex = next.indexOf(targetId);
  next.splice(targetIndex < 0 ? next.length : targetIndex, 0, sourceId);
  return next;
}

function useWorkoutExerciseReorder(ids: string[], onReorder: (orderedIds: string[]) => void) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const touchDragRef = useRef<string | null>(null);
  const touchTargetRef = useRef<string | null>(null);

  function clearDragState() {
    touchDragRef.current = null;
    touchTargetRef.current = null;
    setDraggedId(null);
    setDragOverId(null);
  }

  function finishDrag(destinationId?: string) {
    const sourceId = touchDragRef.current ?? draggedId;
    const targetId = destinationId ?? touchTargetRef.current ?? dragOverId;
    const next = moveWorkoutExerciseBefore(ids, sourceId, targetId);
    clearDragState();
    if (next.some((id, index) => id !== ids[index])) onReorder(next);
  }

  function handleDragStart(event: React.DragEvent<HTMLElement>, exerciseId: string) {
    event.dataTransfer.effectAllowed = "move";
    setDraggedId(exerciseId);
    setDragOverId(exerciseId);
  }

  function handleDragOver(event: React.DragEvent<HTMLElement>, exerciseId: string) {
    event.preventDefault();
    setDragOverId(exerciseId);
  }

  function handleTouchStart(event: React.TouchEvent<HTMLButtonElement>, exerciseId: string) {
    event.stopPropagation();
    touchDragRef.current = exerciseId;
    touchTargetRef.current = exerciseId;
    setDraggedId(exerciseId);
    setDragOverId(exerciseId);
  }

  function handleTouchMove(event: React.TouchEvent<HTMLButtonElement>) {
    if (!touchDragRef.current) return;
    event.preventDefault();
    const point = event.touches[0];
    const target = point ? document.elementFromPoint(point.clientX, point.clientY)?.closest<HTMLElement>("[data-workout-exercise-id]") : null;
    const exerciseId = target?.dataset.workoutExerciseId;
    if (exerciseId && ids.includes(exerciseId)) {
      touchTargetRef.current = exerciseId;
      setDragOverId(exerciseId);
    }
  }

  return { draggedId, dragOverId, handleDragStart, handleDragOver, handleDrop: (event: React.DragEvent<HTMLElement>, exerciseId: string) => { event.preventDefault(); finishDrag(exerciseId); }, handleDragEnd: () => finishDrag(), handleTouchStart, handleTouchMove, handleTouchEnd: () => finishDrag() };
}

function WorkoutExerciseActionMenu({ exercise, editing, combo, onSwap, onAdjust, onRemove }: { exercise: ExerciseRecord; editing: boolean; combo: { joined: boolean; full: boolean; onToggle: () => void } | null; onSwap: () => void; onAdjust: () => void; onRemove: () => void }) {
  function closeMenu(event: React.MouseEvent<HTMLButtonElement>) {
    event.currentTarget.closest("details")?.removeAttribute("open");
  }
  return <details className="workout-exercise-actions-menu" onToggle={(event) => { if (event.currentTarget.open) event.currentTarget.querySelector(".workout-exercise-actions-popover")?.scrollIntoView({ block: "nearest" }); }}><summary aria-label={`Mais ações para ${exercise.name}`} title="Mais ações"><MoreHorizontal size={18} /></summary><div className="published-actions-popover workout-exercise-actions-popover"><button type="button" onClick={(event) => { closeMenu(event); onAdjust(); }}>{editing ? "Concluir ajuste" : "Ajustar e método"}</button>{combo && <button type="button" disabled={combo.full} onClick={(event) => { closeMenu(event); combo.onToggle(); }}>{combo.joined ? "Separar do próximo" : combo.full ? `Máximo de ${MAX_COMBO} combinados` : "Combinar com o próximo"}</button>}<button type="button" onClick={(event) => { closeMenu(event); onSwap(); }}><Shuffle size={13} /> Trocar</button><button type="button" className="danger" onClick={(event) => { closeMenu(event); onRemove(); }}>Excluir</button></div></details>;
}

function WorkoutExecutionPreviewModal({ exercises, selectedExercises, exerciseDetails, title = "Como a ficha será recebida", onClose, onReorder }: { exercises: ExerciseRecord[]; selectedExercises: string[]; exerciseDetails: Record<string, Omit<WorkoutExerciseDetail, "exerciseId" | "name">>; title?: string; onClose: () => void; onReorder: (orderedIds: string[]) => void }) {
  const selected = selectedExercises.map((id) => exercises.find((exercise) => exercise.id === id)).filter((exercise): exercise is ExerciseRecord => Boolean(exercise));
  const reorder = useWorkoutExerciseReorder(selectedExercises, onReorder);
  return <div className="training-preview-backdrop" role="dialog" aria-modal="true" aria-labelledby="workout-preview-title"><section className="training-preview-panel workout-execution-preview-panel"><header><div><span>PRÉVIA DO ALUNO · TREINO EM EXECUÇÃO</span><h2 id="workout-preview-title">{title}</h2><p>Confira a ordem, os GIFs e os parâmetros. Arraste o ícone para reorganizar.</p></div><button type="button" aria-label="Fechar prévia" onClick={onClose}><X /></button></header><div className="workout-execution-preview-list">{selected.map((exercise, index) => { const detail = exerciseDetails[exercise.id]; const preview = exerciseGifSource(exercise); const metrics = exerciseMetricLabels(exercise); const defaults = defaultExerciseDetails(exercise); const combo = comboAt(selected.map((item) => exerciseDetails[item.id]), index); const technique = trainingMethod(detail?.method); return <article className={`student-execution-preview-card${reorder.dragOverId === exercise.id ? " is-drag-over" : ""}${reorder.draggedId === exercise.id ? " is-dragging" : ""}`} data-workout-exercise-id={exercise.id} draggable onDragStart={(event) => reorder.handleDragStart(event, exercise.id)} onDragOver={(event) => reorder.handleDragOver(event, exercise.id)} onDrop={(event) => reorder.handleDrop(event, exercise.id)} onDragEnd={reorder.handleDragEnd} key={exercise.id}><div className="student-execution-preview-order"><button type="button" className="student-preview-drag-handle" aria-label={`Arrastar ${exercise.name}`} title="Arraste para mudar a ordem" onTouchStart={(event) => reorder.handleTouchStart(event, exercise.id)} onTouchMove={reorder.handleTouchMove} onTouchEnd={reorder.handleTouchEnd}><GripVertical size={14} /></button><span className="student-execution-preview-index">{String(index + 1).padStart(2, "0")}</span></div><div className="student-execution-preview-media">{preview ? <img src={preview} alt={`Demonstração de ${exercise.name}`} /> : <span>Sem GIF</span>}</div><div className="student-execution-preview-copy"><small>{exercise.phase ?? "Treino principal"} · {exercise.muscleGroup}</small><h3>{exercise.name}</h3>{(combo || technique) && <div className="method-badges">{combo && <b>{combo.name} · {combo.position} de {combo.size}</b>}{technique && <b>{technique.label}</b>}</div>}<p>{exercise.instructions || "Orientação objetiva será adicionada pelo professor."}</p><div className="student-preview-inline-metrics"><span><b>{detail?.sets ?? defaults.sets}</b> {metrics.sets.toLowerCase()}</span><span><b>{detail?.reps ?? defaults.reps}</b> {metrics.reps.toLowerCase()} ({metrics.repsUnit})</span><span><b>{detail?.load ?? defaults.load}</b> {metrics.load.toLowerCase()}{metrics.loadUnit ? ` (${metrics.loadUnit})` : ""}</span>{combo && !combo.isLast ? <span>sem descanso, direto para o próximo</span> : <span><b>{detail?.rest ?? defaults.rest}</b> s {metrics.rest.toLowerCase()}</span>}</div></div></article>; })}</div><button className="detail-save" type="button" onClick={onClose}>Fechar prévia</button></section></div>;
}

function WorkoutComposition({ exercises, selectedExercises, exerciseDetails, saving, revealKey, onSwap, onPreview, onParameterChange, onMethodChange, onToggleCombo, onRemove, onReorder }: { exercises: ExerciseRecord[]; selectedExercises: string[]; exerciseDetails: Record<string, Omit<WorkoutExerciseDetail, "exerciseId" | "name">>; saving: boolean; revealKey: number; onSwap: (exercise: ExerciseRecord) => void; onPreview: () => void; onParameterChange: (exerciseId: string, field: "sets" | "reps" | "load" | "rest", value: string) => void; onMethodChange: (exerciseId: string, method: string) => void; onToggleCombo: (index: number) => void; onRemove: (exercise: ExerciseRecord) => void; onReorder: (orderedIds: string[]) => void }) {
  const [editingExerciseId, setEditingExerciseId] = useState<string | null>(null);
  const selected = selectedExercises.map((id) => exercises.find((exercise) => exercise.id === id)).filter((exercise): exercise is ExerciseRecord => Boolean(exercise));
  const reorder = useWorkoutExerciseReorder(selectedExercises, onReorder);
  return <section className="workout-composition" aria-label="Exercícios incluídos no treino"><header><div><small>TREINO EM MONTAGEM</small><strong>{selected.length} {selected.length === 1 ? "exercício adicionado" : "exercícios adicionados"}</strong></div><div className="workout-composition-header-actions"><button className="detail-secondary" type="button" onClick={onPreview} disabled={saving}><Eye size={13} /> Prévia do treino</button></div></header>{!selected.length ? <p>Adicione um exercício para iniciar.</p> : <div className={revealKey ? "assist-reveal" : undefined} key={revealKey}>{selected.map((exercise, index) => { const editing = editingExerciseId === exercise.id; const detail = exerciseDetails[exercise.id]; const metrics = exerciseMetricLabels(exercise); const defaults = defaultExerciseDetails(exercise); const gif = exerciseGifSource(exercise); const rows = selected.map((item) => exerciseDetails[item.id]); const combo = comboAt(rows, index); const joined = Boolean(combo && !combo.isLast); const nextCombo = comboAt(rows, index + 1); const full = !joined && (combo?.size ?? 1) + (nextCombo?.size ?? 1) > MAX_COMBO; const technique = trainingMethod(detail?.method); const nextDetail = rows[index + 1]; const differentSets = joined && nextDetail && (detail?.sets ?? defaults.sets) !== nextDetail.sets; return <article className={`${editing ? "editing " : ""}${combo ? "in-combo " : ""}${joined ? "combo-continues " : ""}${reorder.dragOverId === exercise.id ? "is-drag-over " : ""}${reorder.draggedId === exercise.id ? "is-dragging" : ""}`} data-workout-exercise-id={exercise.id} draggable={!saving} key={exercise.id} style={{ "--i": index } as React.CSSProperties} onDragStart={(event) => reorder.handleDragStart(event, exercise.id)} onDragOver={(event) => reorder.handleDragOver(event, exercise.id)} onDrop={(event) => reorder.handleDrop(event, exercise.id)} onDragEnd={reorder.handleDragEnd}><div className="workout-composition-row"><div className="workout-composition-order"><button type="button" className="workout-exercise-drag-handle" disabled={saving} aria-label={`Arrastar ${exercise.name}`} title="Arraste para mudar a ordem" onTouchStart={(event) => reorder.handleTouchStart(event, exercise.id)} onTouchMove={reorder.handleTouchMove} onTouchEnd={reorder.handleTouchEnd}><GripVertical size={14} /></button><span>{String(index + 1).padStart(2, "0")}</span></div><div className="workout-composition-copy"><strong>{exercise.name}</strong><small>{exercise.phase ?? "Treino principal"} · {exercise.muscleGroup} · {detail?.sets ?? defaults.sets} {metrics.sets.toLowerCase()} × {detail?.reps ?? defaults.reps} {metrics.repsUnit}</small>{(combo || technique) && <span className="method-badges">{combo && <b>{combo.name} · {combo.position} de {combo.size}</b>}{technique && <b>{technique.label}</b>}</span>}</div><div className="workout-composition-gif" aria-label={gif ? `GIF de ${exercise.name}` : `${exercise.name} sem GIF`}>{gif ? <img loading="lazy" src={gif} alt={`Demonstração de ${exercise.name}`} /> : <span>GIF</span>}</div><div className="workout-composition-actions"><WorkoutExerciseActionMenu exercise={exercise} editing={editing} combo={index < selected.length - 1 ? { joined, full, onToggle: () => onToggleCombo(index) } : null} onSwap={() => onSwap(exercise)} onAdjust={() => setEditingExerciseId(editing ? null : exercise.id)} onRemove={() => onRemove(exercise)} /></div></div>{editing && <div className="workout-inline-parameters"><label>{metrics.sets}<input inputMode="numeric" value={detail?.sets ?? defaults.sets} onChange={(event) => onParameterChange(exercise.id, "sets", event.target.value)} /></label><label>{metrics.reps}<small className="exercise-field-unit">{metrics.repsUnit}</small><input inputMode={metrics.repsInputMode} value={detail?.reps ?? defaults.reps} onChange={(event) => onParameterChange(exercise.id, "reps", event.target.value)} /></label><label>{metrics.load}<small className="exercise-field-unit">{metrics.loadUnit || "sem unidade"}</small><input inputMode={metrics.loadInputMode} value={detail?.load ?? defaults.load} onChange={(event) => onParameterChange(exercise.id, "load", event.target.value)} /></label><label>{metrics.rest}<small className="exercise-field-unit">s</small><input inputMode="numeric" value={detail?.rest ?? defaults.rest} onChange={(event) => onParameterChange(exercise.id, "rest", event.target.value)} /></label><label className="workout-method-field">Método<select value={technique?.id ?? ""} disabled={saving} onChange={(event) => onMethodChange(exercise.id, event.target.value)}><option value="">Tradicional</option>{TRAINING_METHODS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label></div>}
      {differentSets && <p className="workout-method-hint">Atenção: os exercícios combinados estão com quantidade de séries diferente.</p>}
    </article>; })}</div>}</section>;
}

function HoverGifPreview({ src, alt, className, placeholder = "GIF" }: { src?: string; alt: string; className: string; placeholder?: string }) {
  const [playing, setPlaying] = useState(false);
  if (!src) return <span className={`${className} is-empty`} aria-label={`${alt}. ${placeholder} ainda não vinculado`}>{placeholder}<small>Sem demonstração</small></span>;
  return <button
    type="button"
    className={`${className} exercise-gif-preview${playing ? " is-playing" : ""}`}
    aria-label={playing ? `Parar demonstração de ${alt.replace(/^Demonstração de /, "")}` : `Reproduzir ${alt}`}
    aria-pressed={playing}
    title={playing ? "Parar demonstração" : "Carregar demonstração somente ao solicitar"}
    onClick={() => setPlaying((current) => !current)}
  >
    {playing ? <img src={src} alt="" /> : <><span aria-hidden="true">▶</span><small>Ver GIF</small></>}
  </button>;
}

function reviewedFile(row: ExerciseRecord) {
  if (row.gifMaleUrl || row.gifUrl || row.gifFemaleUrl || row.gifMaleOptimizedUrl || row.gifFemaleOptimizedUrl || row.gifOptimizedUrl) return "";
  const path = row.gifMalePath || row.gifPath;
  return path?.startsWith("gif-library/") ? path.slice(12) : verifiedGifDefinition(row.name)?.maleFile ?? "";
}

function mediaKey(value: string) {
  try {
    const url = new URL(value, "https://local.invalid");
    if (url.searchParams.has("id")) return "id:" + url.searchParams.get("id");
    return decodeURIComponent(url.pathname).replace(/^.*\/o\//, "").replace(/^\/+/, "").replace(/^exercise-gifs\//, "gif-library/");
  } catch { return value; }
}

function exerciseLinks(rows: ExerciseRecord[]) {
  const links = new Map<string, ExerciseRecord[]>();
  for (const row of rows) {
    const file = reviewedFile(row);
    for (const value of [row.gifPath, row.gifMalePath, row.gifFemalePath, row.gifUrl, row.gifMaleUrl, row.gifFemaleUrl,
      file && gifLibraryStoragePath(file), !row.gifFemaleUrl && verifiedExerciseGif(row.name, "feminino")]) {
      if (!value) continue;
      const key = mediaKey(value);
      const existing = links.get(key) ?? [];
      if (!existing.includes(row)) existing.push(row);
      links.set(key, existing);
    }
  }
  return links;
}

function gifLibraryStoragePath(file: string) {
  return `gif-library/${file.replace(/\\/g, "/").replace(/^\/+/, "")}`;
}

function catalogGifFallback(item: GifCatalogItem) {
  // A biblioteca masculina já está no Firebase Storage. Os originais femininos
  // continuam no acervo licenciado e são exibidos pela rota interna para que o
  // navegador não tente abrir diretamente o domínio do Google Drive.
  return item.profile === "feminino"
    ? `/api/catalog-gif?id=${encodeURIComponent(item.id)}`
    : item.url;
}

function CatalogGifPreview({ item, onSource }: { item: GifCatalogItem; onSource?: (src: string) => void }) {
  const catalogFallback = catalogGifFallback(item);
  const [source, setSource] = useState(storage ? "" : catalogFallback);
  const [loading, setLoading] = useState(Boolean(storage));
  useEffect(() => {
    let active = true;
    const resolve = (url: string) => {
      if (!active) return;
      setSource(url); setLoading(false);
      if (!url) onSource?.("");
    };
    if (storage) getDownloadURL(storageRef(storage, gifLibraryStoragePath(item.file))).then(resolve).catch(() => resolve(catalogFallback));
    else resolve(catalogFallback);
    return () => { active = false; };
  }, [catalogFallback, item.file, onSource]);
  if (!source) return <span className="gif-catalog-preview is-empty"><small>{loading ? "Carregando GIF…" : "GIF indisponível"}</small></span>;
  return <span className="gif-catalog-preview" role="img" aria-label={`Prévia de ${item.name}`}><img src={source} alt="" loading={onSource ? "eager" : "lazy"} onLoad={() => onSource?.(source)} onError={() => {
    if (source !== catalogFallback && catalogFallback) setSource(catalogFallback);
    else { setSource(""); onSource?.(""); }
  }} /></span>;
}

function ExerciseLibrary({ exercises, accessRole, onEdit, onLinkGif, onRemove, onPreview }: { exercises: ExerciseRecord[]; accessRole: string; onEdit: (exercise: ExerciseRecord) => void; onLinkGif: (exercise: ExerciseRecord) => void; onRemove: (exercise: ExerciseRecord) => void; onPreview: (exercise: ExerciseRecord) => void }) {
  const [openGroups, setOpenGroups] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const visibleExercises = sortByName(exercises.filter((exercise) => matchesSearch(search, exercise.name, exercise.muscleGroup, exercise.secondaryMuscles, exercise.equipmentName, gifCatalogQuery(exercise.name, exercise.muscleGroup))));
  function toggleGroup(group: string) { setOpenGroups((current) => current.includes(group) ? current.filter((item) => item !== group) : [...current, group]); }
  return <div className="exercise-library">
    <div className="library-phase-legend"><span>EXERCÍCIOS JÁ CADASTRADOS</span><p>Busque em português, inglês, por trecho do nome ou com pequenos erros de digitação.</p><label className="library-search"><Search size={15} /><input type="search" aria-label="Buscar exercício cadastrado" placeholder="Buscar exercício..." value={search} onChange={(event) => setSearch(event.target.value)} /></label><div>{exercisePhaseOrder.filter((phase) => visibleExercises.some((exercise) => (exercise.phase ?? "Treino principal") === phase)).map((phase) => <em key={phase}>{phase}</em>)}</div></div>
    {!visibleExercises.length && <p className="library-search-empty">Nenhum exercício encontrado. Tente outro nome, termo em inglês ou parte do nome.</p>}
    {exercisePhaseOrder.map((phase) => {
      const phaseExercises = visibleExercises.filter((exercise) => (exercise.phase ?? "Treino principal") === phase);
      if (!phaseExercises.length) return null;
      const phaseKey = `phase:${phase}`;
      const isPhaseOpen = openGroups.includes(phaseKey);
      const guide = exercisePhaseGuide(phase);
      return <section className={isPhaseOpen ? "library-phase-group open" : "library-phase-group"} key={phase}>
        <button className="collapse-header library-phase-header" type="button" onClick={() => toggleGroup(phaseKey)}><span>{isPhaseOpen ? <ChevronDown /> : <ChevronRight />}{exercisePhaseIcon(phase)}{phase}</span><small>{phaseExercises.length} exercícios · {guide.label}</small></button>
        {isPhaseOpen && <div className="collapse-content"><p className="library-phase-description">{guide.detail}</p>{exerciseRegionOrder.map((region) => {
          const regionExercises = phaseExercises.filter((exercise) => (exercise.bodyRegion ?? "Membros superiores") === region);
          if (!regionExercises.length) return null;
          const regionKey = `${phaseKey}:${region}`;
          const isRegionOpen = openGroups.includes(regionKey);
          return <section className={isRegionOpen ? "library-region-group open" : "library-region-group"} key={region}>
            <button className="collapse-header" type="button" onClick={() => toggleGroup(regionKey)}><span>{isRegionOpen ? <ChevronDown /> : <ChevronRight />}{exerciseRegionIcon(region)}{region}</span><small>{regionExercises.length} exercícios</small></button>
            {isRegionOpen && <div className="collapse-content">{sortText(Array.from(new Set(regionExercises.map((exercise) => exercise.muscleGroup)))).map((muscleGroup) => <div className="library-class-group" key={`${regionKey}-${muscleGroup}`}>
              <div className="library-class-heading"><h4>{muscleGroup}</h4><small>{regionExercises.filter((exercise) => exercise.muscleGroup === muscleGroup).length} exercícios</small></div>
              {regionExercises.filter((exercise) => exercise.muscleGroup === muscleGroup).map((exercise) => { const file = reviewedFile(exercise); const maleGif = exercise.gifMaleUrl || exercise.gifUrl || exercise.gifMaleOptimizedUrl || file; const femaleGif = exercise.gifFemaleUrl || exercise.gifFemaleOptimizedUrl || verifiedExerciseGif(exercise.name,"feminino"); const hasSavedGif = Boolean(exercise.gifMaleUrl || exercise.gifUrl || exercise.gifFemaleUrl); return <div className="library-exercise-row" key={exercise.id}>
                {file ? <CatalogGifPreview item={{ name: exercise.name, file, id: file, profile: "masculino", audience: "masculino", equipment: "", muscle: exercise.muscleGroup, url: packagedGifUrl(file) }} /> : <HoverGifPreview className="library-exercise-gif" src={exerciseGifSource(exercise)} alt={exercise.name} />}
                <div><strong>{exercise.name}</strong><small>{exercise.exerciseType ?? "Força"}{exercise.secondaryMuscles ? ` · auxiliares: ${exercise.secondaryMuscles}` : ""}{exercise.equipmentName ? ` · máquina: ${exercise.equipmentName}` : ""}{maleGif && femaleGif ? " · GIF masculino e feminino" : maleGif ? " · GIF masculino" : femaleGif ? " · GIF feminino" : " · sem GIF"}{exercise.gifMatch === "equivalent" ? " · demonstração equivalente" : ""}{!hasSavedGif && maleGif ? " · catálogo revisado" : ""}</small></div>
                <div className="exercise-actions"><button type="button" onClick={() => onLinkGif(exercise)}>{maleGif || femaleGif ? "Ajustar GIF" : "Vincular GIF"}</button><button type="button" className="exercise-preview-button" onClick={() => onPreview(exercise)}><Eye size={13} /> Ver</button><button type="button" onClick={() => onEdit(exercise)}>Editar</button>{accessRole === "admin" && <button type="button" onClick={() => onRemove(exercise)}>Excluir</button>}</div>
              </div>; })}
            </div>)}</div>}
          </section>;
        })}</div>}
      </section>;
    })}
  </div>;
}

type GifCatalogAudience = "masculino" | "feminino" | "geral";
type GifCatalogItem = { id: string; name: string; file: string; url: string; equipment: string; muscle: string; profile: "masculino" | "feminino"; audience: GifCatalogAudience };
type SelectedCatalogGif = { url: string; path: string; profile: "masculino" | "feminino" };

function classifyFemaleCatalogItem(item: { name: string; file: string; equipment?: string; muscle?: string }): GifCatalogAudience {
  const parts = item.file.split("/").map((part) => part.toLocaleUpperCase("pt-BR"));
  const equipment = (item.equipment ?? parts[1] ?? "").toLocaleUpperCase("pt-BR");
  const muscle = (item.muscle ?? parts[2] ?? "").toLocaleUpperCase("pt-BR");
  const name = item.name.toLocaleLowerCase("pt-BR");
  if (!name.includes("femal") || equipment === "CARDIO" || muscle === "GERAL") return "geral";
  return "feminino";
}

function gifAudienceLabel(audience: GifCatalogAudience) {
  return audience === "feminino" ? "Feminino" : audience === "masculino" ? "Masculino" : "Geral / neutro";
}

function GifCatalogPicker({ open, initialQuery, initialEquipment, initialMuscle, links, editingId, onClose, onSelect }: { open: boolean; initialQuery: string; initialEquipment: string; initialMuscle: string; links: Map<string, ExerciseRecord[]>; editingId: string | null; onClose: () => void; onSelect: (item: GifCatalogItem) => Promise<void> }) {
  const [items, setItems] = useState<GifCatalogItem[]>([]);
  const [profileFilter, setProfileFilter] = useState<"" | GifCatalogAudience>("");
  const [equipment, setEquipment] = useState("");
  const [muscle, setMuscle] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [limit, setLimit] = useState(48);
  useEffect(() => setLimit(48), [query, profileFilter, equipment, muscle, open]);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  useEffect(() => {
    if (!open || items.length) return;
    setLoading(true);
    Promise.all([fetch("/gif-catalog.json"), fetch("/gif-catalog-feminine.json")]).then(async ([maleResponse, femaleResponse]) => {
      const male = maleResponse.ok ? await maleResponse.json() as Array<Omit<GifCatalogItem, "profile">> : [];
      const female = femaleResponse.ok ? await femaleResponse.json() as Array<Omit<GifCatalogItem, "profile">> : [];
      setItems([
        ...male.map((item) => ({ ...item, profile: "masculino" as const, audience: "masculino" as const })),
        ...female.map((item) => ({ ...item, profile: "feminino" as const, audience: classifyFemaleCatalogItem(item) })),
      ]);
    }).catch(() => setItems([])).finally(() => setLoading(false));
  }, [items.length, open]);
  useEffect(() => { if (open) { setProfileFilter(""); setQuery(initialQuery); setEquipment(initialEquipment); setMuscle(initialMuscle); } }, [initialEquipment, initialMuscle, initialQuery, open]);
  if (!open) return null;
  const normalized = query.trim().toLocaleLowerCase("pt-BR");
  const linked = (item: GifCatalogItem) => Array.from(new Set([gifLibraryStoragePath(item.file), item.url, catalogGifFallback(item)].flatMap(key => links.get(mediaKey(key)) ?? [])));
  const scopedItems = items.filter((item) => !profileFilter || item.audience === profileFilter);
  const equipmentFolders = sortText(Array.from(new Set(scopedItems.map((item) => item.equipment))));
  const muscleFolders = Array.from(new Set(scopedItems.filter((item) => !equipment || item.equipment === equipment).map((item) => item.muscle))).sort(compareText);
  const filtered = sortByName(scopedItems.filter((item) => (!equipment || item.equipment === equipment) && (!muscle || item.muscle === muscle) && (!normalized || matchesSearch(query, item.name, item.equipment, item.muscle, item.profile, item.audience))));
  const usedCount = items.filter((item) => linked(item).length).length;
  return <div className="gif-catalog-modal" role="dialog" aria-modal="true" aria-label="Catálogo de GIFs"><div className="gif-catalog-panel"><header><div><span>CATÁLOGO DA BIBLIOTECA · TODOS OS PERFIS</span><h3>Escolher demonstração</h3><p>Navegue pelas pastas de perfil, equipamento, grupo muscular e exercício.</p></div><button type="button" aria-label="Fechar catálogo" onClick={onClose}><X /></button></header>{loading ? <p className="panel-helper">Carregando os catálogos masculino, feminino e geral…</p> : <><div className="gif-catalog-summary" aria-label="Resumo da biblioteca"><div><small>CATÁLOGO TOTAL</small><strong>{items.length.toLocaleString("pt-BR")}</strong><span>GIFs disponíveis</span></div><div><small>EM USO NESTA ACADEMIA</small><strong>{usedCount.toLocaleString("pt-BR")}</strong><span>já vinculados a exercícios</span></div><div><small>DISPONÍVEIS</small><strong>{Math.max(0, items.length - usedCount).toLocaleString("pt-BR")}</strong><span>prontos para usar</span></div></div><p className="panel-helper">Escolha Masculino, Feminino ou Geral / neutro para separar as demonstrações sem misturar perfis.</p><div className="gif-folder-browser"><div><small>1 · PERFIL DA DEMONSTRAÇÃO</small><div className="gif-folder-list"><button type="button" className={!profileFilter ? "active" : ""} onClick={() => { setProfileFilter(""); setEquipment(""); setMuscle(""); setQuery(""); }}>TODOS OS GIFS</button><button type="button" className={profileFilter === "masculino" ? "active" : ""} onClick={() => { setProfileFilter("masculino"); setEquipment(""); setMuscle(""); setQuery(""); }}>MASCULINO</button><button type="button" className={profileFilter === "feminino" ? "active" : ""} onClick={() => { setProfileFilter("feminino"); setEquipment(""); setMuscle(""); setQuery(""); }}>FEMININO</button><button type="button" className={profileFilter === "geral" ? "active" : ""} onClick={() => { setProfileFilter("geral"); setEquipment(""); setMuscle(""); setQuery(""); }}>GERAL / NEUTRO</button></div></div><div><small>2 · EQUIPAMENTO</small><div className="gif-folder-list">{equipmentFolders.map((folder) => <button type="button" className={equipment === folder ? "active" : ""} key={folder} onClick={() => { setEquipment(folder); setMuscle(""); setQuery(""); }}>{folder.replace("EXERCÍCIOS ", "")}</button>)}</div></div><div><small>3 · GRUPO MUSCULAR</small><div className="gif-folder-list">{muscleFolders.map((folder) => <button type="button" className={muscle === folder ? "active" : ""} key={folder} onClick={() => { setMuscle(folder); setQuery(""); }}>{folder}</button>)}</div></div></div><input value={query} onChange={(event) => setQuery(event.target.value)} type="search" aria-label="Buscar GIF por nome, equipamento ou músculo" placeholder="Buscar GIF, equipamento ou músculo…" />{!equipment && <p className="panel-helper">Escolha uma pasta de equipamento para refinar os movimentos.</p>}<div className="gif-catalog-grid">{filtered.slice(0, limit).map((item) => { const rows = linked(item); const inUse = rows.length > 0; return <div key={item.file + item.id}><button type="button" className={inUse ? "is-in-use" : ""} key={`${item.file}-${item.id}`} disabled={selectingId === item.id} onClick={async () => { const others = rows.filter(row => row.id !== editingId); if (others.length && !window.confirm("GIF já vinculado a " + others.map(row => row.name).join(", ") + ". Usar também neste exercício?")) return; setSelectingId(item.id); await onSelect(item); setSelectingId(null); }}><CatalogGifPreview item={item} /><span><strong>{item.name.replace(/[-_]+/g, " ")}</strong><small>{gifAudienceLabel(item.audience)} · {item.equipment} · {item.muscle}</small><em className={inUse ? "gif-use-badge used" : "gif-use-badge"}>{inUse ? "Já vinculado" : "Disponível"}</em></span></button>{inUse && <details><summary>Ver vínculos ({rows.length})</summary>{rows.map(row => <p key={row.id}>{row.name}</p>)}</details>}</div>; })}</div>{filtered.length > limit && <button type="button" className="detail-secondary" onClick={() => setLimit(limit + 48)}>Mostrar mais GIFs</button>}{!filtered.length && equipment && <p className="panel-helper">Não há GIF nessa combinação de pastas.</p>}</>}</div></div>;
}

function PublishedWorkouts({ workouts, onEditWorkout, onRemoveWorkout, onPreviewWorkout, onReorderWorkouts, targetStudentId, onPrintWorkout }: {
  workouts: WorkoutRecord[]; targetStudentId: string;
  onEditWorkout: (item: WorkoutRecord) => void; onRemoveWorkout: (item: WorkoutRecord) => void; onPreviewWorkout: (item: WorkoutRecord) => void;
  onReorderWorkouts: (orderedIds: string[]) => void | Promise<void>; onPrintWorkout?: (item: WorkoutRecord) => void;
}) {
  const [search, setSearch] = useState("");
  const [selectedStudentId, setSelectedStudentId] = useState(targetStudentId);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const touchDragRef = useRef<string | null>(null);
  const touchTargetRef = useRef<string | null>(null);
  const visibleWorkouts = workouts.filter((workout) => workout.status !== "draft");
  const studentChoices = Array.from(new Map(visibleWorkouts.map((workout) => {
    const id = workout.studentRecordId ?? workout.studentId ?? workout.studentUserId ?? workout.studentName;
    return [id, { id, name: workout.studentName || "Aluno sem nome" }];
  })).values()).sort((first, second) => first.name.localeCompare(second.name, "pt-BR"));
  const scopedWorkouts = visibleWorkouts.filter((workout) => !selectedStudentId || workout.studentRecordId === selectedStudentId || workout.studentId === selectedStudentId || workout.studentUserId === selectedStudentId);
  const shown = scopedWorkouts.filter((item) => matchesSearch(search, item.name, item.studentName, item.workoutCode, item.recommendedDay)).sort((first, second) => (selectedStudentId ? 0 : compareText(first.studentName, second.studentName)) || compareWorkoutsByCode(first, second));
  const canReorder = Boolean(selectedStudentId) && !search.trim() && shown.length > 1;

  useEffect(() => {
    setSelectedStudentId(targetStudentId);
    setDraggedId(null);
    setDragOverId(null);
  }, [targetStudentId]);

  function clearDragState() {
    touchDragRef.current = null;
    touchTargetRef.current = null;
    setDraggedId(null);
    setDragOverId(null);
  }

  function reorderFrom(sourceId: string | null, destinationId: string | null) {
    if (!canReorder || !sourceId || !destinationId || sourceId === destinationId) return;
    const next = [...shown];
    const sourceIndex = next.findIndex((item) => item.id === sourceId);
    const destinationIndex = next.findIndex((item) => item.id === destinationId);
    if (sourceIndex < 0 || destinationIndex < 0) return;
    const [moved] = next.splice(sourceIndex, 1);
    next.splice(destinationIndex, 0, moved);
    void onReorderWorkouts(next.map((item) => item.id));
  }

  function finishDrag(destinationId?: string) {
    const sourceId = touchDragRef.current ?? draggedId;
    const targetId = destinationId ?? touchTargetRef.current ?? dragOverId;
    clearDragState();
    reorderFrom(sourceId, targetId);
  }

  function handleTouchStart(event: React.TouchEvent<HTMLButtonElement>, workoutId: string) {
    if (!canReorder) return;
    event.stopPropagation();
    touchDragRef.current = workoutId;
    touchTargetRef.current = workoutId;
    setDraggedId(workoutId);
    setDragOverId(workoutId);
  }

  function handleTouchMove(event: React.TouchEvent<HTMLButtonElement>) {
    if (!touchDragRef.current) return;
    event.preventDefault();
    const point = event.touches[0];
    const target = point ? document.elementFromPoint(point.clientX, point.clientY)?.closest<HTMLElement>("[data-workout-id]") : null;
    const workoutId = target?.dataset.workoutId;
    if (workoutId && shown.some((item) => item.id === workoutId)) {
      touchTargetRef.current = workoutId;
      setDragOverId(workoutId);
    }
  }

  const actionMenu = (label: string, onPrint: () => void, onEdit: () => void, onRemove: () => void) => <details className="published-actions-menu"><summary aria-label={label} title="Mais ações"><MoreHorizontal size={17} /></summary><div className="published-actions-popover"><button type="button" onClick={onPrint}><Printer size={13} /> Imprimir</button><button type="button" onClick={onEdit}>Editar treino publicado</button><button type="button" className="danger" onClick={onRemove}>Excluir</button></div></details>;

  const renderWorkout = (workout: WorkoutRecord, index: number) => {
    const code = normalizeWorkoutCode(workout.workoutCode, workout.name) || String.fromCharCode(65 + index);
    const level = workout.level ?? "Fundação";
    const audience = workout.audience ?? "Personalizado";
    const duration = estimatedWorkoutDurationLabel(workout.exerciseDetails ?? [], workout.exerciseIds.length);
    return <div className={`published-template-row${dragOverId === workout.id ? " is-drag-over" : ""}${draggedId === workout.id ? " is-dragging" : ""}`} data-workout-id={workout.id} key={workout.id} draggable={canReorder} onDragStart={(event) => { if (!canReorder) { event.preventDefault(); return; } event.dataTransfer.effectAllowed = "move"; setDraggedId(workout.id); setDragOverId(workout.id); }} onDragOver={(event) => { if (!canReorder) return; event.preventDefault(); setDragOverId(workout.id); }} onDrop={(event) => { event.preventDefault(); finishDrag(workout.id); }} onDragEnd={() => finishDrag()}>
      <div className="published-template-main"><button className="published-drag-handle" type="button" disabled={!canReorder} aria-label={canReorder ? `Arrastar Treino ${code}` : "Selecione um aluno para ordenar"} title={canReorder ? "Arraste para mudar a ordem" : "Selecione um aluno para ordenar"} onTouchStart={(event) => handleTouchStart(event, workout.id)} onTouchMove={handleTouchMove} onTouchEnd={() => finishDrag()}><GripVertical size={16} /><span>Arraste</span></button><div className="published-template-copy"><strong>Treino {code}</strong><small className="published-template-name">{displayWorkoutCardName(workout.name)}</small><div className="published-template-meta"><span className={`template-chip template-chip-level level-${machineCode(level)}`}><Trophy size={12} /> {level}</span><span className="template-chip template-chip-day"><Dumbbell size={12} /> Treino {code}</span><span className="template-chip template-chip-audience personalized"><Users size={12} /> {audience}</span><span className="template-chip template-chip-count"><ClipboardList size={12} /> {workout.exerciseIds.length} exercícios</span><span className="template-chip template-chip-duration"><Clock3 size={12} /> {duration}</span></div><small className="published-template-student"><Users size={12} /> Publicado para {workout.studentName || "aluno não informado"}</small></div></div><div className="published-item-actions has-status"><em>Publicado</em><button type="button" onClick={() => onPreviewWorkout(workout)}><Eye size={13} /> Visualizar</button>{actionMenu(`Ações do Treino ${code}`, () => printWorkoutSheet(workout, "ALUNO", onPrintWorkout), () => onEditWorkout(workout), () => onRemoveWorkout(workout))}</div>
    </div>;
  };
  return <details className="workspace-panel published-workouts training-collapsible-card">
    <summary className="training-card-summary"><span><small>PUBLICAÇÕES</small><strong>Treinos publicados ({visibleWorkouts.length})</strong><em>Consulte e reorganize a sequência de cada aluno.</em></span><ChevronDown /></summary>
    <div className="training-card-content"><label className="workspace-search"><Search /><input type="search" placeholder="Buscar treino ou aluno" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      <div className="published-reorder-toolbar"><label><span>Aluno da sequência</span><select aria-label="Aluno para reorganizar" value={selectedStudentId} onChange={(event) => { setSelectedStudentId(event.target.value); setSearch(""); clearDragState(); }}><option value="">Selecione um aluno</option>{studentChoices.map((student) => <option value={student.id} key={student.id}>{student.name}</option>)}</select></label><p>{canReorder ? "Arraste uma ficha para definir a ordem A, B, C…" : selectedStudentId ? (search.trim() ? "Limpe a busca para reorganizar a sequência." : "É preciso ter pelo menos dois treinos publicados para reorganizar.") : "Selecione um aluno para reorganizar a sequência."}</p></div>
      <div className="published-list">{shown.length ? shown.map(renderWorkout) : <p>Nenhum treino publicado encontrado.</p>}</div>
    </div></details>;

}

function GifLibraryImporter({ onFeedback }: { onFeedback: (message: string) => void }) {
  const access = useAccess();
  const [files, setFiles] = useState<File[]>([]);
  const [running, setRunning] = useState(false);
  type GifImportProgress = { total: number; done: number; skipped: number; failed: number; current: string; status: "running" | "completed" | "interrupted" };
  const progressStorageKey = "orquestra-fit:gif-import-progress";
  const [progress, setProgress] = useState<GifImportProgress | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(progressStorageKey);
      if (!saved) return;
      const parsed = JSON.parse(saved) as GifImportProgress;
      if (!parsed?.total) return;
      setProgress(parsed);
      const completed = parsed.done + parsed.skipped;
      setNotice(parsed.status === "completed"
        ? `Última importação: ${parsed.done} enviados, ${parsed.skipped} já existentes e ${parsed.failed} falharam.`
        : `Importação interrompida em ${completed} de ${parsed.total}. Selecione a pasta novamente para continuar; os arquivos já enviados serão pulados.`);
    } catch {
      // O progresso é apenas uma ajuda visual; nunca deve impedir a tela de abrir.
    }
  }, []);
  useEffect(() => {
    if (!running) return;
    function warnBeforeReload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
      try {
        const saved = window.localStorage.getItem(progressStorageKey);
        if (saved) window.localStorage.setItem(progressStorageKey, JSON.stringify({ ...JSON.parse(saved), status: "interrupted" }));
      } catch {
        // Ignore storage failures while preserving the upload flow.
      }
    }
    window.addEventListener("beforeunload", warnBeforeReload);
    return () => window.removeEventListener("beforeunload", warnBeforeReload);
  }, [running]);
  function saveProgress(next: GifImportProgress) {
    setProgress(next);
    try { window.localStorage.setItem(progressStorageKey, JSON.stringify(next)); } catch { /* ignore quota/private mode errors */ }
  }
  function selectFolder(event: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []).filter((file) => file.type === "image/gif" || file.name.toLowerCase().endsWith(".gif"));
    event.target.value = "";
    setFiles(selected);
    setProgress(null);
    const message = selected.length ? `${selected.length} GIFs selecionados. Clique em Importar uma vez para iniciar.` : "Nenhum GIF foi encontrado. Escolha uma pasta ou arquivos com extensão .gif.";
    setNotice(message);
    onFeedback(message);
  }
  function relativeLibraryPath(file: File) {
    const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const parts = relative.replace(/\\/g, "/").split("/").filter(Boolean);
    const profileIndex = parts.findIndex((part) => part.toLocaleUpperCase("pt-BR") === "MASCULINO" || part.toLocaleUpperCase("pt-BR") === "FEMININO");
    if (profileIndex >= 0) {
      const profile = parts[profileIndex].toLocaleUpperCase("pt-BR");
      const profileParts = parts.slice(profileIndex + 1);
      // A pasta-mãe pode conter MASCULINO/FEMININO -> ACADEMIA -> equipamento.
      // O catálogo publicado usa FEMININO como prefixo e, para o masculino,
      // usa o caminho da academia diretamente.
      if (profileParts[0]?.toLocaleUpperCase("pt-BR") === "ACADEMIA") profileParts.shift();
      return profile === "FEMININO" ? [profile, ...profileParts].join("/") : profileParts.join("/");
    }
    const rootIndex = parts.findIndex((part) => part.startsWith("EXERCÍCIOS ") || part === "KETTLEBELL" || part === "SUPERBAND" || part === "CARDIO");
    return parts.slice(rootIndex >= 0 ? rootIndex : Math.max(parts.length - 1, 0)).join("/");
  }
  function libraryPathCandidates(file: File, normalizedPath: string) {
    const raw = ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).replace(/\\/g, "/").replace(/^\/+/, "");
    const candidates = new Set<string>([normalizedPath, raw]);
    if (normalizedPath.startsWith("FEMININO/")) {
      const withoutProfile = normalizedPath.slice("FEMININO/".length);
      candidates.add(`FEMININO/ACADEMIA/${withoutProfile}`);
      candidates.add(withoutProfile);
    } else {
      candidates.add(`ACADEMIA/${normalizedPath}`);
      candidates.add(`MASCULINO/ACADEMIA/${normalizedPath}`);
    }
    return Array.from(candidates).filter(Boolean);
  }
  async function importLibrary() {
    if (!storage || access.accountType !== "developer") { onFeedback("A importação da biblioteca é exclusiva da conta desenvolvedora."); return; }
    if (!files.length) { const message = "Selecione a pasta com os GIFs primeiro. O botão só inicia após encontrar arquivos .gif."; setNotice(message); onFeedback(message); return; }
    setRunning(true);
    setNotice(`Iniciando envio de ${files.length} GIFs. Arquivos já importados serão pulados.`);
    let done = 0; let skipped = 0; let failed = 0;
    const knownPaths = new Set<string>();
    saveProgress({ total: files.length, done, skipped, failed, current: files[0]?.name ?? "", status: "running" });
    for (const file of files) {
      const relativePath = relativeLibraryPath(file);
      const candidates = libraryPathCandidates(file, relativePath);
      const target = storageRef(storage, gifLibraryStoragePath(relativePath));
      saveProgress({ total: files.length, done, skipped, failed, current: `Verificando duplicidade · ${relativePath}`, status: "running" });
      try {
        const handledPath = candidates.find((candidate) => knownPaths.has(candidate));
        if (handledPath) {
          skipped += 1;
        } else {
          let existingPath = "";
          for (const candidate of candidates) {
            try { await getDownloadURL(storageRef(storage, gifLibraryStoragePath(candidate))); existingPath = candidate; break; }
            catch (error) {
              if ((error as { code?: string })?.code === "storage/unauthorized") throw error;
            }
          }
          if (existingPath) {
            skipped += 1;
          } else {
          if (file.size > 25 * 1024 * 1024) throw new Error("acima de 25 MB");
          await uploadBytes(target, file, { contentType: "image/gif", customMetadata: { source: "orquestra-fit-library", originalPath: relativePath } });
          done += 1;
          }
        }
        candidates.forEach((candidate) => knownPaths.add(candidate));
      } catch (error) {
        failed += 1;
        onFeedback(`${file.name}: ${error instanceof Error ? error.message : "falha no envio"}.`);
      }
      saveProgress({ total: files.length, done, skipped, failed, current: relativePath, status: "running" });
    }
    setRunning(false);
    const message = `Biblioteca concluída: ${done} enviados, ${skipped} já existentes e ${failed} falharam.`;
    saveProgress({ total: files.length, done, skipped, failed, current: "Concluído", status: "completed" });
    setNotice(message);
    onFeedback(message);
  }
  if (access.accountType !== "developer") return null;
  return <section className="workspace-panel gif-library-importer gif-library-importer-footer"><header><div><span>BIBLIOTECA GLOBAL</span><h3>Importação única dos GIFs</h3><p>Ferramenta técnica do desenvolvedor. O pacote fica no Firebase Storage e poderá ser usado por todas as academias. A gestora não precisará repetir esse envio.</p></div></header><div className="gif-library-import-actions"><label className="detail-secondary">Escolher pasta ou arquivos GIF<input type="file" accept="image/gif,.gif" multiple {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} onChange={selectFolder} disabled={running} /></label><button className="detail-save" type="button" onClick={() => void importLibrary()} disabled={running}>{running ? "Importando biblioteca..." : files.length ? "Importar uma vez" : "Selecionar GIFs primeiro"}</button></div>{notice && <small className="gif-library-notice" role="status">{notice}</small>}{files.length > 0 && <small className="panel-helper">{files.length} GIFs selecionados. Os arquivos já enviados serão ignorados.</small>}{progress && <div className="gif-library-progress"><div><strong>{progress.done + progress.skipped} de {progress.total}</strong><span>{progress.status === "running" ? `${progress.failed} falhas · ${progress.current}` : progress.status === "completed" ? `${progress.done} enviados · ${progress.skipped} já existentes · ${progress.failed} falhas` : `interrompido · ${progress.failed} falhas`}</span></div><div className="gif-library-progress-track"><i style={{ width: `${Math.round(((progress.done + progress.skipped) / Math.max(progress.total, 1)) * 100)}%` }} /></div></div>}</section>;
}

/** Recepção/professor: escolhe o aluno, vê as fichas publicadas dele e imprime na térmica. */
function PrintWorkoutsModule() {
  const access = useAccess();
  const recordPrintedAttendance = usePrintedWorkoutAttendance();
  const [students, setStudents] = useState<BillingStudent[]>([]);
  const [workouts, setWorkouts] = useState<WorkoutRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    if (!db) {
      setStudents(readLocalCollection<BillingStudent>(access.academyId, "students"));
      setWorkouts(readLocalCollection<WorkoutRecord>(access.academyId, "workouts").map((item) => ({ ...item, workoutCode: normalizeWorkoutCode(item.workoutCode, item.name) })));
      setLoading(false);
      return;
    }
    const unsubscribeStudents = onSnapshot(collection(db, "academies", access.academyId, "students"), (snapshot) => {
      setStudents(snapshot.docs.map((student) => { const data = student.data() as { name?: string; active?: boolean; userId?: string | null; authUid?: string | null; uid?: string | null }; return { id: student.id, userId: data.userId ?? data.authUid ?? data.uid ?? student.id, name: data.name ?? "Aluno sem nome", active: data.active !== false }; }));
      setLoading(false);
    }, () => setLoading(false));
    const unsubscribeWorkouts = onSnapshot(collection(db, "academies", access.academyId, "workouts"), (snapshot) => {
      setWorkouts(snapshot.docs.map((workout) => { const data = workout.data() as Omit<WorkoutRecord, "id">; return { id: workout.id, ...data, workoutCode: normalizeWorkoutCode(data.workoutCode, data.name), exerciseIds: data.exerciseIds ?? [], exerciseDetails: data.exerciseDetails ?? [], status: data.status === "draft" ? "draft" : "published" }; }));
    });
    return () => { unsubscribeStudents(); unsubscribeWorkouts(); };
  }, [access.academyId]);

  const visibleStudents = students
    .filter((student) => student.active && matchesSearch(search, student.name))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const selected = students.find((student) => student.id === selectedId) ?? null;
  const studentWorkouts = selected
    ? workouts.filter((workout) => workout.status !== "draft" && (workout.studentRecordId === selected.id || workout.studentId === selected.id || (selected.userId && (workout.studentId === selected.userId || workout.studentUserId === selected.userId)))).sort(compareWorkoutsByCode)
    : [];

  return <>
    <section className="workspace-intro"><div><span>RECEPÇÃO · {access.role === "teacher" ? "PROFESSOR" : "GESTÃO"}</span><h2>Imprimir treino</h2><p>Escolha o aluno e imprima a ficha na impressora térmica.</p></div></section>
    <section className="directory-layout print-workouts-layout">
      <article className="workspace-panel directory-panel">
        <header><div><span>ALUNOS ATIVOS</span><h3>{visibleStudents.length} {visibleStudents.length === 1 ? "aluno" : "alunos"}</h3></div></header>
        <label className="workspace-search print-workouts-search"><Search /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar pelo nome" aria-label="Buscar aluno pelo nome" autoFocus /></label>
        <div className="directory-list print-workouts-students">
          {loading ? <div className="directory-empty"><Users /><p>Carregando alunos…</p></div>
            : visibleStudents.length === 0 ? <div className="directory-empty"><Users /><p>{students.length ? "Nenhum aluno encontrado." : "Nenhum aluno cadastrado ainda."}</p></div>
            : visibleStudents.map((student) => <button type="button" key={student.id} className={`print-workouts-student${selectedId === student.id ? " active" : ""}`} aria-pressed={selectedId === student.id} onClick={() => setSelectedId(student.id)}><span aria-hidden="true">{student.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span><strong>{student.name}</strong><ChevronRight /></button>)}
        </div>
      </article>
      <aside className="workspace-panel student-detail-panel print-workouts-sheets" aria-live="polite">
        {!selected ? <div className="directory-empty detail-empty"><Printer /><h3>Selecione um aluno</h3><p>As fichas vinculadas a ele aparecem aqui para imprimir.</p></div> : <>
          <header><div><span>FICHAS DE</span><h3>{selected.name}</h3></div></header>
          {studentWorkouts.length === 0 ? <div className="directory-empty"><Dumbbell /><p>Nenhuma ficha publicada para este aluno.</p></div>
            : <ul className="print-workouts-list">{studentWorkouts.map((workout) => <li key={workout.id}><div><strong>{displayWorkoutName(workout.name)}</strong><small>{(() => { const total = workout.exerciseDetails?.length || workout.exerciseIds.length; return `${total} ${total === 1 ? "exercício" : "exercícios"}`; })()}{workout.level ? ` · ${workout.level}` : ""}</small></div><button type="button" className="directory-empty-cta" onClick={() => printWorkoutSheet(workout, "ALUNO", recordPrintedAttendance)}><Printer /> Imprimir</button></li>)}</ul>}
        </>}
      </aside>
    </section>
  </>;
}

function TrainingModule({ onFeedback, initialStudentId = "", onBack }: { onFeedback: (message: string) => void; initialStudentId?: string; onBack?: () => void }) {
  const access = useAccess();
  const recordPrintedAttendance = usePrintedWorkoutAttendance(onFeedback);
  const [students, setStudents] = useState<BillingStudent[]>([]);
  const [exercises, setExercises] = useState<ExerciseRecord[]>([]);
  const [stockMachines, setStockMachines] = useState<Array<{ id: string; name: string; machineCode?: string }>>([]);
  const [workouts, setWorkouts] = useState<WorkoutRecord[]>([]);

  const [exerciseSnapshotReady, setExerciseSnapshotReady] = useState(false);
  const [librarySyncAttempted, setLibrarySyncAttempted] = useState(false);
  const [exerciseName, setExerciseName] = useState("");
  const [exerciseEquipment, setExerciseEquipment] = useState("");
  const [muscleGroup, setMuscleGroup] = useState("");
  const [secondaryMuscles, setSecondaryMuscles] = useState("");
  const [anatomyRegion, setAnatomyRegion] = useState("");
  const [instructions, setInstructions] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [gifFile, setGifFile] = useState<File | null>(null);
  const [selectedCatalogGif, setSelectedCatalogGif] = useState<SelectedCatalogGif | null>(null);
  const [gifProfile, setGifProfile] = useState<"masculino" | "feminino">("masculino");
  const [uploadingGif, setUploadingGif] = useState(false);
  const [gifCatalogOpen, setGifCatalogOpen] = useState(false);
  const [bodyRegion, setBodyRegion] = useState<BodyRegion>("Membros superiores");
  const [phase, setPhase] = useState<ExercisePhase>("Treino principal");
  const [exerciseType, setExerciseType] = useState<ExerciseType>("Força");
  const [recommendedLevels, setRecommendedLevels] = useState<WorkoutLevel[]>([]);
  const [editingExerciseId, setEditingExerciseId] = useState<string | null>(null);
  const [workoutName, setWorkoutName] = useState("");
  const [workoutLevel, setWorkoutLevel] = useState<WorkoutLevel>("Fundação");

  const [studentId, setStudentId] = useState(initialStudentId);
  const [selectedExercises, setSelectedExercises] = useState<string[]>([]);
  const [exerciseDetails, setExerciseDetails] = useState<Record<string, Omit<WorkoutExerciseDetail, "exerciseId" | "name">>>({});
  const [editingWorkoutId, setEditingWorkoutId] = useState<string | null>(null);
  const [editingGalleryId, setEditingGalleryId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [exercisePreview, setExercisePreview] = useState<{ exercise: ExerciseRecord; detail?: Omit<WorkoutExerciseDetail, "exerciseId" | "name"> } | null>(null);
  const [workoutPreview, setWorkoutPreview] = useState<{ workoutId?: string; snapshots?: ExerciseRecord[]; title: string; selectedExercises: string[]; exerciseDetails: Record<string, Omit<WorkoutExerciseDetail, "exerciseId" | "name">> } | null>(null);
  const [builderStep, setBuilderStep] = useState(0);
  const [trainingSection, setTrainingSection] = useState<"builder" | "exercise" | "history">("builder");
  const [workoutCode, setWorkoutCode] = useState("A");
  const [drafts, setDrafts] = useState<WorkoutRecord[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [comboDraftId, setComboDraftId] = useState<string | null>(null);
  const comboDraftCount = comboDraftId ? selectedExercises.filter((id) => exerciseDetails[id]?.comboId === comboDraftId).length : 0;
  const [replacing, setReplacing] = useState<ExerciseRecord>();
  const [customExercises, setCustomExercises] = useState<ExerciseRecord[]>([]);
  const [gallery, setGallery] = useState<GalleryWorkout[]>([]);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [category, setCategory] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [galleryError, setGalleryError] = useState(false);
  const [fromGallery, setFromGallery] = useState(false);
  const categories = Array.from(new Set(gallery.map((item) => item.category))).sort((a,b) => a.localeCompare(b, "pt-BR"));
  const availableExercises = [...customExercises, ...exercises];
  useEffect(() => {
    function showGallery(rows: GalleryWorkout[]) {
      setGallery(galleryForTeacher(rows, access.userId));
      setGalleryError(false);
    }
    if (!db) {
      showGallery(readLocalCollection<GalleryWorkout>(access.academyId, "workoutTemplates"));
      return;
    }
    const mine = query(collection(db, "academies", access.academyId, "workoutTemplates"), where("createdBy", "==", access.userId));
    return onSnapshot(mine, (snapshot) => showGallery(snapshot.docs.map((row) => ({ ...row.data(), id: row.id } as GalleryWorkout))), () => {
      setGallery([]); setGalleryError(true);
    });
  }, [access.academyId, access.userId]);

  function restoreDetails(details: WorkoutExerciseDetail[]) {
    setCustomExercises(details.map((d) => ({ ...d, id: d.exerciseId, muscleGroup: d.muscleGroup ?? "" })));
    setExerciseDetails(Object.fromEntries(details.map((d) => [d.exerciseId, { sets: d.sets, reps: d.reps, load: d.load, rest: d.rest, comboId: d.comboId, method: d.method }])));
  }

  function loadSavedWorkout(item: GalleryWorkout) {
    if (selectedExercises.length && !window.confirm("Substituir os exercícios desta edição pela ficha salva?")) return;
    const code = freeCodeFor(normalizeWorkoutCode(item.workoutCode, item.name));
    resetDay();
    setWorkoutCode(code);
    setCategory(item.category); setWorkoutName(studentId ? nameForCode(item.name, code) : item.name); setWorkoutLevel(item.level);
    restoreDetails(item.exerciseDetails); setSelectedExercises(item.exerciseIds);
    setBuilderStep(1); setFromGallery(true);
  }

  function editSavedWorkout(item: GalleryWorkout) {
    if (selectedExercises.length && !window.confirm("Substituir os exercícios desta edição pelo modelo da galeria?")) return;
    resetDay();
    setTrainingSection("builder");
    setEditingGalleryId(item.id);
    setWorkoutCode(normalizeWorkoutCode(item.workoutCode, item.name));
    setCategory(item.category); setWorkoutName(item.name); setWorkoutLevel(item.level);
    restoreDetails(item.exerciseDetails); setSelectedExercises(item.exerciseIds);
    setBuilderStep(1); setFromGallery(true);
    window.requestAnimationFrame(() => scrollToContent(".training-layout", true));
    onFeedback("Modelo da galeria carregado para edição.");
  }

  async function removeGalleryWorkout(item: GalleryWorkout) {
    const sameExercises = (first: string[], second: string[]) => first.length === second.length && first.every((exerciseId, index) => exerciseId === second[index]);
    const linkedStudents = Array.from(new Set(workouts
      .filter((workout) => workout.sourceTemplateId === item.id || (
        workout.name.trim() === item.name.trim() &&
        normalizeWorkoutCode(workout.workoutCode, workout.name) === normalizeWorkoutCode(item.workoutCode, item.name) &&
        sameExercises(workout.exerciseIds, item.exerciseIds)
      ))
      .map((workout) => workout.studentName || "aluno sem nome")));
    if (linkedStudents.length) {
      onFeedback(`Este modelo já está vinculado a ${linkedStudents.join(", ")}. Edite ou exclua o treino publicado do aluno antes de remover o modelo da galeria.`);
      return;
    }
    if (!window.confirm(`Excluir o modelo "${item.name}" da galeria? Nenhum treino publicado será alterado.`)) return;
    try {
      if (!db) {
        const all = readLocalCollection<GalleryWorkout>(access.academyId, "workoutTemplates");
        const nextGallery = all.filter((row) => row.id !== item.id);
        writeLocalCollection(access.academyId, "workoutTemplates", nextGallery);
        setGallery(galleryForTeacher(nextGallery, access.userId));
      } else {
        await deleteDoc(doc(db, "academies", access.academyId, "workoutTemplates", item.id));
      }
      if (editingGalleryId === item.id) resetDay();
      onFeedback("Modelo excluído da galeria. Os treinos publicados dos alunos foram preservados.");
    } catch {
      onFeedback("Não foi possível excluir o modelo da galeria.");
    }
  }

  const studentWeek = workouts.filter((row) => {
    const belongsToStudent = row.studentRecordId === studentId || row.studentId === studentId || row.studentUserId === studentId;
    return belongsToStudent && row.status === "published";
  });
  const codeWorkout = (value: string) => drafts.find((row) => normalizeWorkoutCode(row.workoutCode, row.name) === value) ?? studentWeek.find((row) => normalizeWorkoutCode(row.workoutCode, row.name) === value);
  const takenCodes = [...drafts, ...studentWeek].map((row) => normalizeWorkoutCode(row.workoutCode, row.name));
  function freeCodeFor(model?: string) {
    if (!studentId) return model ?? "A";
    return openCode({ chosen: workoutCode, model, used: takenCodes, options: workoutCodeOptions });
  }
  function startFromScratch() {
    const code = freeCodeFor();
    resetDay(); setWorkoutCode(code); setWorkoutName(`Treino ${code}`); setBuilderStep(1);
  }
  function resetDay() {
    setComboDraftId(null);
    setCategory(""); setFromGallery(false); setGalleryOpen(false); setCustomExercises([]); setSelectedExercises([]); setExerciseDetails({}); setEditingWorkoutId(null); setEditingGalleryId(null);
    setWorkoutName("Treino A"); setWorkoutLevel("Fundação"); setWorkoutCode("A"); setBuilderStep(0);
  }
  function selectWorkout(value: string) {
    const existing = codeWorkout(value);
    resetDay(); setWorkoutCode(value);
    if (existing) beginWorkoutEdit(existing);
    else setWorkoutName(`Treino ${value}`);
  }
  async function saveWork(rows: WorkoutRecord[], entry?: GalleryWorkout, wholeWeek = false) {
    if (saving || rows.some((row) => row.studentRecordId !== studentId)) return;
    const updatingGallery = Boolean(entry && gallery.some((item) => item.id === entry.id));
    setSaving(true);
    try {
      if (db) {
        const batch = writeBatch(db);
        const collectionRef = collection(db, "academies", access.academyId, "workouts");
        if (entry) {
          batch.set(doc(db, "academies", access.academyId, "workoutTemplates", entry.id), {
            ...entry, audience: "Galeria", targetStudentId: null, ...(updatingGallery ? {} : { createdAt: serverTimestamp() }), updatedAt: serverTimestamp(),
          }, { merge: updatingGallery });
        }
        for (const draft of rows) {
          const { id, ...fields } = draft;
          const existing = workouts.find((row) => row.id === id);
          const changes = { ...fields, updatedBy: access.userId, updatedAt: serverTimestamp() };
          if (existing) batch.update(doc(collectionRef, id), changes);
          else batch.set(doc(collectionRef, id), { ...changes, createdBy: access.userId, createdAt: serverTimestamp(), publishedAt: serverTimestamp() });
        }
        await batch.commit();
      } else {
        if (entry) {
          const all = readLocalCollection<GalleryWorkout>(access.academyId, "workoutTemplates");
          const nextGallery = upsertGalleryEntry(all, entry);
          writeLocalCollection(access.academyId, "workoutTemplates", nextGallery);
          setGallery(galleryForTeacher(nextGallery, access.userId));
        }
        if (rows.length) {
          const next = [...workouts.filter((row) => !rows.some((draft) => draft.id === row.id)), ...rows];
          writeLocalCollection(access.academyId, "workouts", next); setWorkouts(next);
        }
      }
      setDrafts((current) => current.filter((row) => !rows.some((sent) => sent.id === row.id)));
      resetDay();
      if (rows.length) {
        const nextCode = nextWorkoutCode([...drafts, ...studentWeek, ...rows]);
        setWorkoutCode(nextCode); setWorkoutName(`Treino ${nextCode}`);
      }
      onFeedback(wholeWeek ? "Sequência de treinos enviada para o aluno." : updatingGallery && rows.length ? "Modelo atualizado na galeria e enviado ao aluno." : updatingGallery ? "Modelo atualizado na galeria." : entry && rows.length ? "Salvo na galeria e enviado ao aluno." : entry ? "Treino salvo na sua galeria." : "Treino enviado ao aluno.");
    } catch { onFeedback("Não foi possível salvar. A edição continua nesta tela."); }
    finally { setSaving(false); }
  }
  const sendAction = sendActionFor({ fromGallery, editingGalleryId, editingWorkoutId });
  const builderStepMounted = useRef(false);
  useEffect(() => {
    if (!builderStepMounted.current) { builderStepMounted.current = true; return; }
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.querySelector(".workout-wizard")?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
  }, [builderStep]);

  useEffect(() => {
    if (!db) {
      setStudents(readLocalCollection<BillingStudent>(access.academyId, "students"));
      setExercises(readLocalCollection<ExerciseRecord>(access.academyId, "exercises"));
      setStockMachines(readLocalCollection<{ id: string; name: string; kind?: string; machineCode?: string }>(access.academyId, "stockItems").filter((item) => item.kind === "machine"));
      setExerciseSnapshotReady(true);
      setWorkouts(readLocalCollection<WorkoutRecord>(access.academyId, "workouts"));

      return;
    }
    const academy = ["academies", access.academyId];
    const studentsRef = collection(db, "academies", access.academyId, "students");
    const unsubscribeStudents = onSnapshot(studentsRef, (snapshot) => {
      setStudents(snapshot.docs.map((student) => { const data = student.data() as { name?: string; active?: boolean; userId?: string | null; authUid?: string | null; uid?: string | null; teacherId?: string | null }; return { id: student.id, userId: data.userId ?? data.authUid ?? data.uid ?? student.id, name: data.name ?? "Aluno sem nome", active: data.active !== false, teacherId: data.teacherId ?? null }; }));
    });
    const unsubscribeExercises = onSnapshot(collection(db, "academies", access.academyId, "exercises"), (snapshot) => {
      setExercises(snapshot.docs.map((exercise) => { const data = exercise.data() as Omit<ExerciseRecord, "id">; const name = data.name ?? "Exercício"; const muscleGroup = data.muscleGroup ?? "Geral"; const fallback = starterClassification(name, muscleGroup); const equipmentName = data.equipmentName || equipmentForExercise(name); return { id: exercise.id, name, muscleGroup, secondaryMuscles: data.secondaryMuscles ?? "", anatomyRegion: data.anatomyRegion ?? "", instructions: data.instructions ?? "", videoUrl: data.videoUrl ?? "", gifUrl: data.gifUrl ?? "", gifPath: data.gifPath ?? "", gifMaleUrl: data.gifMaleUrl ?? "", gifMalePath: data.gifMalePath ?? "", gifFemaleUrl: data.gifFemaleUrl ?? "", gifFemalePath: data.gifFemalePath ?? "", gifOptimizedUrl: data.gifOptimizedUrl ?? "", gifOptimizedPath: data.gifOptimizedPath ?? "", gifMaleOptimizedUrl: data.gifMaleOptimizedUrl ?? "", gifMaleOptimizedPath: data.gifMaleOptimizedPath ?? "", gifFemaleOptimizedUrl: data.gifFemaleOptimizedUrl ?? "", gifFemaleOptimizedPath: data.gifFemaleOptimizedPath ?? "", gifMatch: data.gifMatch, equipmentName, machineCode: data.machineCode || machineCode(equipmentName), bodyRegion: data.bodyRegion ?? fallback.bodyRegion, phase: data.phase ?? fallback.phase, exerciseType: data.exerciseType ?? fallback.exerciseType, recommendedLevels: Array.isArray(data.recommendedLevels) ? data.recommendedLevels.filter((level): level is WorkoutLevel => workoutLevelOrder.includes(level as WorkoutLevel)) : [] }; }));
      setExerciseSnapshotReady(true);
    });
    const unsubscribeMachines = onSnapshot(query(collection(db, "academies", access.academyId, "stockItems"), where("kind", "==", "machine")), (snapshot) => setStockMachines(snapshot.docs.map((item) => { const data = item.data() as { name?: string; machineCode?: string }; return { id: item.id, name: data.name ?? "Máquina", machineCode: data.machineCode }; })));
    const unsubscribeWorkouts = onSnapshot(collection(db, "academies", access.academyId, "workouts"), (snapshot) => {
      setWorkouts(snapshot.docs.map((workout) => { const data = workout.data() as Omit<WorkoutRecord, "id">; return { id: workout.id, ...data, exerciseIds: data.exerciseIds ?? [], exerciseDetails: data.exerciseDetails ?? [], status: data.status === "draft" ? "draft" : "published" }; }));
    });

    return () => { void academy; unsubscribeStudents(); unsubscribeExercises(); unsubscribeMachines(); unsubscribeWorkouts(); };
  }, [access.academyId, access.role, access.userId]);

  // Convites ainda sem login também podem receber uma ficha impressa. Eles
  // aparecem no mesmo seletor dos alunos ativos, sem criar um usuário falso.
  useEffect(() => {
    if (!db || !functions || !["admin", "teacher"].includes(access.role)) return;
    let cancelled = false;
    void httpsCallable<{ academyId: string }, { ok: boolean; invites: Array<{ id: string; name: string; birthDate?: string | null; anatomyProfile?: "masculino" | "feminino"; registrationStatus?: string }> }>(functions, "listPendingStudentInvites")({ academyId: access.academyId })
      .then((result) => {
        if (cancelled) return;
        const pending = result.data.invites.map((invite) => ({ id: invite.id, userId: invite.id, name: invite.name, active: true, pendingActivation: true, registrationStatus: invite.registrationStatus ?? "activation_pending", birthDate: invite.birthDate ?? null, anatomyProfile: invite.anatomyProfile }));
        setStudents((current) => [...current.filter((student) => !student.pendingActivation), ...pending]);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [access.academyId, access.role]);

  useEffect(() => {
    if (!db || !workouts.length || !students.length || !["admin", "teacher"].includes(access.role)) return;
    const studentByRecordId = new Map(students.map((student) => [student.id, student]));
    const legacyLinks = workouts.filter((workout) => {
      const student = studentByRecordId.get(workout.studentId);
      const studentUserId = student?.userId ?? student?.id;
      return Boolean(student && studentUserId && (workout.studentId !== studentUserId || !workout.studentUserId || !workout.studentRecordId));
    });
    if (!legacyLinks.length) return;
    void Promise.all(legacyLinks.map((workout) => {
      const student = studentByRecordId.get(workout.studentId);
      const studentUserId = student?.userId ?? student?.id;
      if (!student || !studentUserId) return Promise.resolve();
      return updateDoc(doc(db!, "academies", access.academyId, "workouts", workout.id), {
        studentId: studentUserId,
        studentUserId,
        studentRecordId: student.id,
        migratedAt: serverTimestamp(),
        migratedBy: access.userId,
      }).catch(() => undefined);
    }));
  }, [access.academyId, access.role, access.userId, students, workouts]);

  useEffect(() => {
    if (!initialStudentId) return;
    window.requestAnimationFrame(() => openTrainingCard("details.workout-builder-panel"));
  }, [initialStudentId]);

  async function createExerciseLegacy(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!db || !exerciseName.trim() || !muscleGroup.trim()) return;
    try {
      const equipmentName = exerciseEquipment.trim() || equipmentForExercise(exerciseName.trim());
      const selectedMachine = stockMachines.find((machine) => machine.name === exerciseEquipment);
      await addDoc(collection(db, "academies", access.academyId, "exercises"), { name: exerciseName.trim(), muscleGroup: muscleGroup.trim(), equipmentName, machineCode: machineCode(equipmentName), bodyRegion: "Membros superiores", phase: "Treino principal", exerciseType: "Força", createdBy: access.userId, createdAt: serverTimestamp() });
      setExerciseName(""); setExerciseEquipment(""); setMuscleGroup(""); setSecondaryMuscles(""); setAnatomyRegion(""); setInstructions(""); setVideoUrl(""); onFeedback("Exercício cadastrado.");
    } catch { onFeedback("Não foi possível cadastrar o exercício."); }
  }

  function openTrainingCard(selector: string) {
    const card = document.querySelector<HTMLDetailsElement>(selector);
    if (card) card.open = true;
    scrollToContent(selector, true);
  }

  function openTrainingSection(section: "builder" | "exercise" | "history") {
    setTrainingSection(section);
    setGalleryOpen(false);
    setPickerOpen(false);
    window.requestAnimationFrame(() => scrollToContent(".training-layout", true));
  }

  function editExercise(exercise: ExerciseRecord) {
    setTrainingSection("exercise");
    setEditingExerciseId(exercise.id); setExerciseName(exercise.name); setExerciseEquipment(exercise.equipmentName ?? equipmentForExercise(exercise.name)); setMuscleGroup(exercise.muscleGroup); setSecondaryMuscles(exercise.secondaryMuscles ?? ""); setAnatomyRegion(exercise.anatomyRegion ?? ""); setInstructions(exercise.instructions ?? ""); setVideoUrl(exercise.videoUrl ?? ""); setGifFile(null); setSelectedCatalogGif(null); setGifProfile(exercise.gifFemaleUrl && !exercise.gifMaleUrl && !exercise.gifUrl ? "feminino" : "masculino"); setBodyRegion(exercise.bodyRegion ?? "Membros superiores"); setPhase(exercise.phase ?? "Treino principal"); setExerciseType(exercise.exerciseType ?? "Força"); setRecommendedLevels(exercise.recommendedLevels ?? []);
    openTrainingCard("details.exercise-library-panel");
  }

  function linkExerciseGif(exercise: ExerciseRecord) {
    editExercise(exercise);
    window.requestAnimationFrame(() => setGifCatalogOpen(true));
  }

  function clearExerciseForm() {
    setEditingExerciseId(null); setExerciseName(""); setExerciseEquipment(""); setMuscleGroup(""); setSecondaryMuscles(""); setAnatomyRegion(""); setInstructions(""); setVideoUrl(""); setGifFile(null); setSelectedCatalogGif(null); setGifProfile("masculino"); setBodyRegion("Membros superiores"); setPhase("Treino principal"); setExerciseType("Força"); setRecommendedLevels([]);
  }

  async function fileAsBase64(file: File) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    const chunkSize = 0x8000;
    for (let index = 0; index < bytes.length; index += chunkSize) binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
    return btoa(binary);
  }

  async function uploadExerciseGif(exerciseId: string) {
    if (selectedCatalogGif?.profile === gifProfile) {
      return gifProfile === "feminino"
        ? { gifFemaleUrl: selectedCatalogGif.url, gifFemalePath: selectedCatalogGif.path }
        : { gifUrl: selectedCatalogGif.url, gifPath: selectedCatalogGif.path, gifMaleUrl: selectedCatalogGif.url, gifMalePath: selectedCatalogGif.path };
    }
    if (!gifFile) return null;
    if (!functions) throw new Error("O serviço seguro de mídia não está configurado.");
    if (gifFile.type !== "image/gif") throw new Error("Selecione um arquivo GIF.");
    if (gifFile.size > 10 * 1024 * 1024) throw new Error("O GIF deve ter no máximo 10 MB.");
    const result = await httpsCallable<{ academyId: string; exerciseId: string; fileName: string; contentType: string; base64: string; profile: "masculino" | "feminino" }, { ok: boolean; path: string; url: string }>(functions, "uploadExerciseGif")({ academyId: access.academyId, exerciseId, fileName: gifFile.name, contentType: gifFile.type, profile: gifProfile, base64: await fileAsBase64(gifFile) });
    const { path, url } = result.data;
    return gifProfile === "feminino" ? { gifFemaleUrl: url, gifFemalePath: path } : { gifUrl: url, gifPath: path, gifMaleUrl: url, gifMalePath: path };
  }

  function applyGifSuggestion(item: GifCatalogItem) {
    const suggestion = describeCatalogGif(item);
    setExerciseName(suggestion.name);
    setMuscleGroup(suggestion.muscleGroup);
    setSecondaryMuscles(suggestion.secondaryMuscles);
    setAnatomyRegion(suggestion.anatomyRegion);
    setBodyRegion(suggestion.bodyRegion);
    setPhase(suggestion.phase);
    setExerciseType(suggestion.exerciseType);
  }


  async function chooseGifFromCatalog(item: GifCatalogItem) {
    const autofill = !editingExerciseId && !exerciseName.trim();
    if (autofill) applyGifSuggestion(item);
    const filledNote = autofill ? " Nome, músculos e região foram preenchidos pelo GIF: confira antes de salvar." : "";
    try {
      const selectedProfile = item.audience === "geral" ? gifProfile : item.profile;
      setGifProfile(selectedProfile);
      let sourceUrl = catalogGifFallback(item);
      const globalPath = gifLibraryStoragePath(item.file);
      if (storage) {
        try { sourceUrl = await getDownloadURL(storageRef(storage, globalPath)); } catch { /* Usa a fonte do catálogo. */ }
      }
      const response = await fetch(sourceUrl);
      if (!response.ok || response.headers.get("content-type")?.includes("text/html")) throw new Error("Não foi possível abrir este GIF.");
      setSelectedCatalogGif({ url: sourceUrl, path: globalPath, profile: selectedProfile });
      setGifFile(null);
      setGifCatalogOpen(false);

      onFeedback(`GIF selecionado.${filledNote || " Salve as alterações para vinculá-lo ao exercício."}`);
    } catch { onFeedback("Não foi possível selecionar o GIF da biblioteca."); }
  }

  async function createExercise(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!exerciseName.trim() || !muscleGroup.trim()) {
      onFeedback("Informe o nome e o grupo muscular do exercício.");
      return;
    }
    if (!db) {
      const fallback = starterClassification(exerciseName.trim(), muscleGroup.trim());
      const equipmentName = exerciseEquipment.trim() || equipmentForExercise(exerciseName.trim());
      const selectedMachine = stockMachines.find((machine) => machine.name === exerciseEquipment);
      const existingExercise = editingExerciseId ? exercises.find((item) => item.id === editingExerciseId) : undefined;
      const localExercise: ExerciseRecord = {
        ...existingExercise,
        ...(selectedCatalogGif ? await uploadExerciseGif(editingExerciseId ?? "") : {}),
        id: editingExerciseId ?? `local-exercise-${Date.now()}`,
        name: capitalizeName(exerciseName.trim()),
        muscleGroup: capitalizeName(muscleGroup.trim()),
        ...fallback,
        secondaryMuscles: secondaryMuscles.trim(),
        anatomyRegion: anatomyRegion.trim(),
        instructions: instructions.trim(),
        videoUrl: videoUrl.trim(),
        equipmentName,
        machineCode: selectedMachine?.machineCode || machineCode(equipmentName),
        bodyRegion,
        phase,
        exerciseType,
        recommendedLevels,
      };
      const nextExercises = editingExerciseId ? exercises.map((item) => item.id === editingExerciseId ? localExercise : item) : [...exercises, localExercise];
      setExercises(nextExercises);
      writeLocalCollection(access.academyId, "exercises", nextExercises);
      clearExerciseForm();
      onFeedback(editingExerciseId ? "Exercício atualizado no modo local." : "Exercício cadastrado no modo local.");
      return;
    }
    const equipmentName = exerciseEquipment.trim() || equipmentForExercise(exerciseName.trim());
    const selectedMachine = stockMachines.find((machine) => machine.name === exerciseEquipment);
    const data = { name: exerciseName.trim(), muscleGroup: muscleGroup.trim(), secondaryMuscles: secondaryMuscles.trim(), anatomyRegion: anatomyRegion.trim(), instructions: instructions.trim(), videoUrl: videoUrl.trim(), equipmentName, machineCode: selectedMachine?.machineCode || machineCode(equipmentName), bodyRegion, phase, exerciseType, recommendedLevels, updatedBy: access.userId, updatedAt: serverTimestamp() };
    try {
      setUploadingGif(Boolean(gifFile));
      if (editingExerciseId) {
        const media = await uploadExerciseGif(editingExerciseId);
        await updateDoc(doc(db, "academies", access.academyId, "exercises", editingExerciseId), media ? { ...data, ...media } : data);
        onFeedback("Exercício atualizado.");
      } else {
        const created = await addDoc(collection(db, "academies", access.academyId, "exercises"), { ...data, createdBy: access.userId, createdAt: serverTimestamp() });
        const media = await uploadExerciseGif(created.id);
        if (media) await updateDoc(created, media);
        onFeedback("Exercício cadastrado.");
      }
      clearExerciseForm();
    } catch (error) { onFeedback(error instanceof Error ? error.message : "Não foi possível salvar o exercício."); } finally { setUploadingGif(false); }
  }

  async function removeExercise(exercise: ExerciseRecord) {
    if (access.role !== "admin" || !window.confirm(`Excluir o exercício \"${exercise.name}\"? Treinos já publicados não serão alterados.`)) return;
    if (!db) {
      const nextExercises = exercises.filter((item) => item.id !== exercise.id);
      setExercises(nextExercises);
      writeLocalCollection(access.academyId, "exercises", nextExercises);
      if (editingExerciseId === exercise.id) clearExerciseForm();
      onFeedback("Exercício excluído no modo local.");
      return;
    }
    try {
      await deleteDoc(doc(db, "academies", access.academyId, "exercises", exercise.id));
      if (editingExerciseId === exercise.id) clearExerciseForm();
      onFeedback("Exercício excluído da biblioteca.");
    } catch { onFeedback("Não foi possível excluir o exercício."); }
  }

  async function seedStarterExercises() {
    if (!db) {
      const existingNames = new Set(exercises.map((exercise) => exercise.name.trim().toLocaleLowerCase("pt-BR")));
      const seeded = allStarterExerciseSeeds.map(([name, muscleGroup, secondaryMuscles, anatomyRegion], index) => { const equipmentName = equipmentForExercise(name); const expansion = gifLibraryExpansionSeeds.find((seed) => seed.name === name); return { id: `local-starter-${index}`, name, muscleGroup, secondaryMuscles, anatomyRegion, equipmentName, machineCode: machineCode(equipmentName), instructions: "Orientação objetiva será adicionada pelo professor.", videoUrl: "", ...(expansion ? { bodyRegion: expansion.bodyRegion, phase: expansion.phase, exerciseType: expansion.exerciseType } : starterClassification(name, muscleGroup)) }; });
      const missing = seeded.filter((exercise) => !existingNames.has(exercise.name.toLocaleLowerCase("pt-BR")));
      const nextExercises = exercises.length ? [...exercises, ...missing] : seeded;
      setExercises(nextExercises);
      writeLocalCollection(access.academyId, "exercises", nextExercises);
      onFeedback(missing.length ? `${missing.length} exercícios novos adicionados no modo local.` : "A biblioteca inicial já está atualizada.");
      return;
    }
    const firestore = db;
    const existingNames = new Set(exercises.map((exercise) => exercise.name.trim().toLocaleLowerCase("pt-BR")));
    const pending = allStarterExerciseSeeds.filter(([name]) => !existingNames.has(name.toLocaleLowerCase("pt-BR")));
    const batch = writeBatch(firestore);
    exercises.forEach((exercise) => {
      const equipmentName = exercise.equipmentName || equipmentForExercise(exercise.name);
      batch.set(doc(firestore, "academies", access.academyId, "exercises", exercise.id), { equipmentName, machineCode: exercise.machineCode || machineCode(equipmentName) }, { merge: true });
    });
    pending.forEach(([name, primary, secondary, region]) => {
      const exerciseRef = doc(collection(firestore, "academies", access.academyId, "exercises"));
      const expansion = gifLibraryExpansionSeeds.find((seed) => seed.name === name);
      const classification = expansion ? { bodyRegion: expansion.bodyRegion, phase: expansion.phase, exerciseType: expansion.exerciseType } : starterClassification(name, primary);
      const equipmentName = equipmentForExercise(name);
      batch.set(exerciseRef, { name, muscleGroup: primary, secondaryMuscles: secondary, anatomyRegion: region, equipmentName, machineCode: machineCode(equipmentName), instructions: "Orientação objetiva será adicionada pelo professor.", videoUrl: "", ...classification, createdBy: access.userId, createdAt: serverTimestamp(), source: expansion ? "gif-library-expansion" : "starter-library" });
    });
    try {
      await batch.commit();
      onFeedback(pending.length ? `${pending.length} exercícios adicionados e máquinas identificadas.` : "Equipamentos e códigos das máquinas atualizados.");
    } catch {
      onFeedback("Não foi possível carregar a biblioteca inicial.");
    }
  }

  useEffect(() => {
    if (!exerciseSnapshotReady || librarySyncAttempted || !["admin", "teacher"].includes(access.role)) return;
    setLibrarySyncAttempted(true);
    void seedStarterExercises();
  }, [access.role, exerciseSnapshotReady, librarySyncAttempted]);

  function toggleExercise(exercise: ExerciseRecord) {
    const selected = selectedExercises.includes(exercise.id);
    setSelectedExercises((current) => selected ? current.filter((id) => id !== exercise.id) : [...current, exercise.id]);
    if (!selected) setExerciseDetails((current) => ({ ...current, [exercise.id]: defaultExerciseDetails(exercise) }));
  }

  function swapExercise(exercise: ExerciseRecord) {
    setComboDraftId(null);
    setReplacing(exercise);
    setPickerOpen(true);
  }

  function reorderSelectedExercises(orderedIds: string[]) {
    setSelectedExercises(orderedIds);
    setWorkoutPreview((current) => current ? { ...current, selectedExercises: orderedIds } : current);
  }

  function updateExerciseParameter(exerciseId: string, field: "sets" | "reps" | "load" | "rest", value: string) {
    const exercise = availableExercises.find((item) => item.id === exerciseId);
    const defaults = exercise ? defaultExerciseDetails(exercise) : { sets: "3", reps: "10", load: "0", rest: "60" };
    setExerciseDetails((current) => ({ ...current, [exerciseId]: { ...current[exerciseId], sets: current[exerciseId]?.sets ?? defaults.sets, reps: current[exerciseId]?.reps ?? defaults.reps, load: current[exerciseId]?.load ?? defaults.load, rest: current[exerciseId]?.rest ?? defaults.rest, [field]: value } }));
  }

  function updateExerciseMethod(exerciseId: string, method: string) {
    const exercise = availableExercises.find((item) => item.id === exerciseId);
    if (!exercise) return;
    setExerciseDetails((current) => ({ ...current, [exerciseId]: { ...defaultExerciseDetails(exercise), ...current[exerciseId], method: method || undefined } }));
  }

  function toggleExerciseCombo(index: number) {
    const comboIds = toggleCombo(selectedExercises.map((id) => exerciseDetails[id]), index, () => crypto.randomUUID());
    if (!comboIds) return;
    setExerciseDetails((current) => {
      const next = { ...current };
      selectedExercises.forEach((id, position) => {
        const exercise = availableExercises.find((item) => item.id === id);
        if (exercise) next[id] = { ...defaultExerciseDetails(exercise), ...current[id], comboId: comboIds[position] };
      });
      return next;
    });
  }

  async function createWorkout(action: "week" | "gallery" | "both" | "send") {
    if (saving || !selectedExercises.length) return;
    const saveCopy = action === "gallery" || action === "both";
    if (!workoutName.trim()) { onFeedback("Informe o nome do treino."); return; }
    if (saveCopy && !category.trim()) { onFeedback("Informe a categoria para salvar na galeria."); return; }
    const student = students.find((item) => item.id === studentId && item.active);
    if (action !== "gallery" && !student) { onFeedback("Escolha o aluno para enviar."); return; }
    const existing = codeWorkout(workoutCode);
    if (action !== "gallery" && existing && existing.id !== editingWorkoutId &&
        !window.confirm(`${student?.name ?? "O aluno"} já tem o Treino ${workoutCode}: “${existing.name}”. Se continuar, ele será APAGADO e trocado por este.\n\nPara manter os dois, toque em Cancelar e escolha outra letra em “Identificação do treino”.`)) return;
    const selectedRows = await Promise.all(selectedExercises.map(async (exerciseId) => {
      const exercise = availableExercises.find((item) => item.id === exerciseId);
      return exercise ? { ...exercise, ...(await resolveExerciseGifMedia(exercise)) } : undefined;
    }));
    const details = selectedExercises.map((exerciseId, index) => {
      const exercise = selectedRows[index];
      return { exerciseId, name: exercise?.name ?? "Exercício", muscleGroup: exercise?.muscleGroup, secondaryMuscles: exercise?.secondaryMuscles, anatomyRegion: exercise?.anatomyRegion, instructions: exercise?.instructions, videoUrl: exercise?.videoUrl, gifUrl: exercise?.gifUrl, gifPath: exercise?.gifPath, gifMaleUrl: exercise?.gifMaleUrl, gifMalePath: exercise?.gifMalePath, gifFemaleUrl: exercise?.gifFemaleUrl, gifFemalePath: exercise?.gifFemalePath, gifOptimizedUrl: exercise?.gifOptimizedUrl, gifOptimizedPath: exercise?.gifOptimizedPath, gifMaleOptimizedUrl: exercise?.gifMaleOptimizedUrl, gifMaleOptimizedPath: exercise?.gifMaleOptimizedPath, gifFemaleOptimizedUrl: exercise?.gifFemaleOptimizedUrl, gifFemaleOptimizedPath: exercise?.gifFemaleOptimizedPath, equipmentName: exercise?.equipmentName || equipmentForExercise(exercise?.name ?? ""), machineCode: exercise?.machineCode, bodyRegion: exercise?.bodyRegion, phase: exercise?.phase, exerciseType: exercise?.exerciseType, recommendedLevels: exercise?.recommendedLevels, ...exerciseDetails[exerciseId] };
    });
    const exerciseList: WorkoutExerciseDetail[] = JSON.parse(JSON.stringify(details));
    const entry = saveCopy ? galleryEntry({
      category, name: workoutName, workoutCode, scheduleDay: "Flexível", level: workoutLevel,
      exerciseIds: selectedExercises, exerciseDetails: exerciseList,
    }, access.userId, editingGalleryId ?? crypto.randomUUID()) : undefined;
    if (!student || action === "gallery") return saveWork([], entry);
    const destinationId = editingWorkoutId ?? existing?.id;
    const previousWorkout = workouts.find((item) => item.id === destinationId);
    const exerciseRevision = previousWorkout ? (previousWorkout.exerciseRevision ?? 1) + 1 : 1;
    const focusLabel = Array.from(new Set(details.map((detail) => detail.muscleGroup).filter((value): value is string => Boolean(value)))).slice(0, 2).join(" + ") || "Treino personalizado";
    const studentUserId = student.userId ?? student.id;
    const draft: WorkoutRecord = {
      id: destinationId ?? crypto.randomUUID(), name: workoutName.trim(), studentId: studentUserId, studentRecordId: student.id,
      studentUserId, studentName: student.name, workoutCode, recommendedDay: "Flexível", level: workoutLevel, audience: "Personalizado", sourceTemplateId: editingGalleryId ?? null,
      sequenceOrder: previousWorkout?.sequenceOrder ?? workoutCodeIndex({ workoutCode }), focusLabel, exerciseRevision, exerciseIds: selectedExercises,
      exerciseDetails: exerciseList, status: "published",
    };
    if (action !== "week") return saveWork([draft], entry);
    setDrafts((rows) => [...rows.filter((row) => row.id !== draft.id), draft]);
    resetDay();
    const nextCode = nextWorkoutCode([...drafts, ...studentWeek, draft]);
    setWorkoutCode(nextCode);
    setWorkoutName(`Treino ${nextCode}`);
    onFeedback(`Treino ${workoutCode} preparado. Escolha outro treino ou envie a sequência.`);
  }

  function beginWorkoutEdit(workout: WorkoutRecord) {
    setTrainingSection("builder");
    setEditingWorkoutId(workout.id); setWorkoutCode(normalizeWorkoutCode(workout.workoutCode, workout.name)); setWorkoutName(workout.name); setWorkoutLevel(workout.level ?? "Fundação");  setStudentId(workout.studentRecordId ?? workout.studentId); setSelectedExercises(workout.exerciseIds);
    restoreDetails(workout.exerciseDetails ?? []); setFromGallery(false); setCategory("");
    setBuilderStep(1); window.requestAnimationFrame(() => scrollToContent(".training-layout", true)); onFeedback("Treino carregado para edição.");
  }

  function previewWorkout(workout: WorkoutRecord) {
    setWorkoutPreview({ workoutId: workout.id, snapshots: workout.exerciseDetails?.map((detail) => ({ ...detail, id: detail.exerciseId, muscleGroup: detail.muscleGroup ?? "" })), title: displayWorkoutName(workout.name), selectedExercises: workout.exerciseIds, exerciseDetails: Object.fromEntries((workout.exerciseDetails ?? []).map((detail) => [detail.exerciseId, { sets: detail.sets, reps: detail.reps, load: detail.load, rest: detail.rest, comboId: detail.comboId, method: detail.method }])) });
  }

  async function reorderPublishedWorkoutExercises(workoutId: string, orderedIds: string[]) {
    const workout = workouts.find((row) => row.id === workoutId);
    if (!workout || orderedIds.length < 2) return;
    const detailsById = new Map((workout.exerciseDetails ?? []).map((detail) => [detail.exerciseId, detail]));
    const orderedDetails = orderedIds.map((id) => detailsById.get(id)).filter((detail): detail is WorkoutExerciseDetail => Boolean(detail));
    const previousWorkouts = workouts;
    const nextWorkouts = workouts.map((row) => row.id === workoutId ? { ...row, exerciseIds: orderedIds, exerciseDetails: orderedDetails } : row);
    setWorkouts(nextWorkouts);
    setSaving(true);
    try {
      if (!db) {
        writeLocalCollection(access.academyId, "workouts", nextWorkouts);
      } else {
        await updateDoc(doc(db, "academies", access.academyId, "workouts", workoutId), { exerciseIds: orderedIds, exerciseDetails: orderedDetails, updatedBy: access.userId, updatedAt: serverTimestamp() });
      }
      onFeedback("Ordem dos exercícios atualizada para o aluno.");
    } catch {
      setWorkouts(previousWorkouts);
      onFeedback("Não foi possível salvar a nova ordem dos exercícios.");
    } finally {
      setSaving(false);
    }
  }

  function reorderPreviewExercises(orderedIds: string[]) {
    const previewWorkoutId = workoutPreview?.workoutId;
    setWorkoutPreview((current) => current ? { ...current, selectedExercises: orderedIds } : current);
    if (previewWorkoutId) {
      void reorderPublishedWorkoutExercises(previewWorkoutId, orderedIds);
      return;
    }
    setSelectedExercises(orderedIds);
  }

  async function removeWorkout(workout: WorkoutRecord) {
    if (!window.confirm(`Excluir o treino "${workout.name}" de ${workout.studentName}?`)) return;
    if (!db) {
      const nextWorkouts = workouts.filter((item) => item.id !== workout.id);
      setWorkouts(nextWorkouts);
      writeLocalCollection(access.academyId, "workouts", nextWorkouts);
      if (editingWorkoutId === workout.id) setEditingWorkoutId(null);
      onFeedback("Treino excluído no modo local.");
      return;
    }
    try { await deleteDoc(doc(db, "academies", access.academyId, "workouts", workout.id)); if (editingWorkoutId === workout.id) setEditingWorkoutId(null); onFeedback("Treino excluído."); }
    catch { onFeedback("Não foi possível excluir o treino."); }
  }

  async function reorderPublishedWorkouts(orderedIds: string[]) {
    if (saving || orderedIds.length < 2) return;
    const previousWorkouts = workouts;
    const sequenceById = new Map(orderedIds.map((id, index) => [id, index]));
    const nextWorkouts = workouts.map((workout) => {
      const sequence = sequenceById.get(workout.id);
      if (sequence === undefined) return workout;
      return {
        ...workout,
        sequenceOrder: sequence,
        workoutCode: workoutCodeOptions[sequence] ?? String.fromCharCode(65 + sequence),
      };
    });
    setWorkouts(nextWorkouts);
    setSaving(true);
    try {
      if (!db) {
        writeLocalCollection(access.academyId, "workouts", nextWorkouts);
      } else {
        await Promise.all(orderedIds.map((id, index) => updateDoc(doc(db!, "academies", access.academyId, "workouts", id), {
          sequenceOrder: index,
          workoutCode: workoutCodeOptions[index] ?? String.fromCharCode(65 + index),
          updatedBy: access.userId,
          updatedAt: serverTimestamp(),
        })));
      }
      onFeedback("Ordem dos treinos atualizada para o aluno.");
    } catch {
      setWorkouts(previousWorkouts);
      onFeedback("Não foi possível salvar a nova ordem. A sequência anterior foi mantida.");
    } finally {
      setSaving(false);
    }
  }

  const links = useMemo(() => exerciseLinks(exercises), [exercises]);

  return <div className="workspace-content module-view">
    <section className="workspace-intro training-module-intro">{onBack && <button className="module-back-button" type="button" aria-label="Voltar para a visão geral" title="Voltar" onClick={onBack}><ArrowLeft size={18} /><span>Voltar</span></button>}<div><span>PRESCRIÇÃO · {access.role === "teacher" ? "PROFESSOR" : "GESTÃO"}</span><h2>Treinos</h2><p>Crie treinos A, B, C e atribua exercícios ao aluno.</p></div></section>
    <section className="training-layout training-layout-redesigned">
      {trainingSection === "builder" && <details open className="workspace-panel training-form-panel workout-builder-panel training-collapsible-card">
        <summary className="training-card-summary"><span><small>1 · MONTAR TREINO</small><strong>Treinos A, B, C…</strong><em>Monte a sequência e deixe os dias livres.</em></span><ChevronDown /></summary>
        <div className="training-card-content">
        <form className="student-detail-form workout-wizard" onSubmit={(event) => event.preventDefault()}>
          <ol className="wizard-steps" aria-label="Etapas da montagem">{["Começar", "Exercícios", "Salvar"].map((label, index) => <li key={label} className={index === builderStep ? "current" : index < builderStep ? "done" : ""} aria-current={index === builderStep ? "step" : undefined}><button type="button" disabled={saving || index > builderStep} onClick={() => setBuilderStep(index)}><span>{index < builderStep ? <Check size={12} /> : index + 1}</span>{label}</button></li>)}</ol>
          {builderStep === 0 && <div className="wizard-panel builder-start">
            {studentId && <h3>Treino de {students.find((s) => s.id === studentId)?.name}</h3>}
            <label>Aluno (opcional)<select value={studentId} disabled={saving} onChange={(event) => {
              if ((drafts.length || selectedExercises.length) && !window.confirm("Descartar alterações não enviadas e trocar de aluno?")) return;
              resetDay(); setDrafts([]); setStudentId(event.target.value); setWorkoutCode("A");
            }}><option value="">Criar sem vincular aluno</option>{sortByName(students.filter((student) => student.active)).map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}</select></label>
            <div className="workout-start-actions">
              <button type="button" className="detail-save" disabled={saving} onClick={() => {
                if (selectedExercises.length && !window.confirm("Descartar a edição e começar do zero?")) return;
                startFromScratch();
              }}>Montar do zero</button>
              <button type="button" className="detail-secondary" disabled={saving} aria-expanded={galleryOpen} onClick={() => setGalleryOpen(!galleryOpen)}>Escolher da minha galeria</button>
            </div>
            <div className="training-section-links" aria-label="Outras seções de treinos">
              <button type="button" onClick={() => openTrainingSection("exercise")}><Plus size={15} /> Cadastrar exercício</button>
              <button type="button" onClick={() => openTrainingSection("history")}><ClipboardList size={15} /> Ver treinos publicados ({workouts.filter((workout) => workout.status !== "draft").length})</button>
            </div>
            {galleryOpen && <section className="week-review">
              <strong>Minha galeria de treinos</strong>
              {galleryError ? <p>Não foi possível carregar a galeria.</p> : !gallery.length ? <p>Monte um treino e escolha “Salvar na minha galeria”.</p> : <>
                <label>Categoria<select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}>
                  <option value="">Todas as categorias</option>{categories.map((item) => <option key={item}>{item}</option>)}
                </select></label>
                <div className="saved-workouts">{sortByName(gallery.filter((item) => !filterCategory || item.category === filterCategory)).map((item) =>
                  <article className="saved-workout-card" key={item.id}><button type="button" onClick={() => loadSavedWorkout(item)}><strong>{item.name}</strong>
                    <small>{item.category} · Treino {normalizeWorkoutCode(item.workoutCode, item.name)} · {item.exerciseIds.length} exercícios</small></button><div className="saved-workout-actions"><button type="button" className="saved-workout-edit" onClick={() => editSavedWorkout(item)}>Editar modelo</button><button type="button" className="saved-workout-delete" onClick={() => void removeGalleryWorkout(item)}>Excluir</button></div></article>)}</div>
              </>}
            </section>}
            {studentId && !galleryOpen && <>
              <div className="sequence-selector"><small className="panel-helper">Escolha o treino da sequência. Os dias da semana ficam livres para o aluno.</small>{workoutCodeOptions.map((value) => {
                const row = codeWorkout(value);
                return <button type="button" key={value} disabled={saving} aria-pressed={workoutCode === value} onClick={() => {
                  if (workoutCode === value && selectedExercises.length) { setBuilderStep(1); return; }
                  if (selectedExercises.length && !window.confirm("Descartar alterações deste treino?")) return;
                  selectWorkout(value);
                }}><strong>Treino {value}</strong><span>{row ? (drafts.some((item) => item.id === row.id) ? "Preparado" : "Enviado") + " · " + row.exerciseIds.length + " exercícios" : "+ Montar"}</span></button>;
              })}</div>
              {drafts.length > 0 && <section className="week-review"><strong>Sequência para enviar</strong>
                {[...drafts].sort(compareWorkoutsByCode).map((row) => <div key={row.id}>Treino {normalizeWorkoutCode(row.workoutCode, row.name)} · {row.name} <button type="button" disabled={saving} onClick={() => setDrafts(drafts.filter((item) => item.id !== row.id))}>Descartar</button></div>)}
                <small>Envie os treinos A, B, C. O aluno poderá treinar em qualquer dia e seguir a sequência.</small>
                {selectedExercises.length > 0 && <button type="button" onClick={() => setBuilderStep(1)}>Concluir edição do Treino {workoutCode}</button>}
                <button type="button" className="detail-save" disabled={saving || !!selectedExercises.length} onClick={() => void saveWork(drafts, undefined, true)}>{saving ? "Enviando…" : "Enviar sequência para " + students.find((s) => s.id === studentId)?.name}</button>
              </section>}
              <h3>Treino {workoutCode}</h3>
              {selectedExercises.length > 0 && <button type="button" className="detail-secondary" onClick={() => { if (window.confirm("Descartar as alterações deste treino?")) resetDay(); }}>Cancelar edição do treino</button>}
              {!!selectedExercises.length && <button type="button" className="detail-secondary" onClick={() => setBuilderStep(1)}>Continuar edição</button>}
            {!studentId && !!selectedExercises.length && <button type="button" className="detail-secondary" onClick={() => setBuilderStep(1)}>Continuar edição</button>}
            </>}
          </div>}
          {builderStep === 1 && <div className="wizard-panel">
            <div className="movement-toolbar">
              <label>Identificação do treino<select value={workoutCode} disabled={!!editingWorkoutId} onChange={(e) => { setWorkoutCode(e.target.value); if (!workoutName || /^Treino [A-Z]$/.test(workoutName)) setWorkoutName(`Treino ${e.target.value}`); }}>
                {workoutCodeOptions.map((value) => <option key={value} value={value}>Treino {value}{studentId && !editingWorkoutId && takenCodes.includes(value) ? " (já existe)" : ""}</option>)}
              </select><small>O aluno pode executar este treino em qualquer dia.</small></label>
            </div>
            {comboDraftId && comboDraftCount > 0 && !pickerOpen
              ? <div className="exercise-kind" role="status"><strong>{comboName(comboDraftCount)} com {comboDraftCount} exercícios</strong><p>Quer juntar mais um neste combinado?</p>
                <div><button type="button" onClick={() => setPickerOpen(true)}><span>Juntar mais um</span><small>Até {MAX_COMBO} exercícios</small></button><button type="button" className="is-primary" onClick={() => setComboDraftId(null)}><span>Pronto</span><small>Fechar o combinado</small></button></div></div>
              : <div className="exercise-kind"><strong>{selectedExercises.length ? "Como será o próximo exercício?" : "Como será o primeiro exercício?"}</strong>
                <div><button type="button" onClick={() => { setComboDraftId(null); setPickerOpen(true); }}><span><Plus size={16} aria-hidden="true" /> Normal</span><small>Um exercício, com descanso entre as séries</small></button><button type="button" onClick={() => { setComboDraftId(crypto.randomUUID()); setPickerOpen(true); }}><span><Plus size={16} aria-hidden="true" /> Combinado</span><small>2 a {MAX_COMBO} seguidos, descanso só no fim (bi-set, tri-set)</small></button></div></div>}
            {studentId && <strong>{students.find((s) => s.id === studentId)?.name}</strong>}
            {fromGallery && <small>{editingGalleryId ? "Você está editando o modelo original da galeria." : "Você está editando uma cópia. O modelo da galeria permanece igual."}</small>}
            <WorkoutComposition exercises={availableExercises} selectedExercises={selectedExercises} exerciseDetails={exerciseDetails} saving={saving} revealKey={0} onSwap={swapExercise} onPreview={() => { if (!selectedExercises.length) { onFeedback("Adicione um exercício para abrir a prévia."); return; } setWorkoutPreview({ title: workoutName.trim() || "Treino em montagem", selectedExercises: [...selectedExercises], exerciseDetails: { ...exerciseDetails } }); }} onParameterChange={updateExerciseParameter} onMethodChange={updateExerciseMethod} onToggleCombo={toggleExerciseCombo} onRemove={toggleExercise} onReorder={reorderSelectedExercises} />

            <div className="training-actions builder-nav"><button className="modal-secondary icon-back-button" type="button" aria-label="Voltar para identificação" title="Voltar" onClick={() => setBuilderStep(0)}><ArrowLeft size={18} /></button><button className="detail-save" type="button" onClick={() => { if (!selectedExercises.length) { onFeedback("Adicione ao menos um exercício."); return; } setBuilderStep(2); }}>Continuar · {selectedExercises.length} {selectedExercises.length === 1 ? "exercício" : "exercícios"}</button></div>
          </div>}
          {builderStep === 2 && <div className="wizard-panel">
            <div className="workout-builder-fields">
              <label>Nome do treino<input value={workoutName} onChange={(event) => setWorkoutName(event.target.value)} placeholder="Ex.: Fundamentos · Corpo inteiro A" required /></label>
              <label>Categoria da galeria<input list="workout-categories" placeholder="Ex.: Peito" value={category} onChange={(e) => setCategory(e.target.value)} /></label>
              <datalist id="workout-categories">{categories.map((item) => <option value={item} key={item} />)}</datalist>
              <small className="workout-recipient-summary">{studentId ? `Destino: ${students.find((s) => s.id === studentId)?.name ?? "aluno selecionado"}.` : "Sem aluno selecionado. Salvará somente na galeria."}</small>
              <strong>Treino {workoutCode} · {selectedExercises.length} exercícios</strong>
            </div>
            <div className="gallery-actions">
              <button className="modal-secondary icon-back-button" type="button" aria-label="Voltar para exercícios" title="Voltar" disabled={saving} onClick={() => setBuilderStep(1)}><ArrowLeft size={18} /></button>
              <button className="detail-secondary" type="button" disabled={saving} onClick={() => void createWorkout("gallery")}>{editingGalleryId ? "Atualizar modelo da galeria" : fromGallery ? "Salvar como novo modelo" : "Salvar na minha galeria"}</button>
              {!!studentId && <>
                <button className="detail-save" type="button" disabled={saving} onClick={() => void createWorkout(sendAction)}>{editingWorkoutId ? "Atualizar e enviar" : `${sendAction === "send" ? "Enviar" : "Salvar e enviar"} para ${students.find((s) => s.id === studentId)?.name ?? "o aluno"}`}</button>
                <button className="detail-secondary" type="button" disabled={saving} onClick={() => void createWorkout("week")}>Adicionar Treino {workoutCode} à sequência</button>
              </>}
            </div>
          </div>}
        </form>
        </div>
      </details>}
      {trainingSection === "exercise" && <details open className="workspace-panel training-form-panel exercise-library-panel training-collapsible-card">
         <div className="training-section-back"><button type="button" aria-label="Voltar para montagem" title="Voltar para montagem" onClick={() => openTrainingSection("builder")}><ArrowLeft size={18} /></button><span>Biblioteca de exercícios</span></div>
         <summary className="training-card-summary"><span><small>2 · NOVO EXERCÍCIO</small><strong>Cadastrar exercício</strong><em>Movimento, máquina, fase e GIF.</em></span><ChevronDown /></summary>
          <div className="training-card-content"><header className="training-inline-tools"><p className="panel-helper">Ao salvar, o exercício entra automaticamente no grupo correto da biblioteca.</p></header><div className="starter-library-box"><p>A biblioteca já reúne musculação, peso corporal, alongamento, mobilidade e cardio. Use o formulário para acrescentar novos movimentos.</p><button className="detail-secondary" type="button" onClick={seedStarterExercises}>Carregar biblioteca inicial</button></div><form className="student-detail-form" onSubmit={createExercise}>{<div className="gif-first-box"><button className="detail-save" type="button" onClick={() => setGifCatalogOpen(true)}><Images size={16} /> {editingExerciseId ? "Escolher GIF" : "Começar pelo GIF"}</button><small>{selectedCatalogGif || gifFile ? "GIF escolhido. Confira os campos abaixo." : "Escolha a demonstração e o app preenche nome, músculos e região."}</small></div>}<label>Nome do exercício<input value={exerciseName} onChange={(event) => setExerciseName(event.target.value)} placeholder="Ex.: Agachamento livre" required /></label><label>Grupo muscular / classe<input value={muscleGroup} onChange={(event) => setMuscleGroup(event.target.value)} placeholder="Ex.: Peito" required /></label><label>Máquina ou equipamento<select value={exerciseEquipment} onChange={(event) => setExerciseEquipment(event.target.value)}><option value="">Sem máquina · peso livre/corporal</option>{sortByName(stockMachines).map((machine) => <option key={machine.id} value={machine.name}>{machine.name}{machine.machineCode ? ` · ${machine.machineCode}` : ""}</option>)}</select><small>As máquinas vêm do Estoque; o código QR permanece vinculado ao equipamento.</small></label><label>Região corporal<select value={bodyRegion} onChange={(event) => setBodyRegion(event.target.value as BodyRegion)}><option>Membros superiores</option><option>Tronco anterior</option><option>Tronco posterior</option><option>Região central</option><option>Membros inferiores</option></select></label><label>Fase do treino<select value={phase} onChange={(event) => setPhase(event.target.value as ExercisePhase)}><option>Preparação</option><option>Treino principal</option><option>Cardio</option><option>Finalização</option></select></label><label>Tipo de exercício<select value={exerciseType} onChange={(event) => setExerciseType(event.target.value as ExerciseType)}><option>Força</option><option>Peso corporal</option><option>Alongamento</option><option>Cardio</option></select></label><ExerciseLevelSelector value={recommendedLevels} onChange={setRecommendedLevels} /><label>Músculos auxiliares<input value={secondaryMuscles} onChange={(event) => setSecondaryMuscles(event.target.value)} placeholder="Ex.: Tríceps, ombros" /></label><label>Região no corpo anatômico<input value={anatomyRegion} onChange={(event) => setAnatomyRegion(event.target.value)} placeholder="Ex.: Peitoral" /></label><label>Como executar<textarea value={instructions} onChange={(event) => setInstructions(event.target.value)} placeholder="Explicação objetiva da execução" /></label><label>Vídeo próprio<input type="url" value={videoUrl} onChange={(event) => setVideoUrl(event.target.value)} placeholder="Link após gravar" /></label><label>Biblioteca do GIF<select value={gifProfile} onChange={(event) => { setGifProfile(event.target.value === "feminino" ? "feminino" : "masculino"); setGifFile(null); setSelectedCatalogGif(null); }}><option value="masculino">Masculino</option><option value="feminino">Feminino</option></select><small>O perfil será ajustado automaticamente quando você escolher um GIF na galeria.</small></label><label>Importar GIF {gifProfile}<input type="file" accept="image/gif" onChange={(event) => { setGifFile(event.target.files?.[0] ?? null); setSelectedCatalogGif(null); }} /></label>{(gifFile || selectedCatalogGif) && <small className="panel-helper">{uploadingGif ? "Enviando GIF…" : selectedCatalogGif ? `GIF global selecionado para ${gifProfile}.` : `Selecionado para ${gifProfile}: ${gifFile?.name}`}</small>}<div className="exercise-form-actions"><button className="detail-save" type="submit" disabled={uploadingGif}>{editingExerciseId ? "Salvar alterações" : "Cadastrar exercício"}</button>{editingExerciseId && <button className="detail-secondary" type="button" onClick={clearExerciseForm}>Cancelar edição</button>}</div></form><details className="training-subcard"><summary className="training-subcard-summary"><span><small>3.1 · BIBLIOTECA</small><strong>Exercícios já cadastrados</strong><em>Escolha um movimento pronto para adicionar ao programa.</em></span><ChevronDown /></summary><ExerciseLibrary exercises={exercises} accessRole={access.role} onEdit={editExercise} onLinkGif={linkExerciseGif} onRemove={(exercise) => void removeExercise(exercise)} onPreview={(exercise) => setExercisePreview({ exercise, detail: exerciseDetails[exercise.id] })} /></details></div>
       </details>}
    </section>
    {trainingSection === "history" && <div className="training-history-section"><div className="training-section-back"><button type="button" aria-label="Voltar para montagem" title="Voltar para montagem" onClick={() => openTrainingSection("builder")}><ArrowLeft size={18} /></button><span>Treinos publicados</span></div><PublishedWorkouts workouts={workouts} targetStudentId={studentId} onReorderWorkouts={reorderPublishedWorkouts} onEditWorkout={(row) => {
      if (drafts.length && studentId !== (row.studentRecordId ?? row.studentId)) { onFeedback("Envie ou descarte a semana atual primeiro."); return; }
      if (!selectedExercises.length || window.confirm("Descartar as alterações deste dia?")) beginWorkoutEdit(drafts.find((draft) => draft.id === row.id) ?? row);
    }} onRemoveWorkout={(row) => { if (drafts.some((draft) => draft.id === row.id)) onFeedback("Descarte o rascunho antes de excluir."); else void removeWorkout(row); }} onPreviewWorkout={previewWorkout} onPrintWorkout={recordPrintedAttendance} /><PublishedWorkoutGallery gallery={gallery} onEdit={editSavedWorkout} onRemove={removeGalleryWorkout} /></div>}
    {editingExerciseId && <button className="gif-catalog-launcher" type="button" onClick={() => setGifCatalogOpen(true)}>Escolher GIF do catálogo</button>}
    <GifCatalogPicker open={gifCatalogOpen} initialQuery={gifCatalogQuery(exerciseName, muscleGroup)} initialEquipment={gifCatalogFilters(exerciseName, muscleGroup).equipment} initialMuscle={gifCatalogFilters(exerciseName, muscleGroup).muscle} links={links} editingId={editingExerciseId} onClose={() => { setGifCatalogOpen(false); }} onSelect={chooseGifFromCatalog} />
    {pickerOpen && <MovementPicker key={comboDraftId ? `${comboDraftId}-${comboDraftCount}` : "single"} exercises={exercises} workoutCode={workoutCode} selected={selectedExercises} replacing={replacing} comboPosition={comboDraftId && !replacing ? comboDraftCount + 1 : undefined} onClose={() => {
      if (comboDraftId && !replacing && comboDraftCount < 2) { if (comboDraftCount === 1) onFeedback("Ficou só um exercício: ele entrou como normal."); setComboDraftId(null); }
      setReplacing(undefined); setPickerOpen(false);
    }} onAdd={(exercise, params) => {
      setCustomExercises((rows) => [exercise, ...rows.filter((row) => row.id !== exercise.id)]);
      const comboId = replacing ? undefined : comboDraftId ?? undefined;
      // O combinado fica junto mesmo se a lista foi reorganizada no meio da montagem.
      const lastMember = comboId ? selectedExercises.findLastIndex((id) => exerciseDetails[id]?.comboId === comboId) : -1;
      setSelectedExercises((ids) => replacing ? ids.map((id) => id === replacing.id ? exercise.id : id) : lastMember < 0 ? [...ids, exercise.id] : [...ids.slice(0, lastMember + 1), exercise.id, ...ids.slice(lastMember + 1)]);
      setExerciseDetails((current) => {
        const replaced = replacing ? current[replacing.id] : undefined;
        const next = { ...current, [exercise.id]: { ...params, comboId: replaced?.comboId ?? comboId, method: replaced?.method } };
        if (replacing) delete next[replacing.id];
        return next;
      });
      setReplacing(undefined);
      if (!category) setCategory(exercise.muscleGroup);
      if (!workoutName || /^Treino [A-Z]$/.test(workoutName)) setWorkoutName(`Treino ${workoutCode}`);
      // Primeiro do combinado: a escolha do segundo abre em seguida.
      if (comboId && comboDraftCount === 0) return;
      if (comboId && comboDraftCount + 1 >= MAX_COMBO) setComboDraftId(null);
      setPickerOpen(false);
    }} />}
    {exercisePreview && <ExercisePreviewModal exercise={exercisePreview.exercise} detail={exercisePreview.detail} onClose={() => setExercisePreview(null)} />}
    {workoutPreview && <WorkoutExecutionPreviewModal exercises={workoutPreview.snapshots?.length ? workoutPreview.snapshots : availableExercises} selectedExercises={workoutPreview.selectedExercises} exerciseDetails={workoutPreview.exerciseDetails} title={workoutPreview.title} onClose={() => setWorkoutPreview(null)} onReorder={reorderPreviewExercises} />}
    <button className="training-scroll-top" type="button" onClick={() => scrollToContent(".workspace-intro")}><ArrowUp size={15} /> Voltar ao topo</button>
  </div>;

}

function BillingModule({ onFeedback, initialStudentId = "" }: { onFeedback: (message: string) => void; initialStudentId?: string }) {
  const access = useAccess();
  const [students, setStudents] = useState<BillingStudent[]>([]);
  const [plans, setPlans] = useState<BillingPlan[]>([]);
  const [charges, setCharges] = useState<MonthlyCharge[]>([]);
  const [studentId, setStudentId] = useState(initialStudentId);
  const [planId, setPlanId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [chargeType, setChargeType] = useState<ChargeType>("monthly");
  const [chargeDescription, setChargeDescription] = useState("");
  const [chargeAmount, setChargeAmount] = useState("");
  const [planName, setPlanName] = useState("");
  const [planPrice, setPlanPrice] = useState("");
  const [planRegistrationFee, setPlanRegistrationFee] = useState("");
  const [planInterval, setPlanInterval] = useState("Mensal");
  const [planWeeklyVisitLimit, setPlanWeeklyVisitLimit] = useState("");
  const [planDailyEntryLimit, setPlanDailyEntryLimit] = useState("1");
  // Mantido apenas para compatibilidade com planos antigos; a nova interface não exige dias fixos.
  const [planAllowedWeekdays, setPlanAllowedWeekdays] = useState<number[]>([]);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "voided" | ChargeViewStatus>("all");
  const [chargeSearch, setChargeSearch] = useState("");
  const [chargeOrder, setChargeOrder] = useState<EntryOrder>("name");
  const [planSearch, setPlanSearch] = useState("");
  const [planStatus, setPlanStatus] = useState("Todos");
  const [saving, setSaving] = useState(false);
  const [paymentCharge, setPaymentCharge] = useState<MonthlyCharge | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("pix");
  const [savingPayment, setSavingPayment] = useState(false);
  const [changingChargeId, setChangingChargeId] = useState<string | null>(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentRequestId, setPaymentRequestId] = useState("");
  const [splitMode, setSplitMode] = useState(false);
  const [splitParts, setSplitParts] = useState<{ amount: string; dueDate: string }[]>([]);

  useEffect(() => {
    if (!db) {
      const syncLocalBilling = () => {
        setStudents(readLocalCollection<BillingStudent>(access.academyId, "students"));
        setPlans(readLocalCollection<AcademyPlan>(access.academyId, "plans"));
        setCharges(readLocalCollection<MonthlyCharge>(access.academyId, "monthlyCharges"));
      };
      syncLocalBilling();
      window.addEventListener("orquestra-fit:collection-updated", syncLocalBilling);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocalBilling);
    }
    const unsubscribeStudents = onSnapshot(collection(db, "academies", access.academyId, "students"), (snapshot) => {
      setStudents(snapshot.docs.map((student) => {
        const data = student.data() as { name?: string; active?: boolean };
        return { id: student.id, name: data.name ?? "Aluno sem nome", active: data.active !== false };
      }));
    });
    const unsubscribePlans = onSnapshot(collection(db, "academies", access.academyId, "plans"), (snapshot) => {
      setPlans(snapshot.docs.map((plan) => {
        const data = plan.data() as { name?: string; price?: number; interval?: string; active?: boolean; registrationFee?: number; weeklyVisitLimit?: number | null; dailyEntryLimit?: number | null; allowedWeekdays?: unknown };
        return { id: plan.id, name: data.name ?? "Plano sem nome", price: Number(data.price ?? 0), interval: data.interval ?? "Mensal", registrationFee: Number(data.registrationFee ?? 0), weeklyVisitLimit: Number.isInteger(data.weeklyVisitLimit) ? data.weeklyVisitLimit : null, dailyEntryLimit: Number.isInteger(data.dailyEntryLimit) ? data.dailyEntryLimit : 1, allowedWeekdays: Array.isArray(data.allowedWeekdays) ? data.allowedWeekdays.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6) : [], active: data.active !== false };
      }));
    });
    const unsubscribeCharges = onSnapshot(collection(db, "academies", access.academyId, "monthlyCharges"), (snapshot) => {
      setCharges(snapshot.docs.map((charge) => {
        const data = charge.data() as Omit<MonthlyCharge, "id">;
        const status: MonthlyCharge["status"] = data.status === "paid" ? "paid" : "pending";
        return { id: charge.id, ...data, amount: Number(data.amount ?? 0), status };
      }).sort((a, b) => a.dueDate.localeCompare(b.dueDate)));
    });
    return () => { unsubscribeStudents(); unsubscribePlans(); unsubscribeCharges(); };
  }, [access.academyId]);

  async function createCharge(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!studentId || !dueDate) { onFeedback("Selecione o aluno e o vencimento da cobrança."); return; }
    const student = students.find((item) => item.id === studentId);
    const plan = plans.find((item) => item.id === planId);
    const amount = chargeType === "monthly" ? plan?.price ?? 0 : parseCurrency(chargeAmount);
    if (!student || (chargeType === "monthly" && !plan) || !amount) { onFeedback("Preencha os dados da cobrança antes de continuar."); return; }
    if (!db) {
      const nextCharge: MonthlyCharge = { id: `local-charge-${Date.now()}`, studentId, studentName: student.name, planName: chargeType === "monthly" ? plan?.name ?? "Mensalidade" : capitalizeName(chargeDescription.trim() || (chargeType === "registration" ? "Taxa de inscrição" : "Serviço avulso")), chargeType, amount, dueDate, status: "pending" };
      const nextCharges = [...charges, nextCharge].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      setCharges(nextCharges);
      writeLocalCollection(access.academyId, "monthlyCharges", nextCharges);
      setStudentId(""); setPlanId(""); setDueDate(""); setChargeDescription(""); setChargeAmount("");
      onFeedback("Cobrança criada no modo local.");
      return;
    }
    setSaving(true);
    try {
      await addDoc(collection(db, "academies", access.academyId, "monthlyCharges"), { studentId, studentName: student.name, planId: plan?.id ?? null, planName: chargeType === "monthly" ? plan?.name : chargeDescription.trim() || (chargeType === "registration" ? "Taxa de inscrição" : "Serviço avulso"), chargeType, amount, dueDate, status: "pending", createdBy: access.userId, createdAt: serverTimestamp() });
      setStudentId(""); setPlanId(""); setDueDate(""); setChargeDescription(""); setChargeAmount("");
      onFeedback("Lançamento financeiro criado.");
    } catch { onFeedback("Não foi possível criar o lançamento financeiro."); }
    finally { setSaving(false); }
  }

  async function createPlan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const weeklyLimit = planWeeklyVisitLimit.trim() ? Number(planWeeklyVisitLimit) : null;
    const dailyLimit = planDailyEntryLimit.trim() ? Number(planDailyEntryLimit) : 1;
    if (!planName.trim() || !planPrice) { onFeedback("Informe o nome e o valor do plano."); return; }
    if (weeklyLimit !== null && (!Number.isInteger(weeklyLimit) || weeklyLimit < 1 || weeklyLimit > 7)) { onFeedback("O limite semanal deve ser um número inteiro entre 1 e 7 dias."); return; }
    if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 10) { onFeedback("O limite diário deve ser um número inteiro entre 1 e 10 entradas."); return; }
    const planValues = {
      name: capitalizeName(planName.trim()),
      price: parseCurrency(planPrice),
      registrationFee: parseCurrency(planRegistrationFee),
      interval: planInterval,
      weeklyVisitLimit: weeklyLimit,
      dailyEntryLimit: dailyLimit,
      allowedWeekdays: [...planAllowedWeekdays].sort((a, b) => a - b),
    };
    if (!db) {
      const nextPlans = editingPlanId
        ? plans.map((plan) => plan.id === editingPlanId ? { ...plan, ...planValues } : plan)
        : [...plans, { id: `local-plan-${Date.now()}`, ...planValues, active: true }];
      setPlans(nextPlans);
      writeLocalCollection(access.academyId, "plans", nextPlans);
      setPlanName(""); setPlanPrice(""); setPlanRegistrationFee(""); setPlanInterval("Mensal"); setPlanWeeklyVisitLimit(""); setPlanDailyEntryLimit("1"); setPlanAllowedWeekdays([]); setEditingPlanId(null);
      onFeedback(editingPlanId ? "Plano atualizado no modo local." : "Plano cadastrado no modo local.");
      return;
    }
    setSaving(true);
    try {
      if (editingPlanId) {
        await updateDoc(doc(db, "academies", access.academyId, "plans", editingPlanId), { ...planValues, updatedBy: access.userId, updatedAt: serverTimestamp() });
        if (!functions) throw new Error("Serviço seguro indisponível para atualizar os alunos vinculados.");
        await httpsCallable(functions, "updateControlIdPlanPolicy")({ academyId: access.academyId, planId: editingPlanId, dailyEntryLimit: dailyLimit, weeklyVisitLimit: weeklyLimit, allowedWeekdays: planValues.allowedWeekdays });
      } else {
        await addDoc(collection(db, "academies", access.academyId, "plans"), { ...planValues, active: true, createdBy: access.userId, createdAt: serverTimestamp() });
      }
      setPlanName(""); setPlanPrice(""); setPlanRegistrationFee(""); setPlanInterval("Mensal"); setPlanWeeklyVisitLimit(""); setPlanDailyEntryLimit("1"); setPlanAllowedWeekdays([]); setEditingPlanId(null);
      onFeedback(editingPlanId ? "Plano atualizado e regra de acesso aplicada aos alunos vinculados." : "Plano cadastrado com sucesso.");
    } catch { onFeedback(editingPlanId ? "Não foi possível concluir a atualização do plano e propagar a regra. Confira o plano antes de tentar novamente." : "Não foi possível cadastrar o plano."); }
    finally { setSaving(false); }
  }

  function editPlan(plan: BillingPlan) {
    setEditingPlanId(plan.id);
    setPlanName(plan.name);
    setPlanPrice(maskCurrency(String(Math.round(plan.price * 100))));
    setPlanRegistrationFee(maskCurrency(String(Math.round((plan.registrationFee ?? 0) * 100))));
    setPlanInterval(plan.interval ?? "Mensal");
    setPlanWeeklyVisitLimit(plan.weeklyVisitLimit == null ? "" : String(plan.weeklyVisitLimit));
    setPlanDailyEntryLimit(plan.dailyEntryLimit == null ? "1" : String(plan.dailyEntryLimit));
    setPlanAllowedWeekdays(Array.isArray(plan.allowedWeekdays) ? [...plan.allowedWeekdays].sort((a, b) => a - b) : []);
  }

  function clearPlanForm() {
    setEditingPlanId(null);
    setPlanName("");
    setPlanPrice("");
    setPlanRegistrationFee("");
    setPlanInterval("Mensal");
    setPlanWeeklyVisitLimit("");
    setPlanDailyEntryLimit("1");
    setPlanAllowedWeekdays([]);
  }

  const money = moneyBRL;

  function newRequestId() {
    return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function openPayment(charge: MonthlyCharge) {
    setPaymentCharge(charge);
    setPaymentAmount(maskCurrency(String(Math.round(charge.amount * 100))));
    setPaymentRequestId(newRequestId());
    setSplitMode(false);
    setSplitParts(suggestInstallments(charge.amount, 2, charge.dueDate).map((part) => ({ amount: maskCurrency(String(Math.round(part.amount * 100))), dueDate: part.dueDate })));
  }

  function changeSplitCount(count: number) {
    if (!paymentCharge) return;
    setSplitParts(suggestInstallments(paymentCharge.amount, count, splitParts[0]?.dueDate || paymentCharge.dueDate).map((part) => ({ amount: maskCurrency(String(Math.round(part.amount * 100))), dueDate: part.dueDate })));
  }

  function callableError(error: unknown, fallback: string) {
    const code = error instanceof Error && "code" in error ? String((error as { code: string }).code) : "";
    return code.includes("invalid-argument") || code.includes("failed-precondition") ? (error as Error).message : fallback;
  }

  async function confirmPayment() {
    if (!paymentCharge) return;
    const received = parseCurrency(paymentAmount);
    const plan = planPartialPayment(paymentCharge.amount, received);
    if (!plan.ok) { onFeedback(plan.reason); return; }
    if (!db || !functions) {
      const base = paymentCharge.basePlanName ?? paymentCharge.planName;
      const cycle = paymentCharge.billingCycleDate ?? paymentCharge.dueDate;
      const nextCharges: MonthlyCharge[] = plan.full
        ? charges.map((charge) => charge.id === paymentCharge.id ? { ...charge, status: "paid" as const, paymentMethod } : charge)
        : [...charges.map((charge) => charge.id === paymentCharge.id ? { ...charge, amount: plan.remaining, originalAmount: charge.originalAmount ?? charge.amount, receivedAmount: (charge.receivedAmount ?? 0) + plan.paid, basePlanName: base, billingCycleDate: cycle } : charge),
          { ...paymentCharge, id: `${paymentCharge.id}-pg-${paymentRequestId}`, planName: `${base} · pagamento parcial`, amount: plan.paid, status: "paid" as const, paymentMethod, billingCycleDate: cycle, parentChargeId: paymentCharge.id, origin: "partial_payment" }];
      setCharges(nextCharges);
      writeLocalCollection(access.academyId, "monthlyCharges", nextCharges);
      setPaymentCharge(null);
      onFeedback(plan.full ? "Pagamento registrado no modo local." : `Recebido ${money(plan.paid)}. Falta ${money(plan.remaining)}.`);
      return;
    }
    setSavingPayment(true);
    try {
      await httpsCallable(functions, "receiveChargePayment")({ academyId: access.academyId, chargeId: paymentCharge.id, amount: plan.paid, method: paymentMethod, requestId: paymentRequestId });
      setPaymentCharge(null);
      onFeedback(plan.full ? "Pagamento registrado e mensalidade baixada." : `Recebido ${money(plan.paid)}. Falta ${money(plan.remaining)}.`);
    } catch (error) { onFeedback(callableError(error, "Não foi possível registrar o pagamento.")); }
    finally { setSavingPayment(false); }
  }

  async function confirmSplit() {
    if (!paymentCharge) return;
    const parts = splitParts.map((part) => ({ amount: parseCurrency(part.amount), dueDate: part.dueDate }));
    const plan = planInstallments(paymentCharge.amount, parts);
    if (!plan.ok) { onFeedback(plan.reason); return; }
    const count = plan.parts.length;
    if (!db || !functions) {
      const base = paymentCharge.basePlanName ?? paymentCharge.planName;
      const cycle = paymentCharge.billingCycleDate ?? paymentCharge.dueDate;
      const group = paymentCharge.installmentGroupId ?? paymentCharge.id;
      const children: MonthlyCharge[] = plan.parts.slice(1).map((part, index) => ({ ...paymentCharge, id: `${paymentCharge.id}-${paymentRequestId}-${index + 2}`, planName: `${base} · parcela ${index + 2}/${count}`, basePlanName: base, amount: part.amount, dueDate: part.dueDate, status: "pending" as const, billingCycleDate: cycle, installmentGroupId: group, parentChargeId: paymentCharge.id, origin: "installment" }));
      const nextCharges = [...charges.map((charge) => charge.id === paymentCharge.id ? { ...charge, amount: plan.parts[0].amount, dueDate: plan.parts[0].dueDate, planName: `${base} · parcela 1/${count}`, basePlanName: base, originalAmount: charge.originalAmount ?? charge.amount, installmentGroupId: group, billingCycleDate: cycle } : charge), ...children].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      setCharges(nextCharges);
      writeLocalCollection(access.academyId, "monthlyCharges", nextCharges);
      setPaymentCharge(null);
      onFeedback(`Cobrança dividida em ${count} parcelas no modo local.`);
      return;
    }
    setSavingPayment(true);
    try {
      await httpsCallable(functions, "splitCharge")({ academyId: access.academyId, chargeId: paymentCharge.id, parts: plan.parts, requestId: paymentRequestId });
      setPaymentCharge(null);
      onFeedback(`Cobrança dividida em ${count} parcelas.`);
    } catch (error) { onFeedback(callableError(error, "Não foi possível parcelar agora.")); }
    finally { setSavingPayment(false); }
  }

  async function toggleCharge(charge: MonthlyCharge) {
    if (!db) {
      const nextCharges = charges.map((item) => item.id === charge.id ? { ...item, status: "pending" as const } : item);
      setCharges(nextCharges);
      writeLocalCollection(access.academyId, "monthlyCharges", nextCharges);
      onFeedback("Cobrança reaberta no modo local.");
      return;
    }
    try {
      await updateDoc(doc(db, "academies", access.academyId, "monthlyCharges", charge.id), { status: "pending" });
      onFeedback(charge.status === "paid" ? "Mensalidade voltou para pendente." : "Mensalidade marcada como paga.");
    } catch { onFeedback("Não foi possível atualizar a mensalidade."); }
  }

  async function changeChargeVisibility(charge: MonthlyCharge) {
    if (changingChargeId) return;
    const restoring = Boolean(charge.voidedAt);
    const action = restoring ? "restaurar" : "excluir";
    const warning = charge.status === "paid" && !restoring ? " Este lançamento já foi pago; o valor também sairá da receita recebida." : "";
    if (!window.confirm(`Deseja ${action} o lançamento de ${charge.studentName}, ${money(charge.amount)}?${warning} ${restoring ? "Ele voltará aos totais financeiros." : "Ele sairá dos totais e poderá ser restaurado em Excluídos."}`)) return;
    setChangingChargeId(charge.id);
    try {
      const event = { action: restoring ? "restore" as const : "void" as const, at: new Date().toISOString(), by: access.userId };
      if (!db) {
        const nextCharges = charges.map((item) => item.id === charge.id ? { ...item, voidedAt: restoring ? null : event.at, voidedBy: restoring ? null : access.userId, restoredAt: restoring ? event.at : null, restoredBy: restoring ? access.userId : null, voidHistory: [...(item.voidHistory ?? []), event] } : item);
        setCharges(nextCharges);
        writeLocalCollection(access.academyId, "monthlyCharges", nextCharges);
      } else {
        await updateDoc(doc(db, "academies", access.academyId, "monthlyCharges", charge.id), restoring
          ? { voidedAt: null, voidedBy: null, restoredAt: serverTimestamp(), restoredBy: access.userId, voidHistory: arrayUnion(event) }
          : { voidedAt: serverTimestamp(), voidedBy: access.userId, restoredAt: null, restoredBy: null, voidHistory: arrayUnion(event) });
      }
      onFeedback(restoring ? "Lançamento restaurado e incluído novamente nos totais." : "Lançamento excluído dos totais. Você pode restaurá-lo em Excluídos.");
    } catch (error) {
      onFeedback(callableError(error, `Não foi possível ${action} o lançamento.`));
    } finally {
      setChangingChargeId(null);
    }
  }

  async function toggleBillingPlan(plan: BillingPlan) {
    if (!db) {
      const nextPlans = plans.map((item) => item.id === plan.id ? { ...item, active: !item.active } : item);
      setPlans(nextPlans);
      writeLocalCollection(access.academyId, "plans", nextPlans);
      onFeedback(plan.active ? "Plano desativado no modo local." : "Plano reativado no modo local.");
      return;
    }
    try {
      await updateDoc(doc(db, "academies", access.academyId, "plans", plan.id), { active: !plan.active, updatedAt: serverTimestamp(), updatedBy: access.userId });
      onFeedback(plan.active ? "Plano desativado." : "Plano reativado.");
    } catch {
      onFeedback("Não foi possível alterar o plano.");
    }
  }

  const activeCharges = charges.filter(activeCharge);
  const chargeRows = charges.map((charge) => ({ ...charge, viewStatus: chargeViewStatus(charge) }));
  // Padrão: nome do aluno de A a Z. "Situação" mostra vencidas, a vencer, pendentes e, por último, pagas.
  const chargeStatusOrder: Record<ChargeViewStatus, number> = { overdue: 0, dueSoon: 1, pending: 2, paid: 3 };
  const visibleCharges = chargeRows.filter((charge) => (filter === "voided" ? !activeCharge(charge) : activeCharge(charge) && (filter === "all" || charge.viewStatus === filter)) && matchesSearch(chargeSearch, charge.studentName, charge.planName, charge.dueDate, charge.amount, chargeStatusLabel(charge.viewStatus))).sort((a, b) => compareEntries({ name: a.studentName, dueDate: a.dueDate, statusRank: chargeStatusOrder[a.viewStatus] }, { name: b.studentName, dueDate: b.dueDate, statusRank: chargeStatusOrder[b.viewStatus] }, chargeOrder));
  const visiblePlans = sortByName(plans.filter((plan) => matchesSearch(planSearch, plan.name, plan.interval, plan.price, plan.registrationFee, plan.weeklyVisitLimit) && (planStatus === "Todos" || (planStatus === "Ativos" ? plan.active : !plan.active))));
  const moneyLabel = (amount: number) => amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  return (
    <div className="workspace-content module-view">
      <section className="workspace-intro"><div><span>RECEITA · GESTÃO</span><h2>Planos e mensalidades</h2><p>Gere cobranças vinculadas aos alunos e acompanhe os recebimentos.</p></div></section>
      <ControlAccessPolicySettings onFeedback={onFeedback} />
      <section className="billing-layout">
        <div className="billing-form-stack"><article className="workspace-panel plan-form-panel"><header><div><span>{editingPlanId ? "EDITAR PLANO" : "NOVO PLANO"}</span><h3>{editingPlanId ? "Atualizar plano" : "Cadastrar plano"}</h3></div></header><form className="student-detail-form" onSubmit={createPlan}><label>Nome do plano<input value={planName} onChange={(event) => setPlanName(capitalizeName(event.target.value))} placeholder="Ex.: Plano mensal" required /></label><label>Mensalidade<input value={planPrice} onChange={(event) => setPlanPrice(maskCurrency(event.target.value))} inputMode="decimal" placeholder="R$ 0,00" required /></label><label>Taxa de inscrição <small>Valor único cobrado uma vez no cadastro do aluno.</small><input value={planRegistrationFee} onChange={(event) => setPlanRegistrationFee(maskCurrency(event.target.value))} inputMode="decimal" placeholder="R$ 0,00 · opcional" /></label><label>Periodicidade<select value={planInterval} onChange={(event) => setPlanInterval(event.target.value)}><option>Mensal</option><option>Trimestral</option><option>Semestral</option><option>Anual</option></select></label><label>Entradas por dia <small>Limite de entradas no mesmo dia. Use 2 ou mais para permitir retorno após a primeira entrada.</small><input type="number" min={1} max={10} step={1} inputMode="numeric" value={planDailyEntryLimit} onChange={(event) => setPlanDailyEntryLimit(event.target.value)} /></label><label>Entradas por semana <small>3 significa até 3 acessos em cada semana do calendário. O limite máximo é 7; deixe vazio para não limitar.</small><input type="number" min={1} max={7} step={1} inputMode="numeric" value={planWeeklyVisitLimit} onChange={(event) => setPlanWeeklyVisitLimit(event.target.value)} placeholder="Sem limite" /></label><fieldset className="academy-hours-days access-policy-days"><legend>Dias fixos permitidos (opcional)</legend><div>{controlAccessWeekdays.map(([value, label]) => <button type="button" key={value} className={planAllowedWeekdays.includes(value) ? "active" : ""} aria-pressed={planAllowedWeekdays.includes(value)} onClick={() => setPlanAllowedWeekdays((current) => current.includes(value) ? current.filter((day) => day !== value) : [...current, value])}>{label}</button>)}</div><small>Sem dias marcados, o limite semanal vale em qualquer dia aberto.</small></fieldset><div className="form-actions"><button className="detail-save" type="submit" disabled={saving}>{saving ? "Salvando..." : editingPlanId ? "Salvar plano" : "Cadastrar plano"}</button>{editingPlanId && <button className="secondary-action" type="button" onClick={clearPlanForm}>Cancelar</button>}</div></form></article><article className="workspace-panel plan-form-panel"><header><div><span>NOVA COBRANÇA</span><h3>Gerar cobrança</h3></div></header><form className="student-detail-form" onSubmit={createCharge}><label>Tipo<select value={chargeType} onChange={(event) => setChargeType(event.target.value as ChargeType)}><option value="monthly">Mensalidade</option><option value="registration">Taxa de inscrição</option><option value="service">Serviço avulso</option></select></label><label>Aluno<select value={studentId} onChange={(event) => setStudentId(event.target.value)} required><option value="">Selecione um aluno</option>{sortByName(students.filter((student) => student.active)).map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}</select></label>{chargeType === "monthly" ? <label>Plano<select value={planId} onChange={(event) => setPlanId(event.target.value)} required><option value="">Selecione um plano</option>{sortByName(plans.filter((plan) => plan.active)).map((plan) => <option key={plan.id} value={plan.id}>{plan.name} · R$ {plan.price.toFixed(2).replace(".", ",")}{(plan.registrationFee ?? 0) > 0 ? ` · inscrição única R$ ${plan.registrationFee!.toFixed(2).replace(".", ",")}` : ""}</option>)}</select></label> : <><label>Descrição<input value={chargeDescription} onChange={(event) => setChargeDescription(capitalizeName(event.target.value))} placeholder={chargeType === "registration" ? "Taxa de inscrição" : "Ex.: Avaliação física"} /></label><label>Valor<input value={chargeAmount} onChange={(event) => setChargeAmount(maskCurrency(event.target.value))} inputMode="decimal" placeholder="R$ 0,00" required /></label></>}<label>Vencimento<input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} required /></label><button className="detail-save" type="submit" disabled={saving || students.length === 0 || (chargeType === "monthly" && plans.length === 0)}>{saving ? "Gerando..." : "Gerar cobrança"}</button></form></article></div>
      </section>
      <section className="workspace-panel plans-list-panel billing-plans-panel"><header><div><span>PLANOS CADASTRADOS</span><h3>{visiblePlans.length} de {plans.length} planos</h3></div></header><div className="finance-account-filters"><input type="search" aria-label="Buscar planos" placeholder="Nome, periodicidade ou valor" value={planSearch} onChange={(event) => setPlanSearch(event.target.value)} /><select aria-label="Filtrar situação dos planos" value={planStatus} onChange={(event) => setPlanStatus(event.target.value)}><option>Todos</option><option>Ativos</option><option>Inativos</option></select></div><div className="plans-list">{visiblePlans.length === 0 ? <div className="directory-empty"><WalletCards /><p>Nenhum plano cadastrado ainda.</p></div> : visiblePlans.map((plan) => { const interval = plan.interval ?? "Mensal"; return <div className="plan-row" key={plan.id}><div><strong>{plan.name}</strong><small>{interval} · {plan.active ? "Disponível" : "Desativado"} · {plan.weeklyVisitLimit == null ? "Entradas ilimitadas/dia" : `Até ${plan.dailyEntryLimit ?? 1} entrada${(plan.dailyEntryLimit ?? 1) === 1 ? "" : "s"}/dia`} · {plan.weeklyVisitLimit ? "Até " + plan.weeklyVisitLimit + " entradas/semana" : "Sem limite semanal"}{plan.allowedWeekdays?.length ? ` · ${plan.allowedWeekdays.length} dia(s) fixo(s)` : ""}{(plan.registrationFee ?? 0) > 0 ? ` · Inscrição única ${moneyLabel(plan.registrationFee ?? 0)}` : " · Sem taxa de inscrição"}</small></div><b>{moneyLabel(plan.price)} / {interval.toLowerCase()}</b><div className="row-actions"><button type="button" className="plan-edit" onClick={() => editPlan(plan)}>Editar</button><button type="button" className={plan.active ? "plan-disable" : "plan-enable"} onClick={() => void toggleBillingPlan(plan)}>{plan.active ? "Desativar" : "Ativar"}</button></div></div>; })}</div></section>
      <section className="workspace-panel charges-panel">
        <header>
          <div><span>ACOMPANHAMENTO</span><h3>{activeCharges.length} {activeCharges.length === 1 ? "lançamento" : "lançamentos"}</h3></div>
          <div className="charge-filters" role="tablist" aria-label="Filtrar lançamentos">
            {([["all", "Todas"], ["dueSoon", "Próximas"], ["overdue", "Vencidas"], ["paid", "Pagas"], ["voided", "Excluídos"]] as const).map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={filter === value} className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>{label}</button>)}
          </div>
        </header>
        <div className="workspace-search"><Search /><input type="search" aria-label="Buscar cobranças" placeholder="Aluno, plano, vencimento ou valor" value={chargeSearch} onChange={(event) => setChargeSearch(event.target.value)} /></div>
        <label className="list-order">Ordenar por<select value={chargeOrder} onChange={(event) => setChargeOrder(event.target.value as EntryOrder)}><option value="name">Nome do aluno (A–Z)</option><option value="due">Vencimento</option><option value="status">Situação</option></select></label>
        <div className="charges-list">{visibleCharges.length === 0 ? <div className="directory-empty"><WalletCards /><p>{charges.length === 0 ? "Nenhum lançamento gerado ainda." : "Nenhum lançamento neste filtro."}</p></div> : visibleCharges.map((charge) => <div className={`charge-row ${charge.voidedAt ? "charge-row-voided" : ""}`} key={charge.id}>
          <div className="charge-main"><strong>{charge.studentName}</strong><small>{charge.planName} · Vencimento {formatDate(charge.dueDate)}{charge.status === "paid" ? ` · ${chargePaymentLabel(charge)}` : ""}</small></div>
          <b>R$ {charge.amount.toFixed(2).replace(".", ",")}</b>
          <span className={`charge-status ${charge.voidedAt ? "voided" : charge.viewStatus}`}>{charge.voidedAt ? "Excluído" : chargeStatusLabel(charge.viewStatus)}</span>
          <div className="charge-row-actions">
            {charge.voidedAt ? <button type="button" className="charge-action" disabled={changingChargeId === charge.id} onClick={() => void changeChargeVisibility(charge)}>Restaurar</button> : <>
              <button type="button" className={charge.status === "paid" ? "charge-action" : "charge-action charge-action-receive"} onClick={() => charge.status === "paid" ? void toggleCharge(charge) : openPayment(charge)} aria-label={charge.status === "paid" ? `Desfazer baixa de ${charge.studentName}` : `Receber ${charge.studentName}`}>{charge.status === "paid" ? "Desfazer baixa" : "Receber"}</button>
              <button type="button" className="charge-action charge-action-delete" disabled={changingChargeId === charge.id} onClick={() => void changeChargeVisibility(charge)} aria-label={`Excluir lançamento de ${charge.studentName}`}>Excluir</button>
            </>}
          </div>
        </div>)}</div>
      </section>
      {paymentCharge && <div className="permissions-backdrop" role="dialog" aria-modal="true" aria-labelledby="payment-title"><section className="payment-modal"><header><div><span>BAIXA MANUAL</span><h2 id="payment-title">{splitMode ? "Parcelar cobrança" : "Registrar pagamento"}</h2><p>{paymentCharge.studentName} · saldo {money(paymentCharge.amount)}{paymentCharge.receivedAmount ? ` · já recebido ${money(paymentCharge.receivedAmount)}` : ""}</p></div><button aria-label="Fechar registro de pagamento" onClick={() => setPaymentCharge(null)}><X /></button></header>
        <div className="payment-mode-switch" role="tablist" aria-label="Tipo de baixa"><button type="button" role="tab" aria-selected={!splitMode} className={!splitMode ? "active" : ""} onClick={() => setSplitMode(false)}>Receber</button><button type="button" role="tab" aria-selected={splitMode} className={splitMode ? "active" : ""} onClick={() => setSplitMode(true)}>Parcelar</button></div>
        {!splitMode ? <>
          <label className="payment-amount">Valor recebido<input inputMode="numeric" value={paymentAmount} onChange={(event) => setPaymentAmount(maskCurrency(event.target.value))} /><small>{parseCurrency(paymentAmount) > 0 && parseCurrency(paymentAmount) < paymentCharge.amount ? `Fica em aberto ${money(Math.round((paymentCharge.amount - parseCurrency(paymentAmount)) * 100) / 100)}. Dá para receber o resto em outra forma depois.` : "Valor menor que o saldo registra pagamento parcial."}</small></label>
          <div className="payment-method-grid">{([['pix', 'Pix'], ['cartao_credito', 'Cartão de crédito'], ['cartao_debito', 'Cartão de débito'], ['dinheiro', 'Dinheiro'], ['transferencia', 'Transferência'], ['boleto', 'Boleto']] as const).map(([value, label]) => <button key={value} className={paymentMethod === value ? "active" : ""} onClick={() => setPaymentMethod(value)}>{label}</button>)}</div>
          <div className="payment-modal-actions"><button className="modal-secondary" onClick={() => setPaymentCharge(null)}>Cancelar</button><button className="detail-save" onClick={confirmPayment} disabled={savingPayment}>{savingPayment ? "Salvando..." : "Confirmar pagamento"}</button></div>
        </> : <>
          <label className="payment-amount">Quantidade de parcelas<select value={splitParts.length} onChange={(event) => changeSplitCount(Number(event.target.value))}>{Array.from({ length: 11 }, (_, index) => index + 2).map((count) => <option key={count} value={count}>{count}x</option>)}</select></label>
          <ol className="split-parts">{splitParts.map((part, index) => <li key={index}><span>{index === 0 ? "1ª (entrada)" : `${index + 1}ª`}</span><input aria-label={`Valor da parcela ${index + 1}`} inputMode="numeric" value={part.amount} onChange={(event) => setSplitParts(splitParts.map((item, itemIndex) => itemIndex === index ? { ...item, amount: maskCurrency(event.target.value) } : item))} /><input aria-label={`Vencimento da parcela ${index + 1}`} type="date" value={part.dueDate} onChange={(event) => setSplitParts(splitParts.map((item, itemIndex) => itemIndex === index ? { ...item, dueDate: event.target.value } : item))} /></li>)}</ol>
          {(() => { const sum = Math.round(splitParts.reduce((total, part) => total + parseCurrency(part.amount), 0) * 100) / 100; const diff = Math.round((paymentCharge.amount - sum) * 100) / 100; return <p className={diff === 0 ? "split-sum ok" : "split-sum"}>Soma {money(sum)}{diff === 0 ? " · confere com o saldo" : diff > 0 ? ` · faltam ${money(diff)}` : ` · passou ${money(-diff)}`}</p>; })()}
          <div className="payment-modal-actions"><button className="modal-secondary" onClick={() => setPaymentCharge(null)}>Cancelar</button><button className="detail-save" onClick={confirmSplit} disabled={savingPayment}>{savingPayment ? "Salvando..." : "Confirmar parcelas"}</button></div>
        </>}
      </section></div>}
    </div>
  );
}

function ControlAccessPolicySettings({ onFeedback }: { onFeedback: (message: string) => void }) {
  const access = useAccess();
  const [plans, setPlans] = useState<AcademyPlan[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [dailyLimit, setDailyLimit] = useState("1");
  const [weeklyLimit, setWeeklyLimit] = useState("");
  const [allowedWeekdays, setAllowedWeekdays] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!db) {
      setPlans(readLocalCollection<AcademyPlan>(access.academyId, "plans"));
      return;
    }
    return onSnapshot(collection(db, "academies", access.academyId, "plans"), (snapshot) => {
      setPlans(snapshot.docs.map((item) => {
        const data = item.data() as { name?: string; price?: number; interval?: string; active?: boolean; registrationFee?: number; weeklyVisitLimit?: number | null; dailyEntryLimit?: number | null; allowedWeekdays?: unknown };
        return { id: item.id, name: data.name ?? "Plano sem nome", price: Number(data.price ?? 0), interval: data.interval ?? "Mensal", registrationFee: Number(data.registrationFee ?? 0), weeklyVisitLimit: Number.isInteger(data.weeklyVisitLimit) ? data.weeklyVisitLimit : null, dailyEntryLimit: Number.isInteger(data.dailyEntryLimit) ? data.dailyEntryLimit : 1, allowedWeekdays: Array.isArray(data.allowedWeekdays) ? data.allowedWeekdays.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6) : [], active: data.active !== false };
      }));
    }, () => onFeedback("Não foi possível carregar as regras de acesso dos planos."));
  }, [access.academyId, onFeedback]);

  const selectedPlan = plans.find((plan) => plan.id === selectedId) ?? null;
  // Só recarrega o formulário ao trocar de plano: a lista chega de novo a cada
  // mudança no banco e não pode apagar o que a gestão está digitando.
  const planRulesHydratedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedPlan) { planRulesHydratedIdRef.current = null; return; }
    if (planRulesHydratedIdRef.current === selectedPlan.id) return;
    planRulesHydratedIdRef.current = selectedPlan.id;
    setDailyLimit(String(selectedPlan.dailyEntryLimit ?? 1));
    setWeeklyLimit(selectedPlan.weeklyVisitLimit == null ? "" : String(selectedPlan.weeklyVisitLimit));
    setAllowedWeekdays(selectedPlan.allowedWeekdays ?? []);
  }, [selectedPlan]);

  async function savePolicy() {
    if (!selectedPlan) { onFeedback("Selecione um plano para configurar o acesso."); return; }
    const daily = Number(dailyLimit);
    const weekly = weeklyLimit.trim() ? Number(weeklyLimit) : null;
    if (!Number.isInteger(daily) || daily < 1 || daily > 10) { onFeedback("O limite diário deve ser um número inteiro entre 1 e 10."); return; }
    if (weekly !== null && (!Number.isInteger(weekly) || weekly < 1 || weekly > 7)) { onFeedback("O limite semanal deve ser um número inteiro entre 1 e 7."); return; }
    setSaving(true);
    const values = { dailyEntryLimit: daily, weeklyVisitLimit: weekly, allowedWeekdays: [...allowedWeekdays].sort((a, b) => a - b) };
    try {
      if (!db) {
        const nextPlans = plans.map((plan) => plan.id === selectedPlan.id ? { ...plan, ...values } : plan);
        setPlans(nextPlans); writeLocalCollection(access.academyId, "plans", nextPlans);
      } else {
        if (!functions) throw new Error("Serviço seguro indisponível.");
        const result = await httpsCallable<Record<string, unknown>, { ok: boolean; updatedStudents: number; updatedPending: number; updatedInvitations: number }>(functions, "updateControlIdPlanPolicy")({ academyId: access.academyId, planId: selectedPlan.id, ...values });
        const updated = result.data.updatedStudents + result.data.updatedPending + result.data.updatedInvitations;
        onFeedback(`Regra salva e aplicada a ${updated} cadastro(s) do plano.`);
        return;
      }
      onFeedback("Regra de entrada do plano atualizada.");
    } catch { onFeedback("Não foi possível salvar a regra de acesso."); }
    finally { setSaving(false); }
  }

  return <section className="workspace-panel access-policy-panel"><header><div><span>CONTROLE DE ACESSO</span><h3>Regras da catraca por plano</h3><p>A decisão é feita no Orquestra Fit; a catraca apenas executa a liberação.</p></div></header><div className="access-policy-form"><label>Plano<select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}><option value="">Selecione um plano</option>{sortByName(plans.filter((plan) => plan.active)).map((plan) => <option key={plan.id} value={plan.id}>{plan.name} · {plan.price.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</option>)}</select></label><label>Entradas por dia<small>Planos sem limite semanal têm entradas ilimitadas no mesmo dia.</small><input type="number" min={1} max={10} value={dailyLimit} onChange={(event) => setDailyLimit(event.target.value)} /></label><label>Entradas por semana<small>Preencha 3 para permitir três dias por semana e uma entrada por dia. Deixe vazio para não limitar.</small><input type="number" min={1} max={7} value={weeklyLimit} onChange={(event) => setWeeklyLimit(event.target.value)} placeholder="Sem limite" /></label></div><fieldset className="academy-hours-days access-policy-days"><legend>Dias permitidos para entrada</legend><div>{controlAccessWeekdays.map(([value, label]) => <button type="button" key={value} className={allowedWeekdays.includes(value) ? "active" : ""} aria-pressed={allowedWeekdays.includes(value)} onClick={() => setAllowedWeekdays((current) => current.includes(value) ? current.filter((day) => day !== value) : [...current, value])}>{label}</button>)}</div><small>Nenhum dia marcado = qualquer dia em que a academia esteja aberta.</small></fieldset><button type="button" className="detail-save" onClick={() => void savePolicy()} disabled={saving || !selectedPlan}>{saving ? "Salvando..." : "Salvar regra de acesso"}</button></section>;
}

function PlansModule({ onFeedback }: { onFeedback: (message: string) => void }) {
  const access = useAccess();
  const [plans, setPlans] = useState<AcademyPlan[]>([]);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [interval, setInterval] = useState("Mensal");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!db) {
      setPlans(readLocalCollection<AcademyPlan>(access.academyId, "plans"));
      return;
    }
    return onSnapshot(collection(db, "academies", access.academyId, "plans"), (snapshot) => {
      setPlans(snapshot.docs.map((plan) => {
        const data = plan.data() as { name?: string; price?: number; interval?: string; active?: boolean };
        return { id: plan.id, name: data.name ?? "Plano sem nome", price: Number(data.price ?? 0), interval: data.interval ?? "Mensal", active: data.active !== false };
      }));
    }, (error) => console.error("Não foi possível carregar os planos.", error));
  }, [access.academyId]);

  async function createPlan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !price) { onFeedback("Informe o nome e o valor do plano."); return; }
    if (!db) {
      const nextPlan: AcademyPlan = { id: `local-plan-${Date.now()}`, name: capitalizeName(name.trim()), price: parseCurrency(price), interval, active: true };
      const nextPlans = [...plans, nextPlan];
      setPlans(nextPlans);
      writeLocalCollection(access.academyId, "plans", nextPlans);
      setName(""); setPrice(""); setInterval("Mensal");
      onFeedback("Plano criado no modo local.");
      return;
    }
    setSaving(true);
    try {
      await addDoc(collection(db, "academies", access.academyId, "plans"), {
        name: name.trim(),
        price: parseCurrency(price),
        interval,
        active: true,
        createdBy: access.userId,
        createdAt: serverTimestamp(),
      });
      setName("");
      setPrice("");
      setInterval("Mensal");
      onFeedback("Plano criado com sucesso.");
    } catch {
      onFeedback("Não foi possível criar o plano.");
    } finally {
      setSaving(false);
    }
  }

  async function togglePlan(plan: AcademyPlan) {
    if (!db) {
      const nextPlans = plans.map((item) => item.id === plan.id ? { ...item, active: !item.active } : item);
      setPlans(nextPlans);
      writeLocalCollection(access.academyId, "plans", nextPlans);
      onFeedback(plan.active ? "Plano desativado no modo local." : "Plano reativado no modo local.");
      return;
    }
    try {
      await updateDoc(doc(db, "academies", access.academyId, "plans", plan.id), { active: !plan.active });
      onFeedback(plan.active ? "Plano desativado." : "Plano reativado.");
    } catch {
      onFeedback("Não foi possível alterar o plano.");
    }
  }

  return (
    <div className="workspace-content module-view">
      <section className="workspace-intro"><div><span>RECEITA · GESTÃO</span><h2>Planos e mensalidades</h2><p>Cadastre os planos que serão usados nas mensalidades dos alunos.</p></div></section>
      <section className="plans-layout">
        <article className="workspace-panel plan-form-panel"><header><div><span>NOVO PLANO</span><h3>Criar plano</h3></div></header><form className="student-detail-form" onSubmit={createPlan}><label>Nome do plano<input value={name} onChange={(event) => setName(capitalizeName(event.target.value))} placeholder="Ex.: Plano mensal" required /></label><label>Valor mensal<input value={price} onChange={(event) => setPrice(maskCurrency(event.target.value))} inputMode="decimal" placeholder="R$ 0,00" required /></label><label>Periodicidade<select value={interval} onChange={(event) => setInterval(event.target.value)}><option>Mensal</option><option>Trimestral</option><option>Semestral</option><option>Anual</option></select></label><button className="detail-save" type="submit" disabled={saving}>{saving ? "Salvando..." : "Criar plano"}</button></form></article>
        <article className="workspace-panel plans-list-panel"><header><div><span>PLANOS CADASTRADOS</span><h3>{plans.length} {plans.length === 1 ? "plano" : "planos"}</h3></div></header><div className="plans-list">{plans.length === 0 ? <div className="directory-empty"><WalletCards /><p>Nenhum plano cadastrado ainda.</p></div> : sortByName(plans).map((plan) => <div className="plan-row" key={plan.id}><div><strong>{plan.name}</strong><small>{plan.interval} · {plan.active ? "Disponível" : "Desativado"}</small></div><b>R$ {plan.price.toFixed(2).replace(".", ",")}</b><button className={plan.active ? "plan-disable" : "plan-enable"} onClick={() => togglePlan(plan)}>{plan.active ? "Desativar" : "Ativar"}</button></div>)}</div></article>
      </section>
      <div className="module-empty plans-next-step"><WalletCards /><h3>Mensalidades</h3><p>Depois dos planos, vamos gerar cobranças, vencimentos e status de pagamento por aluno.</p></div>
    </div>
  );
}

function TeachersModule({ onFeedback }: { onFeedback: (message: string) => void }) {
  const access = useAccess();
  const [teachers, setTeachers] = useState<RegisteredTeacher[]>([]);
  const [search, setSearch] = useState("");
  const [teacherStatus, setTeacherStatus] = useState("Todos");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editCpf, setEditCpf] = useState("");
  const [editBirthDate, setEditBirthDate] = useState("");
  const [editCref, setEditCref] = useState("");
  const [editSpecialty, setEditSpecialty] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!db) {
      setTeachers(readLocalCollection<RegisteredTeacher>(access.academyId, "teachers"));
      return;
    }
    return onSnapshot(collection(db, "academies", access.academyId, "teachers"), (snapshot) => {
      setTeachers(snapshot.docs.map((teacher) => {
        const data = teacher.data() as Omit<RegisteredTeacher, "id">;
        return { id: teacher.id, name: data.name ?? "Professor sem nome", email: data.email ?? null, phone: data.phone ?? null, cpf: data.cpf ?? null, birthDate: data.birthDate ?? null, cref: data.cref ?? null, specialty: data.specialty ?? null, controlIdUserId: typeof data.controlIdUserId === "number" ? data.controlIdUserId : null, controlIdSyncStatus: data.controlIdSyncStatus ?? null, active: data.active !== false };
      }));
    }, (error) => console.error("Não foi possível carregar os professores.", error));
  }, [access.academyId]);

  const filteredTeachers = sortByName(teachers.filter((teacher) => matchesSearch(search, teacher.name, teacher.email, teacher.phone, teacher.cpf, teacher.cref, teacher.specialty) && (teacherStatus === "Todos" || (teacherStatus === "Ativos" ? teacher.active !== false : teacher.active === false))));
  const selectedTeacher = teachers.find((teacher) => teacher.id === selectedId) ?? null;

  // Só recarrega o formulário ao trocar de professor (ver comentário nas regras de plano).
  const teacherHydratedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedTeacher) { teacherHydratedIdRef.current = null; return; }
    if (teacherHydratedIdRef.current === selectedTeacher.id) return;
    teacherHydratedIdRef.current = selectedTeacher.id;
    setEditName(selectedTeacher.name);
    setEditEmail(selectedTeacher.email ?? "");
    setEditPhone(selectedTeacher.phone ?? ""); setEditCpf(selectedTeacher.cpf ?? ""); setEditBirthDate(selectedTeacher.birthDate ?? ""); setEditCref(selectedTeacher.cref ?? ""); setEditSpecialty(selectedTeacher.specialty ?? "");
  }, [selectedTeacher]);

  async function saveTeacher(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTeacher || !editName.trim()) {
      onFeedback("Informe o nome completo do professor.");
      return;
    }
    if (!db) {
      const nextTeachers = teachers.map((teacher) => teacher.id === selectedTeacher.id ? { ...teacher, name: capitalizeName(editName.trim()), email: editEmail.trim() || null, phone: editPhone || null, cpf: editCpf || null, birthDate: editBirthDate || null, cref: editCref.trim() || null, specialty: capitalizeName(editSpecialty.trim()) || null } : teacher);
      setTeachers(nextTeachers);
      writeLocalCollection(access.academyId, "teachers", nextTeachers);
      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "teacher_updated", label: "Cadastro de professor atualizado", details: selectedTeacher.name });
      onFeedback("Dados do professor atualizados no modo local.");
      return;
    }
    setSaving(true);
    try {
      await updateDoc(doc(db, "academies", access.academyId, "teachers", selectedTeacher.id), { name: capitalizeName(editName.trim()), email: editEmail.trim() || null, phone: editPhone || null, cpf: editCpf || null, birthDate: editBirthDate || null, cref: editCref.trim() || null, specialty: capitalizeName(editSpecialty.trim()) || null });
      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "teacher_updated", label: "Cadastro de professor atualizado", details: selectedTeacher.name });
      onFeedback("Dados do professor atualizados.");
    } catch {
      onFeedback("Não foi possível atualizar este professor.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleTeacher() {
    if (!selectedTeacher) return;
    if (!db) {
      const nextTeachers = teachers.map((teacher) => teacher.id === selectedTeacher.id ? { ...teacher, active: selectedTeacher.active === false } : teacher);
      setTeachers(nextTeachers);
      writeLocalCollection(access.academyId, "teachers", nextTeachers);
      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "teacher_access_updated", label: selectedTeacher.active === false ? "Acesso do professor reativado" : "Acesso do professor suspenso", details: selectedTeacher.name });
      onFeedback(selectedTeacher.active === false ? "Acesso do professor ativado no modo local." : "Acesso do professor suspenso no modo local.");
      return;
    }
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "academies", access.academyId, "teachers", selectedTeacher.id), { active: selectedTeacher.active === false });
      batch.update(doc(db, "academies", access.academyId, "members", selectedTeacher.id), { active: selectedTeacher.active === false });
      await batch.commit();
      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "teacher_access_updated", label: selectedTeacher.active === false ? "Acesso do professor reativado" : "Acesso do professor suspenso", details: selectedTeacher.name });
      onFeedback(selectedTeacher.active === false ? "Acesso do professor ativado." : "Acesso do professor suspenso.");
    } catch {
      onFeedback("Não foi possível alterar o acesso do professor.");
    }
  }

  return (
    <div className="workspace-content module-view">
      <section className="workspace-intro"><div><span>EQUIPE · GESTÃO</span><h2>Professores</h2><p>Equipe vinculada, contatos e status de acesso.</p></div></section>
      <section className="directory-layout">
        <article className="workspace-panel directory-panel">
          <header><div><span>PROFESSORES CADASTRADOS</span><h3>{filteredTeachers.length} de {teachers.length} professores</h3></div></header>
          <div className="workspace-search"><Search /><input value={search} onChange={(event) => setSearch(event.target.value)} type="search" aria-label="Buscar por nome, login, CPF ou telefone" placeholder="Nome, e-mail, usuário, CPF ou telefone" /></div>
          <div className="finance-account-filters"><select aria-label="Filtrar situação dos professores" value={teacherStatus} onChange={(event) => setTeacherStatus(event.target.value)}><option>Todos</option><option>Ativos</option><option>Suspensos</option></select></div>
          <div className="directory-list">
            {filteredTeachers.length === 0 ? <div className="directory-empty"><UserRoundCheck /><p>{teachers.length === 0 ? "Nenhum professor cadastrado ainda." : "Nenhum professor encontrado."}</p>{teachers.length === 0 && <small className="directory-empty-hint">Os professores aparecem aqui depois de aceitarem o convite da academia.</small>}</div> : filteredTeachers.map((teacher) => (
              <button className={selectedId === teacher.id ? "directory-row selected" : "directory-row"} key={teacher.id} onClick={() => { setSelectedId(teacher.id); scrollToContent(".student-detail-panel"); }}>
                <i>{teacher.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</i><span><strong>{teacher.name}</strong><small>{teacher.email || "E-mail ainda não informado"}</small><small className="directory-controlid-status">Catraca: {controlIdTeacherStatus(teacher)}</small></span><em className={teacher.active === false ? "inactive" : ""}>{teacher.active === false ? "Suspenso" : "Ativo"}</em><ChevronRight />
              </button>
            ))}
          </div>
        </article>
        <aside className="workspace-panel student-detail-panel">
          {selectedTeacher ? <>
            <header><div><span>PERFIL DO PROFESSOR</span><h3>{selectedTeacher.name}</h3><p className="student-profile-subtitle">{selectedTeacher.specialty || "Especialidade não informada"}</p></div><span className={selectedTeacher.active === false ? "detail-status inactive" : "detail-status"}>{selectedTeacher.active === false ? "Suspenso" : "Ativo"}</span></header>
            <form className="student-detail-form" onSubmit={saveTeacher}>
              <label>Nome completo<input value={editName} onChange={(event) => setEditName(capitalizeName(event.target.value))} required /></label>
              <label>E-mail de acesso<input type="email" value={editEmail} onChange={(event) => setEditEmail(event.target.value)} /></label>
              <label>Telefone<input value={editPhone} onChange={(event) => setEditPhone(maskPhone(event.target.value))} inputMode="tel" placeholder="(00) 00000-0000" /></label>
              <label>CPF<input value={editCpf} onChange={(event) => setEditCpf(maskCpf(event.target.value))} inputMode="numeric" placeholder="000.000.000-00" /></label>
              <label>Data de nascimento<input type="date" value={editBirthDate} onChange={(event) => setEditBirthDate(event.target.value)} max={todayIso()} /></label>
              <label>CREF<input value={editCref} onChange={(event) => setEditCref(event.target.value.toUpperCase())} placeholder="Ex.: 012345-G/SP" /></label>
              <label>Especialidade<input value={editSpecialty} onChange={(event) => setEditSpecialty(capitalizeName(event.target.value))} placeholder="Ex.: Musculação e treinamento funcional" /></label>
              <button className="detail-save" type="submit" disabled={saving}>{saving ? "Salvando..." : "Salvar alterações"}</button>
            </form>
            <button className="detail-toggle" onClick={toggleTeacher}>{selectedTeacher.active === false ? "Reativar acesso" : "Suspender acesso"}</button>
          </> : <div className="directory-empty detail-empty"><UserRoundCheck /><h3>Selecione um professor</h3><p>Escolha um cadastro para visualizar e editar os dados.</p></div>}
        </aside>
      </section>
    </div>
  );
}

function StudentMessagesPanel({ messages, body, sending, onBodyChange, onSend }: { messages: InternalMessage[]; body: string; sending: boolean; onBodyChange: (value: string) => void; onSend: () => void }) {
  return <section className="student-profile-messages"><div className="student-profile-message-heading"><span><MessageCircle /> MENSAGEM INTERNA</span><small>{messages.length} enviada(s)</small></div>{messages.length > 0 && <div className="student-message-history">{messages.slice(0, 2).map((message) => <div key={message.id}><strong>{message.senderName}</strong><p>{message.body}</p></div>)}</div>}<div className="student-message-compose"><textarea value={body} onChange={(event) => onBodyChange(event.target.value)} placeholder="Escreva uma orientação ou lembrete para o aluno..." /><button type="button" onClick={onSend} disabled={sending || !body.trim()}>{sending ? "Enviando..." : "Enviar mensagem"}</button></div></section>;
}

function StudentWhatsAppPanel({ student, onFeedback }: { student: RegisteredStudent; onFeedback: (message: string) => void }) {
  const access = useAccess();
  const [template, setTemplate] = useState<"payment" | "birthday" | "news" | "custom">("payment");
  const [customMessage, setCustomMessage] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const messages = {
    payment: `Olá ${student.name.split(" ")[0]}. Este é um lembrete da sua mensalidade na academia. Se precisar de ajuda, fale conosco por aqui.`,
    birthday: `Olá ${student.name.split(" ")[0]}! A equipe da academia deseja um feliz aniversário, com muita saúde e evolução.`,
    news: `Olá ${student.name.split(" ")[0]}! Temos uma novidade da academia para você. Acesse o aplicativo para conferir.`,
    custom: customMessage.trim(),
  };
  const message = messages[template];
  const directHref = whatsappMessageHref(student.phone, message);

  async function scheduleMessage() {
    if (access.role !== "admin") { onFeedback("Somente a gestão pode programar mensagens."); return; }
    if (!student.phone || !message || !scheduledAt) { onFeedback("Informe uma mensagem, telefone e data para programar."); return; }
    const record = { studentId: student.id, studentName: student.name, phone: student.phone, body: message, scheduledAt, status: "pending", createdBy: access.userId, createdAt: new Date().toISOString() };
    try {
      if (!db) {
        const current = readLocalCollection<typeof record & { id: string }>(access.academyId, "scheduledMessages");
        writeLocalCollection(access.academyId, "scheduledMessages", [{ id: `local-scheduled-${Date.now()}`, ...record }, ...current]);
      } else {
        await addDoc(collection(db, "academies", access.academyId, "scheduledMessages"), { ...record, createdAt: serverTimestamp() });
      }
      setScheduledAt("");
      onFeedback("Mensagem programada. O envio automático depende da conexão oficial do WhatsApp Business; enquanto isso, o botão abre a conversa pronta.");
    } catch { onFeedback("Não foi possível programar a mensagem."); }
  }

  return <section className="student-whatsapp-panel"><header><div><span>WHATSAPP DO ALUNO</span><h3>Contato e lembretes</h3><p>Abra uma conversa pronta ou programe um aviso para este cadastro.</p></div><MessageCircle /></header>{directHref ? <a className="student-whatsapp-open" href={directHref} target="_blank" rel="noreferrer"><MessageCircle size={16} /> Abrir WhatsApp com mensagem pronta</a> : <p className="student-profile-empty">Cadastre um telefone com WhatsApp para habilitar o contato direto.</p>}<div className="student-whatsapp-schedule"><label>Modelo<select value={template} onChange={(event) => setTemplate(event.target.value as typeof template)}><option value="payment">Lembrete de pagamento</option><option value="birthday">Aniversário</option><option value="news">Novidade da academia</option><option value="custom">Mensagem personalizada</option></select></label>{template === "custom" && <label>Mensagem<textarea value={customMessage} onChange={(event) => setCustomMessage(event.target.value)} maxLength={600} placeholder="Escreva a mensagem que será enviada." /></label>}<label>Programar para (opcional)<input type="datetime-local" value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} /></label><button type="button" className="detail-secondary" onClick={() => void scheduleMessage()} disabled={access.role !== "admin" || !scheduledAt || !message}>Programar lembrete</button></div><small className="student-whatsapp-note">O envio automático usa a API oficial do WhatsApp Business quando as credenciais da academia estiverem configuradas.</small></section>;
}

const emptyAnamnesis: Omit<AnamnesisRecord, "id" | "studentId" | "studentName" | "updatedAt" | "updatedBy"> = {
  goal: "",
  healthConditions: "",
  medications: "",
  injuries: "",
  surgeries: "",
  medicalClearance: "Não informado",
  emergencyName: "",
  emergencyPhone: "",
  consent: false,
};

function StudentAnamnesisPanel({ student, onFeedback }: { student: RegisteredStudent; onFeedback: (message: string) => void }) {
  const access = useAccess();
  const [form, setForm] = useState(emptyAnamnesis);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    setLoaded(false);
    if (!db) {
      const current = readLocalCollection<AnamnesisRecord>(access.academyId, "anamneses").find((item) => item.studentId === student.id);
      setForm(current ? { ...emptyAnamnesis, ...current } : emptyAnamnesis);
      setLoaded(true);
      return;
    }
    return onSnapshot(doc(db, "academies", access.academyId, "anamneses", student.id), (snapshot) => {
      const data = snapshot.exists() ? snapshot.data() as Partial<AnamnesisRecord> : null;
      setForm(data ? { ...emptyAnamnesis, ...data } : emptyAnamnesis);
      setLoaded(true);
    }, () => setLoaded(true));
  }, [access.academyId, student.id]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form.consent) {
      onFeedback("Registre o consentimento do aluno antes de salvar a anamnese.");
      return;
    }
    setSaving(true);
    const record = { ...form, id: student.id, studentId: student.id, studentName: student.name, updatedBy: access.userId };
    try {
      if (!db) {
        const current = readLocalCollection<AnamnesisRecord>(access.academyId, "anamneses").filter((item) => item.studentId !== student.id);
        writeLocalCollection(access.academyId, "anamneses", [{ ...record, updatedAt: new Date().toISOString() }, ...current]);
      } else {
        await setDoc(doc(db, "academies", access.academyId, "anamneses", student.id), { ...record, updatedAt: serverTimestamp() }, { merge: true });
      }
      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "student_anamnesis_updated", label: "Ficha de anamnese atualizada", details: student.name });
      onFeedback("Ficha de anamnese salva com segurança.");
    } catch {
      onFeedback("Não foi possível salvar a ficha de anamnese.");
    } finally {
      setSaving(false);
    }
  }

  function update<K extends keyof typeof emptyAnamnesis>(key: K, value: (typeof emptyAnamnesis)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  return <details className="student-anamnesis-panel"><summary><span><small>SAÚDE E SEGURANÇA</small><strong>Ficha de anamnese</strong><em>{loaded && form.consent ? "Preenchida" : "Pendente"}</em></span><ChevronDown /></summary><form className="student-anamnesis-form" onSubmit={save}><p>Registre somente informações necessárias para orientar o treino. O acesso fica restrito à equipe autorizada da academia.</p><label>Objetivo principal<select value={form.goal} onChange={(event) => update("goal", event.target.value)}><option value="">Selecione</option><option>Saúde e qualidade de vida</option><option>Emagrecimento</option><option>Hipertrofia</option><option>Força e performance</option><option>Reabilitação orientada</option><option>Outro</option></select></label><label>Condições de saúde<textarea value={form.healthConditions} onChange={(event) => update("healthConditions", event.target.value)} placeholder="Ex.: hipertensão, diabetes, asma…" /></label><label>Medicamentos e alergias<textarea value={form.medications} onChange={(event) => update("medications", event.target.value)} placeholder="Informe somente o que impacta o treino." /></label><label>Lesões, dores ou limitações atuais<textarea value={form.injuries} onChange={(event) => update("injuries", event.target.value)} placeholder="Região, intensidade e movimentos que devem ser evitados." /></label><label>Cirurgias ou restrições médicas<textarea value={form.surgeries} onChange={(event) => update("surgeries", event.target.value)} /></label><label>Liberação para treinar<select value={form.medicalClearance} onChange={(event) => update("medicalClearance", event.target.value)}><option>Não informado</option><option>Sim</option><option>Não</option><option>Com restrições</option></select></label><div className="student-anamnesis-emergency"><label>Contato de emergência<input value={form.emergencyName} onChange={(event) => update("emergencyName", event.target.value)} placeholder="Nome completo" /></label><label>Telefone<input value={form.emergencyPhone} onChange={(event) => update("emergencyPhone", maskPhone(event.target.value))} inputMode="tel" placeholder="(00) 00000-0000" /></label></div><label className="student-anamnesis-consent"><input type="checkbox" checked={form.consent} onChange={(event) => update("consent", event.target.checked)} /><span>Aluno autorizou o registro dessas informações para acompanhamento do treino.</span></label><button className="detail-save" type="submit" disabled={saving || !loaded}>{saving ? "Salvando..." : "Salvar anamnese"}</button></form></details>;
}

function StudentWorkoutFeedbackPanel({ feedbacks }: { feedbacks: WorkoutFeedbackRecord[] }) {
  return <section className="student-feedback-history"><header><div><span>RETORNO DO ALUNO</span><h3>Como foram os treinos</h3></div><strong>{feedbacks.length} {feedbacks.length === 1 ? "avaliação" : "avaliações"}</strong></header>{feedbacks.length === 0 ? <p className="student-profile-empty">O aluno ainda não avaliou um treino concluído.</p> : <div>{feedbacks.slice(0, 4).map((item) => <article key={item.id}><div><strong>{displayWorkoutName(item.workoutName)}</strong>{item.comment && <p>{item.comment}</p>}</div><span aria-label={item.rating + " de 5 estrelas"}>{"★".repeat(item.rating)}{"☆".repeat(5 - item.rating)}</span><small>{formatNotificationDate(item.createdAt) || "Data não informada"}</small></article>)}</div>}</section>;
}

function StudentFrequency({ attendance, executions }: { attendance: AttendanceRecord[]; executions: WorkoutExecution[] }) {
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const visitDates = useMemo(() => new Set([
    ...attendance.filter((item) => item.source === "controlid" && item.status !== "absent").map((item) => item.date).filter(Boolean),
    ...executions.map((item) => dateKeyFromValue(item.completedAt)).filter((item): item is string => Boolean(item)),
  ]), [attendance, executions]);
  const absenceDates = useMemo(() => new Set(attendance.filter((item) => item.source === "controlid" && item.status === "absent" && !visitDates.has(item.date)).map((item) => item.date).filter(Boolean)), [attendance, visitDates]);
  const year = calendarMonth.getFullYear();
  const month = calendarMonth.getMonth();
  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((firstWeekday + daysInMonth) / 7) * 7 }, (_, index) => {
    const dayNumber = index - firstWeekday + 1;
    return dayNumber >= 1 && dayNumber <= daysInMonth ? new Date(year, month, dayNumber) : null;
  });
  const visitsThisMonth = [...visitDates].filter((date) => date.startsWith(`${year}-${String(month + 1).padStart(2, "0")}-`)).length;
  return <section className="student-frequency-panel">
    <header><div><span>FREQUÊNCIA</span><h3>Presença do aluno</h3><p>Conta a entrada confirmada pela catraca ou um treino concluído. A saída fica apenas no histórico.</p></div><strong>{visitDates.size} visitas</strong></header>
    <div className="student-frequency-toolbar"><button type="button" aria-label="Mês anterior" onClick={() => setCalendarMonth(new Date(year, month - 1, 1))}><ChevronLeft /></button><strong>{new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(calendarMonth)}</strong><button type="button" aria-label="Próximo mês" onClick={() => setCalendarMonth(new Date(year, month + 1, 1))}><ChevronRight /></button><span>{visitsThisMonth} no mês</span></div>
    <div className="student-frequency-weekdays" aria-hidden="true">{["SEG", "TER", "QUA", "QUI", "SEX", "SÁB", "DOM"].map((day) => <span key={day}>{day}</span>)}</div>
    <div className="student-frequency-grid">{cells.map((day, index) => {
      if (!day) return <i className="student-frequency-empty" key={`empty-${index}`} aria-hidden="true" />;
      const key = localDateKey(day);
      const visited = visitDates.has(key);
      const absent = absenceDates.has(key);
      const today = key === todayIso();
      return <span className={`${visited ? "visited " : ""}${absent ? "absent " : ""}${today ? "today" : ""}`} key={key} title={visited ? "Visita registrada" : absent ? "Falta registrada" : "Sem registro"}><b>{day.getDate()}</b>{(visited || absent) && <i />}</span>;
    })}</div>
    <div className="student-frequency-legend"><span><i className="is-visited" /> Presença confirmada</span><span><i className="is-absent" /> Falta calculada</span><span><i className="is-empty" /> Sem registro</span></div>
  </section>;
}

function StudentRankReviewPanel({ student, workouts, executions, canPromote, saving, onPromote }: { student: RegisteredStudent; workouts: WorkoutRecord[]; executions: WorkoutExecution[]; canPromote: boolean; saving: boolean; onPromote: () => void }) {
  const currentRank = normalizeStudentRank(student.approvedRank);
  const rankIndex = studentRankOrder.indexOf(currentRank);
  const nextRank = studentRankOrder[rankIndex + 1];
  const program = studentRankProgram[currentRank];
  const currentWorkouts = workouts.filter((workout) => (workout.level ?? "Fundação") === program);
  const progress = workouts.map((workout) => ({
    workout,
    isCurrentProgram: (workout.level ?? "Fundação") === program,
    count: completedSessionsForWorkout(executions, workout),
    history: executions.filter((execution) => execution.workoutId === workout.id).slice(0, 3),
  }));
  const currentProgramProgress = progress.filter((item) => item.isCurrentProgram);
  return <details className={`student-rank-review level-${machineCode(program)}`}>
    <summary><span><small>RANK E EVOLUÇÃO</small><strong>{currentRank} · Programa {program}</strong></span><span className="rank-review-summary-meta">{nextRank ? `Próximo: ${nextRank}` : "Nível máximo"}<ChevronDown size={16} /></span></summary>
    <div className="student-rank-review-content">
      <div className="rank-review-intro"><div><strong>Análise do professor</strong><p>Três conclusões completas por ficha são uma referência para criar confiança. Não são obrigatórias; a promoção depende da sua avaliação do histórico e da execução.</p></div><span>{currentProgramProgress.length ? `Programa atual: ${currentProgramProgress.filter((item) => item.count >= 3).length}/${currentProgramProgress.length} fichas com 3+ conclusões` : "Sem fichas no programa atual"}</span></div>
      {progress.length ? <div className="rank-review-workouts">{progress.map(({ workout, isCurrentProgram, count, history }) => <article key={workout.id}>
        <header><span><strong>{displayWorkoutName(workout.name)}</strong><small>{workout.level ?? "Fundação"}{isCurrentProgram ? " · rank atual" : " · histórico"} · {workout.exerciseDetails?.length ?? workout.exerciseIds.length} exercícios · versão atual {workout.exerciseRevision ?? 1}</small></span><b>{count} <small>conclusões da versão atual</small></b></header>
        {isCurrentProgram && <div className="rank-review-reference"><span>Referência: 3 conclusões completas</span><i><b style={{ width: `${Math.min(100, count / 3 * 100)}%` }} /></i></div>}
        {history.length ? <div className="rank-review-history">{history.map((execution) => {
          const groups = execution.sets.reduce<Array<{ name: string; sets: WorkoutExecution["sets"] }>>((all, set) => {
            const group = all.find((item) => item.name === set.exerciseName);
            if (group) group.sets.push(set); else all.push({ name: set.exerciseName, sets: [set] });
            return all;
          }, []);
          const completed = Number(execution.completedSets ?? 0);
          const total = Number(execution.totalSets ?? 0);
          const isComplete = total > 0 && completed >= total;
          const isCurrentRevision = (execution.workoutRevision ?? 1) === (workout.exerciseRevision ?? 1);
          const date = workoutExecutionTime(execution.completedAt);
          return <details className="rank-execution-history" key={execution.id}>
            <summary><span>{date ? new Date(date).toLocaleDateString("pt-BR") : "Data não informada"}{(execution.workoutRevision ?? 1) !== (workout.exerciseRevision ?? 1) ? ` · versão anterior ${execution.workoutRevision ?? 1}` : ""}</span><b className={isComplete ? "complete" : "partial"}>{completed}/{total} séries · {isComplete ? "completo" : "parcial"}</b></summary>
            <div className="rank-execution-set-log">{isCurrentRevision && workout.exerciseDetails?.length ? <div className="rank-execution-exercise-status">{workout.exerciseDetails.map((exercise) => {
              const done = execution.sets.filter((set) => set.exerciseName === exercise.name).length;
              const expected = Math.max(0, Number(exercise.sets) || 0);
              const status = expected > 0 ? `${done}/${expected} séries · ${done >= expected ? "concluído" : done ? "parcial" : "não iniciado"}` : done ? `${done} séries registradas` : "sem registro de séries";
              return <div key={exercise.exerciseId || exercise.name}><strong>{exercise.name}</strong><span>{status}</span></div>;
            })}</div> : !isCurrentRevision ? <p>Esta é uma versão anterior da ficha; os registros originais abaixo foram preservados.</p> : null}{groups.length ? groups.map((group) => {
              const exercise = workout.exerciseDetails?.find((detail) => detail.name === group.name);
              const metrics = exerciseMetricLabels(exercise ?? { name: group.name });
              return <div key={group.name}><strong>{group.name}</strong><span>{group.sets.map((set) => `S${set.setNumber}: ${set.load || "—"}${set.load && metrics.loadUnit ? ` ${metrics.loadUnit}` : ""} × ${set.reps || "—"} ${metrics.repsUnit}`).join(" · ")}</span></div>;
            }) : <p>O registro não contém detalhes por série.</p>}</div>
          </details>;
        })}</div> : <p className="student-profile-empty">Ainda não há execuções registradas para esta ficha.</p>}
      </article>)}</div> : <p className="student-profile-empty">Nenhuma ficha publicada para o programa atual.</p>}
      {nextRank && canPromote ? <button className="rank-approve-button" type="button" onClick={onPromote} disabled={saving}><Trophy size={16} />{saving ? "Registrando promoção…" : `Aprovar promoção para ${nextRank}`}</button> : !nextRank ? <p className="rank-review-max">Diamante é o rank máximo disponível.</p> : <p className="rank-review-permission">Somente o professor responsável ou a gestão pode aprovar este avanço.</p>}
      {Boolean(student.rankApprovedAt) && <small className="rank-review-last-approval">Última aprovação registrada: {firestoreDate(student.rankApprovedAt)?.toLocaleDateString("pt-BR") ?? "data indisponível"}</small>}
    </div>
  </details>;
}

function enrollmentForm(fee = 0) {
  return { chargeFee: fee > 0, fee: fee > 0 ? fee.toFixed(2).replace(".", ",") : "", monthlyPayment: "", feePayment: "", monthlyMethods: [{ method: "pix" as PaymentMethod, amount: "" }], feeMethods: [{ method: "pix" as PaymentMethod, amount: "" }], paymentNote: "", installments: 1, feeInstallments: 1 };
}
type EnrollmentForm = ReturnType<typeof enrollmentForm>;
function enrollmentFormFromCharges(fee = 0, monthlyCharge?: MonthlyCharge, feeCharge?: MonthlyCharge): EnrollmentForm {
  const registrationAmount = fee > 0 ? fee : Number(feeCharge?.originalAmount ?? feeCharge?.amount ?? 0);
  const form = enrollmentForm(registrationAmount);
  const methodsFor = (charge?: MonthlyCharge) => {
    if (!charge) return [{ method: "pix" as PaymentMethod, amount: "" }];
    if (charge.paymentBreakdown?.length) return charge.paymentBreakdown.map((part) => ({ method: part.method, amount: Number(part.amount ?? 0).toFixed(2).replace(".", ",") }));
    return [{ method: charge.paymentMethod ?? "pix", amount: charge.status === "paid" ? Number(charge.amount ?? 0).toFixed(2).replace(".", ",") : "" }];
  };
  const isSplit = (charge?: MonthlyCharge) => Boolean(charge?.installmentGroupId);
  return {
    ...form,
    chargeFee: registrationAmount > 0,
    fee: registrationAmount > 0 ? registrationAmount.toFixed(2).replace(".", ",") : "",
    monthlyPayment: monthlyCharge?.status === "paid" ? "paid" : isSplit(monthlyCharge) ? "split" : "",
    feePayment: feeCharge?.status === "paid" ? "paid" : isSplit(feeCharge) ? "split" : "",
    monthlyMethods: methodsFor(monthlyCharge),
    feeMethods: methodsFor(feeCharge),
    paymentNote: monthlyCharge?.paymentNote ?? feeCharge?.paymentNote ?? "",
    installments: isSplit(monthlyCharge) ? 2 : 1,
    feeInstallments: isSplit(feeCharge) ? 2 : 1,
  };
}
// O campo de data do navegador aceita anos com mais de 4 dígitos (ex.: 20266).
// O servidor recusa com "Data inválida"; aqui avisamos qual campo corrigir.
function invalidDateField(fields: Array<[label: string, value: string | null | undefined]>) {
  for (const [label, value] of fields) {
    if (!value) continue;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    const year = match ? Number(match[1]) : 0;
    if (!match || year < 1900 || year > 2100 || Number.isNaN(Date.parse(`${value}T12:00:00Z`))) return `Confira a data em "${label}": use dia, mês e ano com 4 dígitos.`;
  }
  return null;
}
// Campo de data apagado ou incompleto chega vazio: sem este aviso a tela dizia
// "atualizado" e o cadastro ficava com a data antiga.
function missingDateField(fields: Array<[label: string, value: string, required: boolean]>) {
  const missing = fields.find(([, value, required]) => required && !value);
  return missing ? `Preencha a data completa em "${missing[0]}". Nada foi salvo ainda.` : null;
}
function planDatesProblem(start: string, end: string) {
  return start && end && end < start ? `O vencimento (${formatDate(end)}) está antes do início do plano (${formatDate(start)}). Ajuste também o início. Nada foi salvo ainda.` : null;
}
function enrollmentPayload(value: EnrollmentForm, monthly: number) {
  const registrationFee = value.chargeFee ? Number(value.fee.replace(",", ".")) : 0;
  const parts = (rows: EnrollmentForm["monthlyMethods"], status: string, total: number) => {
    if (status !== "paid" || !(total > 0)) return [];
    if (rows.length === 1) return [{ method: rows[0].method, amount: total }];
    return rows.map((row) => ({ method: row.method, amount: Number(row.amount.replace(",", ".")) })).filter((row) => Number.isFinite(row.amount) && row.amount > 0 && row.amount <= total);
  };
  const monthlyParts = parts(value.monthlyMethods, value.monthlyPayment, monthly);
  const feeParts = parts(value.feeMethods, value.feePayment, registrationFee);
  return { registrationFee, monthlyPayment: value.monthlyPayment === "paid" ? (monthlyParts[0]?.method ?? "") : value.monthlyPayment, feePayment: value.feePayment === "paid" ? (feeParts[0]?.method ?? "") : registrationFee > 0 ? value.feePayment : "", monthlyPaymentParts: monthlyParts, feePaymentParts: feeParts, paymentNote: value.paymentNote.trim().slice(0, 240),
    installments: monthly > 0 ? value.installments : 1, feeInstallments: registrationFee > 0 ? value.feeInstallments : 1 };
}
function enrollmentError(value: EnrollmentForm, monthly: number) {
  const { registrationFee, installments, feeInstallments, monthlyPaymentParts, feePaymentParts } = enrollmentPayload(value, monthly);
  if (value.chargeFee && (!/^\d+([,.]\d{1,2})?$/.test(value.fee) || !Number.isFinite(registrationFee) || registrationFee <= 0)) return "Informe o valor da matrícula ou desmarque a cobrança.";
  for (const [status, rows, amount, label] of [[value.monthlyPayment, monthlyPaymentParts, monthly, "mensalidade"], [value.feePayment, feePaymentParts, registrationFee, "matrícula"]] as const) {
    if (status === "paid" && (!rows.length || Math.round(rows.reduce((sum, row) => sum + row.amount, 0) * 100) !== Math.round(amount * 100))) return `A soma das formas de pagamento da ${label} precisa ser igual a ${amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}.`;
  }
  if ((installments > 1 && monthly * 100 < installments) || (feeInstallments > 1 && registrationFee * 100 < feeInstallments)) return "Cada parcela precisa ter pelo menos um centavo.";
  return null;
}
function PlanDateFields({ start, end, interval, onStartChange, onEndChange }: { start: string; end: string; interval?: string | null; onStartChange: (value: string) => void; onEndChange: (value: string) => void }) {
  return <div className="plan-date-fields">
    <label>Início do plano<input type="date" value={start} max="2100-12-31" onChange={(event) => onStartChange(event.target.value)} /></label>
    <label>Fim do plano / vencimento<input type="date" value={end} max="2100-12-31" onChange={(event) => onEndChange(event.target.value)} /></label>
    <small>O fim é calculado pela periodicidade ({planIntervalMonths(interval)} {planIntervalMonths(interval) === 1 ? "mês" : "meses"}) e pode ser alterado manualmente.</small>
  </div>;
}
function EnrollmentFields({ value, change, monthly, due, charges = [], code }: {
  value: EnrollmentForm; change: (next: EnrollmentForm) => void; monthly: number; due: string; charges?: MonthlyCharge[]; code?: string;
}) {
  const existing = (prefix: string) => code ? charges.find((row) => row.id === prefix + code) : undefined;
  const fee = existing("registration-fee-");
  const locked = (row?: MonthlyCharge) => row?.status === "paid" || !!row?.receivedAmount || !!row?.installmentGroupId;
  const price = (amount: number) => amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const payment = (isFee: boolean) => {
    const row = isFee ? fee : existing("registration-");
    const amount = row && locked(row) ? row.amount : isFee ? enrollmentPayload(value, monthly).registrationFee : monthly;
    if (!(amount > 0)) return null;
    const key = isFee ? "feePayment" : "monthlyPayment";
    const methodsKey = isFee ? "feeMethods" : "monthlyMethods";
    const methods = value[methodsKey];
    const count = isFee ? "feeInstallments" : "installments";
    const paid = row?.status === "paid";
    const date = isFee ? fee?.dueDate || todayIso() : due || todayIso();
    return <div>
      <label>{isFee ? "Matrícula" : "Mensalidade"}{row?.installmentGroupId ? " · 1ª parcela" : row?.receivedAmount ? " · saldo" : ""} · {price(amount)}
        <select value={value[count] > 1 ? "split" : value[key]} onChange={(e) => {
          const split = e.target.value === "split";
          const paidNow = e.target.value === "paid";
          change({ ...value, [key]: split ? "" : e.target.value, [count]: split ? 2 : 1, [methodsKey]: methods.map((row, index) => ({ ...row, amount: paidNow && index === 0 ? amount.toFixed(2).replace(".", ",") : "" })) });
        }}>
          <option value="">A receber</option>
          {!locked(row) && <option value="split">Parcelar no Financeiro</option>}
          {!locked(row) && <option value="paid">Já pago</option>}
          {locked(row) && paid && <option value={row.paymentMethod ?? ""}>Pago · {paymentMethodLabel(row.paymentMethod)} (manter)</option>}
        </select>
      </label>
      {paid && locked(row) ? <div className="enrollment-payment-methods"><strong>Forma de pagamento</strong><span className="enrollment-payment-total">{chargePaymentLabel(row)}</span><small>Recebimento confirmado; o histórico financeiro não pode ser regravado por este cadastro.</small></div> : value[key] === "paid" && <div className="enrollment-payment-methods"><strong>Forma de pagamento</strong><small>Escolha uma forma ou combine mais de uma. O valor da primeira forma é preenchido automaticamente quando houver apenas uma.</small>{methods.map((part, index) => <div className="enrollment-payment-method-row" key={index}>
        <label><span className="sr-only">Forma {index + 1}</span><select value={part.method} onChange={(event) => change({ ...value, [methodsKey]: methods.map((item, i) => i === index ? { ...item, method: event.target.value as PaymentMethod } : item) })}>{(["pix","cartao_debito","cartao_credito","dinheiro","boleto","cheque","transferencia","outros"] as const).map((method) => <option key={method} value={method}>{paymentMethodLabel(method)}</option>)}</select></label>
        {methods.length > 1 ? <label><span className="sr-only">Valor recebido</span><input inputMode="decimal" placeholder="Valor (R$)" value={part.amount} onChange={(event) => change({ ...value, [methodsKey]: methods.map((item, i) => i === index ? { ...item, amount: event.target.value.replace(/[^0-9.,]/g, "") } : item) })} /></label> : <span className="enrollment-payment-total">{price(amount)}</span>}
        {methods.length > 1 && <button type="button" aria-label="Remover forma de pagamento" onClick={() => change({ ...value, [methodsKey]: methods.filter((_, i) => i !== index) })}>Remover</button>}
      </div>)}{methods.length < 6 && <button type="button" className="add-payment-method" onClick={() => change({ ...value, [methodsKey]: [...methods.map((row, index) => index === 0 && !row.amount ? { ...row, amount: amount.toFixed(2).replace(".", ",") } : row), { method: "pix", amount: "" }] })}>+ Adicionar outra forma de pagamento</button>}{methods.length > 1 && <small>Informe os valores. A soma deve corresponder ao total já recebido.</small>}</div>}
      {value[count] > 1 && <><label>Parcelas a cada 30 dias<select value={value[count]} onChange={(e) => change({ ...value, [count]: Number(e.target.value) })}>
        {Array.from({ length: 11 }, (_, i) => <option key={i} value={i+2}>{i+2} vezes</option>)}
      </select></label><small>{suggestInstallments(amount, value[count], date).map((part) => formatDate(part.dueDate) + " · " + price(part.amount)).join(" / ")}</small></>}
      {row?.installmentGroupId && <small>Consulte as demais parcelas no Financeiro.</small>}
    </div>;
  };
  return <fieldset className="enrollment-fields">
    <legend>Pagamento e matrícula</legend>
    {payment(false)}
    <label className="fee-toggle"><input type="checkbox" checked={value.chargeFee} disabled={locked(fee)} onChange={(e) => change({ ...value, chargeFee: e.target.checked, feePayment: "", feeInstallments: 1 })} />Cobrar matrícula</label>
    {value.chargeFee && <><label>Valor da matrícula (R$)<input required disabled={locked(fee)} inputMode="decimal" placeholder="0,00" value={value.fee} onChange={(e) => change({ ...value, fee: e.target.value.replace(/[^0-9.,]/g, "") })} /></label>{payment(true)}</>}
    <label>Observação do pagamento<input maxLength={240} value={value.paymentNote} onChange={(event) => change({ ...value, paymentNote: event.target.value })} placeholder="Ex.: parte no Pix e parte em dinheiro" /></label>
    <small>Ao salvar, os valores entram no Financeiro. Marque como pago somente após conferir o recebimento.</small>
  </fieldset>;
}

type PendingStudent = { registrationFee?: number; id: string; name: string; email: string | null; loginEmail?: string | null; username?: string | null; loginMethod?: StudentLoginMethod | null; phone: string | null; plan: string | null; planId: string | null; discountType: "amount" | "percent" | null; discountValue: number; firstDueDate: string | null; planStartedAt?: string | null; planEndsAt?: string | null; cpf: string | null; birthDate: string | null; address: string | null; controlIdUserId: number | null; controlIdGatewayId?: string | null; controlIdSyncStatus?: string | null; faceEnrolled: boolean };

const pendingFields: Array<[keyof PendingStudent, string]> = [["phone", "Telefone / WhatsApp"], ["email", "E-mail"], ["cpf", "CPF"], ["birthDate", "Data de nascimento"], ["address", "Endereço"], ["plan", "Plano"]];

function pendingMissing(item: PendingStudent) {
  const missing = pendingFields.filter(([key]) => !item[key] || item[key] === "Sem plano").map(([, label]) => label);
  if (item.controlIdUserId === null) missing.push("ID no Control iD");
  if (!item.faceEnrolled) missing.push("Face ID no Control iD");
  return missing;
}

function PendingStudentsPanel({ items, charges, academyId, plans, onFeedback, onCancel }: { items: PendingStudent[]; charges: MonthlyCharge[]; academyId: string; plans: BillingPlan[]; onFeedback: (message: string) => void; onCancel: (item: PendingStudent) => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [pendingPassword, setPendingPassword] = useState<{ id: string; value: string } | null>(null);
  const [pendingResetCompleteId, setPendingResetCompleteId] = useState<string | null>(null);
  const [resettingPendingId, setResettingPendingId] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", phone: "", email: "", loginMethod: "username" as StudentLoginMethod, loginUsername: "", loginEmail: "", cpf: "", birthDate: "", address: "", controlIdUserId: "", faceEnrolled: false, planId: "", discountType: "" as "" | "amount" | "percent", discountValue: "", planStartedAt: "", planEndsAt: "", planEndsAtManual: false });
  const [billing, setBilling] = useState(enrollmentForm);
  const monthly = applyDiscount(plans.find((p) => p.id === form.planId)?.price ?? 0, form.discountType, form.discountValue.replace(",", "."));
  const [saving, setSaving] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "https://fit.orquestracs.com";
  const academyName = useAcademyDisplayName(academyId);

  function toggle(item: PendingStudent) {
    if (openId === item.id) { setOpenId(null); return; }
    setOpenId(item.id);
    const currentPlanId = item.planId ?? "";
    const currentLoginMethod = item.loginMethod ?? (item.username ? "username" : item.email ? "email_password" : "username");
    setForm({ name: item.name, planId: currentPlanId, discountType: item.discountType ?? "", discountValue: item.discountValue ? String(item.discountValue).replace(".", ",") : "", planStartedAt: item.planStartedAt ?? item.firstDueDate ?? todayIso(), planEndsAt: item.planEndsAt ?? item.firstDueDate ?? "", planEndsAtManual: Boolean(item.planEndsAt), phone: item.phone ?? "", email: item.email ?? "", loginMethod: currentLoginMethod, loginUsername: item.username ?? "", loginEmail: currentLoginMethod === "username" ? "" : item.loginEmail ?? item.email ?? "", cpf: maskCpf(item.cpf ?? ""), birthDate: item.birthDate ?? "", address: item.address ?? "", controlIdUserId: item.controlIdUserId === null ? "" : String(item.controlIdUserId), faceEnrolled: item.faceEnrolled });
    setBilling(enrollmentForm(item.registrationFee ?? charges.find((row) => row.id === "registration-fee-" + item.id)?.amount));
  }

  function generatePendingPassword(item: PendingStudent) {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const random = crypto.getRandomValues(new Uint32Array(12));
    const value = `${alphabet[random[0] % alphabet.length]}${alphabet[random[1] % alphabet.length]}${alphabet[random[2] % alphabet.length]}${alphabet[random[3] % alphabet.length]}-${random[4] % 10}${random[5] % 10}${random[6] % 10}${random[7] % 10}${alphabet[random[8] % alphabet.length]}${alphabet[random[9] % alphabet.length]}${random[10] % 10}${random[11] % 10}`;
    setPendingPassword({ id: item.id, value });
  }

  async function resetPendingPasswordFor(item: PendingStudent) {
    if (!functions || !pendingPassword || pendingPassword.id !== item.id) { onFeedback("Gere a senha de acesso antes de confirmar."); return; }
    if (pendingPassword.value.length < 10 || !/[A-Za-z]/.test(pendingPassword.value) || !/\d/.test(pendingPassword.value)) { onFeedback("Use uma senha de acesso com ao menos 10 caracteres, letras e números."); return; }
    setResettingPendingId(item.id);
    try {
      await httpsCallable(functions, "resetPendingStudentPassword")({ academyId, codeId: item.id, newPassword: pendingPassword.value });
      onFeedback("Senha de acesso redefinida. Copie e entregue ao aluno por um canal seguro; a senha não fica visível neste cadastro.");
      setPendingResetCompleteId(item.id);
    } catch (error) {
      const code = (error as { code?: string }).code;
      onFeedback(withErrorReference(code === "functions/failed-precondition" && error instanceof Error ? error.message : "Não foi possível redefinir a senha deste convite.", error));
    } finally { setResettingPendingId(null); }
  }

  async function save(event: React.FormEvent<HTMLFormElement>, item: PendingStudent) {
    event.preventDefault();
    if (!db) return;
    const rawId = form.controlIdUserId.trim();
    const controlIdUserId = rawId ? Number(rawId) : null;
    if (controlIdUserId !== null && (!Number.isInteger(controlIdUserId) || controlIdUserId <= 0)) { onFeedback("O ID do Control iD deve ser um número inteiro."); return; }
    if (form.name.trim().length < 2) { onFeedback("Informe o nome completo do aluno."); return; }
    if (!validEmail(form.email.trim())) { onFeedback("Informe um e-mail válido ou deixe o campo vazio."); return; }
    const normalizedLoginUsername = normalizeUsername(form.loginUsername);
    if (form.loginMethod === "username" && !/^[a-z0-9][a-z0-9._-]{2,30}$/.test(normalizedLoginUsername)) { onFeedback("Informe um usuário de 3 a 31 caracteres, sem espaços ou acentos."); return; }
    if (form.loginMethod !== "username" && !validEmail(form.loginEmail.trim())) { onFeedback("Informe um e-mail válido para o acesso."); return; }
    const discount = normalizeDiscount(form.discountType, form.discountValue.replace(",", "."));
    if (form.discountType && !discount) { onFeedback("Informe o valor do desconto ou escolha Sem desconto."); return; }
    const problem = enrollmentError(billing, monthly);
    if (problem) { onFeedback(problem); return; }
    const dateProblem = missingDateField([["Data de nascimento", form.birthDate, Boolean(item.birthDate)], ["Início do plano", form.planStartedAt, Boolean(form.planId)], ["Fim do plano / vencimento", form.planEndsAt, Boolean(form.planId)]])
      ?? invalidDateField([["Data de nascimento", form.birthDate], ["Início do plano", form.planStartedAt], ["Fim do plano / vencimento", form.planEndsAt]])
      ?? planDatesProblem(form.planId ? form.planStartedAt : "", form.planEndsAt);
    if (dateProblem) { onFeedback(dateProblem); return; }
    if (!functions) { onFeedback("Edição disponível apenas com a academia conectada."); return; }
    setSaving(true);
    try {
      if (controlIdUserId !== null) {
        const [studentsSnapshot, pendingSnapshot] = await Promise.all([
          getDocs(query(collection(db, "academies", academyId, "students"), where("controlIdUserId", "==", controlIdUserId))),
          getDocs(query(collection(db, "academies", academyId, "pendingStudents"), where("controlIdUserId", "==", controlIdUserId))),
        ]);
        const duplicateStudent = studentsSnapshot.docs.some((entry) => entry.id !== item.id);
        const duplicatePending = pendingSnapshot.docs.some((entry) => entry.id !== item.id);
        if (duplicateStudent || duplicatePending) { onFeedback("Esse ID do Control iD já está vinculado a outro aluno."); return; }
      }
      const result = await httpsCallable<Record<string, unknown>, { ok: boolean; plan: string; billingChanged: boolean; chargesPreserved: boolean }>(functions, "updatePendingStudent")({
        academyId, codeId: item.id, name: capitalizeName(form.name.trim()), email: form.email.trim() || null, loginMethod: form.loginMethod, username: form.loginMethod === "username" ? normalizedLoginUsername : null, loginEmail: form.loginMethod === "username" ? null : form.loginEmail.trim().toLowerCase(), phone: form.phone || null, cpf: form.cpf || null,
        birthDate: form.birthDate || null, address: form.address.trim() || null, planId: form.planId || null,
        discountType: discount?.type ?? null, discountValue: discount?.value ?? 0, planStartedAt: form.planStartedAt || null, planEndsAt: form.planEndsAt || null, firstDueDate: form.planEndsAt && form.planEndsAt !== item.firstDueDate ? form.planEndsAt : null,
        ...enrollmentPayload(billing, monthly),
      });
      if (typeof window !== "undefined") window.dispatchEvent(new Event("orquestra-fit:directory-refresh"));
      setOpenId(null);
      if (controlIdUserId !== item.controlIdUserId || form.faceEnrolled !== item.faceEnrolled) {
        try { await updateDoc(doc(db, "academies", academyId, "pendingStudents", item.id), { controlIdUserId, faceEnrolled: form.faceEnrolled, updatedAt: serverTimestamp() }); }
        catch { onFeedback("Cadastro salvo. Confira os dados do Control iD, que não foram atualizados."); return; }
      }
      onFeedback(result.data.billingChanged ? "Cadastro e Financeiro atualizados. Recebimentos anteriores preservados." : "Cadastro atualizado.");

    } catch (error) {
      const code = error instanceof Error && "code" in error ? String((error as { code: string }).code) : "";
      const message = code.includes("failed-precondition") || code.includes("invalid-argument") || code.includes("already-exists") ? (error as Error).message : "Não foi possível salvar o cadastro agora.";
      onFeedback(withErrorReference(message, error));
    } finally {
      setSaving(false);
    }
  }

  return <section className="pending-students" aria-label="Alunos aguardando acesso">
    <h4>Aguardando acesso <b>{items.length}</b></h4>
    <p>O código serve para o aluno entrar. Você já pode editar o cadastro e registrar pagamentos.</p>
    <ul>{sortByName(items).map((item) => {
      const missing = pendingMissing(item);
      const loginInstruction = item.loginMethod === "username" ? `Crie o acesso com o usuário ${item.username ?? "informado pela academia"} e escolha uma senha.` : item.loginMethod === "google" ? `Use Continuar com Google com o e-mail ${item.email ?? "informado pela academia"}.` : item.email ? `Crie o acesso com o e-mail ${item.email} e escolha uma senha.` : "Crie um usuário e uma senha.";
      const whatsappAccess = whatsappMessageHref(item.phone, accessWhatsappMessage(academyName, origin, loginInstruction, item.id));
      const open = openId === item.id;
      return <li key={item.id} className={open ? "open" : undefined}>
        <div className="pending-row">
          <i>{item.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</i>
          <span className="pending-main"><strong>{item.name}</strong><small>{item.plan || "Sem plano"}{item.phone ? ` · ${item.phone}` : ""}</small><small>Código <code>{item.id}</code>{missing.length ? ` · ${missing.length} ${missing.length === 1 ? "pendência" : "pendências"}` : " · cadastro completo"}</small></span>
          <div className="pending-actions">
            {whatsappAccess ? <a className="pending-btn whatsapp" href={whatsappAccess} target="_blank" rel="noreferrer" aria-label={`Enviar acesso para ${item.name}`}><MessageCircle size={16} /> Enviar acesso</a> : <button type="button" className="pending-btn" disabled title="Sem telefone cadastrado"><MessageCircle size={16} /> Enviar acesso</button>}
            <button type="button" className="pending-btn edit-plan" aria-expanded={open} disabled={saving} onClick={() => toggle(item)}><ChevronDown size={16} className={open ? "rotated" : undefined} /> {open ? "Fechar" : "Editar plano e pagamento"}</button>
            <button type="button" className="pending-btn" onClick={() => navigator.clipboard?.writeText(item.id).then(() => onFeedback("Código copiado."))}>Copiar código</button>
            <button type="button" className="pending-btn danger" onClick={() => onCancel(item)}>Cancelar convite</button>
          </div>
        </div>
        {open && <div className="pending-detail">
          <p className="pending-complete"><strong>Login configurado:</strong> {item.loginMethod === "username" ? `Usuário ${item.username ?? "não informado"} + senha escolhida pelo aluno` : item.loginMethod === "google" ? `Google · ${item.email ?? "e-mail não informado"}` : item.email ? `E-mail e senha · ${item.email}` : "Convite antigo; login definido na ativação"}</p>
          {missing.length > 0 ? <div className="pending-missing"><strong>Pendente</strong><ul>{missing.map((label) => <li key={label}>{label}</li>)}</ul></div> : <p className="pending-complete">Nada pendente. Falta só o aluno ativar o acesso.</p>}
          {item.loginMethod !== "google" && <div className="pending-password-reset"><strong>Recuperação de acesso</strong><small>Se o aluno esqueceu a senha, a gestão pode redefinir o acesso com segurança. A senha não fica visível neste cadastro.</small><button type="button" className="detail-secondary" onClick={() => { setPendingPassword((current) => current?.id === item.id ? null : { id: item.id, value: "" }); setPendingResetCompleteId(null); }}>{pendingPassword?.id === item.id ? "Cancelar redefinição" : "Redefinir acesso"}</button>{pendingPassword?.id === item.id && <div className="pending-password-controls"><label>Nova senha de acesso<input type="text" value={pendingPassword.value} onChange={(event) => { setPendingPassword({ id: item.id, value: event.target.value }); setPendingResetCompleteId(null); }} autoComplete="off" /></label><button type="button" className="detail-secondary" onClick={() => { generatePendingPassword(item); setPendingResetCompleteId(null); }}>Gerar senha forte</button>{pendingResetCompleteId === item.id ? <button type="button" className="detail-save" onClick={() => void navigator.clipboard?.writeText(pendingPassword.value).then(() => onFeedback("Senha copiada. Entregue-a ao aluno por um canal seguro."))}>Copiar senha para entregar</button> : <button type="button" className="detail-save" disabled={resettingPendingId === item.id || !pendingPassword.value} onClick={() => void resetPendingPasswordFor(item)}>{resettingPendingId === item.id ? "Definindo..." : "Definir nova senha"}</button>}</div>}</div>}
          <form className="pending-form" onSubmit={(event) => void save(event, item)}>
            <label className="wide">Plano do aluno
              <select value={form.planId} onChange={(event) => { const nextPlanId = event.target.value; const nextPlan = plans.find((plan) => plan.id === nextPlanId); setForm({ ...form, planId: nextPlanId, planEndsAt: form.planStartedAt ? addPlanMonthsIso(form.planStartedAt, planIntervalMonths(nextPlan?.interval)) : form.planEndsAt, planEndsAtManual: false }); }}>
                <option value="" disabled={Boolean(item.planId)}>Sem plano</option>
                {item.planId && !plans.some((plan) => plan.id === item.planId) && (
                  <option value={item.planId} disabled>{item.plan || "Plano atual"} (indisponível)</option>
                )}
                {sortByName(plans.filter((plan) => plan.active || plan.id === item.planId)).map((plan) => (
                  <option key={plan.id} value={plan.id} disabled={!plan.active}>
                    {plan.name} · R$ {plan.price.toFixed(2).replace(".", ",")}{!plan.active ? " (inativo)" : ""}
                  </option>
                ))}
              </select>
              <small>A troca vale antes do primeiro acesso. Se a mensalidade já teve pagamento ou parcelamento, o valor lançado e o primeiro vencimento são mantidos. O novo valor vale para as próximas mensalidades.</small>
            </label>
            <label className="wide">Nome completo<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} autoComplete="off" /></label>
            <label>Forma de login<select value={form.loginMethod} onChange={(event) => setForm({ ...form, loginMethod: event.target.value as StudentLoginMethod })}><option value="username">Usuário e senha</option><option value="email_password">E-mail e senha</option><option value="google">Conta Google</option></select><small>A alteração vale antes da ativação. A conta Google exige o mesmo endereço no primeiro acesso.</small></label>
            {form.loginMethod === "username" ? <label>Usuário de acesso<input value={form.loginUsername} onChange={(event) => setForm({ ...form, loginUsername: normalizeUsername(event.target.value) })} autoComplete="username" placeholder="Ex.: joao.silva" /></label> : <label>{form.loginMethod === "google" ? "E-mail da conta Google" : "E-mail de acesso"}<input type="email" value={form.loginEmail} onChange={(event) => setForm({ ...form, loginEmail: event.target.value })} autoComplete="email" placeholder="aluno@exemplo.com" /></label>}
            <PlanDateFields start={form.planStartedAt} end={form.planEndsAt} interval={plans.find((plan) => plan.id === form.planId)?.interval} onStartChange={(value) => setForm({ ...form, planStartedAt: value, planEndsAt: form.planEndsAtManual ? form.planEndsAt : addPlanMonthsIso(value, planIntervalMonths(plans.find((plan) => plan.id === form.planId)?.interval)) })} onEndChange={(value) => setForm({ ...form, planEndsAt: value, planEndsAtManual: true })} />
            <label>Desconto<select value={form.discountType} onChange={(event) => setForm({ ...form, discountType: event.target.value as "" | "amount" | "percent" })}><option value="">Sem desconto</option><option value="amount">Em reais (R$)</option><option value="percent">Em porcentagem (%)</option></select></label>
            {form.discountType && <label>{form.discountType === "percent" ? "Porcentagem" : "Valor do desconto"}<input inputMode="decimal" value={form.discountValue} onChange={(event) => setForm({ ...form, discountValue: event.target.value.replace(/[^0-9.,]/g, "") })} placeholder={form.discountType === "percent" ? "Ex.: 10" : "Ex.: 20,00"} /></label>}
            {(() => { const plan = plans.find((entry) => entry.id === form.planId); if (!plan) return null; const discount = normalizeDiscount(form.discountType, form.discountValue.replace(",", ".")); return <p className="pending-price wide">Mensalidade: <strong>R$ {applyDiscount(plan.price, discount?.type, discount?.value).toFixed(2).replace(".", ",")}</strong>{discount ? ` (de R$ ${plan.price.toFixed(2).replace(".", ",")})` : ""}. Sem pagamento ou parcelamento, o Financeiro é atualizado ao salvar.</p>; })()}
            <EnrollmentFields value={billing} change={setBilling} monthly={monthly} due={form.planEndsAt} charges={charges} code={item.id} />
            <label>Telefone / WhatsApp<input value={form.phone} onChange={(event) => setForm({ ...form, phone: maskPhone(event.target.value) })} inputMode="tel" placeholder="(00) 00000-0000" /></label>
            <label>E-mail<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="nome@exemplo.com" /></label>
            <label>CPF<input value={form.cpf} onChange={(event) => setForm({ ...form, cpf: maskCpf(event.target.value) })} inputMode="numeric" placeholder="000.000.000-00" /><CpfChangeNotice text={cpfChangeNotice({ previous: item.cpf, next: form.cpf, pendingActivation: true })} /></label>
            <label>Data de nascimento<input type="date" value={form.birthDate} onChange={(event) => setForm({ ...form, birthDate: event.target.value })} max={todayIso()} /></label>
            <label className="wide">Endereço<input value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} placeholder="Rua, número, bairro e cidade" /></label>
            <label>ID no Control iD<input value={form.controlIdUserId} onChange={(event) => setForm({ ...form, controlIdUserId: event.target.value.replace(/\D/g, "") })} inputMode="numeric" placeholder="Mesmo ID do aparelho" /><small>Use o mesmo ID cadastrado no iDFace.</small></label>
            <label className="pending-check"><input type="checkbox" checked={form.faceEnrolled} onChange={(event) => setForm({ ...form, faceEnrolled: event.target.checked })} /><span>Face ID conferido no Control iD<small>Esta marca é administrativa; o vínculo só fica confirmado após a comunicação do aparelho.</small></span></label>
            <div className="pending-form-actions"><button type="submit" className="pending-btn primary" disabled={saving}>{saving ? "Salvando..." : "Salvar cadastro"}</button></div>
          </form>
        </div>}
      </li>;
    })}</ul>
  </section>;
}

function StudentsModule({ onNewStudent, onFeedback, onNavigate, initialSearch = "", initialStudentId = "" }: { onNewStudent?: () => void; onFeedback: (message: string) => void; onNavigate: (module: string, studentId: string) => void; initialSearch?: string; initialStudentId?: string }) {
  const access = useAccess();
  const studentSelectionKey = `orquestra-fit:${access.academyId}:students:selected`;
  const [students, setStudents] = useState<RegisteredStudent[]>([]);
  const [pendingInvites, setPendingInvites] = useState<RegisteredStudent[]>([]);
  const [studentPresence, setStudentPresence] = useState<DeveloperMember[]>([]);
  const [teachers, setTeachers] = useState<RegisteredTeacher[]>([]);
  const [plans, setPlans] = useState<BillingPlan[]>([]);
  const [directoryCharges, setDirectoryCharges] = useState<MonthlyCharge[]>([]);
  const [directoryWorkouts, setDirectoryWorkouts] = useState<WorkoutRecord[]>([]);
  const [directoryAttendance, setDirectoryAttendance] = useState<AttendanceRecord[]>([]);
  const [directoryExecutions, setDirectoryExecutions] = useState<WorkoutExecution[]>([]);
  const [pendingStudents, setPendingStudents] = useState<PendingStudent[]>([]);
  const [claimedCodes, setClaimedCodes] = useState<Map<string, string>>(() => new Map());
  const [search, setSearch] = useState("");
  const [programFilter, setProgramFilter] = useState("Todos");
  const [planFilter, setPlanFilter] = useState("Todos");
  const [billingFilter, setBillingFilter] = useState("Todos");
  const [accessFilter, setAccessFilter] = useState("Todos");
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (initialStudentId) return initialStudentId;
    if (typeof window === "undefined") return null;
    try {
      const stored = window.sessionStorage.getItem(studentSelectionKey);
      return stored || null;
    } catch {
      return null;
    }
  });
  const [saving, setSaving] = useState(false);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editLoginMethod, setEditLoginMethod] = useState<StudentLoginMethod>("username");
  const [editLoginUsername, setEditLoginUsername] = useState("");
  const [editLoginEmail, setEditLoginEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editCpf, setEditCpf] = useState("");
  const [editBirthDate, setEditBirthDate] = useState("");
  const [editPlan, setEditPlan] = useState("");
  const [editDiscountType, setEditDiscountType] = useState<"" | "amount" | "percent">("");
  const [editDiscountValue, setEditDiscountValue] = useState("");
  const [editBilling, setEditBilling] = useState(enrollmentForm);
  const [editStart, setEditStart] = useState("");
  const [editDue, setEditDue] = useState("");
  const [editEndManual, setEditEndManual] = useState(false);
  const editMonthly = applyDiscount(plans.find((p) => p.id === editPlan)?.price ?? 0, editDiscountType, editDiscountValue.replace(",", "."));
  const [editTeacherId, setEditTeacherId] = useState("");
  const [editAnatomyProfile, setEditAnatomyProfile] = useState<"masculino" | "feminino">("masculino");
  const [editControlIdAccessUnlimited, setEditControlIdAccessUnlimited] = useState(false);
  const [studentWorkouts, setStudentWorkouts] = useState<WorkoutRecord[]>([]);
  const [studentAssessments, setStudentAssessments] = useState<AssessmentRecord[]>([]);
  const [studentCharges, setStudentCharges] = useState<MonthlyCharge[]>([]);
  const [financialOpen, setFinancialOpen] = useState(false);
  const [studentSales, setStudentSales] = useState<StudentSaleRecord[]>([]);
  const [studentExecutions, setStudentExecutions] = useState<WorkoutExecution[]>([]);
  const [studentAttendance, setStudentAttendance] = useState<AttendanceRecord[]>([]);
  const [studentFeedback, setStudentFeedback] = useState<WorkoutFeedbackRecord[]>([]);
  const [studentMessages, setStudentMessages] = useState<InternalMessage[]>([]);
  const [messageBody, setMessageBody] = useState("");
  const [sendingMessage, setSendingMessage] = useState(false);
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [showPasswordReset, setShowPasswordReset] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [passwordResetComplete, setPasswordResetComplete] = useState(false);
  const [releasingAccess, setReleasingAccess] = useState(false);
  const [approvingRank, setApprovingRank] = useState(false);
  const [syncingControlId, setSyncingControlId] = useState(false);
  const [regeneratingActivationCode, setRegeneratingActivationCode] = useState(false);
  const [selectedControlIdStudents, setSelectedControlIdStudents] = useState<string[]>([]);
  const [syncingControlIdSelection, setSyncingControlIdSelection] = useState(false);
  const [presenceNow, setPresenceNow] = useState(() => Date.now());
  const [editingStudent, setEditingStudent] = useState(false);
  const [studentEditTab, setStudentEditTab] = useState<StudentEditTab>("info");
  const studentEditDetailsRef = useRef<HTMLDetailsElement | null>(null);
  const editBillingHydratedRef = useRef<string | null>(null);

  useEffect(() => setSearch(initialSearch), [initialSearch]);
  useEffect(() => { if (initialStudentId) { setSelectedId(initialStudentId); scrollToContent(".student-detail-panel"); } }, [initialStudentId]);
  useEffect(() => {
    try {
      if (selectedId) window.sessionStorage.setItem(studentSelectionKey, selectedId);
      else window.sessionStorage.removeItem(studentSelectionKey);
    } catch {
      // A sessão sem storage não deve impedir a seleção do aluno.
    }
  }, [selectedId, studentSelectionKey]);
  useEffect(() => {
    if (!editingStudent) return;
    const frame = window.requestAnimationFrame(() => {
      if (studentEditDetailsRef.current) studentEditDetailsRef.current.open = true;
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editingStudent]);
  useEffect(() => {
    const intervalId = window.setInterval(() => setPresenceNow(Date.now()), 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    if (!db) {
      const syncLocalDirectory = () => {
        const localStudents = readLocalCollection<RegisteredStudent>(access.academyId, "students");
        setStudents(localStudents.map((student) => ({ ...student, active: student.active !== false, plan: student.plan ?? "Sem plano" })));
        setStudentPresence(readLocalCollection<DeveloperMember>(access.academyId, "members"));
        setDirectoryCharges(access.role === "admin" ? readLocalCollection<MonthlyCharge>(access.academyId, "monthlyCharges").filter(activeCharge) : []);
        setDirectoryWorkouts(readLocalCollection<WorkoutRecord>(access.academyId, "workouts").filter((item) => item.status === "published"));
        setDirectoryAttendance(readLocalCollection<AttendanceRecord>(access.academyId, "attendance"));
        setDirectoryExecutions(readLocalCollection<WorkoutExecution>(access.academyId, "workoutExecutions"));
      };
      syncLocalDirectory();
      window.addEventListener("orquestra-fit:collection-updated", syncLocalDirectory);
      if (access.role === "admin") {
        setTeachers(readLocalCollection<RegisteredTeacher>(access.academyId, "teachers"));
        setPlans(readLocalCollection<BillingPlan>(access.academyId, "plans"));
      }
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocalDirectory);
    }
    const studentsRef = collection(db, "academies", access.academyId, "students");
    const unsubscribeStudents = onSnapshot(studentsRef, (snapshot) => {
      setClaimedCodes(new Map(snapshot.docs.filter((student) => typeof student.data().activationCodeId === "string").map((student) => [student.data().activationCodeId as string, student.id])));
      setStudents(snapshot.docs.map((student) => {
        const data = student.data() as Partial<RegisteredStudent> & { authUid?: string | null };
        const activationExpiresAt = firestoreDate(data.activationExpiresAt)?.toISOString() ?? (typeof data.activationExpiresAt === "string" ? data.activationExpiresAt : null);
        const pendingActivation = data.pendingActivation === true || data.registrationStatus === "activation_pending" || data.registrationStatus === "pending_completion";
        return { activationCodeId: typeof data.activationCodeId === "string" ? data.activationCodeId : null, activationExpiresAt, activationExpired: Boolean(activationExpiresAt && new Date(activationExpiresAt).getTime() <= Date.now()), pendingActivation, registrationStatus: data.registrationStatus, registrationFee: data.registrationFee, discountType: data.discountType, discountValue: data.discountValue, id: student.id, userId: data.userId ?? data.authUid ?? student.id, name: data.name ?? "Aluno sem nome", email: data.email ?? null, loginEmail: data.loginEmail ?? null, username: data.username ?? null, loginMethod: data.loginMethod ?? null, loginIdentifier: data.loginIdentifier ?? null, cpfLogin: data.cpfLogin === true, phone: data.phone ?? null, cpf: data.cpf ?? null, birthDate: data.birthDate ?? null, plan: data.plan ?? "Sem plano", planId: data.planId ?? null, planPrice: data.planPrice ?? null, weeklyVisitLimit: typeof data.weeklyVisitLimit === "number" && Number.isInteger(data.weeklyVisitLimit) ? data.weeklyVisitLimit : null, dailyEntryLimit: typeof data.dailyEntryLimit === "number" && Number.isInteger(data.dailyEntryLimit) ? data.dailyEntryLimit : 1, allowedWeekdays: Array.isArray(data.allowedWeekdays) ? data.allowedWeekdays.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6) : [], planInterval: data.planInterval ?? null, initialDueDate: data.initialDueDate ?? null, nextBillingDate: data.nextBillingDate ?? null, accessBlocked: data.accessBlocked === true, accessOverrideChargeIds: Array.isArray(data.accessOverrideChargeIds) ? data.accessOverrideChargeIds : [], joinedAt: data.joinedAt ?? null, planStartedAt: data.planStartedAt ?? null, planEndsAt: data.planEndsAt ?? null, teacherId: data.teacherId ?? null, anatomyProfile: data.anatomyProfile === "feminino" ? "feminino" : "masculino", approvedRank: normalizeStudentRank(data.approvedRank), rankApprovedAt: data.rankApprovedAt, rankApprovedBy: data.rankApprovedBy ?? null, controlIdUserId: typeof data.controlIdUserId === "number" ? data.controlIdUserId : null, controlIdAccessUnlimited: data.controlIdAccessUnlimited === true, faceEnrolled: data.faceEnrolled === true, controlIdSyncStatus: data.controlIdSyncStatus ?? null, lastAccessAt: data.lastAccessAt, archived: data.archived === true, active: data.active !== false };
      }));
    }, (error) => console.error("Não foi possível carregar os alunos.", error));
    const unsubscribeCharges = access.role === "admin" ? onSnapshot(collection(db, "academies", access.academyId, "monthlyCharges"), (snapshot) => {
      setDirectoryCharges(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<MonthlyCharge, "id">), amount: Number(item.data().amount ?? 0), status: (item.data().status === "paid" ? "paid" : "pending") as MonthlyCharge["status"] })).filter(activeCharge));
    }, (error) => console.error("Não foi possível carregar os vencimentos dos alunos.", error)) : () => undefined;
    const unsubscribeWorkouts = onSnapshot(query(collection(db, "academies", access.academyId, "workouts"), where("status", "==", "published")), (snapshot) => {
      setDirectoryWorkouts(snapshot.docs.map((item) => { const data = item.data() as Omit<WorkoutRecord, "id">; return { id: item.id, ...data, exerciseIds: data.exerciseIds ?? [], exerciseDetails: data.exerciseDetails ?? [], status: "published" as const }; }));
    }, (error) => console.error("Não foi possível carregar os próximos treinos.", error));
    const unsubscribeAttendance = onSnapshot(collection(db, "academies", access.academyId, "attendance"), (snapshot) => {
      setDirectoryAttendance(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<AttendanceRecord, "id">) })));
    }, (error) => console.error("Não foi possível carregar as visitas dos alunos.", error));
    const unsubscribeExecutions = onSnapshot(collection(db, "academies", access.academyId, "workoutExecutions"), (snapshot) => {
      setDirectoryExecutions(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<WorkoutExecution, "id">) })));
    }, (error) => console.error("Não foi possível carregar o histórico de treinos.", error));
    if (access.role !== "admin") return () => { unsubscribeStudents(); unsubscribeCharges(); unsubscribeWorkouts(); unsubscribeAttendance(); unsubscribeExecutions(); };
    const unsubscribeMembers = onSnapshot(collection(db, "academies", access.academyId, "members"), (snapshot) => {
      setStudentPresence(snapshot.docs.map((member) => ({ id: member.id, ...(member.data() as Omit<DeveloperMember, "id">) })));
    }, (error) => console.error("Não foi possível atualizar o status online dos alunos.", error));
    const unsubscribeTeachers = onSnapshot(collection(db, "academies", access.academyId, "teachers"), (snapshot) => {
      setTeachers(snapshot.docs.map((teacher) => {
        const data = teacher.data() as { name?: string; email?: string | null; active?: boolean };
        return { id: teacher.id, name: data.name ?? "Professor sem nome", email: data.email ?? null, active: data.active !== false };
      }));
    }, (error) => console.error("Não foi possível carregar os professores.", error));
    const unsubscribePending = onSnapshot(collection(db, "academies", access.academyId, "pendingStudents"), (snapshot) => {
      setPendingStudents(snapshot.docs.map((item) => {
        const data = item.data() as { name?: string; email?: string | null; loginEmail?: string | null; username?: string | null; loginMethod?: StudentLoginMethod | null; phone?: string | null; plan?: string | null; planId?: string | null; discountType?: string | null; discountValue?: number | null; firstDueDate?: string | null; planStartedAt?: string | null; planEndsAt?: string | null; cpf?: string | null; birthDate?: string | null; address?: string | null; controlIdUserId?: number | null; controlIdGatewayId?: string | null; controlIdSyncStatus?: string | null; faceEnrolled?: boolean };
        return { registrationFee: item.data().registrationFee, id: item.id, name: data.name ?? "Aluno sem nome", email: data.email ?? null, loginEmail: data.loginEmail ?? null, username: data.username ?? null, loginMethod: data.loginMethod ?? null, phone: data.phone ?? null, plan: data.plan ?? null, planId: data.planId ?? null, discountType: data.discountType === "amount" || data.discountType === "percent" ? data.discountType : null, discountValue: Number(data.discountValue ?? 0), firstDueDate: data.firstDueDate ?? null, planStartedAt: data.planStartedAt ?? null, planEndsAt: data.planEndsAt ?? null, cpf: data.cpf ?? null, birthDate: data.birthDate ?? null, address: data.address ?? null, controlIdUserId: Number.isInteger(data.controlIdUserId) ? Number(data.controlIdUserId) : null, controlIdGatewayId: data.controlIdGatewayId ?? null, controlIdSyncStatus: data.controlIdSyncStatus ?? null, faceEnrolled: data.faceEnrolled === true };
      }));
    }, () => setPendingStudents([]));
    const unsubscribePlans = onSnapshot(collection(db, "academies", access.academyId, "plans"), (snapshot) => {
      setPlans(snapshot.docs.map((plan) => {
        const data = plan.data() as { name?: string; price?: number; interval?: string; active?: boolean; registrationFee?: number; weeklyVisitLimit?: number | null; dailyEntryLimit?: number | null; allowedWeekdays?: unknown };
        return { id: plan.id, name: data.name ?? "Plano sem nome", price: Number(data.price ?? 0), interval: data.interval ?? "Mensal", registrationFee: Number(data.registrationFee ?? 0), weeklyVisitLimit: data.weeklyVisitLimit ?? null, dailyEntryLimit: data.dailyEntryLimit ?? 1, allowedWeekdays: Array.isArray(data.allowedWeekdays) ? data.allowedWeekdays.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6) : [], active: data.active !== false };
      }));
    }, (error) => console.error("Não foi possível carregar os planos.", error));
    return () => { unsubscribeStudents(); unsubscribeMembers(); unsubscribeTeachers(); unsubscribePending(); unsubscribePlans(); unsubscribeCharges(); unsubscribeWorkouts(); unsubscribeAttendance(); unsubscribeExecutions(); };
  }, [access.academyId, access.role, access.userId]);

  useEffect(() => {
    if (!db || !functions || access.role !== "admin") {
      setPendingInvites([]);
      return;
    }
    const callableFunctions = functions;
    let cancelled = false;
    const loadPendingStudents = async () => {
      try {
        const result = await httpsCallable<{ academyId: string }, { ok: boolean; invites: Array<Partial<RegisteredStudent> & { id: string; name: string; pendingActivation: true; activationCodeId: string }> }>(callableFunctions, "listPendingStudentInvites")({ academyId: access.academyId });
        if (cancelled) return;
        setPendingInvites(result.data.invites.map((invite) => ({
          id: invite.id,
          name: invite.name,
          email: invite.email ?? null,
          loginEmail: invite.loginEmail ?? null,
          username: invite.username ?? null,
          loginMethod: invite.loginMethod ?? null,
          phone: invite.phone ?? null,
          cpf: invite.cpf ?? null,
          birthDate: invite.birthDate ?? null,
          plan: invite.plan ?? "Sem plano",
          registrationFee: invite.registrationFee, address: invite.address, discountType: invite.discountType, discountValue: invite.discountValue,
          planId: invite.planId ?? null,
          planPrice: invite.planPrice ?? null,
          weeklyVisitLimit: invite.weeklyVisitLimit ?? null,
          dailyEntryLimit: invite.dailyEntryLimit ?? 1,
          allowedWeekdays: invite.allowedWeekdays ?? [],
          planInterval: invite.planInterval ?? null,
          initialDueDate: invite.initialDueDate ?? null,
          planStartedAt: invite.planStartedAt ?? null,
          planEndsAt: invite.planEndsAt ?? null,
          anatomyProfile: invite.anatomyProfile === "feminino" ? "feminino" : "masculino",
          registrationStatus: invite.registrationStatus ?? "activation_pending",
          activationCodeId: invite.activationCodeId,
           controlIdUserId: invite.controlIdUserId ?? null,
           controlIdGatewayId: invite.controlIdGatewayId ?? null,
           controlIdSyncStatus: invite.controlIdSyncStatus ?? null,
           faceEnrolled: invite.faceEnrolled === true,
          activationExpiresAt: invite.activationExpiresAt ?? null,
          activationExpired: invite.activationExpired === true,
          pendingActivation: true,
          active: true,
        })));
      } catch (error) {
        if (!cancelled) {
          setPendingInvites([]);
          console.error("Não foi possível carregar convites de alunos pendentes.", error);
        }
      }
    };
    void loadPendingStudents();
    const refresh = () => void loadPendingStudents();
    window.addEventListener("orquestra-fit:directory-refresh", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("orquestra-fit:directory-refresh", refresh);
    };
  }, [access.academyId, access.role]);

  // Convites também aparecem na lista principal: quem não usa celular/app
  // continua sendo aluno da academia e pode receber treino impresso.
  const visibleDirectoryStudents = [...students, ...pendingInvites.filter((invite) => !students.some((student) => student.activationCodeId === invite.activationCodeId || student.id === invite.id))];
  // Convites antigos podem existir sem o espelho em pendingStudents.
  const waitingById = new Map<string, PendingStudent>();
  for (const invite of pendingInvites) {
    waitingById.set(invite.id, { id: invite.id, name: invite.name, phone: invite.phone ?? null, email: invite.email ?? null, loginEmail: invite.loginEmail ?? null,
      username: invite.username ?? null, loginMethod: invite.loginMethod ?? null,
      cpf: invite.cpf ?? null, birthDate: invite.birthDate ?? null, address: invite.address ?? null, plan: invite.plan,
      planId: invite.planId ?? null, registrationFee: invite.registrationFee, discountType: invite.discountType ?? null,
      discountValue: invite.discountValue ?? 0, firstDueDate: invite.initialDueDate ?? null, planStartedAt: invite.planStartedAt ?? null, planEndsAt: invite.planEndsAt ?? null, controlIdUserId: invite.controlIdUserId ?? null, controlIdGatewayId: invite.controlIdGatewayId ?? null, controlIdSyncStatus: invite.controlIdSyncStatus ?? null, faceEnrolled: invite.faceEnrolled === true });
  }
  for (const item of pendingStudents) waitingById.set(item.id, { ...item, registrationFee: item.registrationFee ?? waitingById.get(item.id)?.registrationFee });

  const studentProgram = (student: RegisteredStudent) => studentRankProgram[normalizeStudentRank(student.approvedRank)];
  const chargesForStudent = (student: RegisteredStudent) => directoryCharges.filter((charge) => chargeBelongsToStudent(charge, student));
  const paymentForStudent = (student: RegisteredStudent) => {
    const pending = chargesForStudent(student).filter((charge) => charge.status !== "paid").sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    if (!pending.length) return chargesForStudent(student).length ? "paid" : "none";
    const statuses = pending.map(chargeViewStatus);
    if (statuses.includes("overdue")) return "overdue";
    if (statuses.includes("dueSoon")) return "dueSoon";
    return "pending";
  };
  const visitsForStudent = (student: RegisteredStudent) => {
    const ids = new Set([student.id, student.userId].filter((value): value is string => Boolean(value)));
    const dates = new Set<string>();
    directoryAttendance.filter((item) => ids.has(item.studentId) && item.status !== "absent").forEach((item) => { if (item.date) dates.add(item.date); });
    directoryExecutions.filter((item) => ids.has(item.studentId)).forEach((item) => { const date = dateKeyFromValue(item.completedAt); if (date) dates.add(date); });
    return dates.size;
  };
  const workoutsForStudent = (student: RegisteredStudent) => directoryWorkouts.filter((workout) => workout.studentId === student.id || workout.studentId === student.userId || workout.studentUserId === student.userId || workout.studentRecordId === student.id);
  const nextWorkoutForStudent = (student: RegisteredStudent) => {
    const workouts = workoutsForStudent(student).sort(compareWorkoutsByCode);
    if (!workouts.length) return null;
    const studentIds = new Set([student.id, student.userId].filter((value): value is string => Boolean(value)));
    const lastExecution = directoryExecutions.filter((item) => studentIds.has(item.studentId)).sort((a, b) => workoutExecutionTime(b.completedAt) - workoutExecutionTime(a.completedAt))[0];
    const lastIndex = lastExecution ? workouts.findIndex((workout) => workout.id === lastExecution.workoutId) : -1;
    return workouts[(lastIndex + 1) % workouts.length];
  };
  const directoryPlans = [...new Set(visibleDirectoryStudents.map((student) => student.plan || "Sem plano"))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const programCounts = studentRankOrder.reduce<Record<string, number>>((counts, rank) => { const program = studentRankProgram[rank]; counts[program] = visibleDirectoryStudents.filter((student) => studentProgram(student) === program).length; return counts; }, {});
  const filteredStudents = sortByName(visibleDirectoryStudents.filter((student) => {
    const payment = paymentForStudent(student);
    const lifecycle = studentLifecycleStatus(student);
    const accessStatus = student.accessBlocked && lifecycle === "active" ? "blocked" : lifecycle;
    return matchesSearch(search, student.name, student.email, student.username, student.loginIdentifier, student.phone, student.cpf, student.plan, studentProgram(student)) &&
      (programFilter === "Todos" || studentProgram(student) === programFilter) &&
      (planFilter === "Todos" || (student.plan || "Sem plano") === planFilter) &&
      (billingFilter === "Todos" || payment === billingFilter) &&
      (accessFilter === "Todos" ? lifecycle !== "archived" : accessStatus === accessFilter);
  }));
  const waitingStudents = Array.from(waitingById.values()).filter((item) => !claimedCodes.has(item.id) && matchesSearch(search, item.name, item.email, item.username, item.phone, item.cpf, item.plan));
  useEffect(() => {
    // Limpeza de segurança: se o aluno já ativou e o registro não saiu, a gestão remove.
    if (!db || access.role !== "admin") return;
    const firestore = db;
    pendingStudents.filter((item) => claimedCodes.has(item.id)).forEach((item) => {
      // Leva para o cadastro do aluno o que a gestão completou no pré-cadastro e só então remove o registro.
      const updates: Record<string, unknown> = Object.fromEntries(Object.entries({ phone: item.phone, email: item.email, cpf: item.cpf, birthDate: item.birthDate, address: item.address }).filter(([, value]) => value !== null && value !== ""));
      if (item.controlIdUserId !== null) {
        updates.controlIdUserId = item.controlIdUserId;
        updates.controlIdGatewayId = item.controlIdGatewayId ?? null;
        updates.controlIdSyncStatus = item.controlIdSyncStatus === "synced" ? "synced" : "pending_confirmation";
        updates.faceEnrolled = item.faceEnrolled === true;
      }
      const batch = writeBatch(firestore);
      if (Object.keys(updates).length) batch.update(doc(firestore, "academies", access.academyId, "students", claimedCodes.get(item.id)!), updates);
      batch.delete(doc(firestore, "academies", access.academyId, "pendingStudents", item.id));
      void batch.commit().catch(() => undefined);
    });
  }, [pendingStudents, claimedCodes, access.academyId, access.role]);
  async function cancelInvitation(item: PendingStudent) {
    if (!db || !window.confirm(`Cancelar o convite de ${item.name}? O código deixa de funcionar. Cobranças já lançadas continuam no Financeiro.`)) return;
    const batch = writeBatch(db);
    batch.delete(doc(db, "academies", access.academyId, "pendingStudents", item.id));
    batch.delete(doc(db, "accessCodes", item.id));
    try {
      await batch.commit();
      onFeedback("Convite cancelado.");
      setPendingInvites((current) => current.filter((invite) => invite.id !== item.id));
    } catch {
      onFeedback("Não foi possível cancelar o convite agora.");
    }
  }
  const selectedStudent = visibleDirectoryStudents.find((student) => student.id === selectedId) ?? null;
  const selectedStudentUserId = selectedStudent?.userId ?? "";
  const selectedStudentActivationCode = selectedStudent?.activationCodeId ?? "";
  const selectedStudentActivationPending = Boolean(selectedStudent && (selectedStudent.pendingActivation || selectedStudent.registrationStatus === "activation_pending" || selectedStudent.registrationStatus === "pending_completion"));
  const canAccessStudentMessages = access.role === "admin" || (access.role === "teacher" && selectedStudent?.teacherId === access.userId);
  const activationCodeExpired = Boolean(selectedStudentActivationPending && (selectedStudent?.activationExpired || (selectedStudent?.activationExpiresAt && new Date(selectedStudent.activationExpiresAt).getTime() <= presenceNow)));
  async function regenerateActivationCode() {
    if (!selectedStudentActivationPending || !selectedStudent?.activationCodeId || !functions) return;
    if (!activationCodeExpired && selectedStudent.activationExpiresAt) {
      onFeedback(`O código ainda é válido até ${formatDate(selectedStudent.activationExpiresAt)}.`);
      return;
    }
    setRegeneratingActivationCode(true);
    try {
      const result = await httpsCallable<Record<string, unknown>, { ok: boolean; codeId: string; expiresAt: string }>(functions, "regenerateStudentInvitation")({ academyId: access.academyId, codeId: selectedStudent.activationCodeId });
      try { await navigator.clipboard?.writeText(result.data.codeId); } catch { /* o código continua visível no feedback */ }
      setSelectedId(result.data.codeId);
      if (typeof window !== "undefined") window.dispatchEvent(new Event("orquestra-fit:directory-refresh"));
      onFeedback(`Novo código ${result.data.codeId} gerado e copiado. Válido por 5 dias.`);
    } catch (error) {
      onFeedback(withErrorReference("Não foi possível gerar um novo código agora.", error));
    } finally {
      setRegeneratingActivationCode(false);
    }
  }
  const activationCodeCard = access.role === "admin" && selectedStudentActivationPending && selectedStudent?.activationCodeId ? <section className="student-activation-code-card" aria-label="Código de ativação do aluno"><div><small>CÓDIGO DE ATIVAÇÃO</small><code>{selectedStudent.activationCodeId}</code><span>{activationCodeExpired ? "Código expirado. Gere outro para o aluno." : selectedStudent.activationExpiresAt ? `Válido até ${formatDate(selectedStudent.activationExpiresAt)}` : "Código aguardando confirmação"}</span></div><div><button type="button" onClick={() => void navigator.clipboard?.writeText(selectedStudent.activationCodeId!).then(() => onFeedback("Código de ativação copiado."))}><Copy size={15} /> Copiar código</button><button type="button" onClick={() => void regenerateActivationCode()} disabled={regeneratingActivationCode || !activationCodeExpired} title={activationCodeExpired ? "Gerar um novo código de ativação" : "Disponível quando o código atual expirar"}><RefreshCw size={15} /> {regeneratingActivationCode ? "Gerando…" : "Gerar novo código"}</button></div></section> : null;
  const selectedStudentRank = normalizeStudentRank(selectedStudent?.approvedRank);
  const selectedStudentRankIndex = studentRankOrder.indexOf(selectedStudentRank);
  const nextStudentRank = studentRankOrder[selectedStudentRankIndex + 1];
  const isStudentOnline = (student: RegisteredStudent) => {
    const member = studentPresence.find((item) => item.id === student.userId || item.id === student.id || item.userId === student.userId);
    const lastSeen = member ? firestoreDate(member.lastSeenAt) : null;
    return Boolean(student.active !== false && member?.active !== false && lastSeen && lastSeen.getTime() >= presenceNow - 5 * 60 * 1000);
  };

  // A lista de alunos chega de novo a cada mudança no banco (ex.: entrada na catraca).
  // Enquanto a gestão edita o mesmo aluno, não sobrescreve o que ela está digitando.
  const editorHydratedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedStudent) { editorHydratedIdRef.current = null; return; }
    if (editingStudent && editorHydratedIdRef.current === selectedStudent.id) return;
    if (editorHydratedIdRef.current !== selectedStudent.id) setFinancialOpen(false);
    editorHydratedIdRef.current = selectedStudent.id;
    resetStudentEditorForm(selectedStudent);
  }, [selectedStudent, editingStudent]);

  useEffect(() => {
    if (!selectedStudent || editBillingHydratedRef.current === selectedStudent.id || studentCharges.length === 0) return;
    const monthlyCharge = studentCharges.find((charge) => charge.chargeType === "monthly" || (!charge.chargeType && !isRegistrationCharge(charge)));
    const feeCharge = studentCharges.find((charge) => isRegistrationCharge(charge));
    setEditBilling(enrollmentFormFromCharges(selectedStudent.registrationFee ?? 0, monthlyCharge, feeCharge));
    editBillingHydratedRef.current = selectedStudent.id;
  }, [selectedStudent, studentCharges]);

  useEffect(() => {
    if (!db || !selectedId) {
      if (!selectedId) {
        setStudentWorkouts([]); setStudentAssessments([]); setStudentCharges([]); setStudentExecutions([]); setStudentAttendance([]); setStudentFeedback([]); setStudentMessages([]); setFinancialOpen(false);
        return;
      }
      setStudentWorkouts(readLocalCollection<WorkoutRecord>(access.academyId, "workouts").filter((item) => item.studentId === selectedId && item.status === "published"));
      setStudentAssessments(readLocalCollection<AssessmentRecord>(access.academyId, "assessments").filter((item) => item.studentId === selectedId).sort((a, b) => b.date.localeCompare(a.date)));
      setStudentCharges(access.role === "admin" ? readLocalCollection<MonthlyCharge>(access.academyId, "monthlyCharges").filter((item) => activeCharge(item) && chargeBelongsToStudent(item, { id: selectedId, userId: selectedStudentUserId || null, activationCodeId: selectedStudentActivationCode || null })) : []);
      setStudentExecutions([]);
      setStudentAttendance(readLocalCollection<AttendanceRecord>(access.academyId, "attendance").filter((item) => item.studentId === selectedId));
      setStudentFeedback(readLocalCollection<WorkoutFeedbackRecord>(access.academyId, "workoutFeedback").filter((item) => item.studentId === selectedId).sort((a, b) => (workoutExecutionTime(a.createdAt as WorkoutExecution["completedAt"]) - workoutExecutionTime(b.createdAt as WorkoutExecution["completedAt"]))).reverse());
      setStudentMessages(canAccessStudentMessages ? readLocalCollection<InternalMessage>(access.academyId, "messages").filter((item) => item.studentId === selectedId) : []);
      return;
    }
    const unsubscribeWorkouts = onSnapshot(query(collection(db, "academies", access.academyId, "workouts"), where("studentId", "==", selectedId)), (snapshot) => {
      setStudentWorkouts(snapshot.docs.map((item) => { const data = item.data() as Omit<WorkoutRecord, "id">; return { id: item.id, ...data, exerciseIds: data.exerciseIds ?? [], exerciseDetails: data.exerciseDetails ?? [], status: (data.status === "draft" ? "draft" : "published") as WorkoutRecord["status"] }; }).filter((item) => item.status === "published"));
    });
    const unsubscribeAssessments = onSnapshot(query(collection(db, "academies", access.academyId, "assessments"), where("studentId", "==", selectedId)), (snapshot) => {
      setStudentAssessments(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<AssessmentRecord, "id">) })).sort((a, b) => b.date.localeCompare(a.date)));
    });
    const unsubscribeCharges = access.role === "admin" ? (() => {
      const chargesRef = collection(db, "academies", access.academyId, "monthlyCharges");
      const studentIds = Array.from(new Set([selectedId, selectedStudentUserId, selectedStudentActivationCode].filter(Boolean)));
      const rowsByIdentity = new Map<string, MonthlyCharge[]>();
      const normalizeCharges = (snapshot: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) => snapshot.docs.map((item) => {
        const data = item.data() as Omit<MonthlyCharge, "id">;
        return { id: item.id, ...data, amount: Number(data.amount ?? 0), status: (data.status === "paid" ? "paid" : "pending") as MonthlyCharge["status"] };
      }).filter(activeCharge);
      const publishCharges = () => {
        const merged = new Map<string, MonthlyCharge>();
        rowsByIdentity.forEach((rows) => rows.forEach((row) => merged.set(row.id, row)));
        setStudentCharges([...merged.values()].sort((a, b) => a.dueDate.localeCompare(b.dueDate)));
      };
      const unsubscribers: Array<() => void> = [];
      if (studentIds.length) {
        unsubscribers.push(onSnapshot(query(chargesRef, where("studentId", "in", studentIds)), (snapshot) => {
          rowsByIdentity.set("studentId", normalizeCharges(snapshot));
          publishCharges();
        }, (error) => console.error("Não foi possível carregar os lançamentos do aluno por identificador.", error)));
      }
      if (selectedStudentActivationCode) {
        unsubscribers.push(onSnapshot(query(chargesRef, where("accessCodeId", "==", selectedStudentActivationCode)), (snapshot) => {
          rowsByIdentity.set("accessCodeId", normalizeCharges(snapshot));
          publishCharges();
        }, (error) => console.error("Não foi possível carregar os lançamentos vinculados ao convite.", error)));
      }
      return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
    })() : () => setStudentCharges([]);
    const unsubscribeExecutions = onSnapshot(query(collection(db, "academies", access.academyId, "workoutExecutions"), where("studentId", "==", selectedId)), (snapshot) => {
      setStudentExecutions(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<WorkoutExecution, "id">) })).sort((a, b) => workoutExecutionTime(b.completedAt) - workoutExecutionTime(a.completedAt)));
    });
    const unsubscribeAttendance = onSnapshot(query(collection(db, "academies", access.academyId, "attendance"), where("studentId", "==", selectedId)), (snapshot) => {
      setStudentAttendance(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<AttendanceRecord, "id">) })).sort((a, b) => b.date.localeCompare(a.date)));
    });
    const unsubscribeFeedback = onSnapshot(query(collection(db, "academies", access.academyId, "workoutFeedback"), where("studentId", "==", selectedId)), (snapshot) => {
      setStudentFeedback(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<WorkoutFeedbackRecord, "id">) })).sort((a, b) => workoutExecutionTime(b.createdAt as WorkoutExecution["completedAt"]) - workoutExecutionTime(a.createdAt as WorkoutExecution["completedAt"])));
    });
    const unsubscribeMessages = canAccessStudentMessages ? onSnapshot(query(collection(db, "academies", access.academyId, "messages"), where("studentId", "==", selectedId)), (snapshot) => {
      setStudentMessages(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<InternalMessage, "id">) })).sort((a, b) => (firestoreDate(b.createdAt)?.getTime() ?? 0) - (firestoreDate(a.createdAt)?.getTime() ?? 0)));
    }) : () => setStudentMessages([]);
    return () => { unsubscribeWorkouts(); unsubscribeAssessments(); unsubscribeCharges(); unsubscribeExecutions(); unsubscribeAttendance(); unsubscribeFeedback(); unsubscribeMessages(); };
  }, [access.academyId, access.role, access.userId, canAccessStudentMessages, selectedId, selectedStudentUserId, selectedStudentActivationCode]);

  useEffect(() => {
    if (db || !selectedId) return;
    const syncLocalStudentDetails = () => {
      setStudentMessages(readLocalCollection<InternalMessage>(access.academyId, "messages").filter((item) => item.studentId === selectedId));
      setStudentAttendance(readLocalCollection<AttendanceRecord>(access.academyId, "attendance").filter((item) => item.studentId === selectedId));
      setStudentExecutions(readLocalCollection<WorkoutExecution>(access.academyId, "workoutExecutions").filter((item) => item.studentId === selectedId).sort((a, b) => workoutExecutionTime(b.completedAt) - workoutExecutionTime(a.completedAt)));
      setStudentFeedback(readLocalCollection<WorkoutFeedbackRecord>(access.academyId, "workoutFeedback").filter((item) => item.studentId === selectedId).sort((a, b) => workoutExecutionTime(b.createdAt as WorkoutExecution["completedAt"]) - workoutExecutionTime(a.createdAt as WorkoutExecution["completedAt"])));
    };
    window.addEventListener("orquestra-fit:collection-updated", syncLocalStudentDetails);
    return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocalStudentDetails);
  }, [access.academyId, selectedId]);

  async function saveStudent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (access.role !== "admin") { onFeedback("Somente a gestão pode alterar dados pessoais do aluno."); return; }
    if (!selectedStudent || !editName.trim()) { onFeedback("Informe o nome completo do aluno."); return; }
    if (editName.trim().length < 2) { onFeedback("Informe o nome completo do aluno."); return; }
    if (!validEmail(editEmail.trim())) { onFeedback("Informe um e-mail válido ou deixe o campo vazio."); return; }
    const normalizedLoginUsername = normalizeUsername(editLoginUsername);
    const currentLoginMethod = selectedStudent.loginMethod ?? (selectedStudent.username ? "username" : selectedStudent.email ? "email_password" : "username");
    // Quem entra por CPF não tem usuário nem e-mail de acesso. Se a gestão não
    // mexeu no login, isso não pode impedir de salvar o restante do cadastro.
    const loginUntouched = !selectedStudent.pendingActivation && editLoginMethod === currentLoginMethod && editLoginUsername === (selectedStudent.username ?? "") &&
      editLoginEmail === (currentLoginMethod === "username" ? "" : selectedStudent.loginIdentifier ?? selectedStudent.email ?? "");
    if (!loginUntouched && editLoginMethod === "username" && !/^[a-z0-9][a-z0-9._-]{2,30}$/.test(normalizedLoginUsername)) { onFeedback("Informe um usuário de 3 a 31 caracteres, sem espaços ou acentos."); return; }
    if (!loginUntouched && editLoginMethod !== "username" && !validEmail(editLoginEmail.trim())) { onFeedback("Informe um e-mail válido para o acesso."); return; }
    const currentLoginIdentifier = selectedStudent.loginIdentifier ?? selectedStudent.username ?? selectedStudent.email ?? "";
    const nextLoginIdentifier = editLoginMethod === "username" ? normalizedLoginUsername : editLoginEmail.trim().toLowerCase();
    const loginChanged = !loginUntouched && (currentLoginMethod !== editLoginMethod || currentLoginIdentifier.toLowerCase() !== nextLoginIdentifier);
    const selectedBillingPlan = plans.find((plan) => plan.id === editPlan) ?? null;
    const planChanges = editPlan !== selectedStudent.planId ? {
      planId: selectedBillingPlan?.id ?? null,
      planPrice: selectedBillingPlan?.price ?? null,
      planInterval: selectedBillingPlan?.interval ?? null,
      weeklyVisitLimit: selectedBillingPlan?.weeklyVisitLimit ?? null,
      dailyEntryLimit: selectedBillingPlan?.dailyEntryLimit ?? 1,
      allowedWeekdays: selectedBillingPlan?.allowedWeekdays ?? [],
    } : {};
    const nextDiscount = normalizeDiscount(editDiscountType, editDiscountValue.replace(",", "."));
    const billingProblem = enrollmentError(editBilling, editMonthly);
    if (billingProblem) { onFeedback(billingProblem); return; }

    if (editDiscountType && !nextDiscount) { onFeedback("Informe o valor do desconto ou escolha Sem desconto."); return; }
    const dateProblem = missingDateField([["Data de nascimento", editBirthDate, Boolean(selectedStudent.birthDate)], ["Início do plano", editStart, Boolean(editPlan)], ["Fim do plano / vencimento", editDue, Boolean(editPlan)]])
      ?? invalidDateField([["Data de nascimento", editBirthDate], ["Início do plano", editStart], ["Fim do plano / vencimento", editDue]])
      ?? planDatesProblem(editPlan ? editStart : "", editDue);
    if (dateProblem) { onFeedback(dateProblem); return; }
    if (!db) {
      const nextStudents = students.map((student) => student.id === selectedStudent.id ? { ...student, name: capitalizeName(editName.trim()), email: editEmail.trim() || null, username: editLoginMethod === "username" ? normalizedLoginUsername : null, loginMethod: editLoginMethod, loginIdentifier: editLoginMethod === "username" ? normalizedLoginUsername : editLoginEmail.trim().toLowerCase(), phone: editPhone.trim() || null, cpf: editCpf.trim() || null, birthDate: editBirthDate || null, plan: selectedBillingPlan?.name ?? selectedStudent.plan, planStartedAt: editStart || null, planEndsAt: editDue || null, initialDueDate: editDue || null, nextBillingDate: editDue || null, ...planChanges, discountType: nextDiscount?.type ?? null, discountValue: nextDiscount?.value ?? 0, teacherId: editTeacherId || null, anatomyProfile: editAnatomyProfile, controlIdAccessUnlimited: editControlIdAccessUnlimited } : student);
      setStudents(nextStudents);
      writeLocalCollection(access.academyId, "students", nextStudents);
      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "student_updated", label: "Cadastro de aluno atualizado", details: selectedStudent.name });
      onFeedback("Dados do aluno atualizados no modo local.");
      return;
    }
    setSaving(true);
    try {
      const personalData = {
        name: capitalizeName(editName.trim()),
        email: editEmail.trim() || null,
        phone: editPhone.trim() || null,
        cpf: editCpf.trim() || null,
        birthDate: editBirthDate || null,
      };
      if (!functions) throw new Error("Serviço financeiro indisponível.");
      const saved = await httpsCallable<Record<string, unknown>, { planDifference?: number; planEndsAt?: string | null; dueDateMoved?: boolean; nameSynced?: boolean }>(functions, "updatePendingStudent")({
        ...personalData, academyId: access.academyId, ...(selectedStudent.pendingActivation ? { codeId: selectedStudent.activationCodeId ?? selectedStudent.id, loginMethod: editLoginMethod, username: editLoginMethod === "username" ? normalizedLoginUsername : null, loginEmail: editLoginMethod === "username" ? null : editLoginEmail.trim().toLowerCase() } : { studentId: selectedStudent.id }), teacherId: editTeacherId || null, anatomyProfile: editAnatomyProfile,
        planId: selectedBillingPlan?.id ?? selectedStudent.planId ?? null, planStartedAt: editStart || null, planEndsAt: editDue || null, firstDueDate: editDue || null,
        discountType: nextDiscount?.type ?? null, discountValue: nextDiscount?.value ?? 0,
        ...enrollmentPayload(editBilling, editMonthly),
        controlIdAccessUnlimited: editControlIdAccessUnlimited,
      });
      if (selectedStudent.pendingActivation && typeof window !== "undefined") window.dispatchEvent(new Event("orquestra-fit:directory-refresh"));
      if (loginChanged && !selectedStudent.pendingActivation) await httpsCallable(functions, "updateStudentLogin")({
        academyId: access.academyId,
        studentId: selectedStudent.id,
        loginMethod: editLoginMethod,
        username: editLoginMethod === "username" ? normalizedLoginUsername : null,
        loginEmail: editLoginMethod === "username" ? null : editLoginEmail.trim().toLowerCase(),
        contactEmail: editEmail.trim() || null,
      });
      setEditBilling(enrollmentForm(enrollmentPayload(editBilling, editMonthly).registrationFee));

      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "student_updated", label: "Cadastro de aluno atualizado", details: selectedStudent.name });
      const planDifference = Number(saved.data?.planDifference ?? 0);
      // Só confirma a data que o servidor devolveu como gravada.
      const savedDue = saved.data?.planEndsAt;
      if (editPlan && savedDue !== undefined && savedDue !== editDue) throw new Error("O vencimento não foi gravado. Tente salvar novamente.");
      const dueNote = editPlan && savedDue ? ` Vencimento: ${formatDate(savedDue)}${saved.data?.dueDateMoved ? ", mensalidade em aberto atualizada no Financeiro" : ""}.` : "";
      const nameNote = saved.data?.nameSynced === false ? " O nome ainda pode aparecer antigo em treinos e presenças." : "";
      onFeedback((planDifference > 0 ? `Plano trocado. Diferença de ${moneyBRL(planDifference)} lançada no Financeiro.` : "Dados do aluno atualizados.") + dueNote + nameNote);
    } catch (error) {
      onFeedback(withErrorReference(error instanceof Error ? error.message : "Não foi possível atualizar este aluno.", error));

    } finally {
      setSaving(false);
    }
  }

  async function toggleStudent() {
    if (!selectedStudent) return;
    if (selectedStudent.pendingActivation) { onFeedback("Este aluno ainda não ativou o acesso. Para tirá-lo da lista, use “Cancelar convite” no cadastro pendente."); return; }
    const restoringArchived = selectedStudent.archived === true;
    if (!db) {
      const nextStudents = students.map((student) => student.id === selectedStudent.id ? { ...student, active: restoringArchived ? true : selectedStudent.active === false, archived: restoringArchived ? false : student.archived, registrationStatus: restoringArchived ? "active" : selectedStudent.active === false ? "active" : "inactive" } : student);
      setStudents(nextStudents);
      writeLocalCollection(access.academyId, "students", nextStudents);
      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "student_access_updated", label: restoringArchived || selectedStudent.active === false ? "Cadastro do aluno reativado" : "Acesso do aluno suspenso", details: selectedStudent.name });
      onFeedback(restoringArchived || selectedStudent.active === false ? "Cadastro do aluno reativado no modo local." : "Acesso do aluno suspenso no modo local.");
      return;
    }
    try {
      await updateDoc(doc(db, "academies", access.academyId, "students", selectedStudent.id), restoringArchived ? { active: true, archived: false, registrationStatus: "active", archivedAt: null, archivedBy: null } : { active: selectedStudent.active === false, registrationStatus: selectedStudent.active === false ? "active" : "inactive" });
      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "student_access_updated", label: restoringArchived || selectedStudent.active === false ? "Cadastro do aluno reativado" : "Acesso do aluno suspenso", details: selectedStudent.name });
      onFeedback(restoringArchived || selectedStudent.active === false ? "Cadastro do aluno reativado." : "Acesso do aluno suspenso.");
    } catch {
      onFeedback("Não foi possível alterar o acesso do aluno.");
    }
  }

  function openStudentEditor() {
    if (access.role !== "admin" || !selectedStudent) return;
    setStudentEditTab("info");
    setEditingStudent(true);
  }

  function resetStudentEditorForm(student: RegisteredStudent | null) {
    if (!student) return;
    const currentLoginMethod = student.loginMethod ?? (student.username ? "username" : student.email ? "email_password" : "username");
    setEditName(student.name);
    setEditEmail(student.email ?? "");
    setEditLoginMethod(currentLoginMethod);
    setEditLoginUsername(student.username ?? "");
    setEditLoginEmail(currentLoginMethod === "username" ? "" : student.loginIdentifier ?? student.email ?? "");
    setEditPhone(student.phone ?? "");
    setEditCpf(maskCpf(student.cpf ?? ""));
    setEditBirthDate(student.birthDate ?? "");
    setEditPlan(student.planId ?? "");
    setEditBilling(enrollmentForm(student.registrationFee));
    setEditStart(student.planStartedAt ?? student.joinedAt ?? todayIso());
    setEditDue(student.planEndsAt ?? student.initialDueDate ?? todayIso());
    setEditEndManual(Boolean(student.planEndsAt));
    setEditDiscountType(student.discountType ?? "");
    setEditDiscountValue(student.discountValue ? String(student.discountValue).replace(".", ",") : "");
    setEditTeacherId(student.teacherId ?? "");
    setEditAnatomyProfile(student.anatomyProfile === "feminino" ? "feminino" : "masculino");
    setEditControlIdAccessUnlimited(student.controlIdAccessUnlimited === true);
    setShowPasswordReset(false);
    setTemporaryPassword("");
    setPasswordResetComplete(false);
  }

  function closeStudentEditor() {
    resetStudentEditorForm(selectedStudent);
    setEditingStudent(false);
    setStudentEditTab("info");
    if (studentEditDetailsRef.current) studentEditDetailsRef.current.open = false;
  }

  async function archiveStudent() {
    if (!selectedStudent || access.role !== "admin") return;
    if (!window.confirm(`Remover ${selectedStudent.name} da lista? O histórico será preservado e o CPF será liberado para um novo cadastro.`)) return;
    try {
      if (!db) {
        const nextStudents = students.map((student) => student.id === selectedStudent.id ? { ...student, active: false, archived: true, registrationStatus: "archived", cpf: null } : student);
        setStudents(nextStudents);
        writeLocalCollection(access.academyId, "students", nextStudents);
      } else {
        if (!functions) throw new Error("Serviço seguro indisponível.");
        await httpsCallable(functions, "archiveStudent")({ academyId: access.academyId, studentId: selectedStudent.pendingActivation ? (selectedStudent.activationCodeId ?? selectedStudent.id) : selectedStudent.id });
      }
      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "student_archived", label: "Aluno removido da lista", details: selectedStudent.name });
      closeStudentEditor();
      setSelectedId(null);
      onFeedback("Cadastro arquivado. O histórico foi preservado e o CPF foi liberado para correção ou novo cadastro.");
    } catch {
      onFeedback("Não foi possível remover este aluno da lista.");
    }
  }

  async function releaseFinancialAccess() {
    if (!selectedStudent || access.role !== "admin") return;
    setReleasingAccess(true);
    try {
      const overdueChargeIds = studentCharges.filter((charge) => charge.chargeType === "monthly" && charge.status !== "paid" && chargeViewStatus(charge) === "overdue").map((charge) => charge.id);
      if (!db) {
        const nextStudents = students.map((student) => student.id === selectedStudent.id ? { ...student, accessBlocked: false, accessOverrideChargeIds: overdueChargeIds } : student);
        setStudents(nextStudents);
        writeLocalCollection(access.academyId, "students", nextStudents);
      } else {
        const batch = writeBatch(db);
        batch.update(doc(db, "academies", access.academyId, "students", selectedStudent.id), { accessBlocked: false, accessBlockReason: null, accessOverrideChargeIds: overdueChargeIds, accessOverrideBy: access.userId, accessOverrideAt: serverTimestamp() });
        const memberId = selectedStudent.userId || selectedStudent.id;
        batch.set(doc(db, "academies", access.academyId, "members", memberId), { accessBlocked: false, accessBlockReason: null, accessOverrideChargeIds: overdueChargeIds, accessOverrideBy: access.userId, accessOverrideAt: serverTimestamp() }, { merge: true });
        await batch.commit();
      }
      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "financial_access_released", label: "Acesso liberado manualmente", details: selectedStudent.name });
      onFeedback("Acesso liberado manualmente. A próxima rotina automática poderá bloquear novamente se houver atraso.");
    } catch { onFeedback("Não foi possível liberar o acesso agora."); }
    finally { setReleasingAccess(false); }
  }

  async function approveNextStudentRank() {
    if (!selectedStudent || !nextStudentRank || !["admin", "teacher"].includes(access.role)) return;
    if (!window.confirm(`Confirmar a promoção de ${selectedStudent.name} de ${selectedStudentRank} para ${nextStudentRank}?`)) return;
    setApprovingRank(true);
    const approvedAt = new Date().toISOString();
    try {
      if (!db) {
        const nextStudents = students.map((student) => student.id === selectedStudent.id ? { ...student, approvedRank: nextStudentRank, rankApprovedAt: approvedAt, rankApprovedBy: access.userId } : student);
        setStudents(nextStudents);
        writeLocalCollection(access.academyId, "students", nextStudents);
      } else {
        await updateDoc(doc(db, "academies", access.academyId, "students", selectedStudent.id), { approvedRank: nextStudentRank, rankApprovedAt: serverTimestamp(), rankApprovedBy: access.userId });
      }
      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "student_rank_promoted", label: `Rank do aluno alterado para ${nextStudentRank}`, details: `${selectedStudent.name.slice(0, 110)} · ${selectedStudentRank} → ${nextStudentRank}` });
      onFeedback(`${selectedStudent.name} promovido(a) para ${nextStudentRank}. O rank e a borda da foto serão atualizados.`);
    } catch {
      onFeedback("Não foi possível registrar a promoção. Confira se o aluno está vinculado ao professor responsável.");
    } finally {
      setApprovingRank(false);
    }
  }

  async function sendInternalMessage() {
    if (!selectedStudent || !messageBody.trim()) {
      onFeedback("Escreva uma mensagem antes de enviar.");
      return;
    }
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    if (!db) {
      const message: InternalMessage = {
        id: `local-message-${crypto.randomUUID()}`,
        studentId: selectedStudent.id,
        senderId: access.userId,
        senderName: accountName(access.user.displayName, access.user.email),
        body: messageBody.trim(),
        createdAt: new Date().toISOString(),
        expiresAt: expiresAt.toISOString(),
      };
      const messages = readLocalCollection<InternalMessage>(access.academyId, "messages");
      writeLocalCollection(access.academyId, "messages", [message, ...messages]);
      setMessageBody("");
      onFeedback("Mensagem enviada ao aluno no modo local.");
      return;
    }
    setSendingMessage(true);
    try {
      await addDoc(collection(db, "academies", access.academyId, "messages"), { studentId: selectedStudent.id, senderId: access.userId, senderName: accountName(access.user.displayName, access.user.email), body: messageBody.trim(), createdAt: serverTimestamp(), expiresAt, read: false });
      setMessageBody(""); onFeedback("Mensagem enviada ao aluno.");
    } catch { onFeedback("Não foi possível enviar a mensagem."); }
    finally { setSendingMessage(false); }
  }

  function generateTemporaryPassword() {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const random = crypto.getRandomValues(new Uint32Array(12));
    const value = `${alphabet[random[0] % 24]}${alphabet[random[1] % 24]}${alphabet[random[2] % 24]}${alphabet[random[3] % 24]}-${random[4] % 10}${random[5] % 10}${random[6] % 10}${random[7] % 10}${alphabet[random[8] % alphabet.length]}${alphabet[random[9] % alphabet.length]}${random[10] % 10}${random[11] % 10}`;
    setTemporaryPassword(value);
  }

  async function resetStudentPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedStudent || !functions || access.role !== "admin") {
      onFeedback("A redefinição segura de senha estará disponível após ativar o serviço da academia.");
      return;
    }
    if (temporaryPassword.length < 10 || !/[A-Za-z]/.test(temporaryPassword) || !/\d/.test(temporaryPassword)) {
      onFeedback("Use uma senha de acesso com ao menos 10 caracteres, letras e números.");
      return;
    }
    setResettingPassword(true);
    try {
      await httpsCallable<{ academyId: string; targetUserId: string; newPassword: string }, { ok: boolean }>(functions, "resetMemberPassword")({ academyId: access.academyId, targetUserId: selectedStudent.id, newPassword: temporaryPassword });
      onFeedback("Senha de acesso redefinida. Copie e entregue ao aluno por um canal seguro; a senha não fica visível neste cadastro.");
      setPasswordResetComplete(true);
    } catch (error) {
      const code = (error as { code?: string }).code;
      onFeedback(withErrorReference(code === "functions/failed-precondition"
        ? "Esse aluno ainda não ativou o próprio acesso."
        : "Não foi possível redefinir a senha agora.", error));
    } finally {
      setResettingPassword(false);
    }
  }

  function toggleControlIdStudent(student: RegisteredStudent) {
    setSelectedControlIdStudents((current) => current.includes(student.id) ? current.filter((id) => id !== student.id) : [...current, student.id]);
  }

  async function syncSelectedStudentsWithControlId() {
    if (!functions) { onFeedback("O conector seguro da catraca ainda não está configurado."); return; }
    const selected = visibleDirectoryStudents.filter((student) => selectedControlIdStudents.includes(student.id));
    if (selected.length === 0) { onFeedback("Selecione ao menos um cadastro para sincronizar."); return; }
    setSyncingControlIdSelection(true);
    try {
      const sync = httpsCallable<{ academyId: string; studentId: string }, { ok: boolean; queued: number; registration: string }>(functions, "queueControlIdStudentSync");
      const results = await Promise.all(selected.map((student) => sync({ academyId: access.academyId, studentId: student.id })));
      const queued = results.filter((result) => result.data.queued > 0).length;
      setSelectedControlIdStudents([]);
      onFeedback(`${queued} aluno(s) enviados para sincronização. O status será atualizado quando a catraca confirmar.`);
    } catch (error) {
      const code = (error as { code?: string }).code;
      onFeedback(code === "functions/failed-precondition" ? "Pareie primeiro o computador conectado à catraca." : "Não foi possível sincronizar os alunos selecionados.");
    } finally { setSyncingControlIdSelection(false); }
  }

  async function syncAllStudentsWithControlId() {
    if (!functions) { onFeedback("O conector seguro da catraca ainda não está configurado."); return; }
    setSyncingControlIdSelection(true);
    try {
      const result = await httpsCallable<{ academyId: string }, { ok: boolean; students: number; teachers?: number; queued: number }>(functions, "queueControlIdAllStudentsSync")({ academyId: access.academyId });
      setSelectedControlIdStudents([]);
      const teacherMessage = result.data.teachers ? ` e ${result.data.teachers} professor(es)` : "";
      onFeedback(`${result.data.students} aluno(s)${teacherMessage} enviados para sincronização. O status será atualizado quando a catraca confirmar.`);
    } catch (error) {
      const code = (error as { code?: string }).code;
      onFeedback(code === "functions/failed-precondition" ? "Pareie primeiro o computador conectado à catraca." : "Não foi possível sincronizar os alunos agora.");
    } finally { setSyncingControlIdSelection(false); }
  }

  async function syncStudentWithControlId() {
    if (!selectedStudent || access.role !== "admin") return;
    if (!functions) { onFeedback("O conector seguro da catraca ainda não está configurado."); return; }
    setSyncingControlId(true);
    try {
      const result = await httpsCallable<{ academyId: string; studentId: string }, { ok: boolean; queued: number; registration: string }>(functions, "queueControlIdStudentSync")({ academyId: access.academyId, studentId: selectedStudent.id });
      onFeedback(`Aluno enfileirado para a catraca (${result.data.registration}). O computador dedicado concluirá a sincronização.`);
    } catch (error) {
      const code = (error as { code?: string }).code;
      onFeedback(code === "functions/failed-precondition" ? "Pareie primeiro o computador conectado à catraca." : "Não foi possível enfileirar o aluno para a catraca.");
    } finally {
      setSyncingControlId(false);
    }
  }

  async function linkExistingControlIdStudent() {
    if (!selectedStudent || access.role !== "admin") return;
    if (!functions) { onFeedback("O conector seguro da catraca ainda não está configurado."); return; }
    const value = window.prompt(`Informe o ID numérico do Control iD para ${selectedStudent.name}. Use esta opção apenas se o rosto já estiver cadastrado na catraca.`);
    if (value === null || !value.trim()) return;
    const controlIdUserId = Number(value.trim());
    if (!Number.isInteger(controlIdUserId) || controlIdUserId < 1) { onFeedback("Informe um ID numérico válido do Control iD."); return; }
    setSyncingControlId(true);
    try {
      await httpsCallable<{ academyId: string; studentId: string; controlIdUserId: number }, { ok: boolean; controlIdUserId: number }>(functions, "linkControlIdStudent")({ academyId: access.academyId, studentId: selectedStudent.id, controlIdUserId });
      onFeedback(`ID ${controlIdUserId} vinculado a ${selectedStudent.name}. A lista será atualizada automaticamente.`);
    } catch (error) {
      const code = (error as { code?: string }).code;
      onFeedback(code === "functions/already-exists" ? "Esse ID já está vinculado a outro aluno." : "Não foi possível vincular o usuário do Control iD.");
    } finally { setSyncingControlId(false); }
  }

  const financeStudentId = access.role === "admin" && financialOpen ? selectedStudent?.id ?? null : null;
  useEffect(() => {
    if (!financeStudentId) { setStudentSales([]); return; }
    if (!db) {
      setStudentSales(readLocalCollection<StudentSaleRecord>(access.academyId, "financialSales").filter((sale) => sale.studentId === financeStudentId));
      return;
    }
    let cancelled = false;
    getDocs(query(collection(db, "academies", access.academyId, "financialSales"), where("studentId", "==", financeStudentId)))
      .then((snapshot) => { if (!cancelled) setStudentSales(snapshot.docs.map((item) => { const data = item.data() as Partial<StudentSaleRecord>; return { id: item.id, studentId: financeStudentId, description: data.description ?? "Venda", amount: Number(data.amount ?? 0), paymentMethod: data.paymentMethod ?? null, date: data.date ?? "" }; })); })
      .catch(() => { if (!cancelled) setStudentSales([]); });
    return () => { cancelled = true; };
  }, [financeStudentId, access.academyId]);

  const orderedCharges = [...studentCharges].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const pendingCharges = orderedCharges.filter((charge) => charge.status !== "paid");
  const registrationCharge = orderedCharges.find(isRegistrationCharge);
  const entryDate = selectedStudent?.planStartedAt ?? selectedStudent?.joinedAt ?? orderedCharges[0]?.dueDate;
  // Tudo pago: o próximo vencimento é o do cadastro, não o do último recibo.
  const nextDueDate = pendingCharges[0]?.dueDate ?? selectedStudent?.nextBillingDate ?? selectedStudent?.planEndsAt ?? orderedCharges[orderedCharges.length - 1]?.dueDate;
  const financialStatus = pendingCharges.length === 0 && orderedCharges.length > 0 ? "Pagamentos em dia" : pendingCharges.some((charge) => chargeViewStatus(charge) === "overdue") ? "Há vencimento atrasado" : pendingCharges.length > 0 ? "Há cobrança pendente" : "Sem lançamentos";

  return (
    <div className={`workspace-content module-view${editingStudent ? " is-editing-student-view" : ""}`}>
      <section className="workspace-intro">
        <div><span>RELACIONAMENTO · GESTÃO</span><h2>Alunos</h2></div>
        {onNewStudent && <button onClick={onNewStudent}><Plus /> Novo aluno</button>}
      </section>
      <section className={`directory-layout${editingStudent ? " is-editing-student" : ""}`}>
        <article className="workspace-panel directory-panel">
          <header><div><span>CADASTROS DA ACADEMIA</span><h3>{filteredStudents.length} de {visibleDirectoryStudents.length} alunos</h3></div>{access.role === "admin" && <div className="directory-controlid-actions compact-actions"><small className="compact-actions-note">{selectedControlIdStudents.length ? `${selectedControlIdStudents.length} selecionado(s)` : "Marque alunos para sincronizar"}</small><button type="button" onClick={() => void syncSelectedStudentsWithControlId()} disabled={syncingControlIdSelection || selectedControlIdStudents.length === 0}>{syncingControlIdSelection ? "Sincronizando..." : "Sincronizar selecionados"}</button><button type="button" onClick={() => void syncAllStudentsWithControlId()} disabled={syncingControlIdSelection || (visibleDirectoryStudents.length === 0 && teachers.length === 0)}>{syncingControlIdSelection ? "Aguarde..." : "Sincronizar todos (alunos + professores)"}</button></div>}</header>
          <div className="workspace-search"><Search /><input value={search} onChange={(event) => setSearch(event.target.value)} type="search" aria-label="Buscar por nome, login, CPF ou telefone" placeholder="Nome, e-mail, usuário, CPF ou telefone" /></div>
          {access.role === "admin" && <>
            <div className="student-program-counts" aria-label="Quantidade de alunos por programa">
              {studentRankOrder.map((rank) => { const program = studentRankProgram[rank]; return <button type="button" key={program} className={programFilter === program ? "active" : ""} onClick={() => setProgramFilter((current) => current === program ? "Todos" : program)}><span>{program}</span><b>{programCounts[program] ?? 0}</b></button>; })}
            </div>
            <details className="student-filters-toggle" open={programFilter !== "Todos" || planFilter !== "Todos" || billingFilter !== "Todos" || accessFilter !== "Todos" || undefined}><summary>Filtros{[planFilter, billingFilter, accessFilter].filter((value) => value !== "Todos").length ? ` · ${[planFilter, billingFilter, accessFilter].filter((value) => value !== "Todos").length} ativo(s)` : ""}</summary>
            <div className="student-directory-filters" aria-label="Filtros da lista de alunos">
              <label>Programa<select value={programFilter} onChange={(event) => setProgramFilter(event.target.value)}><option>Todos</option>{Object.values(studentRankProgram).filter((value, index, all) => all.indexOf(value) === index).map((program) => <option key={program}>{program}</option>)}</select></label>
              <label>Plano<select value={planFilter} onChange={(event) => setPlanFilter(event.target.value)}><option>Todos</option>{directoryPlans.map((plan) => <option key={plan}>{plan}</option>)}</select></label>
              <label>Mensalidade<select value={billingFilter} onChange={(event) => setBillingFilter(event.target.value)}><option value="Todos">Todas</option><option value="overdue">Vencida</option><option value="dueSoon">Vence em até 7 dias</option><option value="pending">Pendente</option><option value="paid">Em dia</option><option value="none">Sem cobrança</option></select></label>
              <label>Situação<select value={accessFilter} onChange={(event) => setAccessFilter(event.target.value)}><option value="Todos">Todas</option><option value="active">Ativo</option><option value="activation_pending">Ativação pendente</option><option value="pending_completion">Aguardando cadastro</option><option value="blocked">Financeiro bloqueado</option><option value="inactive">Inativo</option><option value="archived">Arquivado</option></select></label>
              {(programFilter !== "Todos" || planFilter !== "Todos" || billingFilter !== "Todos" || accessFilter !== "Todos" || search) && <button type="button" className="student-filter-clear" onClick={() => { setProgramFilter("Todos"); setPlanFilter("Todos"); setBillingFilter("Todos"); setAccessFilter("Todos"); setSearch(""); }}>Limpar filtros</button>}
            </div></details>
          </>}
          {access.role === "admin" && waitingStudents.length > 0 && <p className="directory-pending-note">{waitingStudents.length} cadastro(s) aguardando ativação aparecem na lista. Abra o aluno para editar, montar o treino e imprimir a ficha.</p>}
          <div className="directory-list">
            {filteredStudents.length === 0 ? <div className="directory-empty"><Users /><p>{visibleDirectoryStudents.length === 0 ? "Nenhum aluno cadastrado ainda." : "Nenhum aluno encontrado."}</p>{visibleDirectoryStudents.length === 0 && <><small className="directory-empty-hint">Cadastre o primeiro aluno para montar treinos, cobranças e avaliações.</small>{onNewStudent && <button type="button" className="directory-empty-cta" onClick={onNewStudent}><Plus /> Cadastrar primeiro aluno</button>}</>}</div> : filteredStudents.map((student) => (
              <button className={`${selectedId === student.id ? "directory-row selected" : "directory-row"}${access.role === "admin" ? " directory-row-admin" : ""}${student.pendingActivation ? " directory-row-pending" : ""}`} key={student.id} onClick={() => { closeStudentEditor(); setSelectedId(student.id); scrollToContent(".student-detail-panel", true); }}>
                {access.role === "admin" && <input className="directory-controlid-check" type="checkbox" checked={selectedControlIdStudents.includes(student.id)} aria-label={`Selecionar ${student.name} para sincronização`} onClick={(event) => event.stopPropagation()} onChange={() => toggleControlIdStudent(student)} />}
                <i>{student.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</i><span className="directory-row-main"><strong>{student.name}</strong><small>{student.email || "E-mail ainda não informado"}</small><small>{student.plan || "Sem plano"} · Programa {studentProgram(student)}</small><small>{student.pendingActivation ? `Cadastro disponível para treino impresso · app pendente${student.activationExpired ? " · código expirado" : ""}` : (() => { const workout = nextWorkoutForStudent(student); return workout ? `Próximo treino: ${displayWorkoutName(workout.name)}${workout.recommendedDay && workout.recommendedDay !== "Flexível" ? ` · ${workout.recommendedDay}` : ""}` : "Próximo treino: nenhum publicado"; })()}</small>{access.role === "admin" && <small className="directory-controlid-status">Catraca: {controlIdStudentStatus(student)}</small>}</span><span className="directory-row-meta"><em className={studentLifecycleStatus(student) !== "active" || student.accessBlocked ? "inactive" : ""}>{studentLifecycleLabel(studentLifecycleStatus(student))}</em>{access.role === "admin" && <><small className={`directory-billing-status ${paymentForStudent(student)}`}>{(() => { const payment = paymentForStudent(student); const next = chargesForStudent(student).filter((charge) => charge.status !== "paid").sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0]; return payment === "none" ? "Sem cobrança" : `${payment === "overdue" ? "Vencida" : payment === "dueSoon" ? "Vence em breve" : payment === "paid" ? "Em dia" : "Pendente"}${next ? ` · ${formatDate(next.dueDate)}` : ""}`; })()}</small><small className="directory-online"><Users size={11} />{visitsForStudent(student)} visitas · {student.pendingActivation ? "app pendente" : isStudentOnline(student) ? "online" : "offline"}</small></>}</span><ChevronRight />
              </button>
            ))}
          </div>
        </article>
        <aside className="workspace-panel student-detail-panel">
          {selectedStudent ? <>
            <header className="student-detail-header"><div><span>PERFIL DO ALUNO</span><h3>{selectedStudent.name}</h3><p className="student-profile-subtitle">{selectedStudent.email || "E-mail ainda não informado"}</p></div><div className="student-detail-header-actions"><button type="button" className="detail-secondary student-edit-trigger" onClick={openStudentEditor}><Pencil size={14} /> Editar cadastro</button><span className={studentLifecycleStatus(selectedStudent) !== "active" || selectedStudent.accessBlocked ? "detail-status inactive" : "detail-status"}>{selectedStudent.accessBlocked && studentLifecycleStatus(selectedStudent) === "active" ? "Financeiro bloqueado" : studentLifecycleLabel(studentLifecycleStatus(selectedStudent))}</span></div></header>
            <div className="student-profile-overview"><div><small>STATUS DO CADASTRO</small><strong>{selectedStudent.accessBlocked && studentLifecycleStatus(selectedStudent) === "active" ? "Financeiro bloqueado" : studentLifecycleLabel(studentLifecycleStatus(selectedStudent))}</strong></div><div><small>PLANO ATUAL</small><strong>{selectedStudent.plan}</strong></div><div><small>TREINOS ATIVOS</small><strong>{studentWorkouts.length}</strong></div><div><small>AVALIAÇÕES</small><strong>{studentAssessments.length}</strong></div><div><small>ÚLTIMO TREINO</small><strong>{studentExecutions[0] ? displayWorkoutName(studentExecutions[0].workoutName) : "Sem registro"}</strong></div></div>
             <StudentFrequency attendance={studentAttendance} executions={studentExecutions} />
             <StudentRankReviewPanel student={selectedStudent} workouts={studentWorkouts} executions={studentExecutions} canPromote={access.role === "admin" || access.role === "teacher"} saving={approvingRank} onPromote={() => void approveNextStudentRank()} />
            <div className="student-profile-sections"><section><span>PROGRAMA ATUAL</span>{studentWorkouts.length > 0 ? [...studentWorkouts].sort(compareWorkoutsByCode).slice(0, 3).map((workout) => <div className="student-profile-row" key={workout.id}><div><strong>{displayWorkoutName(workout.name)}</strong><small>{workout.exerciseIds.length} exercícios · publicado para o aluno</small></div><em>Ativo</em></div>) : <p className="student-profile-empty">Nenhum treino publicado ainda.</p>}</section><section><span>EVOLUÇÃO FÍSICA</span>{studentAssessments.length > 0 ? <div className="student-profile-metrics"><div><small>Peso atual</small><strong>{studentAssessments[0].weight} kg</strong></div><div><small>Altura</small><strong>{studentAssessments[0].height} cm</strong></div><div><small>Bíceps</small><strong>{studentAssessments[0].biceps ? `${studentAssessments[0].biceps} cm` : "Não informado"}</strong></div><div><small>Gordura</small><strong>{studentAssessments[0].bodyFat ? `${studentAssessments[0].bodyFat}%` : "Não informado"}</strong></div></div> : <p className="student-profile-empty">Nenhuma avaliação física registrada.</p>}</section><section><span>FINANCEIRO</span>{studentCharges.length > 0 ? <div className="student-profile-row"><div><strong>{studentCharges.filter((charge) => charge.status !== "paid").length > 0 ? "Há cobrança pendente" : "Pagamentos em dia"}</strong><small>{studentCharges.length} cobrança(s) · próxima: {formatDate(studentCharges[0].dueDate)}</small></div><em>{studentCharges.filter((charge) => charge.status !== "paid").length > 0 ? "Acompanhar" : "Regular"}</em></div> : <p className="student-profile-empty">Nenhuma cobrança registrada.</p>}</section></div>
            {activationCodeCard}
            <div className="student-profile-actions"><button type="button" onClick={() => onNavigate("Treinos", selectedStudent.id)}><Dumbbell size={15} /> Montar treino</button><button type="button" onClick={() => onNavigate("Avaliações", selectedStudent.id)}><Activity size={15} /> Nova avaliação</button>{access.role === "admin" && <><button type="button" className={financialOpen ? "is-open" : ""} onClick={() => setFinancialOpen((current) => !current)}><WalletCards size={15} /> {financialOpen ? "Ocultar financeiro" : "Ver financeiro"}</button><details className="student-more-options"><summary><MoreHorizontal size={15} /> Mais opções</summary><div className="published-actions-popover"><button type="button" onClick={() => void syncStudentWithControlId()} disabled={syncingControlId}><ShieldCheck size={15} /> {syncingControlId ? "Enfileirando…" : "Sincronizar catraca"}</button>{!selectedStudent.controlIdUserId && <button type="button" onClick={() => void linkExistingControlIdStudent()} disabled={syncingControlId}><ShieldCheck size={15} /> Vincular ID existente</button>}</div></details></>}</div>
            {access.role === "admin" && financialOpen && <section className="student-finance-inline"><header><div><span>CONDIÇÃO FINANCEIRA</span><strong>Resumo de {selectedStudent.name}</strong><small>Visão exclusiva deste cadastro; nenhuma navegação para o financeiro geral.</small></div><WalletCards /></header><div className="student-finance-grid"><div><small>Mês de entrada</small><strong>{formatMonth(entryDate)}</strong></div><div><small>Plano atual</small><strong>{selectedStudent.plan || "Sem plano"}</strong></div><div><small>Início do plano</small><strong>{selectedStudent.planStartedAt ? formatDate(selectedStudent.planStartedAt) : "Não informado"}</strong></div><div><small>Fim do plano</small><strong>{selectedStudent.planEndsAt ? formatDate(selectedStudent.planEndsAt) : nextDueDate ? formatDate(nextDueDate) : "Não informado"}</strong></div><div><small>Inscrição</small><strong>{registrationCharge ? registrationCharge.status === "paid" ? "Paga" : "Pendente" : "Não lançada"}</strong></div><div><small>Próximo vencimento</small><strong>{nextDueDate ? formatDate(nextDueDate) : "Não informado"}</strong></div><div><small>Status</small><strong className={financialStatus === "Pagamentos em dia" ? "finance-ok" : financialStatus === "Há vencimento atrasado" ? "finance-alert" : ""}>{financialStatus}</strong></div><div><small>Total já pago</small><strong className="finance-ok">{moneyBRL(orderedCharges.filter((charge) => charge.status === "paid").reduce((sum, charge) => sum + charge.amount, 0) + studentSales.reduce((sum, sale) => sum + sale.amount, 0))}</strong></div></div>{orderedCharges.length + studentSales.length > 0 ? <><h4 className="student-finance-history-title">Histórico · {orderedCharges.length + studentSales.length} {orderedCharges.length + studentSales.length === 1 ? "lançamento" : "lançamentos"}</h4><div className="student-finance-history">{[...orderedCharges.map((charge) => ({ id: charge.id, date: charge.dueDate, title: charge.planName, kind: isRegistrationCharge(charge) ? "Inscrição" : charge.chargeType === "service" ? "Compra / serviço" : "Mensalidade", amount: charge.amount, paid: charge.status === "paid", method: charge.status === "paid" ? chargePaymentLabel(charge) : null })), ...studentSales.map((sale) => ({ id: `sale-${sale.id}`, date: sale.date, title: sale.description, kind: "Compra no balcão", amount: sale.amount, paid: true, method: sale.paymentMethod ? paymentMethodLabel(sale.paymentMethod as PaymentMethod) : null }))].sort((a, b) => b.date.localeCompare(a.date)).map((entry) => <div key={entry.id}><span><strong>{entry.title}</strong><small>{entry.kind} · {entry.date ? formatDate(entry.date) : "sem data"}{entry.method ? ` · ${entry.method}` : ""}</small></span><b>{moneyBRL(entry.amount)}</b><em className={entry.paid ? "finance-paid" : "finance-pending"}>{entry.paid ? "Paga" : "Pendente"}</em></div>)}</div></> : <p className="student-finance-empty">Nenhuma cobrança foi lançada para este aluno. Gere a inscrição ou a mensalidade no financeiro para acompanhar aqui.</p>}</section>}
            {canAccessStudentMessages && <StudentMessagesPanel messages={studentMessages} body={messageBody} sending={sendingMessage} onBodyChange={setMessageBody} onSend={sendInternalMessage} />}
            {canAccessStudentMessages && <StudentWhatsAppPanel student={selectedStudent} onFeedback={onFeedback} />}
            {access.role === "admin" && <StudentAnamnesisPanel student={selectedStudent} onFeedback={onFeedback} />}
            {access.role === "admin" && selectedStudent.accessBlocked && <button className="detail-toggle" type="button" onClick={() => void releaseFinancialAccess()} disabled={releasingAccess}>{releasingAccess ? "Liberando..." : "Liberar acesso manualmente"}</button>}
            <StudentWorkoutFeedbackPanel feedbacks={studentFeedback} />
            <details ref={studentEditDetailsRef} className="student-profile-collapse" onToggle={(event) => { if (event.currentTarget.open && !editingStudent) { setStudentEditTab("info"); setEditingStudent(true); } }}><summary><span><small>CADASTRO E ACESSO</small><strong>Dados pessoais, plano e permissões</strong></span><ChevronDown /></summary><div className="student-profile-collapse-content">
              {editingStudent && <>
                <header className="student-edit-screen-header"><div><span>CADASTRO DO ALUNO</span><h3>Editar {selectedStudent.name}</h3><p>Atualize os dados, acesso, plano e permissões deste aluno em uma tela dedicada.</p></div><button type="button" className="detail-secondary" onClick={closeStudentEditor}><ArrowLeft size={15} /> Voltar para o perfil</button></header>
                <div className="student-edit-tabs" role="tablist" aria-label="Seções do cadastro do aluno">
                  {([ ["info", "Informações e status"], ["access", "Acesso"], ["billing", "Plano e cobrança"], ["security", "Segurança"] ] as Array<[StudentEditTab, string]>).map(([tab, label]) => <button type="button" role="tab" key={tab} aria-selected={studentEditTab === tab} className={studentEditTab === tab ? "active" : ""} onClick={() => setStudentEditTab(tab)}>{label}</button>)}
                </div>
                {activationCodeCard}
              </>}
              {access.role === "admin" ? <form className="student-detail-form" onSubmit={saveStudent}>
                {studentEditTab === "info" && <div className="student-edit-tab-panel" role="tabpanel" aria-label="Informações e status">
                  <div className="student-edit-status-grid" aria-label="Status atual do aluno">
                    <div><small>STATUS DO CADASTRO</small><strong>{selectedStudent.accessBlocked && studentLifecycleStatus(selectedStudent) === "active" ? "Financeiro bloqueado" : studentLifecycleLabel(studentLifecycleStatus(selectedStudent))}</strong></div>
                    <div><small>APLICATIVO</small><strong>{selectedStudent.pendingActivation ? activationCodeExpired ? "Código expirado" : "Ativação pendente" : "Ativo"}</strong>{selectedStudent.pendingActivation && selectedStudent.activationExpiresAt && !activationCodeExpired && <small>Válido até {formatDate(selectedStudent.activationExpiresAt)}</small>}</div>
                    <div><small>CATRACA</small><strong>{controlIdStudentStatus(selectedStudent)}</strong></div>
                    <div><small>PLANO ATUAL</small><strong>{selectedStudent.plan || "Sem plano"}</strong></div>
                  </div>
                  <label>Nome completo<input value={editName} onChange={(event) => setEditName(capitalizeName(event.target.value))} autoComplete="name" required /></label>
                  <label>E-mail de contato<input type="email" value={editEmail} onChange={(event) => setEditEmail(event.target.value)} autoComplete="email" placeholder="E-mail opcional" /></label>
                  <label>Telefone<input value={editPhone} onChange={(event) => setEditPhone(maskPhone(event.target.value))} inputMode="tel" placeholder="(00) 00000-0000" /></label>
                  <label>CPF<input value={editCpf} onChange={(event) => setEditCpf(maskCpf(event.target.value))} inputMode="numeric" placeholder="000.000.000-00" /><CpfChangeNotice text={cpfChangeNotice({ previous: selectedStudent.cpf, next: editCpf, signInCpf: cpfUsedToSignIn(selectedStudent), pendingActivation: selectedStudent.pendingActivation })} /></label>
                  <label>Data de nascimento<input type="date" value={editBirthDate} onChange={(event) => setEditBirthDate(event.target.value)} max={todayIso()} /><small>{calculateAge(editBirthDate) !== null ? `${calculateAge(editBirthDate)} anos` : "Usada para idade e mensagem de aniversário."}</small></label>
                  <label>Perfil anatômico<select value={editAnatomyProfile} onChange={(event) => setEditAnatomyProfile(event.target.value === "feminino" ? "feminino" : "masculino")}><option value="masculino">Masculino</option><option value="feminino">Feminino</option></select><small>Usado para mostrar o boneco correspondente no treino.</small></label>
                </div>}
                {studentEditTab === "access" && <div className="student-edit-tab-panel" role="tabpanel" aria-label="Acesso">
                  <label>Forma de login<select value={editLoginMethod} onChange={(event) => setEditLoginMethod(event.target.value as StudentLoginMethod)}><option value="username">Usuário e senha</option><option value="email_password">E-mail e senha</option><option value="google">Conta Google</option></select><small>Você pode trocar usuário e e-mail em contas com senha. Uma conta Google continua vinculada à conta Google original.{cpfUsedToSignIn(selectedStudent) ? " Hoje este aluno entra com o CPF." : ""}</small></label>
                  {editLoginMethod === "username" ? <label>Usuário de acesso<input value={editLoginUsername} onChange={(event) => setEditLoginUsername(normalizeUsername(event.target.value))} autoComplete="username" placeholder="Ex.: joao.silva" /><small>3 a 31 caracteres, sem espaços ou acentos. A senha não é exibida nem armazenada nesta tela.</small></label> : <label>{editLoginMethod === "google" ? "E-mail da conta Google" : "E-mail de acesso"}<input type="email" value={editLoginEmail} onChange={(event) => setEditLoginEmail(event.target.value)} autoComplete="email" placeholder="aluno@exemplo.com" /><small>{editLoginMethod === "google" ? "Use o mesmo endereço da conta Google já vinculada ao aluno." : "O aluno continuará usando a senha atual. Se esquecer, use Redefinir senha abaixo."}</small></label>}
                </div>}
                {studentEditTab === "billing" && <div className="student-edit-tab-panel" role="tabpanel" aria-label="Plano e cobrança">
                  {access.role === "admin" ? <label>Plano<select value={editPlan} onChange={(event) => { const nextPlanId = event.target.value; const nextPlan = plans.find((plan) => plan.id === nextPlanId); setEditPlan(nextPlanId); setEditEndManual(false); if (nextPlan) setEditDue(addPlanMonthsIso(editStart, planIntervalMonths(nextPlan.interval))); }}><option value="" disabled={!!selectedStudent.planId}>Sem plano</option>{sortByName(plans.filter((plan) => plan.active || plan.id === selectedStudent.planId)).map((plan) => <option key={plan.id} value={plan.id}>{plan.name} · R$ {plan.price.toFixed(2).replace(".", ",")}</option>)}</select><small>{selectedStudent.planId && editPlan !== selectedStudent.planId ? "Se o mês já estiver pago, o Financeiro lança só a diferença. A catraca passa a seguir o plano novo." : "A troca de plano é feita só aqui. O Financeiro e a catraca seguem este plano."}</small></label> : <div className="protected-field"><span>Plano atual</span><strong>{selectedStudent.plan}</strong><small>Alteração exclusiva da gestão.</small></div>}
                  {access.role === "admin" && <label>Desconto na mensalidade<select value={editDiscountType} onChange={(event) => setEditDiscountType(event.target.value as "" | "amount" | "percent")}><option value="">Sem desconto</option><option value="amount">Em reais (R$)</option><option value="percent">Em porcentagem (%)</option></select></label>}
                  {access.role === "admin" && editDiscountType && <label>{editDiscountType === "percent" ? "Porcentagem" : "Valor do desconto"}<input inputMode="decimal" value={editDiscountValue} onChange={(event) => setEditDiscountValue(event.target.value.replace(/[^0-9.,]/g, ""))} placeholder={editDiscountType === "percent" ? "Ex.: 10" : "Ex.: 20,00"} /><small>Vale para as próximas mensalidades geradas.</small></label>}
                  {access.role === "admin" && <>
                    <PlanDateFields start={editStart} end={editDue} interval={plans.find((plan) => plan.id === editPlan)?.interval ?? selectedStudent.planInterval} onStartChange={(value) => { setEditStart(value); if (!editEndManual) setEditDue(addPlanMonthsIso(value, planIntervalMonths(plans.find((plan) => plan.id === editPlan)?.interval ?? selectedStudent.planInterval))); }} onEndChange={(value) => { setEditDue(value); setEditEndManual(true); }} />
                    {db && <EnrollmentFields value={editBilling} change={setEditBilling} monthly={editMonthly} due={editDue} charges={directoryCharges} code={selectedStudent.activationCodeId || selectedStudent.id} />}
                  </>}
                </div>}
                {studentEditTab === "security" && <div className="student-edit-tab-panel" role="tabpanel" aria-label="Segurança">
                  <label>Professor responsável<select value={editTeacherId} onChange={(event) => setEditTeacherId(event.target.value)}><option value="">Sem professor definido</option>{sortByName(teachers.filter((teacher) => teacher.active !== false || teacher.id === editTeacherId)).map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.name}{teacher.active === false ? " · inativo" : ""}</option>)}</select><small>Lista os professores vinculados a esta academia.</small></label>
                  <label className="checkbox-field"><input type="checkbox" checked={editControlIdAccessUnlimited} onChange={(event) => setEditControlIdAccessUnlimited(event.target.checked)} /><span><strong>Acesso livre na catraca para administração/testes</strong><small>Exceção exclusiva deste cadastro: não altera plano, cobrança ou os limites dos demais alunos.</small></span></label>
                  <p className="student-edit-tab-helper">Use esta aba para trocar o professor responsável, redefinir a senha ou suspender o acesso sem misturar essas ações com os dados pessoais.</p>
                </div>}
                <div className="form-actions"><button className="detail-save" type="submit" disabled={saving}>{saving ? "Salvando..." : "Salvar alterações"}</button><button className="secondary-action" type="button" onClick={closeStudentEditor} disabled={saving}>Cancelar alterações</button></div>
              </form> : <p className="student-profile-empty student-profile-readonly">A edição de dados pessoais e permissões é exclusiva da gestão.</p>}
            {access.role === "admin" && editingStudent && studentEditTab === "security" && <section className="member-password-reset"><div><span>SEGURANÇA DE ACESSO</span><strong>Redefinir senha do aplicativo</strong><p>A senha não fica visível para a academia. Use esta opção somente quando o aluno perder o acesso.</p></div><button className="detail-secondary" type="button" onClick={() => { setShowPasswordReset((current) => !current); setTemporaryPassword(""); setPasswordResetComplete(false); }}>{showPasswordReset ? "Cancelar" : "Redefinir acesso"}</button>{showPasswordReset && <form onSubmit={resetStudentPassword}><label>Nova senha de acesso<input type="text" value={temporaryPassword} onChange={(event) => { setTemporaryPassword(event.target.value); setPasswordResetComplete(false); }} autoComplete="off" minLength={10} required /></label><div><button className="detail-secondary" type="button" onClick={generateTemporaryPassword}>Gerar senha forte</button>{passwordResetComplete ? <button className="detail-save" type="button" onClick={() => void navigator.clipboard?.writeText(temporaryPassword).then(() => onFeedback("Senha copiada. Entregue-a ao aluno por um canal seguro."))}>Copiar senha para entregar</button> : <button className="detail-save" type="submit" disabled={resettingPassword || !temporaryPassword}>{resettingPassword ? "Definindo..." : "Definir nova senha"}</button>}</div></form>}</section>}
             {access.role === "admin" && editingStudent && studentEditTab === "security" && <div className="student-account-actions">{!selectedStudent.pendingActivation && <button className="detail-toggle" type="button" onClick={toggleStudent}>{selectedStudent.archived || selectedStudent.active === false ? "Reativar cadastro" : "Suspender acesso"}</button>}{!selectedStudent.archived && <button className="detail-danger" type="button" onClick={() => void archiveStudent()}>Remover da lista</button>}</div>}
            </div></details>
          </> : <div className="directory-empty detail-empty"><UserRoundCheck /><h3>Selecione um aluno</h3><p>Escolha um cadastro para visualizar e editar os dados.</p></div>}
        </aside>
      </section>
    </div>
  );
}

function WorkspaceModule({ title, profile, onFeedback }: { title: string; profile: "Gestão" | "Professor"; onFeedback: (message: string) => void }) {
  const content: Record<string, { kicker: string; description: string; action: string }> = {
    Alunos: { kicker: "RELACIONAMENTO", description: "Consulte alunos, planos, frequência e próximos treinos em um único lugar.", action: "Adicionar aluno" },
    Professores: { kicker: "EQUIPE", description: "Organize os professores vinculados à academia e acompanhe seus acessos.", action: "Cadastrar professor" },
    "Planos e mensalidades": { kicker: "RECEITA", description: "Crie planos, acompanhe vencimentos e organize os recebimentos da academia.", action: "Novo plano" },
    Treinos: { kicker: "PRESCRIÇÃO", description: "Monte fichas, exercícios e ciclos de treino para os alunos.", action: "Criar treino" },
    "Aulas e reservas": { kicker: "AGENDA", description: "Configure turmas, horários, vagas e reservas dos alunos.", action: "Criar aula" },
    Avaliações: { kicker: "EVOLUÇÃO", description: "Registre avaliações físicas e acompanhe a evolução dos alunos.", action: "Nova avaliação" },
  };
  const module = content[title] ?? { kicker: "MÓDULO", description: "Este espaço está pronto para receber os dados da academia.", action: "Adicionar registro" };
  return (
    <div className="workspace-content module-view">
      <section className="workspace-intro">
        <div><span>{module.kicker} · {profile === "Gestão" ? "GESTÃO" : "PROFESSOR"}</span><h2>{title}</h2><p>{module.description}</p></div>
        <button onClick={() => onFeedback(`${module.action}: próxima etapa do módulo.`)}><Plus /> {module.action}</button>
      </section>
      <section className="module-overview-grid">
        <article className="workspace-panel module-card"><span>VISÃO DO MÓDULO</span><strong>{title}</strong><p>Os dados serão organizados aqui conforme forem cadastrados.</p><button onClick={() => onFeedback(`${title}: ação registrada.`)}>Abrir módulo <ArrowRight /></button></article>
        <article className="workspace-panel module-card"><span>PRÓXIMO PASSO</span><strong>Dados conectados</strong><p>O próximo cadastro ficará vinculado à academia atual.</p><button onClick={() => onFeedback("Configuração selecionada.")}>Configurar <ArrowRight /></button></article>
      </section>
      <div className="module-empty"><Sparkles /><h3>Área de {title.toLowerCase()}</h3><p>Esta tela já está separada no sistema. Vamos preencher suas ações específicas por etapas.</p></div>
    </div>
  );
}

function errorVaultDate(value: unknown) {
  if (value && typeof value === "object" && "toDate" in value && typeof (value as { toDate?: unknown }).toDate === "function") {
    return (value as { toDate: () => Date }).toDate();
  }
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function ErrorVaultModule() {
  const access = useAccess();
  const [items, setItems] = useState<ErrorVaultIncident[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    setLoading(true);
    if (!db) {
      setItems(readLocalCollection<ErrorVaultIncident>(access.academyId, "errorVault"));
      setLoading(false);
      return;
    }
    return onSnapshot(collection(db, "academies", access.academyId, "errorVault"), (snapshot) => {
      const next = snapshot.docs.map((row) => ({ ...row.data(), id: row.id } as ErrorVaultIncident));
      next.sort((first, second) => (errorVaultDate(second.createdAt)?.getTime() ?? 0) - (errorVaultDate(first.createdAt)?.getTime() ?? 0));
      setItems(next.slice(0, 200));
      setLoading(false);
    }, () => setLoading(false));
  }, [access.academyId]);
  const shown = items.filter((item) => matchesSearch(search, item.code, item.summary, item.category, item.role, item.screen));
  return <div className="workspace-content module-view error-vault-module">
    <section className="workspace-intro"><div><span>SUPORTE · GESTÃO</span><h2>Cofre de erros</h2><p>Registre falhas técnicas com um código seguro para identificar padrões e corrigir o sistema.</p></div><span className="error-vault-count">{items.length} registros</span></section>
    <section className="workspace-panel error-vault-panel"><div className="error-vault-toolbar"><label className="workspace-search"><Search /><input type="search" placeholder="Buscar por código, módulo ou mensagem" value={search} onChange={(event) => setSearch(event.target.value)} /></label><small>Não armazenamos senha, token ou CPF neste cofre.</small></div>
      {loading ? <p className="panel-helper">Carregando registros…</p> : !shown.length ? <div className="module-empty"><Bug /><h3>Nenhum erro catalogado</h3><p>Quando uma falha técnica ocorrer, ela aparecerá aqui com o código para suporte.</p></div> : <div className="error-vault-list">{shown.map((item) => { const date = errorVaultDate(item.createdAt); return <article key={item.id}><div><span className={`error-vault-category ${item.category}`}>{item.category}</span><strong>{item.summary}</strong><small>{item.role} · {item.screen} · {date ? date.toLocaleString("pt-BR") : "agora"}</small></div><code>{item.code}</code></article>; })}</div>}
    </section>
  </div>;
}

function ManagerProfilePanel({ profile, workspaceProfile, onClose, onFeedback }: { profile: AccountProfile | null; workspaceProfile: "Gestão" | "Professor"; onClose: () => void; onFeedback: (message: string) => void }) {
  const access = useAccess();
  const isManager = workspaceProfile === "Gestão";
  const [form, setForm] = useState<AccountProfile>(profile ?? {});
  const [saving, setSaving] = useState(false);
  const [photoSaving, setPhotoSaving] = useState(false);
  useEffect(() => setForm(profile ?? {}), [profile]);
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    const normalized = {
      ...form,
      name: capitalizeName(form.name?.trim() ?? ""),
      phone: maskPhone(form.phone ?? ""),
      cnpj: maskCnpj(form.cnpj ?? ""),
      cpf: maskCpf(form.cpf ?? ""),
      whatsappUrl: normalizeWhatsappLink(form.whatsappUrl),
      whatsappGroupUrl: normalizeWhatsappLink(form.whatsappGroupUrl),
    };
    const originalCpf = normalizeCpfInput(profile?.cpf ?? "");
    const nextCpf = normalizeCpfInput(normalized.cpf ?? "");
    if (!isCpfDigits(nextCpf)) {
      onFeedback("Informe os 11 dígitos do CPF para identificar este perfil.");
      setSaving(false);
      return;
    }
    if (originalCpf && originalCpf !== nextCpf) {
      onFeedback("O CPF é a identidade fixa do perfil e não pode ser trocado nesta tela. Se houver erro, peça à gestão para corrigir com auditoria.");
      setSaving(false);
      return;
    }
    if (form.whatsappUrl?.trim() && !normalized.whatsappUrl) {
      onFeedback("Use um link HTTPS do WhatsApp ou do grupo da academia.");
      setSaving(false);
      return;
    }
    if (form.whatsappGroupUrl?.trim() && !normalized.whatsappGroupUrl) {
      onFeedback("Use um link HTTPS válido para o grupo da academia.");
      setSaving(false);
      return;
    }
    try {
      if (!db) {
        window.localStorage.setItem(profileStorageKey(access.userId), JSON.stringify(normalized));
        const settingsKey = `orquestra-fit:${access.academyId}:academy-settings`;
        let currentSettings: Record<string, unknown> = {};
        try { currentSettings = JSON.parse(window.localStorage.getItem(settingsKey) ?? "{}") as Record<string, unknown>; } catch { currentSettings = {}; }
        window.localStorage.setItem(settingsKey, JSON.stringify({ ...currentSettings, name: normalized.name, phone: normalized.phone, instagramUrl: normalized.instagramUrl, siteUrl: normalized.siteUrl, whatsappUrl: normalized.whatsappUrl, whatsappGroupUrl: normalized.whatsappGroupUrl }));
        window.dispatchEvent(new Event("orquestra-fit:profile-updated"));
        window.dispatchEvent(new Event("orquestra-fit:collection-updated"));
      } else {
        await setDoc(doc(db, "users", access.userId), { ...normalized, updatedAt: serverTimestamp() }, { merge: true });
        if (isManager) await setDoc(doc(db, "academies", access.academyId), { phone: normalized.phone || null, instagramUrl: normalized.instagramUrl || null, siteUrl: normalized.siteUrl || null, whatsappUrl: normalized.whatsappUrl || null, whatsappGroupUrl: normalized.whatsappGroupUrl || null, updatedAt: serverTimestamp() }, { merge: true });
      }
      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "profile_updated", label: isManager ? "Perfil da academia atualizado" : "Perfil profissional atualizado" });
      onFeedback("Perfil atualizado.");
      onClose();
    } catch {
      onFeedback("Não foi possível atualizar o perfil.");
    } finally {
      setSaving(false);
    }
  }
  const update = (key: keyof AccountProfile, value: string) => {
    const maskedValue = key === "name" ? capitalizeName(value) : key === "phone" ? maskPhone(value) : key === "cnpj" ? maskCnpj(value) : key === "cpf" ? maskCpf(value) : value;
    setForm((current) => ({ ...current, [key]: maskedValue }));
  };
  async function importPhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = ""; if (!file) return;
    setPhotoSaving(true);
    try { const photoUrl = await compressProfilePhoto(file); setForm((current) => ({ ...current, photoUrl })); onFeedback("Foto importada. Clique em Salvar perfil para confirmar."); }
    catch { onFeedback("Não foi possível importar essa foto. Use JPG, PNG ou WebP de até 6 MB."); }
    finally { setPhotoSaving(false); }
  }
  return <div className="permissions-backdrop" role="dialog" aria-modal="true" aria-labelledby="profile-title">
    <section className="permissions-panel manager-profile-panel">
      <header><div><span>{isManager ? "PERFIL E DADOS DA ACADEMIA" : "PERFIL PROFISSIONAL"}</span><h2 id="profile-title">{isManager ? "Perfil do gestor" : "Perfil do professor"}</h2><p>{isManager ? "Atualize seus dados, os contatos e o funcionamento da academia." : "Atualize seus dados profissionais e a forma como a equipe identifica você."}</p></div><button aria-label="Fechar perfil" onClick={onClose}><X /></button></header>
      <form className="student-detail-form" onSubmit={save}>
        {form.photoUrl && <img className="manager-profile-photo" src={form.photoUrl} alt="Foto do gestor" />}
        <label>Foto do perfil<input type="file" accept="image/jpeg,image/png,image/webp" onChange={importPhoto} disabled={photoSaving} /><small>{photoSaving ? "Importando..." : "Importe uma imagem do dispositivo."}</small></label>
        {(["name", "phone", ...(!isManager ? ["cnpj" as const] : []), "cpf", "instagramUrl", "siteUrl", ...(isManager ? ["whatsappUrl" as const, "whatsappGroupUrl" as const] : [])] as const).map((key) => <label key={key}>{({ name: "Nome completo", phone: "Telefone", cnpj: "CNPJ", cpf: "CPF (identidade fixa)", instagramUrl: "Link do Instagram", siteUrl: "Link do site", whatsappUrl: "WhatsApp da academia", whatsappGroupUrl: "Grupo da academia" } as Record<string, string>)[key]}{key === "cpf" && <small>Obrigatório para vincular Control ID, cartões e registros financeiros. Depois de salvo, não pode ser trocado nesta tela.</small>}<input type={key === "whatsappUrl" || key === "whatsappGroupUrl" ? "url" : undefined} value={form[key] ?? ""} onChange={(event) => update(key, event.target.value)} placeholder={key === "cpf" ? "000.000.000-00" : key === "whatsappGroupUrl" ? "https://chat.whatsapp.com/..." : key === "whatsappUrl" ? "https://wa.me/5511999999999" : undefined} inputMode={key === "phone" || key === "cpf" || key === "cnpj" ? "numeric" : undefined} required={key === "cpf"} /></label>)}
        {isManager && <CompanyFields value={form} onChange={update} onFill={(patch, key, expected) => setForm((current) => { if ((current[key] ?? "") !== expected) return current; const next = { ...current }; for (const [field, value] of Object.entries(patch)) { const name = field as keyof CompanyFieldsValue; if (!next[name]?.trim() && value) next[name] = value; } return next; })} />}
        <div className="form-actions"><button className="detail-save" type="submit" disabled={saving || photoSaving}>{saving ? "Salvando..." : "Salvar perfil"}</button><button className="secondary-action" type="button" onClick={() => void logout()}>Sair da conta</button></div>
      </form>
      {isManager && <div className="manager-profile-hours"><AcademyHoursSettings onFeedback={onFeedback} /></div>}
    </section>
  </div>;
}

function AppearancePanel({ theme, onThemeChange, onClose }: { theme: Theme; onThemeChange: (theme: Theme) => void; onClose: () => void }) {
  return <div className="permissions-backdrop" role="dialog" aria-modal="true" aria-labelledby="appearance-title"><section className="permissions-panel appearance-only-panel"><header><div><span>CONFIGURAÇÕES DO PROFESSOR</span><h2 id="appearance-title">Configurações</h2><p>Organize a aparência do ambiente e mantenha a leitura confortável durante o atendimento.</p></div><button aria-label="Fechar configurações" onClick={onClose}><X /></button></header><section className="settings-section settings-card appearance-section"><div className="settings-section-heading"><div><span>IDENTIDADE VISUAL</span><h3>Tema do ambiente</h3></div><small>Preferência deste ambiente</small></div><ThemeSwitcher theme={theme} onChange={onThemeChange} /></section></section></div>;
}

const academyWeekdays = [
  ["monday", "Segunda"], ["tuesday", "Terça"], ["wednesday", "Quarta"], ["thursday", "Quinta"],
  ["friday", "Sexta"], ["saturday", "Sábado"], ["sunday", "Domingo"],
] as const;

function AcademyHoursSettings({ onFeedback }: { onFeedback: (message: string) => void }) {
  const access = useAccess();
  const [days, setDays] = useState<string[]>(academyWeekdays.map(([value]) => value));
  const [openingTime, setOpeningTime] = useState("06:00");
  const [closingTime, setClosingTime] = useState("22:00");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!db) {
      try {
        const saved = JSON.parse(window.localStorage.getItem(`orquestra-fit:${access.academyId}:academy-settings`) ?? "null") as { openingDays?: string[]; openingTime?: string; closingTime?: string } | null;
        if (saved) { setDays(saved.openingDays?.length ? saved.openingDays : academyWeekdays.map(([value]) => value)); setOpeningTime(saved.openingTime || "06:00"); setClosingTime(saved.closingTime || "22:00"); }
      } catch { /* usa o padrão */ }
      return;
    }
    return onSnapshot(doc(db, "academies", access.academyId), (snapshot) => {
      const data = snapshot.data() as { openingDays?: unknown; openingTime?: string; closingTime?: string } | undefined;
      const savedDays = Array.isArray(data?.openingDays) ? data.openingDays.filter((item): item is string => typeof item === "string") : [];
      setDays(savedDays.length ? savedDays : academyWeekdays.map(([value]) => value));
      setOpeningTime(data?.openingTime || "06:00");
      setClosingTime(data?.closingTime || "22:00");
    }, () => onFeedback("Não foi possível carregar o funcionamento da academia."));
  }, [access.academyId, onFeedback]);

  function toggleDay(day: string) {
    setDays((current) => current.includes(day) ? current.filter((item) => item !== day) : [...current, day]);
  }

  async function save() {
    if (!days.length) { onFeedback("Selecione ao menos um dia de funcionamento."); return; }
    setSaving(true);
    const settings = { openingDays: academyWeekdays.map(([value]) => value).filter((value) => days.includes(value)), openingTime, closingTime };
    try {
      if (!db) {
        window.localStorage.setItem(`orquestra-fit:${access.academyId}:academy-settings`, JSON.stringify(settings));
        window.dispatchEvent(new Event("orquestra-fit:collection-updated"));
      } else await setDoc(doc(db, "academies", access.academyId), { ...settings, updatedAt: serverTimestamp(), updatedBy: access.userId }, { merge: true });
      void recordAuditEvent({ academyId: access.academyId, userId: access.userId, userName: access.user.displayName, userEmail: access.user.email, role: access.role, action: "academy_hours_updated", label: "Funcionamento da academia atualizado", details: `${settings.openingDays.length} dias · ${openingTime}–${closingTime}` });
      onFeedback("Funcionamento da academia atualizado.");
    } catch { onFeedback("Não foi possível salvar o funcionamento agora."); }
    finally { setSaving(false); }
  }

  return <section className="settings-section settings-card academy-hours-section">
    <div className="settings-section-heading"><div><span>FUNCIONAMENTO</span><h3>Dias e horários da academia</h3></div><small>{days.length === 7 ? "Todos os dias" : `${days.length} dia(s) selecionado(s)`}</small></div>
    <p className="academy-hours-helper">Marque os dias em que a academia recebe alunos. Sábado e domingo já ficam disponíveis no padrão.</p>
    <div className="academy-hours-days">{academyWeekdays.map(([value, label]) => <button type="button" key={value} className={days.includes(value) ? "active" : ""} aria-pressed={days.includes(value)} onClick={() => toggleDay(value)}>{label}</button>)}</div>
    <div className="academy-hours-times"><label>Abertura<input type="time" value={openingTime} onChange={(event) => setOpeningTime(event.target.value)} /></label><label>Fechamento<input type="time" value={closingTime} onChange={(event) => setClosingTime(event.target.value)} /></label></div>
    <button className="detail-save" type="button" onClick={() => void save()} disabled={saving}>{saving ? "Salvando..." : "Salvar funcionamento"}</button>
  </section>;
}

/** Aviso informativo à gestão quando a mensalidade da Orquestra.cs vence. Não bloqueia o acesso. */
function AcademySubscriptionNotice() {
  const access = useAccess();
  const [billing, setBilling] = useState<{ dueDate: string | null; tolerance: unknown }>({ dueDate: null, tolerance: null });
  useEffect(() => {
    if (!db || !access.academyId || access.accountType === "developer" || access.role !== "admin") return;
    return onSnapshot(doc(db, "academies", access.academyId), (snapshot) => {
      const data = snapshot.data() as { billingDueDate?: unknown; billingToleranceDays?: unknown } | undefined;
      setBilling({ dueDate: typeof data?.billingDueDate === "string" ? data.billingDueDate : null, tolerance: data?.billingToleranceDays });
    }, () => undefined);
  }, [access.academyId, access.accountType, access.role]);
  if (access.accountType === "developer" || access.role !== "admin") return null;
  const situation = subscriptionSituation(billing.dueDate, billing.tolerance, saoPauloToday());
  if (situation.kind !== "grace" && situation.kind !== "overdue") return null;
  const message = situation.kind === "grace"
    ? `A mensalidade do Orquestra Fit venceu em ${formatDate(billing.dueDate ?? "")}. O prazo para regularizar vai até ${formatDate(situation.graceEndsOn)}.`
    : `A mensalidade do Orquestra Fit está em atraso há ${situation.daysLate} dias (prazo encerrado em ${formatDate(situation.graceEndedOn)}). Regularize em Configurações > Plano da academia.`;
  return <div className={`academy-subscription-notice ${situation.kind}`} role="status"><CircleAlert size={18} aria-hidden="true" /><p>{message}</p></div>;
}

function AcademySubscriptionSettings({ onFeedback }: { onFeedback: (message: string) => void }) {
  const access = useAccess();
  const [billingStatus, setBillingStatus] = useState("active");
  const [billingDueDate, setBillingDueDate] = useState<string | null>(null);
  const [monthlyAmount, setMonthlyAmount] = useState(ORQUESTRA_SUBSCRIPTION_PRICE);

  useEffect(() => {
    if (!db || !access.academyId) return;
    return onSnapshot(doc(db, "academies", access.academyId), (snapshot) => {
      const data = snapshot.data() as { billingStatus?: unknown; status?: unknown; billingDueDate?: unknown; monthlyAmount?: unknown } | undefined;
      const status = typeof data?.billingStatus === "string" ? data.billingStatus : typeof data?.status === "string" ? data.status : "active";
      setBillingStatus(status);
      setBillingDueDate(typeof data?.billingDueDate === "string" ? data.billingDueDate : null);
      const amount = Number(data?.monthlyAmount);
      setMonthlyAmount(Number.isFinite(amount) && amount > 0 ? amount : ORQUESTRA_SUBSCRIPTION_PRICE);
    }, () => onFeedback("Não foi possível carregar os dados da assinatura."));
  }, [access.academyId, onFeedback]);

  function openPaymentPortal() {
    try {
      const url = new URL(ORQUESTRA_PORTAL_PAYMENTS_URL);
      url.searchParams.set("sourceSystem", "orquestra_fit");
      url.searchParams.set("product", "subscription");
      url.searchParams.set("planId", "pro");
      url.searchParams.set("externalCustomerId", access.academyId);
      if (typeof window !== "undefined") url.searchParams.set("returnUrl", window.location.href);
      const paymentWindow = window.open(url.toString(), "_blank", "noopener,noreferrer");
      if (!paymentWindow) onFeedback("Permita a abertura de novas abas para acessar o pagamento.");
    } catch {
      onFeedback("Não foi possível abrir o portal de pagamento agora.");
    }
  }

  const statusLabel = billingStatus === "past_due" ? "Mensalidade em atraso" : billingStatus === "suspended" ? "Acesso suspenso" : "Mensalidade ativa";
  const statusTone = billingStatus === "past_due" || billingStatus === "suspended" ? "warning" : "active";

  return <section className="settings-section settings-card academy-subscription-section">
    <div className="settings-section-heading"><div><span>ASSINATURA ORQUESTRA.CS</span><h3>Plano da academia</h3></div><small>Gestão da assinatura</small></div>
    <div className="academy-subscription-layout">
      <div className="academy-subscription-plan"><div className="academy-subscription-plan-icon"><WalletCards size={18} /></div><div><strong>{ORQUESTRA_SUBSCRIPTION_PLAN}</strong><small>Plano único da Orquestra.cs</small></div><b>R$ {monthlyAmount.toFixed(2).replace(".", ",")}<small>/mês</small></b></div>
      <div className="academy-subscription-details"><span className={`academy-subscription-status ${statusTone}`}><span aria-hidden="true" />{statusLabel}</span><small>{billingDueDate ? `Próximo vencimento: ${formatDate(billingDueDate)}` : "O vencimento será informado pela administração."}</small><p>Abra o portal seguro para consultar a cobrança e concluir o pagamento da mensalidade.</p><button className="detail-save academy-subscription-payment" type="button" onClick={openPaymentPortal}>{billingStatus === "past_due" || billingStatus === "suspended" ? "Regularizar mensalidade" : "Pagar mensalidade"}<ArrowRight size={16} /></button></div>
    </div>
  </section>;
}

function PermissionsPanel({ theme, onThemeChange, onClose, onFeedback }: { theme: Theme; onThemeChange: (theme: Theme) => void; onClose: () => void; onFeedback: (message: string) => void }) {
  const access = useAccess();
  const [roleToAdd, setRoleToAdd] = useState<"admin" | "teacher" | "student" | null>(null);
  const [inviteEmail, setInviteEmail] = useState("damadeferroct2026@gmail.com");
  const [academyName, setAcademyName] = useState("Dama de Ferro Academia");
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [developerConsoleOpen, setDeveloperConsoleOpen] = useState(false);
  const [memberWizardRole, setMemberWizardRole] = useState<"teacher" | "student" | null>(null);
  const roles = [
    ...(access.accountType === "developer" ? [{ id: "admin", label: "Dono / administrador", tone: "admin", description: "Crie um ambiente isolado e libere a gestão para o dono da academia.", access: "Nova academia" }] : []),
    { id: "teacher", label: "Professor", tone: "teacher", description: "Acompanha alunos vinculados e monta ou publica treinos.", access: "Professor + alunos" },
    { id: "student", label: "Aluno", tone: "student", description: "Acessa apenas seus treinos, evolução, agenda e perfil.", access: "Área do aluno" },
  ];
  function chooseInviteRole(role: "admin" | "teacher" | "student") {
    if (role !== "admin") { setRoleToAdd(null); setMemberWizardRole(role); return; }
    setRoleToAdd(role);
    setGeneratedCode(null);
    if (role !== "admin") setInviteEmail("");
    else setInviteEmail((current) => current || "damadeferroct2026@gmail.com");
  }

  async function generateAccessCode() {
    if (!roleToAdd) return;
    const normalizedEmail = inviteEmail.trim().toLowerCase();
    if (roleToAdd === "admin" && access.accountType !== "developer") {
      onFeedback("Somente a Central de Desenvolvimento pode liberar uma nova academia.");
      return;
    }
    if (roleToAdd === "admin" && (!academyName.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail))) {
      onFeedback("Informe um e-mail válido da proprietária para criar o convite de gestão.");
      return;
    }
    if (roleToAdd === "teacher" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      onFeedback("Informe o e-mail do professor para vincular o convite à conta Microsoft dele.");
      return;
    }
    setGenerating(true);
    const random = Array.from(crypto.getRandomValues(new Uint32Array(2))).map((value) => value.toString(36).toUpperCase()).join("").slice(0, 8);
    const code = `DF-${random}`;
    try {
      if (db) {
        let academyId = access.academyId;
        if (roleToAdd === "admin") {
          const academyRef = doc(collection(db, "academies"));
          const memberRef = doc(db, "academies", academyRef.id, "members", access.userId);
          const provisioningBatch = writeBatch(db);
          provisioningBatch.set(academyRef, {
            name: academyName.trim(), ownerId: access.userId, ownerEmail: normalizedEmail,
            accountType: "academy_admin", environment: "production", demoData: false,
            plan: ORQUESTRA_SUBSCRIPTION_PLAN, status: "active", billingStatus: "active", monthlyAmount: ORQUESTRA_SUBSCRIPTION_PRICE, provisionedBy: access.userId, createdAt: serverTimestamp(),
          });
          provisioningBatch.set(memberRef, {
            userId: access.userId, displayName: access.user.displayName ?? "Orquestra.cs",
            email: access.user.email ?? null, role: "admin", active: true, createdAt: serverTimestamp(),
          });
          await provisioningBatch.commit();
          academyId = academyRef.id;
        }
        await setDoc(doc(db, "accessCodes", code), {
          academyId,
          role: roleToAdd,
          invitedEmail: normalizedEmail || null,
          ...(roleToAdd === "admin" ? { academyName: academyName.trim() } : {}),
          active: true, createdBy: access.userId, createdAt: serverTimestamp(),
        });
        if (functions) await httpsCallable(functions, "recordAuditEvent")({
          academyId,
          action: roleToAdd === "admin" ? "academy_provisioned" : "invite_created",
          details: null,
        });
      }
      setGeneratedCode(code);
      onFeedback(db ? "Código de convite gerado." : "Código gerado no modo local de demonstração.");
    } catch {
      onFeedback("Não foi possível gerar o código. Tente novamente.");
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="permissions-backdrop" role="dialog" aria-modal="true" aria-labelledby="permissions-title">
      <section className="permissions-panel">
        <header><div><span>{access.accountType === "developer" ? "CENTRAL DE DESENVOLVIMENTO" : "CONFIGURAÇÕES DA ACADEMIA"}</span><h2 id="permissions-title">Configurações</h2><p>{access.accountType === "developer" ? "Libere ambientes isolados para donos de academia e acompanhe a plataforma." : "Equipe, funcionamento, aparência e comunicados da academia."}</p></div><button aria-label="Fechar configurações" onClick={onClose}><X /></button></header>
         <section className="settings-section settings-card settings-access-section">
          <div className="settings-section-heading"><div><span>CONTROLE DE ACESSO</span><h3>Equipe e permissões</h3></div><small>Quem pode acessar cada área</small></div>
          <div className="permission-roles">
          {roles.map((role) => <article className={`permission-role ${role.tone}`} key={role.label}><div className="permission-role-icon"><ShieldCheck /></div><div><strong>{role.label}</strong><p>{role.description}</p><span>Acesso: {role.access}</span></div><button onClick={() => chooseInviteRole(role.id as "admin" | "teacher" | "student")}><Plus size={16} /> Adicionar</button></article>)}
          </div>
          {roleToAdd && <div className="invite-box"><div><span>NOVO CÓDIGO</span><strong>{roleToAdd === "admin" ? "Liberar nova academia" : `Convite de ${roleToAdd === "teacher" ? "professor" : "aluno"}`}</strong><p>{roleToAdd === "admin" ? "Crie um ambiente isolado para a academia e entregue a gestão à proprietária." : roleToAdd === "teacher" ? "Informe o e-mail que o professor usará no acesso. Ele pode entrar pela Microsoft ou pelo Facebook, sem criar senha no Orquestra Fit; o código continua obrigatório e o e-mail da conta deve corresponder ao convite." : "O convite fica vinculado ao e-mail informado. A pessoa pode entrar com Google, Microsoft, Facebook ou e-mail e senha, usando a mesma conta."}</p></div>{roleToAdd === "admin" && <label className="invite-email-field">Nome da academia<input value={academyName} onChange={(event) => setAcademyName(event.target.value)} required /></label>}<label className="invite-email-field">E-mail autorizado<input type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="nome@exemplo.com" required={roleToAdd === "admin" || roleToAdd === "teacher"} /></label><button onClick={generateAccessCode} disabled={generating}>{generating ? "Gerando..." : roleToAdd === "admin" ? "Criar academia e código" : "Gerar código"}</button>{generatedCode && <div className="generated-code"><code>{generatedCode}</code><button onClick={() => navigator.clipboard?.writeText(generatedCode).then(() => onFeedback("Código copiado."))}>Copiar</button></div>}</div>}
        </section>
         {access.accountType === "developer" && <section className="settings-section settings-card developer-console-launch">
          <div className="settings-section-heading"><div><span>OPERAÇÃO SAAS</span><h3>Auditoria e academias</h3></div><small>Central exclusiva do desenvolvedor</small></div>
          <p>Abra a central em uma tela própria para acompanhar academias reais, mensalidades, acessos e auditoria sem apertar as configurações.</p>
          <button className="detail-save" type="button" onClick={() => setDeveloperConsoleOpen(true)}>Abrir Central Admin Orquestra.cs</button>
        </section>}
         {access.accountType === "developer" && <section className="settings-section settings-card media-settings-section">
          <div className="settings-section-heading"><div><span>MÍDIAS</span><h3>GIFs e vídeos da plataforma</h3></div><small>Biblioteca global</small></div>
          <p className="media-settings-helper">Centralize a importação da biblioteca global de GIFs. Os vídeos próprios continuam vinculados ao cadastro de cada exercício e poderão ser organizados nesta mesma área.</p>
          <GifLibraryImporter onFeedback={onFeedback} />
        </section>}
        {access.accountType !== "developer" && <AcademyHoursSettings onFeedback={onFeedback} />}
        {access.accountType !== "developer" && access.role === "admin" && <AcademySubscriptionSettings onFeedback={onFeedback} />}
        {access.role === "admin" && <ControlIdConnectionSettings onFeedback={onFeedback} />}
        {access.role === "admin" && <section className="settings-section settings-card error-vault-settings-section">
          <div className="settings-section-heading"><div><span>SUPORTE</span><h3>Cofre de erros</h3></div><small>Falhas registradas no sistema</small></div>
          <p className="media-settings-helper">Veja as falhas que alunos e equipe encontraram, com código, tela e horário.</p>
          <button className="detail-save" type="button" onClick={() => { navigateWorkspace("Cofre de erros"); onClose(); }}><Bug /> Abrir cofre de erros</button>
        </section>}
         <section className="settings-section settings-card appearance-section">
          <div className="settings-section-heading"><div><span>IDENTIDADE VISUAL</span><h3>Aparência</h3></div><small>Preferência deste ambiente</small></div>
          <ThemeSwitcher theme={theme} onChange={onThemeChange} />
        </section>
        <section className="settings-section settings-card settings-announcement-section">
          <ManagerAnnouncementComposer />
        </section>
        {access.accountType !== "developer" && <AcademyAuditPanel />}
        <div className="permissions-note"><ShieldCheck size={18} /><span>O acesso é protegido pelo Firebase. Usuários sem vínculo ativo com esta academia não conseguem abrir os dados.</span></div>
      </section>
      {access.accountType === "developer" && developerConsoleOpen && <DeveloperConsolePanel fullScreen onClose={() => setDeveloperConsoleOpen(false)} onFeedback={onFeedback} />}
      {memberWizardRole && <NewMemberModal role={memberWizardRole} onClose={() => setMemberWizardRole(null)} onFeedback={onFeedback} />}
    </div>
  );
}

type DeveloperAcademy = {
  id: string;
  name: string;
  ownerEmail?: string | null;
  plan?: string | null;
  status?: string | null;
  billingStatus?: string | null;
  billingDueDate?: string | null;
  monthlyAmount?: number | null;
  createdAt?: unknown;
};

type DeveloperMember = {
  id: string;
  userId?: string | null;
  displayName?: string | null;
  email?: string | null;
  role?: string | null;
  active?: boolean;
  lastAccessAt?: unknown;
  lastSeenAt?: unknown;
  presenceStatus?: "present" | "left";
  presenceEnteredAt?: unknown;
  presenceExitedAt?: unknown;
};

type DeveloperAudit = {
  id: string;
  userName?: string | null;
  userEmail?: string | null;
  role?: string | null;
  action?: string | null;
  label?: string | null;
  createdAt?: unknown;
  details?: string | null;
};

function AcademyAuditPanel() {
  const access = useAccess();
  const [logs, setLogs] = useState<DeveloperAudit[]>([]);
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!db) {
      const syncLocal = () => setLogs(readLocalCollection<DeveloperAudit>(access.academyId, "auditLogs").sort((a, b) => (firestoreDate(b.createdAt)?.getTime() ?? 0) - (firestoreDate(a.createdAt)?.getTime() ?? 0)).slice(0, 80));
      syncLocal();
      window.addEventListener("orquestra-fit:collection-updated", syncLocal);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocal);
    }
    const auditQuery = query(collection(db, "auditLogs"), where("academyId", "==", access.academyId));
    return onSnapshot(auditQuery, (snapshot) => {
      setLogs(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<DeveloperAudit, "id">) })).sort((a, b) => (firestoreDate(b.createdAt)?.getTime() ?? 0) - (firestoreDate(a.createdAt)?.getTime() ?? 0)).slice(0, 80));
    }, () => setLogs([]));
  }, [access.academyId]);

  const normalizedSearch = search.trim().toLowerCase();
  const visibleLogs = normalizedSearch
    ? logs.filter((item) => `${item.label ?? ""} ${item.action ?? ""} ${item.userName ?? ""} ${item.userEmail ?? ""} ${item.details ?? ""}`.toLowerCase().includes(normalizedSearch))
    : logs;

  return <details className="settings-audit-card">
    <summary><span><small>HISTÓRICO E AUDITORIA</small><strong>Alterações do sistema</strong><em>Veja quem fez cada alteração e quando.</em></span><ChevronDown /></summary>
    <div className="settings-audit-content">
      <div className="settings-audit-toolbar"><span>{logs.length} {logs.length === 1 ? "registro" : "registros"}</span><label><Search size={14} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Filtrar histórico" aria-label="Filtrar histórico" /></label></div>
      {visibleLogs.length === 0 ? <p className="settings-audit-empty">Nenhum evento encontrado ainda. As próximas alterações importantes aparecerão aqui.</p> : <div className="settings-audit-list">{visibleLogs.map((item) => <article key={item.id}><span className="settings-audit-icon"><Activity size={14} /></span><div><strong>{item.label || item.action || "Alteração registrada"}</strong><small>{item.userName || item.userEmail || "Usuário"}{item.details ? ` · ${item.details}` : ""}</small></div><time>{dateTimeLabel(item.createdAt)}</time></article>)}</div>}
    </div>
  </details>;
}

function firestoreDate(value: unknown) {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value === "object" && value && "toDate" in value && typeof (value as { toDate?: unknown }).toDate === "function") {
    const date = (value as { toDate: () => Date }).toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function dateTimeLabel(value: unknown) {
  const date = firestoreDate(value);
  return date ? date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "Ainda não registrado";
}

function academyStatusLabel(status?: string | null) {
  return status === "past_due" ? "Em atraso" : status === "suspended" ? "Suspensa" : "Ativa";
}

function memberRoleLabel(role?: string | null) {
  return role === "admin" ? "Gestor" : role === "teacher" ? "Professor" : "Aluno";
}

function DeveloperConsolePanel({ onFeedback, fullScreen = false, onClose }: { onFeedback: (message: string) => void; fullScreen?: boolean; onClose?: () => void }) {
  const access = useAccess();
  const [academies, setAcademies] = useState<DeveloperAcademy[]>([]);
  const [memberCounts, setMemberCounts] = useState<Record<string, number>>({});
  const [selectedId, setSelectedId] = useState("");
  const [members, setMembers] = useState<DeveloperMember[]>([]);
  const [audit, setAudit] = useState<DeveloperAudit[]>([]);
  const [editing, setEditing] = useState(false);
  const [plan, setPlan] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [status, setStatus] = useState<"active" | "past_due" | "suspended">("active");
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const firestore = db;
    if (!firestore || access.accountType !== "developer") return;
    return onSnapshot(collection(firestore, "academies"), (snapshot) => {
      const next = snapshot.docs.filter((item) => {
        const data = item.data();
        const name = String(data.name ?? "");
        return data.accountType !== "developer" && data.environment !== "test" && data.demoData !== true && !/ambiente de testes|orquestra\.cs/i.test(name);
      }).map((item) => {
        const data = item.data();
        return { id: item.id, name: data.name ?? "Academia sem nome", ownerEmail: data.ownerEmail ?? null, plan: data.plan ?? "basic", status: data.status ?? "active", billingStatus: data.billingStatus ?? data.status ?? "active", billingDueDate: data.billingDueDate ?? null, monthlyAmount: Number(data.monthlyAmount ?? 0), createdAt: data.createdAt };
      }).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
      setAcademies(next);
      setSelectedId((current) => current && next.some((item) => item.id === current) ? current : next[0]?.id ?? "");
    }, () => onFeedback("Não foi possível carregar as academias da Central."));
  }, [access.accountType, onFeedback]);

  useEffect(() => {
    const firestore = db;
    if (!firestore || access.accountType !== "developer" || !academies.length) return;
    const unsubscribers = academies.map((academy) => onSnapshot(collection(firestore, "academies", academy.id, "members"), (snapshot) => {
      setMemberCounts((current) => ({ ...current, [academy.id]: snapshot.size }));
    }, () => undefined));
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [access.accountType, academies]);

  useEffect(() => {
    const firestore = db;
    if (!firestore || access.accountType !== "developer" || !selectedId) return;
    const selected = academies.find((academy) => academy.id === selectedId);
    setPlan(selected?.plan ?? "basic");
    setDueDate(selected?.billingDueDate ?? "");
    setStatus(selected?.billingStatus === "past_due" || selected?.billingStatus === "suspended" ? selected.billingStatus : "active");
    setAmount(selected?.monthlyAmount ? String(selected.monthlyAmount).replace(".", ",") : "");
    setEditing(false);
    let active = true;
    const unsubscribeMembers = onSnapshot(collection(firestore, "academies", selectedId, "members"), (snapshot) => {
      const listedMembers = snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<DeveloperMember, "id">) }));
      setMembers(listedMembers.sort((a, b) => (a.displayName ?? a.email ?? "").localeCompare(b.displayName ?? b.email ?? "", "pt-BR")));
      void Promise.all(listedMembers.map(async (member) => {
        if (member.email && member.displayName) return member;
        try {
          const profile = await getDoc(doc(firestore, "users", member.id));
          if (!profile.exists()) return member;
          const profileData = profile.data();
          return {
            ...member,
            displayName: member.displayName || profileData.displayName || profileData.name || undefined,
            email: member.email || profileData.email || undefined,
          };
        } catch {
          return member;
        }
      })).then((hydratedMembers) => {
        if (active) setMembers(hydratedMembers.sort((a, b) => (a.displayName ?? a.email ?? "").localeCompare(b.displayName ?? b.email ?? "", "pt-BR")));
      });
    }, () => onFeedback("Não foi possível carregar os acessos desta academia."));
    const auditQuery = query(collection(firestore, "auditLogs"), where("academyId", "==", selectedId));
    const unsubscribeAudit = onSnapshot(auditQuery, (snapshot) => {
      setAudit(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<DeveloperAudit, "id">) })).sort((a, b) => (firestoreDate(b.createdAt)?.getTime() ?? 0) - (firestoreDate(a.createdAt)?.getTime() ?? 0)).slice(0, 40));
    }, () => onFeedback("Não foi possível carregar a auditoria desta academia."));
    return () => { active = false; unsubscribeMembers(); unsubscribeAudit(); };
  }, [access.accountType, academies, onFeedback, selectedId]);

  async function saveAcademy() {
    const firestore = db;
    if (!firestore || !selectedId) return;
    setSaving(true);
    try {
      await updateDoc(doc(firestore, "academies", selectedId), { plan: plan.trim() || "basic", billingDueDate: dueDate || null, billingStatus: status, status: status === "suspended" ? "suspended" : "active", monthlyAmount: parseCurrency(amount), updatedAt: serverTimestamp(), updatedBy: access.userId });
      if (functions) await httpsCallable(functions, "recordAuditEvent")({ academyId: selectedId, action: "academy_billing_update", details: null });
      setEditing(false);
      onFeedback("Controle da academia atualizado.");
    } catch {
      onFeedback("Não foi possível atualizar o controle da academia.");
    } finally {
      setSaving(false);
    }
  }

  if (access.accountType !== "developer") return null;
  const selected = academies.find((academy) => academy.id === selectedId);
  const onlineLimit = Date.now() - 5 * 60 * 1000;
  const onlineMembers = members.filter((member) => { const date = firestoreDate(member.lastSeenAt); return date ? date.getTime() >= onlineLimit : false; });
  const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const accessesToday = members.filter((member) => { const date = firestoreDate(member.lastAccessAt); return date ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(date) === todayKey : false; }).length;
  const panel = <section className="settings-section developer-console-section">
    <div className="settings-section-heading"><div><span>OPERAÇÃO SAAS</span><h3>Auditoria e academias</h3></div><small>Controle central da plataforma</small></div>
    <div className="developer-kpi-grid"><article><small>ACADEMIAS</small><strong>{academies.length}</strong><span>ambientes cadastrados</span></article><article><small>USUÁRIOS ATIVOS</small><strong>{members.filter((member) => member.active !== false).length}</strong><span>na academia selecionada</span></article><article><small>ONLINE AGORA</small><strong>{onlineMembers.length}</strong><span>últimos 5 minutos</span></article><article><small>ACESSOS HOJE</small><strong>{accessesToday}</strong><span>último registro</span></article></div>
    <div className="developer-academy-layout">
      <div className="developer-academy-list"><div className="developer-subheading"><strong>Academias</strong><span>{academies.length} cadastrada(s)</span></div>{academies.length === 0 ? <p className="panel-helper">Nenhuma academia provisionada ainda.</p> : academies.map((academy) => <button type="button" key={academy.id} className={selectedId === academy.id ? "developer-academy-row active" : "developer-academy-row"} onClick={() => setSelectedId(academy.id)}><span><strong>{academy.name}</strong><small>{academy.ownerEmail || "E-mail não informado"}</small></span><em className={academyStatusLabel(academy.billingStatus) === "Ativa" ? "online" : "warning"}>{academyStatusLabel(academy.billingStatus)}</em><b>{memberCounts[academy.id] ?? 0}</b></button>)}</div>
      {selected && <div className="developer-academy-detail"><header><div><span>ACADEMIA SELECIONADA</span><h4>{selected.name}</h4><p>{selected.ownerEmail || "E-mail da proprietária não informado"}</p></div><button type="button" className="detail-secondary" onClick={() => setEditing((current) => !current)}>{editing ? "Cancelar" : "Editar controle"}</button></header>
        <div className="developer-academy-meta"><div><small>ENTRADA</small><strong>{dateTimeLabel(selected.createdAt)}</strong></div><div><small>PLANO</small><strong>{selected.plan || "basic"}</strong></div><div><small>VENCIMENTO</small><strong>{selected.billingDueDate ? formatDate(selected.billingDueDate) : "Não definido"}</strong></div><div><small>STATUS</small><strong>{academyStatusLabel(selected.billingStatus)}</strong></div></div>
        {editing && <div className="developer-billing-form"><label>Plano<input value={plan} onChange={(event) => setPlan(event.target.value)} /></label><label>Mensalidade<input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" placeholder="R$ 0,00" /></label><label>Vencimento<input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label><label>Status<select value={status} onChange={(event) => setStatus(event.target.value as typeof status)}><option value="active">Ativa</option><option value="past_due">Em atraso</option><option value="suspended">Suspensa</option></select></label><button type="button" className="detail-save" onClick={() => void saveAcademy()} disabled={saving}>{saving ? "Salvando..." : "Salvar controle"}</button></div>}
        <div className="developer-members-heading"><div><span>ACESSO GERAL</span><strong>{members.length} pessoas vinculadas</strong></div><small>{onlineMembers.length} online agora</small></div><div className="developer-member-list">{members.length === 0 ? <p className="panel-helper">Nenhum usuário vinculado ainda.</p> : members.map((member) => { const online = onlineMembers.some((item) => item.id === member.id); return <div className="developer-member-row" key={member.id}><span className={online ? "presence-dot online" : "presence-dot"} /><div><strong>{member.displayName || member.email || "Usuário sem nome"}</strong><small>{member.email || "Sem e-mail"} · {memberRoleLabel(member.role)}</small></div><em>{online ? "Online" : "Offline"}</em><small>{dateTimeLabel(member.lastAccessAt)}</small></div>; })}</div>
        <div className="developer-members-heading"><div><span>AUDITORIA</span><strong>Últimos acessos e eventos</strong></div><small>{audit.length} registros</small></div><div className="developer-audit-list">{audit.length === 0 ? <p className="panel-helper">Nenhum evento registrado ainda.</p> : audit.map((item) => <div className="developer-audit-row" key={item.id}><Activity size={15} /><div><strong>{item.label || item.action || "Evento"}</strong><small>{item.userName || item.userEmail || "Usuário"} · {memberRoleLabel(item.role)}</small></div><time>{dateTimeLabel(item.createdAt)}</time></div>)}</div>
      </div>}
    </div>
  </section>;
  if (fullScreen) return <CentralAdminPanel fullScreen onClose={onClose} onFeedback={onFeedback} />;
  return panel;
}

function AdminWorkspace({ theme, onThemeChange }: { theme: Theme; onThemeChange: (theme: Theme) => void }) {
  const feedback = useFeedback();
  const access = useAccess();
  const registeredProfile = useRegisteredProfile();
  const [newMemberRole, setNewMemberRole] = useState<"student" | "teacher" | null>(null);
  const [registeredStudents, setRegisteredStudents] = useState<RegisteredStudent[]>([]);
  const [academyMembers, setAcademyMembers] = useState<DeveloperMember[]>([]);
  const [dashboardCharges, setDashboardCharges] = useState<MonthlyCharge[]>([]);
  const [dashboardAttendance, setDashboardAttendance] = useState<AttendanceRecord[]>([]);
  const [dashboardExecutions, setDashboardExecutions] = useState<WorkoutExecution[]>([]);
  const [dashboardSearch, setDashboardSearch] = useState("");
  const [metricsVisible, setMetricsVisible] = useState(true);
  const [presenceNow, setPresenceNow] = useState(() => Date.now());

  useEffect(() => {
    const intervalId = window.setInterval(() => setPresenceNow(Date.now()), 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    if (!db) {
      const syncLocalDashboard = () => {
        setRegisteredStudents(readLocalCollection<RegisteredStudent>(access.academyId, "students"));
        setAcademyMembers(readLocalCollection<DeveloperMember>(access.academyId, "members"));
        setDashboardCharges(readLocalCollection<MonthlyCharge>(access.academyId, "monthlyCharges").filter(activeCharge));
        setDashboardAttendance(readLocalCollection<AttendanceRecord>(access.academyId, "attendance"));
        setDashboardExecutions(readLocalCollection<WorkoutExecution>(access.academyId, "workoutExecutions"));
      };
      syncLocalDashboard();
      window.addEventListener("orquestra-fit:collection-updated", syncLocalDashboard);
      return () => window.removeEventListener("orquestra-fit:collection-updated", syncLocalDashboard);
    }
    const unsubscribeStudents = onSnapshot(collection(db, "academies", access.academyId, "students"), (snapshot) => {
      setRegisteredStudents(snapshot.docs.map((student) => {
        const data = student.data() as { name?: string; plan?: string; birthDate?: string | null; active?: boolean; registrationStatus?: string };
        return { id: student.id, name: data.name ?? "Aluno sem nome", plan: data.plan ?? "Sem plano", birthDate: data.birthDate ?? null, active: data.active, registrationStatus: data.registrationStatus };
      }));
    }, (error) => console.error("Não foi possível atualizar a lista de alunos.", error));
    const unsubscribeMembers = onSnapshot(collection(db, "academies", access.academyId, "members"), (snapshot) => {
      setAcademyMembers(snapshot.docs.map((member) => ({ id: member.id, ...(member.data() as Omit<DeveloperMember, "id">) })));
    }, (error) => console.error("Não foi possível atualizar a presença dos alunos.", error));
    const unsubscribeCharges = onSnapshot(collection(db, "academies", access.academyId, "monthlyCharges"), (snapshot) => {
      setDashboardCharges(snapshot.docs.map((charge) => {
        const data = charge.data() as Omit<MonthlyCharge, "id">;
        const status: MonthlyCharge["status"] = data.status === "paid" ? "paid" : "pending";
        return { id: charge.id, ...data, amount: Number(data.amount ?? 0), status };
      }).filter(activeCharge));
    }, (error) => console.error("Não foi possível atualizar o resumo financeiro.", error));
    const unsubscribeAttendance = onSnapshot(collection(db, "academies", access.academyId, "attendance"), (snapshot) => {
      setDashboardAttendance(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<AttendanceRecord, "id">) })));
    }, (error) => console.error("Não foi possível atualizar a frequência.", error));
    const unsubscribeExecutions = onSnapshot(collection(db, "academies", access.academyId, "workoutExecutions"), (snapshot) => {
      setDashboardExecutions(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<WorkoutExecution, "id">) })));
    }, (error) => console.error("Não foi possível atualizar os treinos concluídos.", error));
    return () => { unsubscribeStudents(); unsubscribeMembers(); unsubscribeCharges(); unsubscribeAttendance(); unsubscribeExecutions(); };
  }, [access.academyId]);

  const visitDatesByStudent = useMemo(() => {
    const dates = new Map<string, Set<string>>();
    const add = (studentId: string, date: string | null) => {
      if (!studentId || !date) return;
      const current = dates.get(studentId) ?? new Set<string>();
      current.add(date);
      dates.set(studentId, current);
    };
    dashboardAttendance.filter((item) => item.status !== "absent").forEach((item) => add(item.studentId, item.date || null));
    dashboardExecutions.forEach((item) => add(item.studentId, dateKeyFromValue(item.completedAt)));
    return dates;
  }, [dashboardAttendance, dashboardExecutions]);
  const students = registeredStudents.map((student) => ({
      id: student.id,
      initials: student.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase(),
      name: student.name,
      plan: student.plan,
      status: student.active === false || ["inactive", "archived", "pending_completion", "activation_pending"].includes(student.registrationStatus ?? "") ? "Inativo" : "Ativo",
      visits: String(new Set([...(visitDatesByStudent.get(student.id) ?? new Set<string>()), ...(student.userId ? [...(visitDatesByStudent.get(student.userId) ?? new Set<string>())] : [])]).size),
      next: "A definir",
    }));
  const visibleStudents = sortByName(students.filter((student) => `${student.name} ${student.plan}`.toLowerCase().includes(dashboardSearch.trim().toLowerCase())));
  const dashboardTotal = dashboardCharges.reduce((total, charge) => total + charge.amount, 0);
  const dashboardReceived = dashboardCharges.filter((charge) => charge.status === "paid").reduce((total, charge) => total + charge.amount, 0);
  const dashboardOverdue = dashboardCharges.filter((charge) => chargeViewStatus(charge) === "overdue");
  const dashboardOpen = dashboardCharges.filter((charge) => charge.status !== "paid").reduce((total, charge) => total + charge.amount, 0);
  const dashboardPercent = dashboardTotal ? Math.round((dashboardReceived / dashboardTotal) * 100) : 0;
  const resolveStudentId = (studentId: string) => registeredStudents.find((student) => student.id === studentId || student.userId === studentId)?.id ?? studentId;
  const todayVisits = new Set([...dashboardAttendance.filter((item) => item.status !== "absent" && item.date === todayIso()).map((item) => resolveStudentId(item.studentId)), ...dashboardExecutions.filter((item) => dateKeyFromValue(item.completedAt) === todayIso()).map((item) => resolveStudentId(item.studentId))]);
  const onlineLimit = presenceNow - 5 * 60 * 1000;
  const presentStudentCount = academyMembers.filter((member) => {
    if (member.role !== "student" || member.active === false) return false;
    const lastSeen = firestoreDate(member.lastSeenAt);
    return Boolean(member.presenceStatus !== "left" && lastSeen && lastSeen.getTime() >= onlineLimit);
  }).length;
  const today = new Date();
  const birthdayStudents = registeredStudents.filter((student) => { const parts = student.birthDate?.split("-").map(Number); return parts?.[1] === today.getMonth() + 1 && parts?.[2] === today.getDate(); });
  const money = (value: number) => `R$ ${value.toFixed(2).replace(".", ",")}`;
  return (
    <>
    <WorkspaceShell profile="Gestão" theme={theme} onThemeChange={onThemeChange} onNewStudent={() => setNewMemberRole("student")}>
      <div className="workspace-content">
        <AcademySubscriptionNotice />
        <section className="workspace-intro">
          <div><span>{brazilLongDate()}</span><h2>{brazilGreeting()}, {firstName(registeredProfile?.name || registeredProfile?.displayName || access.user.displayName, access.user.email)}.</h2><div className="manager-online-indicator" title="Alunos com sessão ativa e última atividade nos últimos 5 minutos"><i aria-hidden="true" /><span>Alunos presentes</span><strong>{presentStudentCount}</strong></div></div>
        </section>
        <div className="dashboard-metrics-heading"><span>INDICADORES</span><button type="button" onClick={() => setMetricsVisible((visible) => !visible)} aria-label={metricsVisible ? "Ocultar indicadores" : "Mostrar indicadores"}>{metricsVisible ? <EyeOff /> : <Eye />}<span>{metricsVisible ? "Ocultar valores" : "Mostrar valores"}</span></button></div>
        <section className={metricsVisible ? "metric-grid" : "metric-grid metrics-hidden"}>
          <MetricCard icon={Users} label="Alunos ativos" value={metricsVisible ? String(registeredStudents.filter((student) => student.active !== false && !["inactive", "archived", "pending_completion", "activation_pending"].includes(student.registrationStatus ?? "")).length) : "••••"} note={metricsVisible ? `${registeredStudents.length} cadastro${registeredStudents.length === 1 ? "" : "s"} total` : "Valor protegido"} />
          <MetricCard icon={CircleDollarSign} label="Receita prevista" value={metricsVisible ? money(dashboardTotal) : "R$ ••••"} note={metricsVisible ? `${dashboardPercent}% já recebido` : "Valor protegido"} />
          <MetricCard icon={Banknote} label="Em aberto" value={metricsVisible ? money(dashboardOpen) : "R$ ••••"} note={metricsVisible ? `${dashboardCharges.filter((charge) => charge.status !== "paid").length} mensalidades` : "Valor protegido"} warning={dashboardOpen > 0} />
          <MetricCard icon={Activity} label="Frequência hoje" value={metricsVisible ? String(todayVisits.size) : "••••"} note={metricsVisible ? "alunos com visita registrada" : "Valor protegido"} />
        </section>
        <nav className="dashboard-shortcuts" aria-label="Atalhos">
          <button type="button" onClick={() => setNewMemberRole("student")}><Plus />Novo aluno</button>
          <button type="button" onClick={() => navigateWorkspace("Treinos")}><ClipboardList />Montar treino</button>
          <button type="button" onClick={() => navigateWorkspace("Avaliações")}><Activity />Nova avaliação</button>
          <button type="button" onClick={() => { try { sessionStorage.setItem("orquestra-fit:finance-open", "charges"); } catch { /* abre o financeiro normalmente */ } navigateWorkspace("Financeiro"); }}><Banknote />Receber</button>
          <button type="button" onClick={() => navigateWorkspace("Aulas e reservas")}><CalendarDays />Criar aula</button>
          <button type="button" onClick={() => setNewMemberRole("teacher")}><UserRoundCheck />Novo professor</button>
        </nav>
        {birthdayStudents.length > 0 && <section className="birthday-alert"><Sparkles /><div><small>ANIVERSARIANTE DO DIA</small><strong>{birthdayStudents.map((student) => student.name).join(", ")}</strong><span>{birthdayStudents.length === 1 ? "Hoje é aniversário deste aluno." : "Hoje é aniversário destes alunos."}</span></div><button type="button" onClick={() => navigateWorkspace("Alunos", birthdayStudents[0].id)}>Abrir cadastro <ChevronRight /></button></section>}
        <section className="operations-grid">
          <article className="workspace-panel student-table-panel">
            <header><div><span>OPERAÇÃO</span><h3>Alunos para acompanhar</h3></div><button onClick={() => navigateWorkspace("Alunos")}>Ver todos <ArrowRight /></button></header>
            <div className="workspace-search"><Search /><input value={dashboardSearch} onChange={(event) => setDashboardSearch(event.target.value)} placeholder="Buscar aluno" aria-label="Buscar aluno" /></div>
            <div className="student-table">
              <div className="table-row table-head"><span>Aluno</span><span>Plano</span><span>Situação</span><span>Visitas</span><span>Próximo treino</span><span /></div>
              {visibleStudents.length === 0 ? <div className="directory-empty"><Users /><p>{students.length === 0 ? "Nenhum aluno cadastrado ainda." : "Nenhum aluno encontrado."}</p></div> : visibleStudents.map((student) => (
                <div className="table-row" key={student.id}>
                  <span className="table-person"><i>{student.initials}</i><strong>{student.name}</strong></span>
                  <span>{student.plan}</span>
                  <span><em className={student.status === "Em atraso" ? "late" : student.status === "Vence hoje" ? "due" : ""}>{student.status}</em></span>
                  <span>{student.visits}</span><span>{student.next}</span><button aria-label={`Abrir ${student.name}`} onClick={() => navigateWorkspace("Alunos", student.id)}><ChevronRight /></button>
                </div>
              ))}
            </div>
          </article>
          <aside className="workspace-panel finance-card">
            <header><div><span>FINANCEIRO</span><h3>Recebimentos do mês</h3></div><button aria-label="Abrir financeiro" onClick={() => navigateWorkspace("Financeiro")}><MoreHorizontal /></button></header>
            <div className="finance-total"><small>PREVISTO</small><strong>{money(dashboardTotal)}</strong><span>{dashboardCharges.length} mensalidades cadastradas</span></div>
            <div className="finance-bar"><i style={{ width: `${dashboardPercent}%` }} /><b style={{ width: `${Math.max(0, 100 - dashboardPercent)}%` }} /></div>
            <div className="finance-legend">
              <div><span><i className="received" />Recebido</span><strong>{money(dashboardReceived)}</strong></div>
              <div><span><i className="pending" />Em aberto</span><strong>{money(dashboardOpen)}</strong></div>
              <div><span><i className="overdue" />Em atraso</span><strong>{money(dashboardOverdue.reduce((total, charge) => total + charge.amount, 0))}</strong></div>
            </div>
            <button className="outline-action" onClick={() => navigateWorkspace("Financeiro")}>Abrir financeiro <ArrowRight /></button>
          </aside>
        </section>
      </div>
    </WorkspaceShell>
    {/* Fora do WorkspaceShell: o conteúdo filho só aparece na Visão geral, e o cadastro precisa abrir em qualquer aba. */}
    {newMemberRole && <NewMemberModal role={newMemberRole} onClose={() => setNewMemberRole(null)} onFeedback={feedback} />}
    </>
  );
}

function NewMemberModal({ role, onClose, onFeedback }: { role: "student" | "teacher"; onClose: () => void; onFeedback: (message: string) => void }) {
  const access = useAccess();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [loginMethod, setLoginMethod] = useState<StudentLoginMethod>("username");
  const [studentUsername, setStudentUsername] = useState("");
  const [phone, setPhone] = useState("");
  const [cpf, setCpf] = useState("");
  const [address, setAddress] = useState("");
  const [cref, setCref] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [plan, setPlan] = useState("Sem plano");
  const [planId, setPlanId] = useState("");
  const [availablePlans, setAvailablePlans] = useState<AcademyPlan[]>([]);
  const [planStartDate, setPlanStartDate] = useState(() => todayIso());
  const [firstDueDate, setFirstDueDate] = useState(() => todayIso());
  const [planEndManual, setPlanEndManual] = useState(false);
  const [signupBilling, setSignupBilling] = useState(enrollmentForm);
  const [signupDiscountType, setSignupDiscountType] = useState<"" | "amount" | "percent">("");
  const [signupDiscountValue, setSignupDiscountValue] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [anatomyProfile, setAnatomyProfile] = useState<"masculino" | "feminino">("masculino");
  const [code, setCode] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sendWelcome, setSendWelcome] = useState(true);
  const [step, setStep] = useState(0);
  const draftHydrated = useRef(false);
  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null);
  const academyName = useAcademyDisplayName(access.academyId);

  const draftKey = `orquestra-fit:${access.academyId}:new-member-draft:${role}`;
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(draftKey);
      if (raw) {
        const draft = JSON.parse(raw) as Record<string, unknown>;
        if (typeof draft.name === "string") setName(draft.name);
        if (typeof draft.email === "string") setEmail(draft.email);
        if (typeof draft.contactEmail === "string") setContactEmail(draft.contactEmail);
        if (draft.loginMethod === "username" || draft.loginMethod === "email_password" || draft.loginMethod === "google") setLoginMethod(draft.loginMethod);
        if (typeof draft.studentUsername === "string") setStudentUsername(draft.studentUsername);
        if (typeof draft.phone === "string") setPhone(draft.phone);
        if (typeof draft.cpf === "string") setCpf(draft.cpf);
        if (typeof draft.address === "string") setAddress(draft.address);
        if (typeof draft.cref === "string") setCref(draft.cref);
        if (typeof draft.specialty === "string") setSpecialty(draft.specialty);
        if (typeof draft.planId === "string") setPlanId(draft.planId);
        if (typeof draft.plan === "string") setPlan(draft.plan);
        if (typeof draft.planStartDate === "string") setPlanStartDate(draft.planStartDate);
        if (typeof draft.firstDueDate === "string") setFirstDueDate(draft.firstDueDate);
        if (typeof draft.birthDate === "string") setBirthDate(draft.birthDate);
        if (draft.anatomyProfile === "feminino" || draft.anatomyProfile === "masculino") setAnatomyProfile(draft.anatomyProfile);
        if (typeof draft.signupDiscountType === "string") setSignupDiscountType(draft.signupDiscountType as "" | "amount" | "percent");
        if (typeof draft.signupDiscountValue === "string") setSignupDiscountValue(draft.signupDiscountValue);
        if (typeof draft.step === "number") setStep(Math.max(0, Math.min(3, draft.step)));
      }
    } catch { /* rascunho corrompido não impede um novo cadastro */ }
    draftHydrated.current = true;
  }, [draftKey]);
  useEffect(() => {
    if (!draftHydrated.current || code || typeof window === "undefined") return;
    const handle = window.setTimeout(() => {
      try {
        window.localStorage.setItem(draftKey, JSON.stringify({ name, email, contactEmail, loginMethod, studentUsername, phone, cpf, address, cref, specialty, plan, planId, planStartDate, firstDueDate, signupDiscountType, signupDiscountValue, birthDate, anatomyProfile, step }));
        setDraftSavedAt(Date.now());
      } catch { /* armazenamento local indisponível */ }
    }, 250);
    return () => window.clearTimeout(handle);
  }, [draftKey, code, name, email, contactEmail, loginMethod, studentUsername, phone, cpf, address, cref, specialty, plan, planId, planStartDate, firstDueDate, signupDiscountType, signupDiscountValue, birthDate, anatomyProfile, step]);

  useEffect(() => {
    if (!db) {
      setAvailablePlans(readLocalCollection<AcademyPlan>(access.academyId, "plans").filter((item) => item.active !== false));
      return;
    }
    return onSnapshot(collection(db, "academies", access.academyId, "plans"), (snapshot) => {
      setAvailablePlans(snapshot.docs.map((item) => {
        const data = item.data() as { name?: string; price?: number; registrationFee?: number; interval?: string; weeklyVisitLimit?: number | null; dailyEntryLimit?: number | null; allowedWeekdays?: unknown; active?: boolean };
        return { id: item.id, name: data.name ?? "Plano sem nome", price: Number(data.price ?? 0), registrationFee: Number(data.registrationFee ?? 0), interval: data.interval ?? "Mensal", weeklyVisitLimit: typeof data.weeklyVisitLimit === "number" && Number.isInteger(data.weeklyVisitLimit) ? data.weeklyVisitLimit : null, dailyEntryLimit: typeof data.dailyEntryLimit === "number" && Number.isInteger(data.dailyEntryLimit) ? data.dailyEntryLimit : 1, allowedWeekdays: Array.isArray(data.allowedWeekdays) ? data.allowedWeekdays.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6) : [], active: data.active !== false };
      }).filter((item) => item.active));
    }, () => setAvailablePlans([]));
  }, [access.academyId]);

  const selectedPlan = availablePlans.find((item) => item.id === planId);
  const chooseSignupPlan = (nextPlanId: string, nextPlan?: AcademyPlan) => {
    setPlanId(nextPlanId);
    setPlanEndManual(false);
    setFirstDueDate(nextPlan ? addPlanMonthsIso(planStartDate, planIntervalMonths(nextPlan.interval)) : "");
    setSignupBilling(enrollmentForm(nextPlan?.registrationFee));
    if (!nextPlan) { setSignupDiscountType(""); setSignupDiscountValue(""); }
  };
  const selectedPlanName = selectedPlan?.name || plan;
  const signupDiscount = normalizeDiscount(signupDiscountType, signupDiscountValue.replace(",", "."));
  const discountedPrice = selectedPlan ? applyDiscount(selectedPlan.price, signupDiscount?.type, signupDiscount?.value) : 0;
  const { registrationFee, monthlyPayment, feePayment, installments, feeInstallments } = enrollmentPayload(signupBilling, discountedPrice);
  function signupCharges(studentId: string): MonthlyCharge[] {
    const rows: MonthlyCharge[] = [];
    function add(amount: number, date: string, count: number, method: string, paymentParts: Array<{ method: PaymentMethod; amount: number }>, fee: boolean) {
      if (!(amount > 0)) return;
      const id = (fee ? "registration-fee-" : "registration-") + studentId;
      const title = fee ? "Taxa de matrícula" : selectedPlanName;
      const parts = count > 1 ? suggestInstallments(amount, count, date) : [{ amount, dueDate: date }];
      parts.forEach((part, i) => rows.push({
        ...part, studentId, studentName: capitalizeName(name.trim()), planId: selectedPlan?.id ?? null, accessCodeId: studentId,
        id: i ? id + "-part-" + (i+1) : id, planName: count > 1 ? title + " · parcela " + (i+1) + "/" + count : title,
        origin: i ? "installment" : "student_registration", chargeType: fee ? "registration" : "monthly",
        ...(count > 1 ? { installmentGroupId: id, billingCycleDate: date, originalAmount: amount, basePlanName: title } : {}),
        ...(i ? { parentChargeId: id } : {}),
        ...(method ? { status: "paid", paymentMethod: paymentParts.length === 1 ? paymentParts[0].method : method as PaymentMethod, ...(paymentParts.length > 1 ? { paymentBreakdown: paymentParts } : {}) } : { status: "pending" }),
      }));
    }
    add(discountedPrice, firstDueDate, installments, monthlyPayment, enrollmentPayload(signupBilling, discountedPrice).monthlyPaymentParts, false);
    add(registrationFee, todayIso(), feeInstallments, feePayment, enrollmentPayload(signupBilling, discountedPrice).feePaymentParts, true);
    return rows;
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (!name.trim()) {
      setError("Informe o nome completo.");
      return;
    }
    const cpfDigits = cpf.replace(/\D/g, "");
    if ((role === "student" || role === "teacher") && cpfDigits.length !== 11) { setError("Informe os 11 dígitos do CPF para identificar este cadastro."); return; }
    setSaving(true);
    setError(null);
    const studentInvitedEmail = loginMethod === "username" ? null : email.trim().toLowerCase() || null;
    const studentContactEmail = loginMethod === "username" ? contactEmail.trim().toLowerCase() || null : email.trim().toLowerCase() || null;
    const invitedUsername = role === "student" && loginMethod === "username" ? normalizeUsername(studentUsername) : null;
    let failureStage = "salvar o cadastro";
    try {
      if (db) {
        if (!functions) throw new Error("Serviço seguro de cadastro indisponível.");
        failureStage = "salvar o cadastro no servidor";
        const result = await httpsCallable<Record<string, unknown>, { ok: boolean; codeId: string; registrationStatus?: string }>(functions, "createMemberInvitation")({
          academyId: access.academyId,
          role,
          name: capitalizeName(name.trim()),
          email: role === "student" ? studentContactEmail : email.trim().toLowerCase() || null,
          loginMethod: role === "student" ? loginMethod : null,
          username: role === "student" ? invitedUsername : null,
          loginEmail: role === "student" ? studentInvitedEmail : email.trim().toLowerCase() || null,
          contactEmail: role === "student" ? studentContactEmail : email.trim().toLowerCase() || null,
          phone: phone || null,
          cpf: role === "student" || role === "teacher" ? cpfDigits : null,
          birthDate: birthDate || null,
          address: address.trim() || null,
          planId: role === "student" ? selectedPlan?.id ?? null : null,
          planStartedAt: role === "student" && selectedPlan ? planStartDate : null,
          firstDueDate: role === "student" && selectedPlan ? firstDueDate : null,
          planEndsAt: role === "student" && selectedPlan ? firstDueDate : null,
          registrationFee: role === "student" ? registrationFee : 0,
          discountType: role === "student" ? signupDiscount?.type ?? null : null,
          discountValue: role === "student" ? signupDiscount?.value ?? 0 : 0,
          anatomyProfile,
          cref: role === "teacher" ? cref.trim() || null : null,
          specialty: role === "teacher" ? capitalizeName(specialty.trim()) || null : null,
          monthlyPayment: role === "student" ? enrollmentPayload(signupBilling, discountedPrice).monthlyPayment : "",
          monthlyPaymentParts: role === "student" ? enrollmentPayload(signupBilling, discountedPrice).monthlyPaymentParts : [],
          feePayment: role === "student" ? enrollmentPayload(signupBilling, discountedPrice).feePayment : "",
          feePaymentParts: role === "student" ? enrollmentPayload(signupBilling, discountedPrice).feePaymentParts : [],
          installments: role === "student" ? enrollmentPayload(signupBilling, discountedPrice).installments : 1,
          feeInstallments: role === "student" ? enrollmentPayload(signupBilling, discountedPrice).feeInstallments : 1,
          paymentNote: role === "student" ? enrollmentPayload(signupBilling, discountedPrice).paymentNote : "",
        });
        setCode(result.data.codeId);
        // A lista de alunos mantém os convites pendentes em uma consulta
        // própria. Avise-a assim que o convite for criado para que o novo
        // cadastro apareça sem exigir Ctrl+F5 ou uma nova navegação.
        if (role === "student" && typeof window !== "undefined") {
          window.dispatchEvent(new Event("orquestra-fit:directory-refresh"));
        }
      } else {
        const id = `local-${role}-${Date.now()}`;
        if (role === "student") {
          const students = readLocalCollection<RegisteredStudent>(access.academyId, "students");
          if (cpfDigits && students.some((student) => student.cpf?.replace(/\D/g, "") === cpfDigits)) throw new Error("Este CPF já pertence a outro aluno cadastrado.");
          writeLocalCollection(access.academyId, "students", [...students, { id, name: capitalizeName(name.trim()), email: studentContactEmail, username: invitedUsername, loginMethod, loginIdentifier: invitedUsername ?? studentInvitedEmail, phone: phone || null, cpf: cpf || null, address: address.trim() || null, birthDate: birthDate || null, plan: selectedPlanName, planId: selectedPlan?.id ?? null, planPrice: selectedPlan?.price ?? null, weeklyVisitLimit: selectedPlan?.weeklyVisitLimit ?? null, dailyEntryLimit: selectedPlan?.dailyEntryLimit ?? 1, allowedWeekdays: selectedPlan?.allowedWeekdays ?? [], registrationFee, planInterval: selectedPlan?.interval ?? null, initialDueDate: selectedPlan ? firstDueDate : null, nextBillingDate: selectedPlan ? firstDueDate : null, planStartedAt: selectedPlan ? planStartDate : null, planEndsAt: selectedPlan ? firstDueDate : null, discountType: signupDiscount?.type ?? null, discountValue: signupDiscount?.value ?? 0, joinedAt: todayIso(), teacherId: null, anatomyProfile, active: true, accessBlocked: false }]);
          writeLocalCollection(access.academyId, "monthlyCharges", [...readLocalCollection<MonthlyCharge>(access.academyId, "monthlyCharges"), ...signupCharges(id)]);

        } else {
          const teachers = readLocalCollection<RegisteredTeacher>(access.academyId, "teachers");
          writeLocalCollection(access.academyId, "teachers", [...teachers, { id, name: capitalizeName(name.trim()), email: email.trim() || null, phone: phone || null, cpf: cpf || null, birthDate: birthDate || null, cref: cref.trim() || null, specialty: capitalizeName(specialty.trim()) || null, active: true }]);
        }
      }
      try { window.localStorage.removeItem(draftKey); } catch { /* segue após salvar */ }
      setDraftSavedAt(null);
      onFeedback(`${role === "student" ? "Aluno" : "Professor"} cadastrado. Envie o código para ativar o acesso.`);
    } catch (error) {
      const duplicateCpf = (error as { code?: string }).code === "functions/already-exists" || error instanceof Error && error.message.startsWith("Este CPF");
      const message = withErrorReference(duplicateCpf && error instanceof Error ? `${error.message} Procure o CPF na aba Alunos e edite o cadastro existente ou confira o número informado.` : `Não foi possível ${failureStage}.`, error);
      setError(message);
    } finally {
      setSaving(false);
    }
  }
  const appUrl = typeof window !== "undefined" ? window.location.origin : "https://fit.orquestracs.com";
  const accessHint = role === "student"
    ? loginMethod === "username" ? `use o usuário ${normalizeUsername(studentUsername)} e crie uma senha` : loginMethod === "google" ? `use Continuar com Google com ${email.trim()}` : `use o e-mail ${email.trim()} e crie uma senha`
    : email.trim() ? `entre com o e-mail ${email.trim()} (Google ou senha)` : "crie um usuário e uma senha";
  const inviteWhatsappHref = phone && (role === "teacher" || sendWelcome) ? whatsappMessageHref(phone, accessWhatsappMessage(academyName, appUrl, role === "teacher"
    ? `Entre com ${accessHint}.`
    : loginMethod === "username" ? `Use o usuário ${normalizeUsername(studentUsername)} e crie sua senha.` : loginMethod === "google" ? `Toque em “Continuar com Google” usando ${email.trim()}.` : `Use o e-mail ${email.trim()} e crie sua senha.`, code ?? "")) : "";
  const steps = role === "student" ? ["Quem é", "Plano", "Dados", "Enviar"] : ["Quem é", "Acesso", "Perfil"];
  const lastStep = steps.length - 1;
  const phoneReady = phone.replace(/\D/g, "").length >= 10;
  const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  function stepError(current: number) {
    if (current === 0 && !name.trim()) return "Informe o nome completo.";
    if (current === 0 && phone && !phoneReady) return "Confira o número de WhatsApp com DDD.";
    if (role === "student" && current === 0) {
      if (loginMethod === "username" && !/^[a-z0-9][a-z0-9._-]{2,30}$/.test(normalizeUsername(studentUsername))) return "Informe um usuário com 3 a 31 caracteres, sem espaços ou acentos.";
      if (loginMethod !== "username" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "Informe o e-mail que o aluno usará para entrar.";
      if (loginMethod === "username" && contactEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim())) return "Confira o e-mail de contato ou deixe-o em branco.";
    }
    if (role === "student" && current === 1) {
      if (signupDiscountType && !signupDiscount) return "Confira o desconto.";
      if (selectedPlan && !firstDueDate) return "Informe o fim do plano / vencimento.";
      if (selectedPlan && planStartDate && firstDueDate && firstDueDate < planStartDate) return "O fim do plano não pode ser anterior ao início.";
      return enrollmentError(signupBilling, discountedPrice);
    }
    if (role === "student" && current === 2 && !birthDate) return "Informe a data de nascimento.";
    if ((role === "student" || role === "teacher") && current === 2 && cpf.replace(/\D/g, "").length !== 11) return "Informe os 11 dígitos do CPF para identificar este cadastro.";
    if (role === "teacher" && email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return current >= 1 ? "Confira o e-mail ou deixe em branco." : null;
    return null;
  }

  function goNext(event: React.FormEvent<HTMLFormElement>) {
    if (step < lastStep) {
      event.preventDefault();
      const problem = stepError(step);
      if (problem) { setError(problem); return; }
      setError(null);
      setStep(step + 1);
      return;
    }
    const problem = [0, 1, 2].map(stepError).find(Boolean);
    if (problem) { event.preventDefault(); setError(problem); return; }
    void submit(event);
  }

  return (
    <div className="permissions-backdrop" role="dialog" aria-modal="true" aria-labelledby="new-student-title">
      <section className="student-modal member-wizard">
        <header><div><span>{code ? "PRONTO" : `ETAPA ${step + 1} DE ${steps.length}`}</span><h2 id="new-student-title">{code ? "Cadastro criado" : `Novo ${role === "student" ? "aluno" : "professor"}`}</h2>{!code && <small className="member-draft-status" aria-live="polite">{draftSavedAt ? "Rascunho salvo neste dispositivo" : "Preenchimento salvo automaticamente"}</small>}</div><button aria-label="Fechar cadastro" onClick={onClose}><X /></button></header>
        {!code && <ol className="wizard-steps" aria-label="Etapas do cadastro">{steps.map((label, index) => <li key={label} className={index === step ? "current" : index < step ? "done" : ""} aria-current={index === step ? "step" : undefined}><span>{index < step ? <Check size={12} /> : index + 1}</span>{label}</li>)}</ol>}
        {!code ? (
          <form className="student-form wizard-form" onSubmit={goNext} onChange={() => { if (error) setError(null); }} noValidate>
            {step === 0 && <div className="wizard-panel" key="s0">
              <label>Nome completo<input value={name} onChange={(event) => setName(capitalizeName(event.target.value))} autoComplete="name" autoFocus /></label>
              <label>WhatsApp<input value={phone} onChange={(event) => setPhone(maskPhone(event.target.value))} inputMode="tel" placeholder="(00) 00000-0000" /><small>Use este número para enviar o link e o código por WhatsApp.</small></label>
              {role === "student" && <>
                <label>Como o aluno vai entrar?<select value={loginMethod} onChange={(event) => setLoginMethod(event.target.value as StudentLoginMethod)}><option value="username">Usuário e senha (sem e-mail)</option><option value="email_password">E-mail e senha</option><option value="google">Conta Google</option></select><small>O e-mail só é necessário se você escolher e-mail ou Google. O código é usado apenas na primeira entrada.</small></label>
                {loginMethod === "username" ? <><label>Nome de usuário<input value={studentUsername} onChange={(event) => setStudentUsername(normalizeUsername(event.target.value))} autoComplete="username" placeholder="Ex.: joao.silva" /><small>3 a 31 caracteres; sem espaços ou acentos. O aluno criará a senha ao ativar.</small></label><label>E-mail de contato <small>opcional</small><input type="email" value={contactEmail} onChange={(event) => setContactEmail(event.target.value)} autoComplete="email" placeholder="aluno@exemplo.com" /></label></> : <label>{loginMethod === "google" ? "E-mail da conta Google" : "E-mail de acesso"}<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" placeholder="aluno@exemplo.com" /><small>{loginMethod === "google" ? "O aluno deve ativar usando Continuar com Google e esta mesma conta." : "Aceita Gmail, Hotmail ou outro endereço. O aluno criará uma senha para o app."}</small></label>}
              </>}
            </div>}
            {role === "student" && step === 1 && <div className="wizard-panel" key="s1">
              {availablePlans.length > 0 ? <div className="plan-choices" role="radiogroup" aria-label="Plano"><button type="button" role="radio" aria-checked={!planId} className={!planId ? "selected" : ""} onClick={() => chooseSignupPlan("")}>Sem plano</button>{sortByName(availablePlans).map((item) => <button key={item.id} type="button" role="radio" aria-checked={planId === item.id} className={planId === item.id ? "selected" : ""} onClick={() => chooseSignupPlan(item.id, item)}><strong>{item.name}</strong><span>{money(item.price)} · {item.interval}</span>{item.weeklyVisitLimit ? <small>Até {item.weeklyVisitLimit} entradas por semana{item.allowedWeekdays?.length ? ` · ${item.allowedWeekdays.length} dia(s) fixo(s)` : ""}</small> : <small>Acesso sem limite semanal{item.allowedWeekdays?.length ? ` · ${item.allowedWeekdays.length} dia(s) fixo(s)` : ""}</small>}{(item.registrationFee ?? 0) > 0 && <small>Matrícula opcional {money(item.registrationFee!)}</small>}</button>)}</div>
                : <label>Plano<select value={plan} onChange={(event) => setPlan(event.target.value)}><option>Sem plano</option><option>Mensal</option><option>Trimestral</option><option>Semestral</option><option>Anual</option></select><small>Sem planos com valor cadastrados. A cobrança pode ser criada depois.</small></label>}
              {selectedPlan && <PlanDateFields start={planStartDate} end={firstDueDate} interval={selectedPlan.interval} onStartChange={(value) => { setPlanStartDate(value); if (!planEndManual) setFirstDueDate(addPlanMonthsIso(value, planIntervalMonths(selectedPlan.interval))); }} onEndChange={(value) => { setFirstDueDate(value); setPlanEndManual(true); }} />}
              {selectedPlan && selectedPlan.price > 0 && <div className="signup-discount"><label>Desconto<select value={signupDiscountType} onChange={(event) => setSignupDiscountType(event.target.value as "" | "amount" | "percent")}><option value="">Sem desconto</option><option value="amount">Em reais (R$)</option><option value="percent">Em porcentagem (%)</option></select></label>{signupDiscountType && <label>{signupDiscountType === "percent" ? "Porcentagem" : "Valor"}<input inputMode="decimal" value={signupDiscountValue} onChange={(event) => setSignupDiscountValue(event.target.value.replace(/[^0-9.,]/g, ""))} placeholder={signupDiscountType === "percent" ? "Ex.: 10" : "Ex.: 20,00"} /></label>}{signupDiscount && <small>Mensalidade fica {money(discountedPrice)} (de {money(selectedPlan.price)}).</small>}</div>}
              <EnrollmentFields value={signupBilling} change={setSignupBilling} monthly={discountedPrice} due={firstDueDate} />
            </div>}
            {role === "student" && step === 2 && <div className="wizard-panel" key="s2">
              <label>Data de nascimento<input type="date" value={birthDate} onChange={(event) => setBirthDate(event.target.value)} max={todayIso()} autoFocus /></label>
              <fieldset className="wizard-toggle"><legend>Modelo do corpo no treino</legend><div>{(["feminino", "masculino"] as const).map((option) => <button key={option} type="button" aria-pressed={anatomyProfile === option} onClick={() => setAnatomyProfile(option)}>{option === "feminino" ? "Feminino" : "Masculino"}</button>)}</div></fieldset>
              <label>CPF <small>obrigatório para vincular o cadastro</small><input value={cpf} onChange={(event) => setCpf(maskCpf(event.target.value))} inputMode="numeric" placeholder="000.000.000-00" required /></label>
              <label>Endereço <small>opcional</small><input value={address} onChange={(event) => setAddress(event.target.value)} autoComplete="street-address" placeholder="Rua, número, bairro e cidade" /></label>
            </div>}
            {role === "student" && step === 3 && <div className="wizard-panel wizard-review" key="s3">
              <dl><div><dt>Aluno</dt><dd>{name}</dd></div><div><dt>WhatsApp</dt><dd>{phone || "não informado"}</dd></div><div><dt>Plano</dt><dd>{selectedPlanName}{selectedPlan ? ` · ${money(discountedPrice)}` : ""}{selectedPlan && signupDiscount ? ` (desconto de ${signupDiscount.type === "percent" ? `${signupDiscount.value}%` : money(signupDiscount.value)})` : ""}</dd></div>{selectedPlan && <><div><dt>Início do plano</dt><dd>{formatDate(planStartDate)}</dd></div><div><dt>Fim / vencimento</dt><dd>{formatDate(firstDueDate)}</dd></div></>}{signupCharges("preview").map((row) => <div key={row.id}><dt>{row.planName}</dt><dd>{money(row.amount)} · {row.status === "paid" ? "Pago · " + chargePaymentLabel(row) : "A receber · " + formatDate(row.dueDate)}</dd></div>)}<div><dt>Login do aluno</dt><dd>{loginMethod === "username" ? `Usuário: ${normalizeUsername(studentUsername)}` : loginMethod === "google" ? `Google: ${email.trim()}` : `E-mail e senha: ${email.trim()}`}</dd></div><div><dt>Como ativar</dt><dd>Entrar com o login indicado, tocar em “Ativar minha conta” e informar o código. A senha é criada pelo aluno e não fica salva no cadastro.</dd></div></dl>
              {phoneReady && <label className="welcome-toggle"><input type="checkbox" checked={sendWelcome} onChange={(event) => setSendWelcome(event.target.checked)} /><span>Mensagem de acesso<small>Envia o link do app, o login e o código em uma mensagem organizada.</small></span></label>}
            </div>}
            {role === "teacher" && step === 1 && <div className="wizard-panel" key="t1">
              <label>E-mail <small>opcional</small><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" placeholder="Deixe em branco se não tiver" autoFocus /><small>{email.trim() ? "O professor entra com este e-mail (Google ou senha)." : "Sem e-mail, ele cria um usuário e uma senha no primeiro acesso."}</small></label>
            </div>}
            {role === "teacher" && step === 2 && <div className="wizard-panel" key="t2">
              <label>Especialidade <small>opcional</small><input value={specialty} onChange={(event) => setSpecialty(capitalizeName(event.target.value))} placeholder="Ex.: Musculação" autoFocus /></label>
              <label>CREF <small>opcional</small><input value={cref} onChange={(event) => setCref(event.target.value.toUpperCase())} placeholder="Ex.: 012345-G/SP" /></label>
              <details className="wizard-more" open><summary>Identificação e dados do professor</summary>
                <label>CPF <small>obrigatório para identificar o professor</small><input value={cpf} onChange={(event) => setCpf(maskCpf(event.target.value))} inputMode="numeric" placeholder="000.000.000-00" required /></label>
                <label>Data de nascimento<input type="date" value={birthDate} onChange={(event) => setBirthDate(event.target.value)} max={todayIso()} /></label>
              </details>
            </div>}
            {error && <p className="auth-status" role="alert">{error}</p>}
            <div className="student-modal-actions">{step > 0 ? <button type="button" className="modal-secondary" onClick={() => { setError(null); setStep(step - 1); }}>Voltar</button> : <button type="button" className="modal-secondary" onClick={onClose}>Cancelar</button>}<button type="submit" disabled={saving}>{step < lastStep ? "Continuar" : saving ? "Salvando..." : "Cadastrar e gerar código"}</button></div>
          </form>
        ) : (
          <div className="student-invite-result wizard-done"><h3>{name}</h3><div className="generated-code"><code>{code}</code><button onClick={() => navigator.clipboard?.writeText(code).then(() => onFeedback("Código copiado."))}>Copiar</button></div><section className="activation-destination"><strong>Login configurado</strong><p>{role === "student" ? loginMethod === "username" ? `Usuário: ${normalizeUsername(studentUsername)}. O aluno cria uma senha na primeira entrada.` : loginMethod === "google" ? `Conta Google: ${email.trim()}. O aluno deve tocar em “Continuar com Google” com esta conta.` : `E-mail: ${email.trim()}. O aluno cria uma senha do aplicativo na primeira entrada.` : email.trim() ? `E-mail: ${email.trim()}` : "O aluno cria um usuário e uma senha na primeira entrada."}</p><p>Na primeira vez, toque em “Começar primeira entrada”, informe seu login, crie a senha do aplicativo e depois confirme o código. A senha não é visível para a academia; a gestão pode redefinir o acesso se necessário.</p></section>{phone ? <div className="whatsapp-invite-actions"><a className="whatsapp-invite-action" href={inviteWhatsappHref} target="_blank" rel="noreferrer"><MessageCircle size={17} /> Enviar acesso pelo WhatsApp</a><small>Uma única mensagem reúne o link, o login e o código. A senha nunca é enviada.</small></div> : <p>Sem WhatsApp informado: copie o código e entregue à pessoa.</p>}<button className="student-modal-close" onClick={onClose}>Concluir</button></div>
        )}
      </section>
    </div>
  );
}

function ProfessorWorkspace({ theme, onThemeChange }: { theme: Theme; onThemeChange: (theme: Theme) => void }) {
  const access = useAccess();
  const registeredProfile = useRegisteredProfile();
  const feedback = useFeedback();
  const [trainingOpen, setTrainingOpen] = useState(false);
  const [teacherStudentCount, setTeacherStudentCount] = useState(0);
  const [teacherWorkoutCount, setTeacherWorkoutCount] = useState(0);
  useEffect(() => {
    if (!db) return;
    const unsubscribeStudents = onSnapshot(collection(db, "academies", access.academyId, "students"), (snapshot) => setTeacherStudentCount(snapshot.docs.filter((student) => student.data().active !== false).length));
    const unsubscribeWorkouts = onSnapshot(query(collection(db, "academies", access.academyId, "workouts"), where("createdBy", "==", access.userId)), (snapshot) => setTeacherWorkoutCount(snapshot.size));
    return () => { unsubscribeStudents(); unsubscribeWorkouts(); };
  }, [access.academyId, access.userId]);
  const today: Array<{ time: string; name: string; focus: string; status: string }> = [];
  return (
    <WorkspaceShell profile="Professor" theme={theme} onThemeChange={onThemeChange}>
      {trainingOpen ? <TrainingModule onFeedback={feedback} onBack={() => setTrainingOpen(false)} /> : <div className="workspace-content">
        <section className="workspace-intro">
          <div><span>{brazilLongDate()}</span><h2>{brazilGreeting()}, {firstName(registeredProfile?.name || registeredProfile?.displayName || access.user.displayName, access.user.email)}.</h2></div>
          <button onClick={() => setTrainingOpen(true)}><Plus /> Criar treino</button>
        </section>
        <section className="professor-summary">
          <article className="professor-focus">
            <span>PRÓXIMO ATENDIMENTO</span><div className="focus-time">— <small>AGUARDANDO AGENDA</small></div>
            <div className="focus-student"><i>—</i><div><strong>Nenhum atendimento agendado</strong><p>Os próximos compromissos aparecerão aqui.</p></div></div>
            <button onClick={() => navigateWorkspace("Aulas e reservas")}>Ver agenda <ArrowRight /></button>
          </article>
          <div className="professor-metrics">
            <MetricCard icon={Users} label="Alunos da academia" value={String(teacherStudentCount)} note={teacherStudentCount === 0 ? "Nenhum aluno cadastrado" : "Todos os alunos cadastrados"} />
            <MetricCard icon={ClipboardList} label="Treinos publicados" value={String(teacherWorkoutCount)} note={teacherWorkoutCount === 0 ? "Nenhum treino publicado" : "Treinos no sistema"} warning={false} />
          </div>
        </section>
        <section className="professor-grid">
          <article className="workspace-panel agenda-panel">
            <header><div><span>AGENDA DE HOJE</span><h3>Atendimentos</h3></div><button onClick={() => navigateWorkspace("Aulas e reservas")}>Ver semana <ArrowRight /></button></header>
            {today.length > 0 ? today.map((item) => (
              <div className="appointment" key={item.time}><strong>{item.time}</strong><div><h4>{item.name}</h4><p>{item.focus}</p></div><em className={item.status === "Confirmado" ? "confirmed" : ""}>{item.status}</em><button aria-label="Abrir" onClick={() => feedback(`Atendimento de ${item.name} selecionado.`)}><ChevronRight /></button></div>
            )) : <div className="directory-empty"><CalendarDays /><p>Nenhum atendimento cadastrado ainda.</p></div>}
          </article>
          <article className="workspace-panel attention-panel">
            <header><div><span>ACOMPANHAMENTO</span><h3>Precisam de atenção</h3></div></header>
            <div className="directory-empty"><Activity /><p>Nenhum alerta registrado ainda.</p></div>
          </article>
        </section>
      </div>}
    </WorkspaceShell>
  );
}

function MetricCard({ icon: Icon, label, value, note, warning = false }: { icon: typeof Users; label: string; value: string; note: string; warning?: boolean }) {
  return (
    <article className={warning ? "metric-card warning" : "metric-card"}>
      <div className="metric-icon"><Icon /></div><span>{label}</span><strong>{value}</strong><small>{note}</small>
    </article>
  );
}

function PageIntro({ kicker, title, copy }: { kicker: string; title: string; copy: string }) {
  return <header className="page-intro"><span>{kicker}</span><h1>{title}</h1><p>{copy}</p></header>;
}

function StudentNav({ activeTab, onChange }: { activeTab: StudentTab; onChange: (tab: StudentTab) => void }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let hideTimer = window.setTimeout(() => setHidden(true), 3200);
    let lastScrollY = window.scrollY;
    const scheduleHide = () => {
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => setHidden(true), 3200);
    };
    const reveal = () => {
      setHidden(false);
      scheduleHide();
    };
    const onScroll = () => {
      const currentScrollY = window.scrollY;
      if (currentScrollY < lastScrollY - 4) setHidden(false);
      else if (currentScrollY > lastScrollY + 4) setHidden(true);
      lastScrollY = currentScrollY;
      scheduleHide();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pointerdown", reveal, { passive: true });
    window.addEventListener("touchstart", reveal, { passive: true });
    return () => {
      window.clearTimeout(hideTimer);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointerdown", reveal);
      window.removeEventListener("touchstart", reveal);
    };
  }, []);
  return <nav className={`student-nav${hidden ? " is-hidden" : ""}`}>{navItems.map(([id, Icon, label]) => <button key={id} className={activeTab === id ? "active" : ""} onClick={() => onChange(id)}><Icon /><span>{label}</span></button>)}</nav>;
}

function StudentDrawer({ onClose, onChange }: { onClose: () => void; onChange: (tab: StudentTab) => void }) {
  const access = useAccess();
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="student-drawer" onClick={(event) => event.stopPropagation()}>
        <header><AcademyBrand /><button aria-label="Fechar" onClick={onClose}><X /></button></header>
        <div className="drawer-profile"><span>{firstName(access.user.displayName, access.user.email).slice(0, 2).toUpperCase()}</span><div><strong>{accountName(access.user.displayName, access.user.email)}</strong><small>Aluno · plano ativo</small></div></div>
        <nav>{navItems.map(([id, Icon, label]) => <button key={id} onClick={() => { onChange(id); onClose(); }}><Icon /><span>{label}</span><ChevronRight /></button>)}</nav>
        <div className="drawer-footer"><small>TECNOLOGIA</small><strong>Orquestra Fit</strong></div>
      </aside>
    </div>
  );
}

function ManagerAnnouncementComposer() {
  const access = useAccess();
  const feedback = useFeedback();
  const profile = useRegisteredProfile();
  const announcements = useAcademyAnnouncements();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [visibility, setVisibility] = useState<"7" | "30" | "welcome">("7");
  async function publish(event: React.FormEvent) {
    event.preventDefault();
    if (!title.trim() || !body.trim()) { feedback("Informe o título e o texto do comunicado."); return; }
    setSending(true);
    const senderName = profile?.name || profile?.displayName || accountName(access.user.displayName, access.user.email);
    const expiresAt = new Date(Date.now() + (visibility === "welcome" ? 1 : Number(visibility)) * 24 * 60 * 60 * 1000);
    const isWelcome = visibility === "welcome";
    try {
      if (!db) {
        const announcement: AcademyAnnouncement = { id: editingId ?? `local-announcement-${Date.now()}`, title: capitalizeName(title.trim()), body: body.trim(), senderName, createdAt: editingId ? announcements.find((item) => item.id === editingId)?.createdAt ?? new Date().toISOString() : new Date().toISOString(), expiresAt: expiresAt.toISOString(), isWelcome };
        writeLocalCollection(access.academyId, "announcements", editingId ? announcements.map((item) => item.id === editingId ? announcement : item) : [announcement, ...announcements]);
      } else {
        const data = { title: capitalizeName(title.trim()), body: body.trim(), senderName, senderId: access.userId, expiresAt, isWelcome, updatedAt: serverTimestamp() };
        if (editingId) await updateDoc(doc(db, "academies", access.academyId, "announcements", editingId), data);
        else await addDoc(collection(db, "academies", access.academyId, "announcements"), { ...data, createdAt: serverTimestamp() });
      }
      setTitle(""); setBody(""); setEditingId(null); setVisibility("7"); feedback(editingId ? "Comunicado atualizado." : "Comunicado publicado para toda a academia.");
    } catch { feedback("Não foi possível publicar o comunicado."); }
    finally { setSending(false); }
  }
  function editAnnouncement(item: AcademyAnnouncement) { setEditingId(item.id); setTitle(item.title); setBody(item.body); setVisibility(item.isWelcome ? "welcome" : "7"); scrollToContent(".announcement-composer"); }
  async function removeAnnouncement(item: AcademyAnnouncement) {
    if (!window.confirm(`Excluir o comunicado “${item.title}”?`)) return;
    try {
      if (!db) writeLocalCollection(access.academyId, "announcements", announcements.filter((current) => current.id !== item.id));
      else await deleteDoc(doc(db, "academies", access.academyId, "announcements", item.id));
      if (editingId === item.id) { setEditingId(null); setTitle(""); setBody(""); setVisibility("7"); }
      feedback("Comunicado excluído.");
    } catch { feedback("Não foi possível excluir o comunicado."); }
  }
  return <section className="workspace-panel announcement-composer">
    <header><div><span>COMUNICAÇÃO GERAL</span><h3>Comunicado da academia</h3><p>O aviso aparece na página inicial e nas notificações de todos.</p></div><Bell /></header>
    <form onSubmit={publish}><label>Título<input value={title} onChange={(event) => setTitle(capitalizeName(event.target.value))} placeholder="Ex.: Horário especial neste sábado" maxLength={80} /></label><label>Mensagem<textarea value={body} onChange={(event) => setBody(event.target.value)} placeholder="Escreva um aviso curto e objetivo." maxLength={280} /></label><label>Exibir por<select value={visibility} onChange={(event) => setVisibility(event.target.value as "7" | "30" | "welcome")}><option value="7">7 dias</option><option value="30">30 dias</option><option value="welcome">Primeiro acesso (boas-vindas)</option></select></label><small className="announcement-expiry-help">Depois desse prazo o card e a notificação deixam de aparecer para os alunos.</small><button type="submit" disabled={sending || !title.trim() || !body.trim()}>{sending ? "Salvando..." : editingId ? "Salvar comunicado" : "Publicar para todos"}</button></form>
    {announcements.slice(0, 5).map((item) => <div className="announcement-latest" key={item.id}><span>COMUNICADO PUBLICADO · {item.isWelcome ? "PRIMEIRO ACESSO" : item.expiresAt ? `ATÉ ${dateTimeLabel(item.expiresAt)}` : "SEM EXPIRAÇÃO"}</span><strong>{item.title}</strong><p>{item.body}</p><div className="announcement-actions"><button type="button" onClick={() => editAnnouncement(item)}>Editar</button><button type="button" onClick={() => void removeAnnouncement(item)}>Excluir</button></div></div>)}
  </section>;
}

function AcademyFooter() {
  const access = useAccess();
  const profile = useRegisteredProfile();
  const [academy, setAcademy] = useState<{ phone?: string; instagramUrl?: string; siteUrl?: string }>({});
  useEffect(() => { if (!db) { setAcademy({ phone: profile?.phone, instagramUrl: profile?.instagramUrl, siteUrl: profile?.siteUrl }); return; } return onSnapshot(doc(db, "academies", access.academyId), (snapshot) => setAcademy(snapshot.exists() ? snapshot.data() as { phone?: string; instagramUrl?: string; siteUrl?: string } : {})); }, [access.academyId, profile?.instagramUrl, profile?.phone, profile?.siteUrl]);
  const profileFallback = access.role === "admin" ? profile : null;
  const contactPhone = academy.phone || profileFallback?.phone;
  const instagramUrl = academy.instagramUrl || profileFallback?.instagramUrl;
  const siteUrl = academy.siteUrl || profileFallback?.siteUrl;
  const whatsappNumber = contactPhone?.replace(/\D/g, "");
  const whatsappDestination = whatsappNumber?.startsWith("55") ? whatsappNumber : `55${whatsappNumber}`;
  return <footer className="academy-footer"><span>Dama de Ferro Academia</span><div className="academy-footer-links">{whatsappNumber && <a href={`https://wa.me/${whatsappDestination}`} target="_blank" rel="noreferrer">WhatsApp · {contactPhone}</a>}{instagramUrl && <a href={instagramUrl} target="_blank" rel="noreferrer">Instagram</a>}{siteUrl && <a href={siteUrl} target="_blank" rel="noreferrer">Site oficial</a>}</div><div className="academy-footer-brand" aria-label="Assinatura digital Orquestra CS"><img src="/branding/orquestra-cs/symbol-o.png" alt="" /><span><small>ASSINATURA DIGITAL</small><strong>Orquestra.cs</strong></span></div></footer>;
}


