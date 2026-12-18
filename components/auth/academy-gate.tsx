"use client";

import { FormEvent, ReactNode, useEffect, useState } from "react";
import { signOut, type User } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { collection, doc, getDoc, getDocFromServer, serverTimestamp, setDoc, writeBatch } from "firebase/firestore";
import { Building2, CheckCircle2, ShieldCheck } from "lucide-react";
import { auth, db, functions } from "@/lib/firebase/client";
import { invitationIdentityMatches, type InvitationLoginMethod } from "@/lib/auth/invitation-identity";
import { errorReference, withErrorReference } from "@/lib/errors/presentation";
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
        <h1 id="password-change-title">Crie sua senha pessoal</h1>
        <span>A academia forneceu uma senha temporária. Para proteger sua conta, escolha uma senha nova antes de continuar.</span>
        <form onSubmit={submit}>
          <label>Nova senha<input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={10} required /></label>
          <label>Confirmar nova senha<input type="password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="new-password" minLength={10} required /></label>
          {status && <p className="auth-status" role="status">{status}</p>}
          <button type="submit" disabled={submitting}>{submitting ? "Atualizando..." : "Salvar nova senha"}</button>
        </form>
        <p className="onboarding-note"><CheckCircle2 size={16} /> A senha temporária deixará de funcionar após esta alteração.</p>
      </section>
    </main>
  );
}

function ActivateAccess({ user, onActivated }: { user: User; onActivated: (profile: UserProfile, member: MemberProfile) => void }) {
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function readActivationCode(codeRef: ReturnType<typeof doc>) {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await getDoc(codeRef);
      } catch (error) {
        lastError = error;
        const code = String((error as { code?: unknown })?.code ?? "");
        if (!code.includes("unavailable") && !code.includes("deadline-exceeded")) throw error;
        if (attempt < 2) await new Promise((resolve) => window.setTimeout(resolve, 500 * (attempt + 1)));
      }
    }
    throw lastError;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!db || !code.trim()) return;
    if (!functions) {
      setStatus("O serviço seguro de ativação ainda não está disponível. Atualize a página e tente novamente.");
      return;
    }
    const callableFunctions = functions;
    setSubmitting(true);
    setStatus(null);
    setErrorCode(null);
    const firestore = db;
    const normalizedCode = code.trim().toUpperCase();
    let failureStage = "consultar o código";

    try {
      const codeRef = doc(firestore, "accessCodes", normalizedCode);
      const codeSnapshot = await readActivationCode(codeRef);
      if (!codeSnapshot.exists() || codeSnapshot.data().active !== true) {
        setStatus("Esse código é inválido, expirou ou já foi utilizado.");
        setErrorCode("INVITATION_INVALID_OR_USED");
        return;
      }

      const invitation = codeSnapshot.data() as {
        academyId: string;
        role: "admin" | "teacher" | "student";
        invitedName?: string;
        invitedEmail?: string;
        invitedUsername?: string | null;
        contactEmail?: string | null;
        loginMethod?: InvitationLoginMethod | null;
        plan?: string;
        planId?: string | null;
        planInterval?: string | null;
        planPrice?: number | null;
        weeklyVisitLimit?: number | null;
        dailyEntryLimit?: number | null;
        allowedWeekdays?: number[] | null;
        registrationFee?: number | null;
        discountType?: string | null;
        discountValue?: number | null;
        initialDueDate?: string | null;
        planStartedAt?: string | null;
        planEndsAt?: string | null;
        anatomyProfile?: "masculino" | "feminino";
        birthDate?: string | null;
        phone?: string | null;
          cpf?: string | null;
          address?: string | null;
        cref?: string | null;
        specialty?: string | null;
      };
      const invitedEmail = invitation.invitedEmail?.trim().toLowerCase();
      const signedInEmail = user.email?.trim().toLowerCase();
      if (invitedEmail && !signedInEmail && user.providerData.some((provider) => provider.providerId === "facebook.com")) {
        setStatus("O Facebook não compartilhou um e-mail para confirmar este convite. Autorize o compartilhamento de e-mail ou entre por outra conta com o mesmo endereço autorizado.");
        setErrorCode("INVITED_EMAIL_MISSING");
        return;
      }
      const tokenResult = await user.getIdTokenResult();
      const signInProvider = typeof tokenResult.claims.firebase === "object" && tokenResult.claims.firebase !== null && "sign_in_provider" in tokenResult.claims.firebase
        ? String(tokenResult.claims.firebase.sign_in_provider)
        : null;
      if (!invitationIdentityMatches(invitation, { email: user.email, displayName: user.displayName, providers: user.providerData.map((provider) => provider.providerId), signInProvider })) {
        const usernameInvite = invitation.loginMethod === "username";
        setStatus(usernameInvite
          ? `Este convite exige o usuário ${invitation.invitedUsername}. Entre com esse usuário antes de informar o código.`
          : invitation.loginMethod === "google"
            ? `Entre com a conta Google ${invitation.invitedEmail} antes de informar o código.`
            : `Este convite foi reservado para ${invitation.invitedEmail}. Entre com esse mesmo e-mail.`);
        setErrorCode(usernameInvite ? "INVITED_USERNAME_MISMATCH" : invitation.loginMethod === "google" ? "GOOGLE_ACCOUNT_REQUIRED" : "INVITED_EMAIL_MISMATCH");
        return;
      }
      if (invitedEmail && invitedEmail !== signedInEmail) {
        setStatus(`Este convite foi reservado para ${invitation.invitedEmail}. Entre com esse mesmo e-mail pelo Google ou pelo login e senha cadastrados.`);
        setErrorCode("INVITED_EMAIL_MISMATCH");
        return;
      }
      if (invitation.role === "student" && invitation.cpf) {
        failureStage = "validar o CPF do aluno";
        if (!functions) throw new Error("Serviço de validação do CPF indisponível.");
        await httpsCallable<{ codeId: string }, { ok: boolean }>(callableFunctions, "reserveActivationCpf")({ codeId: normalizedCode });
      }
      failureStage = "salvar a ativação";
      const claim = httpsCallable<{ code: string }, { ok: boolean; academyId: string; role: AccessRole }>(callableFunctions, "claimInvitation");
      const response = await claim({ code: normalizedCode });
      if (!response.data.ok || !response.data.academyId) throw new Error("activation_failed");
      onActivated(
        { activeAcademyId: response.data.academyId, accountType: response.data.role === "admin" ? "academy_admin" : undefined },
        { role: response.data.role, active: true },
      );
    } catch (error) {
      const firebaseCode = (error as { code?: unknown })?.code;
      const readableCode = typeof firebaseCode === "string" && firebaseCode.trim() ? firebaseCode : errorReference(error);
      console.error("[ativação] Falha no fluxo", { stage: failureStage, code: readableCode });
      const identityFailure = readableCode.includes("permission-denied") && failureStage === "consultar o código";
      const connectionFailure = (readableCode.includes("unavailable") || readableCode.includes("deadline-exceeded")) && failureStage === "consultar o código";
      const serverMessage = error instanceof Error ? error.message.trim() : "";
      const cpfFailure = failureStage === "validar o CPF do aluno";
      setStatus(identityFailure
        ? "O login não corresponde ao convite. Confira o e-mail, a conta Google ou o usuário informado pela academia e tente novamente."
        : connectionFailure
          ? "Não foi possível conectar ao servidor para consultar o código. Confira a internet, aguarde alguns segundos e tente novamente."
        : cpfFailure && readableCode.includes("already-exists")
          ? "Este CPF já pertence a outro aluno. Peça à academia para conferir o cadastro."
        : cpfFailure && readableCode.includes("permission-denied")
          ? "O login usado não corresponde ao cadastro deste convite. Entre com o usuário, e-mail ou Google definido pela academia."
        : cpfFailure && serverMessage && !/internal/i.test(serverMessage)
          ? serverMessage
        : `Não foi possível concluir a ativação ao ${failureStage}.`);
      setErrorCode(readableCode);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-panel academy-onboarding" aria-labelledby="activation-title">
        <div className="auth-mark"><ShieldCheck size={28} /></div>
        <p>ORQUESTRA FIT</p>
        <h1 id="activation-title">Ative seu acesso</h1>
        <span>Entre com o login definido no cadastro (e-mail e senha, Google ou usuário e senha). Na primeira vez, informe também o código da academia.</span>
        <form onSubmit={submit}>
          <label><ShieldCheck size={17} /> Código de ativação<input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} autoComplete="one-time-code" placeholder="Ex.: DF-7K4M2P" required /></label>
          {status && <p className="auth-status activation-error" role="alert" aria-live="assertive">{status}{errorCode && <><br /><strong>Código do erro: <code>{errorCode}</code></strong><br /><span>Informe este código ao suporte para localizar a falha.</span></>}</p>}
          <button type="submit" disabled={submitting}>{submitting ? "Ativando..." : "Ativar acesso"}</button>
        </form>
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
