"use client";

import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import { signOut, type User } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { collection, doc, getDocFromServer, serverTimestamp, setDoc, writeBatch } from "firebase/firestore";
import { Building2, CheckCircle2, ShieldCheck } from "lucide-react";
import { auth, db, functions } from "@/lib/firebase/client";
import { errorReference, withErrorReference } from "@/lib/errors/presentation";
import { normalizeCpfInput } from "@/lib/auth/cpf";
import { AccessProvider, AccessRole } from "./access-context";
import { OrquestraLoader } from "@/components/ui/orquestra-loader";

type AcademyGateProps = { user: User; children: ReactNode };

type UserProfile = {
  activeAcademyId: string;
  accountType?: "developer" | "academy_admin";
};

type MemberProfile = {
  role?: AccessRole;
  active?: boolean;
};

async function leaveAccount() {
  if (!auth) return;
  try {
    await signOut(auth);
  } finally {
    window.location.reload();
  }
}

export function AcademyGate({ user, children }: AcademyGateProps) {
  const [profile, setProfile] = useState<UserProfile | null | undefined>(undefined);
  const [member, setMember] = useState<MemberProfile | null | undefined>(undefined);
  const [loadError, setLoadError] = useState(false);
  const [loadErrorCode, setLoadErrorCode] = useState("");
  const [resolvedUserId, setResolvedUserId] = useState<string | null>(null);
  const [passwordChangeRequired, setPasswordChangeRequired] = useState<boolean | undefined>(undefined);

  useEffect(() => {
    setProfile(undefined);
    setMember(undefined);
    setLoadError(false);
    setResolvedUserId(null);
    setPasswordChangeRequired(undefined);
    void user.getIdTokenResult().then((token) => setPasswordChangeRequired(token.claims.passwordChangeRequired === true)).catch(() => setPasswordChangeRequired(false));
    if (!db) {
      setProfile(null);
      setMember(null);
      setResolvedUserId(user.uid);
      return;
    }
    const firestore = db;

    let cancelled = false;
    const timeoutId = window.setTimeout(() => {
      if (!cancelled) {
        setProfile(null);
        setMember(null);
        setResolvedUserId(user.uid);
      }
    }, 8000);

    getDocFromServer(doc(firestore, "users", user.uid))
      .then(async (snapshot) => {
        if (cancelled) return;
        if (!snapshot.exists()) {
          window.clearTimeout(timeoutId);
          setProfile(null);
          setMember(null);
          setResolvedUserId(user.uid);
          return;
        }
        const nextProfile = snapshot.data() as UserProfile;
        setProfile(nextProfile);
        const memberSnapshot = await getDocFromServer(doc(firestore, "academies", nextProfile.activeAcademyId, "members", user.uid));
        if (cancelled) return;
        window.clearTimeout(timeoutId);
        setMember(memberSnapshot.exists() ? (memberSnapshot.data() as MemberProfile) : null);
        setResolvedUserId(user.uid);
      })
      .catch((error) => {
        if (!cancelled) {
          window.clearTimeout(timeoutId);
          setLoadError(true);
          setLoadErrorCode(errorReference(error));
          setResolvedUserId(user.uid);
        }
      });

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [user]);

  if (resolvedUserId !== user.uid || profile === undefined || member === undefined || passwordChangeRequired === undefined) return <main className="auth-loading"><OrquestraLoader label="Preparando seu acesso" /></main>;
  if (loadError) return <main className="auth-loading" role="alert">Não foi possível confirmar seu acesso agora. Atualize a página para tentar novamente. Código do erro: <code>{loadErrorCode}</code></main>;
  if (!profile?.activeAcademyId) {
    return profile?.accountType === "developer"
      ? <CreateAcademy user={user} onCreated={(nextProfile) => { setProfile(nextProfile); setMember({ role: "admin", active: true }); }} />
      : <ActivateAccess user={user} onActivated={(nextProfile, nextMember) => { setProfile(nextProfile); setMember(nextMember); }} />;
  }
  if (!member?.active || !member.role) return <main className="auth-loading">Seu acesso ainda não foi liberado pela academia.</main>;
  if (passwordChangeRequired) return <RequiredPasswordChange user={user} academyId={profile.activeAcademyId} />;

  return (
    <AccessProvider
      value={{
        user,
        userId: user.uid,
        academyId: profile.activeAcademyId,
        role: member.role,
        accountType: profile.accountType,
      }}
    >
      <PresenceHeartbeat user={user} academyId={profile.activeAcademyId} role={member.role} />
      {children}
    </AccessProvider>
  );
}

function PresenceHeartbeat({ user, academyId, role }: { user: User; academyId: string; role: AccessRole }) {
  useEffect(() => {
    if (!db) return;
    const firestore = db;
    let auditWritten = false;
    const touch = async (startSession = false) => {
      const now = serverTimestamp();
      await Promise.all([
        setDoc(doc(firestore, "users", user.uid), {
          lastAccessAt: now,
          lastSeenAt: now,
          ...(startSession ? { presenceStatus: "present", presenceEnteredAt: now, presenceExitedAt: null } : {}),
          activeAcademyId: academyId,
          lastRole: role,
        }, { merge: true }),
        setDoc(doc(firestore, "academies", academyId, "members", user.uid), {
          lastAccessAt: now,
          lastSeenAt: now,
          ...(startSession ? { presenceStatus: "present", presenceEnteredAt: now, presenceExitedAt: null } : {}),
          lastRole: role,
        }, { merge: true }),
        ...(role === "student" ? [setDoc(doc(firestore, "academies", academyId, "attendance", `signal-app-${user.uid}-${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())}`), {
          studentId: user.uid,
          studentName: user.displayName || user.email?.split("@")[0] || "Aluno",
          classId: null,
          className: "Acesso ao aplicativo",
          date: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()),
          time: new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date()),
          status: "present",
          source: "app",
          sourceRef: user.uid,
          sourceLabel: "Acesso ao aplicativo",
          updatedAt: now,
        }, { merge: true })] : []),
      ]);
      if (!auditWritten) {
        auditWritten = true;
        if (functions) await httpsCallable(functions, "recordAuditEvent")({ academyId, action: "login" });
      }
    };
    void touch(true).catch(() => undefined);
    const intervalId = window.setInterval(() => { void touch().catch(() => undefined); }, 90_000);
    return () => {
      window.clearInterval(intervalId);
      void Promise.all([
        setDoc(doc(firestore, "users", user.uid), { presenceStatus: "left", presenceExitedAt: serverTimestamp() }, { merge: true }),
        setDoc(doc(firestore, "academies", academyId, "members", user.uid), { presenceStatus: "left", presenceExitedAt: serverTimestamp() }, { merge: true }),
      ]).catch(() => undefined);
    };
  }, [academyId, role, user]);
  return null;
}

function RequiredPasswordChange({ user, academyId }: { user: User; academyId: string }) {
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!functions) {
      setStatus("O serviço seguro de troca de senha ainda não está disponível.");
      return;
    }
    if (newPassword.length < 10 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setStatus("Use ao menos 10 caracteres, incluindo letras e números.");
      return;
    }
    if (newPassword !== confirmation) {
      setStatus("A confirmação de senha não confere.");
      return;
    }
    setSubmitting(true);
    setStatus(null);
    try {
      await httpsCallable<{ academyId: string; newPassword: string }, { ok: boolean }>(functions, "changeOwnPassword")({ academyId, newPassword });
      await user.getIdToken(true);
      window.location.reload();
    } catch (error) {
      setStatus(withErrorReference("Não foi possível atualizar a senha agora. Tente novamente ou procure a academia.", error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-panel academy-onboarding" aria-labelledby="password-change-title">
        <div className="auth-mark"><ShieldCheck size={28} /></div>
        <p>SEGURANÇA DA CONTA</p>
        <h1 id="password-change-title">Atualize sua senha</h1>
        <span>Escolha uma senha pessoal do aplicativo para proteger seu acesso. Ela não é a senha do seu e-mail e não fica visível para a academia.</span>
        <form onSubmit={submit}>
          <label>Nova senha<input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={10} required /></label>
          <label>Confirmar nova senha<input type="password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="new-password" minLength={10} required /></label>
          {status && <p className="auth-status" role="status">{status}</p>}
          <button type="submit" disabled={submitting}>{submitting ? "Atualizando..." : "Salvar nova senha"}</button>
        </form>
        <p className="onboarding-note"><CheckCircle2 size={16} /> A partir de agora, use a nova senha do Orquestra Fit nas próximas entradas.</p>
      </section>
    </main>
  );
}

function ActivateAccess({ user, onActivated }: { user: User; onActivated: (profile: UserProfile, member: MemberProfile) => void }) {
  const [code, setCode] = useState(() => typeof window === "undefined" ? "" : window.sessionStorage.getItem("orquestra_fit_pending_activation_code") ?? "");
  const [cpf, setCpf] = useState(() => typeof window === "undefined" ? "" : window.sessionStorage.getItem("orquestra_fit_pending_activation_cpf") ?? "");
  const [status, setStatus] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [statusKind, setStatusKind] = useState<"guidance" | "technical">("technical");
  const [showCpfFallback, setShowCpfFallback] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const autoClaimed = useRef(false);

  const providerIds = user.providerData.map((provider) => provider.providerId);
  const currentLogin = providerIds.includes("google.com")
    ? `Conta Google: ${user.email || "não identificada"}`
    : user.email?.endsWith("@accounts.orquestra-fit.local")
      ? `Usuário: ${user.displayName || user.email.split("@")[0]}`
      : `E-mail: ${user.email || "não identificado"}`;

  async function submit(event: FormEvent<HTMLFormElement>, cpfOverride?: string) {
    event.preventDefault();
    if (!code.trim()) return;
    if (!functions) {
      setStatus("O serviço seguro de ativação ainda não está disponível. Atualize a página e tente novamente.");
      return;
    }
    const callableFunctions = functions;
    // Confere antes de travar os botões: o aviso precisa deixar a pessoa corrigir e tentar de novo.
    const normalizedCode = code.trim().toUpperCase();
    const normalizedCpf = cpfOverride ? normalizeCpfInput(cpfOverride) : "";
    if (cpfOverride && normalizedCpf.length !== 11) {
      setStatusKind("guidance");
      setStatus("Informe os 11 dígitos do CPF cadastrado pela academia.");
      setErrorCode(null);
      return;
    }
    setSubmitting(true);
    setStatus(null);
    setErrorCode(null);
    setStatusKind("technical");
    const failureStage = "salvar a ativação";

    try {
      const claim = httpsCallable<{ code: string; cpf?: string }, { ok: boolean; academyId: string; role: AccessRole }>(callableFunctions, "claimInvitation");
      const response = await claim({ code: normalizedCode, ...(normalizedCpf ? { cpf: normalizedCpf } : {}) });
      if (!response.data.ok || !response.data.academyId) throw new Error("activation_failed");
      window.sessionStorage.removeItem("orquestra_fit_pending_activation_code");
      window.sessionStorage.removeItem("orquestra_fit_pending_activation_cpf");
      onActivated(
        { activeAcademyId: response.data.academyId, accountType: response.data.role === "admin" ? "academy_admin" : undefined },
        { role: response.data.role, active: true },
      );
    } catch (error) {
      const firebaseCode = (error as { code?: unknown })?.code;
      const readableCode = typeof firebaseCode === "string" && firebaseCode.trim() ? firebaseCode : errorReference(error);
      console.error("[ativação] Falha no fluxo", { stage: failureStage, code: readableCode });
      const serverMessage = error instanceof Error ? error.message.trim() : "";
      const userGuidance = ["permission-denied", "already-exists", "failed-precondition", "invalid-argument"].some((code) => readableCode.includes(code));
      setStatusKind(userGuidance ? "guidance" : "technical");
      setStatus(readableCode.includes("permission-denied")
        ? "O login atual não corresponde ao convite. Se este é o seu primeiro acesso, confirme abaixo com o CPF cadastrado e o mesmo código de ativação."
        : readableCode.includes("already-exists")
          ? "Este CPF já pertence a outro aluno. Peça à academia para conferir o cadastro."
          : readableCode.includes("unavailable") || readableCode.includes("deadline-exceeded")
            ? "O servidor está temporariamente indisponível. Aguarde alguns segundos e tente novamente."
            : readableCode.includes("failed-precondition") || readableCode.includes("invalid-argument")
              ? serverMessage || "O código é inválido, expirou ou precisa ser corrigido pela academia."
              : "Não foi possível concluir a ativação agora. Tente novamente em alguns segundos.");
      setErrorCode(userGuidance ? null : readableCode);
      if (readableCode.includes("permission-denied")) setShowCpfFallback(true);
    } finally {
      setSubmitting(false);
    }
  }

  useEffect(() => {
    // Só retoma sozinho o que veio pronto da tela de entrada. Enquanto a pessoa
    // digita, quem envia é ela: antes, o primeiro dígito do CPF já disparava o envio.
    if (autoClaimed.current) return;
    autoClaimed.current = true;
    if (!code || !cpf) return;
    void submit({ preventDefault() {} } as FormEvent<HTMLFormElement>, cpf);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="auth-page">
      <section className="auth-panel academy-onboarding" aria-labelledby="activation-title">
        <div className="auth-mark"><ShieldCheck size={28} /></div>
        <p>ORQUESTRA FIT</p>
        <h1 id="activation-title">Confirme sua primeira entrada</h1>
        <span>Você já entrou com o login definido pela academia. Agora informe o código recebido para liberar seu perfil; a senha criada é exclusiva do Orquestra Fit.</span>
        <div className="activation-login-check" role="status">
          <strong>Login atual</strong>
          <span>{currentLogin}</span>
          <small>Se o login informado não funcionar na primeira entrada, você poderá confirmar este convite com o CPF cadastrado pela academia.</small>
        </div>
        <form onSubmit={submit}>
          <label><ShieldCheck size={17} /> Código de ativação<input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} autoComplete="one-time-code" placeholder="Ex.: DF-7K4M2P" required /></label>
          {status && <p className={`auth-status activation-error ${statusKind === "guidance" ? "activation-guidance" : ""}`} role={statusKind === "guidance" ? "status" : "alert"} aria-live="assertive">{status}{errorCode && <><br /><strong>Código técnico: <code>{errorCode}</code></strong><br /><span>Informe este código ao suporte para localizar a falha.</span></>}</p>}
          <button type="submit" disabled={submitting}>{submitting ? "Ativando..." : "Ativar acesso"}</button>
        </form>
        {showCpfFallback && <form className="activation-cpf-fallback" onSubmit={(event) => void submit(event, cpf)}>
          <strong>Não conseguiu entrar com o login informado?</strong>
          <p>Use o CPF do cadastro e confirme o mesmo código. Essa alternativa vale somente para a primeira ativação; ela não altera alunos que já estão ativos.</p>
          <label>CPF cadastrado<input value={cpf} onChange={(event) => setCpf(event.target.value)} inputMode="numeric" autoComplete="off" placeholder="000.000.000-00" required /></label>
          <button type="submit" disabled={submitting}>{submitting ? "Confirmando..." : "Confirmar com CPF"}</button>
        </form>}
        <p className="onboarding-note"><CheckCircle2 size={16} /> Este código só pode ser usado uma vez.</p>
        <button className="auth-link" type="button" onClick={() => void leaveAccount()}>Voltar para entrada</button>
      </section>
    </main>
  );
}

function CreateAcademy({ user, onCreated }: { user: User; onCreated: (profile: UserProfile) => void }) {
  const developer = true;
  const [academyName, setAcademyName] = useState(developer ? "Orquestra Fit - Ambiente de Testes" : "");
  const [status, setStatus] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!db || !academyName.trim()) return;
    setSubmitting(true);
    setStatus(null);

    try {
      const academyRef = doc(collection(db, "academies"));
      const memberRef = doc(db, "academies", academyRef.id, "members", user.uid);
      const userRef = doc(db, "users", user.uid);
      const batch = writeBatch(db);
      const now = serverTimestamp();

      batch.set(academyRef, {
        name: academyName.trim(),
        ownerId: user.uid,
        accountType: developer ? "developer" : "academy_admin",
        environment: developer ? "test" : "production",
        demoData: developer,
        plan: developer ? "basic" : "Pró",
        status: "active",
        ...(developer ? {} : { billingStatus: "active", monthlyAmount: 350 }),
        createdAt: now,
      });
      batch.set(memberRef, {
        userId: user.uid,
        displayName: user.displayName ?? user.email ?? "Administrador",
        email: user.email ?? null,
        role: "admin",
        active: true,
        createdAt: now,
      });
      batch.set(userRef, {
        displayName: user.displayName ?? user.email ?? "Administrador",
        email: user.email ?? null,
        activeAcademyId: academyRef.id,
        academyIds: [academyRef.id],
        createdAt: now,
      }, { merge: true });
      await batch.commit();
      onCreated({ activeAcademyId: academyRef.id, accountType: developer ? "developer" : "academy_admin" });
    } catch (error) {
      setStatus(withErrorReference("Não foi possível criar a academia. Confirme se as regras do Firestore foram publicadas.", error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-panel academy-onboarding" aria-labelledby="academy-title">
        <div className="auth-mark"><Building2 size={28} /></div>
        <p>ORQUESTRA FIT</p>
        <h1 id="academy-title">Vamos preparar seu ambiente</h1>
        <span>{developer ? "Este é um ambiente interno de testes. Não use dados reais de clientes aqui." : "Este primeiro acesso será o administrador da sua academia e poderá cadastrar equipe, alunos e planos."}</span>
        <form onSubmit={submit}>
          <label><ShieldCheck size={17} /> Nome da academia<input value={academyName} onChange={(event) => setAcademyName(event.target.value)} autoComplete="organization" required /></label>
          {status && <p className="auth-status" role="status">{status}</p>}
          <button type="submit" disabled={submitting}>{submitting ? "Criando..." : "Criar academia"}</button>
        </form>
        <p className="onboarding-note"><CheckCircle2 size={16} /> Os dados ficarão isolados nesta academia.</p>
      </section>
    </main>
  );
}
