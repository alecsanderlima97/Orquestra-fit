"use client";

import { InstallAppNotice } from "@/components/pwa/install-app";
import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import { FacebookAuthProvider, GoogleAuthProvider, OAuthProvider, browserLocalPersistence, createUserWithEmailAndPassword, getRedirectResult, onAuthStateChanged, sendPasswordResetEmail, setPersistence, signInWithEmailAndPassword, signInWithPopup, signInWithRedirect, updateProfile, User } from "firebase/auth";
import { Activity, ArrowRight, Dumbbell, Eye, EyeOff, HeartPulse, LockKeyhole, LogIn, Mail, PersonStanding, Trophy, Volume2, VolumeX } from "lucide-react";
import { loginSoundEnabled, playPlateClang, setLoginSoundEnabled, startLoginMusic, stopLoginMusic } from "@/lib/audio/login-soundtrack";
import { auth, functions, isFirebaseConfigured } from "@/lib/firebase/client";
import { AcademyGate } from "./academy-gate";
import { AccessProvider } from "./access-context";
import { OrquestraLoader } from "@/components/ui/orquestra-loader";
import { legacyUsername, normalizeUsername } from "@/lib/auth/username";
import { cpfAuthEmail, isCpfDigits, normalizeCpfInput } from "@/lib/auth/cpf";
import { reportClientError } from "@/lib/errors/report-client-error";
import { withErrorReference } from "@/lib/errors/presentation";
import { httpsCallable } from "firebase/functions";

type AuthGateProps = { children: ReactNode };

export function AuthGate({ children }: AuthGateProps) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(isFirebaseConfigured);
  const [redirectError, setRedirectError] = useState<string | null>(null);
  const [localLoggedOut, setLocalLoggedOut] = useState(false);
  const loginScreenShown = useRef(false);

  useEffect(() => {
    if (loading || !isFirebaseConfigured) return;
    if (!user) { loginScreenShown.current = true; return; }
    if (!loginScreenShown.current) return;
    // Entrou pela tela de login nesta visita: encerra a trilha e toca as anilhas.
    loginScreenShown.current = false;
    stopLoginMusic(0.35);
    playPlateClang();
  }, [user, loading]);

  useEffect(() => {
    if (isFirebaseConfigured) return;
    const handleLocalLogout = () => setLocalLoggedOut(true);
    window.addEventListener("orquestra-fit:local-logout", handleLocalLogout);
    return () => window.removeEventListener("orquestra-fit:local-logout", handleLocalLogout);
  }, []);

  useEffect(() => {
    if (!auth) return;
    const firebaseAuth = auth;
    let mounted = true;
    let redirectChecked = false;
    void setPersistence(firebaseAuth, browserLocalPersistence);
    const unsubscribe = onAuthStateChanged(firebaseAuth, (nextUser) => {
      if (!mounted) return;
      setUser(nextUser);
      if (nextUser || redirectChecked) setLoading(false);
    });
    getRedirectResult(firebaseAuth)
      .then((result) => {
        if (!mounted) return;
        if (result?.user) {
          setUser(result.user);
        }
      })
      .catch((error) => {
        if (!mounted) return;
        console.error("Não foi possível concluir o retorno do provedor de acesso.", error);
        const code = (error as { code?: string }).code;
        if (code) reportClientError("login", code);
        setRedirectError(withErrorReference(code === "auth/unauthorized-domain"
          ? "Este endereço ainda não foi autorizado no Firebase. Adicione o domínio aos domínios autorizados."
          : "O provedor não conseguiu concluir o acesso. Tente novamente.", error));
      })
      .finally(() => {
        if (mounted) {
          redirectChecked = true;
          if (!firebaseAuth.currentUser) setLoading(false);
        }
      });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  if (!isFirebaseConfigured) {
    if (localLoggedOut) return <main className="auth-loading"><div><h1>Sessão encerrada</h1><p>O modo local está pronto para uma nova demonstração.</p><button className="detail-save" onClick={() => setLocalLoggedOut(false)}>Entrar no modo demonstração</button></div></main>;
    return <AccessProvider value={{ user: { uid: "local-demo", displayName: "Gestor", email: "gestor@orquestra.fit" } as User, userId: "local-demo", academyId: "local-academy", role: "admin", accountType: "developer" }}>{children}</AccessProvider>;
  }
  if (loading) return <main className="auth-loading"><OrquestraLoader label={redirectError || "Carregando acesso seguro"} /></main>;
  if (!user) return <LoginPanel initialStatus={redirectError} />;


  return <AcademyGate user={user}>{children}</AcademyGate>;
}

function usernameAuthEmail(username: string) {
  return `${username}@accounts.orquestra-fit.local`;
}

function authenticationMessage(code?: string, creating = false) {
  if (code === "auth/network-request-failed") return "Sem conexão com o serviço de acesso. Verifique sua internet e tente novamente.";
  if (code === "auth/too-many-requests") return "Muitas tentativas seguidas. Aguarde alguns minutos antes de tentar novamente.";
  if (code === "auth/user-disabled") return "Este acesso está bloqueado. Fale com a academia ou com o suporte.";
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") return "Login ou senha incorretos.";
  if (code === "auth/weak-password") return "A senha precisa ter pelo menos 6 caracteres.";
  if (code === "auth/email-already-in-use") return "Este acesso já existe. Entre com seus dados.";
  if (code === "auth/invalid-email") return "Informe um e-mail válido.";
  return creating
    ? "Não foi possível criar o acesso. Confira os dados e tente novamente."
    : "Não foi possível entrar. Confira seus dados de acesso.";
}

function LoginPanel({ initialStatus }: { initialStatus?: string | null }) {
  const [identifier, setIdentifier] = useState(() => typeof window === "undefined" ? "" : window.localStorage.getItem("orquestra_fit_last_email") ?? window.localStorage.getItem("orquestra_fit_last_username") ?? "");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"login" | "signup" | "cpf">("login");
  const [status, setStatus] = useState<string | null>(initialStatus ?? null);
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [activationCpf, setActivationCpf] = useState("");
  const [activationCode, setActivationCode] = useState("");
  const [soundOn, setSoundOn] = useState(() => typeof window === "undefined" ? true : loginSoundEnabled());

  useEffect(() => {
    if (!soundOn) return;
    // Navegadores só liberam som depois de um gesto: a trilha começa no primeiro toque ou tecla.
    const start = () => startLoginMusic();
    window.addEventListener("pointerdown", start, { once: true });
    window.addEventListener("keydown", start, { once: true });
    return () => { window.removeEventListener("pointerdown", start); window.removeEventListener("keydown", start); };
  }, [soundOn]);
  useEffect(() => () => stopLoginMusic(0.35), []);

  function toggleSound() {
    const next = !soundOn;
    setSoundOn(next);
    setLoginSoundEnabled(next);
    if (next) startLoginMusic();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth) return;
    setSubmitting(true);
    setStatus(null);
    try {
      if (mode === "cpf") {
        const cpfDigits = normalizeCpfInput(activationCpf);
        const normalizedCode = activationCode.trim().toUpperCase();
        if (!isCpfDigits(cpfDigits)) {
          setStatus("Informe os 11 dígitos do CPF cadastrado pela academia.");
          return;
        }
        if (!/^DF-[A-Z0-9]{8}$/u.test(normalizedCode)) {
          setStatus("Informe o código de ativação completo, no formato DF-XXXXXXXX.");
          return;
        }
        if (!functions) {
          setStatus("O serviço seguro de ativação ainda não está disponível. Atualize a página e tente novamente.");
          return;
        }
        const validate = httpsCallable<{ code: string; cpf: string }, { ok: boolean }>(functions, "validateCpfActivation");
        await validate({ code: normalizedCode, cpf: cpfDigits });
        const internalEmail = cpfAuthEmail(cpfDigits);
        let credential;
        try {
          credential = await createUserWithEmailAndPassword(auth, internalEmail, password);
        } catch (createError) {
          const createCode = (createError as { code?: string }).code;
          if (createCode !== "auth/email-already-in-use") throw createError;
          credential = await signInWithEmailAndPassword(auth, internalEmail, password);
        }
        window.sessionStorage.setItem("orquestra_fit_pending_activation_code", normalizedCode);
        window.sessionStorage.setItem("orquestra_fit_pending_activation_cpf", cpfDigits);
        await updateProfile(credential.user, { displayName: `CPF ${cpfDigits.slice(-4)}` });
        return;
      }
      if (mode === "login" && isCpfDigits(identifier)) {
        await signInWithEmailAndPassword(auth, cpfAuthEmail(normalizeCpfInput(identifier)), password);
        return;
      }
      const isEmail = identifier.includes("@");
      if (!isEmail) {
        const normalizedUsername = normalizeUsername(identifier);
        if (!/^[a-z0-9][a-z0-9._-]{2,30}$/.test(normalizedUsername)) {
          setStatus("Use um nome de usuário com 3 a 31 caracteres, sem acentos ou espaços.");
          return;
        }
        window.localStorage.setItem("orquestra_fit_last_username", normalizedUsername);
        if (mode === "signup") {
          const credential = await createUserWithEmailAndPassword(auth, usernameAuthEmail(normalizedUsername), password);
          await updateProfile(credential.user, { displayName: normalizedUsername });
        } else {
          try {
            await signInWithEmailAndPassword(auth, usernameAuthEmail(normalizedUsername), password);
          } catch (signInError) {
            // Contas antigas criadas com o celular formatado (ex.: "11.98765-4321") continuam entrando.
            const legacy = legacyUsername(identifier);
            const code = (signInError as { code?: string }).code;
            if (legacy === normalizedUsername || !(code === "auth/invalid-credential" || code === "auth/user-not-found")) throw signInError;
            await signInWithEmailAndPassword(auth, usernameAuthEmail(legacy), password);
          }
        }
      } else {
        window.localStorage.setItem("orquestra_fit_last_email", identifier.trim());
        if (mode === "signup") await createUserWithEmailAndPassword(auth, identifier.trim(), password);
        else await signInWithEmailAndPassword(auth, identifier.trim(), password);
      }
    } catch (error) {
      const code = (error as { code?: string }).code;
      const message = mode === "cpf" && code === "functions/permission-denied"
        ? "O CPF não corresponde ao código de ativação. Confira os dois dados enviados pela academia."
        : mode === "cpf" && code === "functions/resource-exhausted"
          ? "Muitas tentativas de CPF. Aguarde alguns minutos e tente novamente."
          : mode === "cpf" && code === "auth/invalid-credential"
            ? "Já existe uma ativação por CPF. Use a senha criada anteriormente ou peça à gestão para redefinir o acesso."
            : authenticationMessage(code, mode === "signup");
      if (code) reportClientError("login", code);
      setStatus(withErrorReference(message, error));
    } finally {
      setSubmitting(false);
    }
  }

  async function resetPassword() {
    if (identifier.trim() && !identifier.includes("@")) {
      setStatus("A recuperação automática usa e-mail. Para login por usuário, peça à gestão da academia para redefinir a senha no seu cadastro.");
      return;
    }
    if (!auth || !identifier.trim()) {
      setStatus("Informe seu e-mail para receber a redefinição de senha.");
      return;
    }
    try {
      await sendPasswordResetEmail(auth, identifier.trim());
      setStatus("Enviamos as instruções de redefinição para seu e-mail.");
    } catch (error) {
      setStatus(withErrorReference("Não foi possível enviar a redefinição agora.", error));
    }
  }

  async function signInWithGoogle() {
    if (!auth) return;
    setSubmitting(true);
    setStatus(null);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    try {
      await signInWithPopup(auth, provider);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "auth/popup-blocked") {
        setStatus(withErrorReference("O navegador interno bloqueou a entrada. Abra este endereço no Safari ou Chrome e toque novamente em Continuar com Google.", error));
        return;
      }
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
        setStatus(withErrorReference("A janela de entrada foi fechada antes da confirmação. Tente novamente.", error));
        return;
      }
      setStatus(withErrorReference(code === "auth/unauthorized-domain"
        ? "Este endereço não está autorizado no Firebase. Confirme localhost, fit.orquestracs.com e orquestra-fit.vercel.app nos domínios autorizados."
        : "Não foi possível entrar com o Google.", error));
    } finally {
      setSubmitting(false);
    }
  }

  async function signInWithMicrosoft() {
    if (!auth) return;
    setSubmitting(true);
    setStatus(null);
    const provider = new OAuthProvider("microsoft.com");
    provider.setCustomParameters({
      prompt: "select_account",
      ...(identifier.includes("@") ? { login_hint: identifier.trim() } : {}),
    });
    try {
      if (window.matchMedia("(pointer: coarse)").matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
        await signInWithRedirect(auth, provider);
        return;
      }
      await signInWithPopup(auth, provider);
    } catch (error) {
      const code = (error as { code?: string }).code;
      const message = code === "auth/popup-blocked" ? "O navegador bloqueou a janela da Microsoft. Permita pop-ups ou abra o sistema no Chrome ou Edge e tente novamente."
        : code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request" ? "A janela de acesso da Microsoft foi fechada antes da confirmação. Tente novamente."
        : code === "auth/unauthorized-domain" ? "Este endereço ainda não está autorizado no Firebase para entrar com Microsoft."
        : code === "auth/operation-not-allowed" ? "A entrada Microsoft ainda não foi habilitada nas configurações do Firebase."
        : code === "auth/account-exists-with-different-credential" ? "Este e-mail já possui outro método de acesso no Orquestra Fit. Entre pelo método já cadastrado para continuar."
        : "Não foi possível entrar com a conta Microsoft. Confira se o provedor está habilitado e tente novamente.";
      setStatus(withErrorReference(message, error));
    } finally {
      setSubmitting(false);
    }
  }

  async function signInWithFacebook() {
    if (!auth) return;
    setSubmitting(true);
    setStatus(null);
    const provider = new FacebookAuthProvider();
    provider.addScope("email");
    provider.setCustomParameters({ display: "popup" });
    try {
      if (window.matchMedia("(pointer: coarse)").matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
        await signInWithRedirect(auth, provider);
        return;
      }
      await signInWithPopup(auth, provider);
    } catch (error) {
      const code = (error as { code?: string }).code;
      const message = code === "auth/popup-blocked" ? "O navegador bloqueou a janela do Facebook. Permita pop-ups ou tente novamente no Chrome ou Safari."
        : code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request" ? "A janela de acesso do Facebook foi fechada antes da confirmação. Tente novamente."
        : code === "auth/unauthorized-domain" ? "Este endereço ainda não está autorizado no Firebase para entrar com Facebook."
        : code === "auth/operation-not-allowed" ? "A entrada pelo Facebook ainda não foi habilitada nas configurações do Firebase."
        : code === "auth/account-exists-with-different-credential" ? "Este e-mail já possui outro método de acesso no Orquestra Fit. Entre pelo método já cadastrado para continuar."
        : code === "auth/missing-email" ? "O Facebook não compartilhou um e-mail. Autorize o compartilhamento ou use a conta vinculada ao convite."
        : "Não foi possível entrar com o Facebook. Confira se o provedor está habilitado e tente novamente.";
      setStatus(withErrorReference(message, error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className={`auth-page${mode === "login" ? " is-login" : ""}`}>
      {<button type="button" className="auth-sound-toggle" aria-pressed={soundOn} aria-label={soundOn ? "Desligar música" : "Ligar música"} title={soundOn ? "Desligar música" : "Ligar música"} onPointerDown={(event) => event.stopPropagation()} onClick={toggleSound}>{soundOn ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>}
      <div className="auth-shell">
        <aside className="auth-visual" aria-label="Orquestra.cs, tecnologia para o esporte">
          <header className="auth-platform-brand">
            <span className="auth-platform-mark" aria-hidden="true" />
            <div><strong>ORQUESTRA <em>FIT</em></strong><small>GESTÃO E PERFORMANCE</small></div>
          </header>
          <p className="auth-mantra">DISCIPLINA<br />FOCO<br />RESULTADOS<br />SEMPRE<i /></p>
          <div className="auth-sport-categories" aria-label="Modalidades atendidas pela plataforma">
            <span><Dumbbell /><b>Academia</b></span>
            <span><Trophy /><b>Esporte</b></span>
            <span><HeartPulse /><b>Saúde</b></span>
            <span><PersonStanding /><b>Yoga</b></span>
            <span><Activity /><b>Crossfit</b></span>
          </div>
          <p className="auth-bottom-copy auth-bottom-left">MAIS<br />QUE TREINO,<br />EVOLUÇÃO.<i /></p>
          <p className="auth-bottom-copy auth-bottom-right">SEU<br />POTENCIAL<br />EM UM SÓ<br />LUGAR.<i /></p>
        </aside>
        <section className="auth-form-side">
          <section className="auth-panel" aria-labelledby="login-title">
            <h1 id="login-title">{mode !== "login" ? "Primeira entrada" : <>Bem-vindo <b>de volta!</b></>}</h1>
            <span>{mode === "cpf" ? "Informe o CPF cadastrado e o código recebido da academia para criar seu acesso." : mode === "signup" ? "Use o e-mail ou usuário informado pela academia e crie uma senha exclusiva do Orquestra Fit." : "Acesse sua conta e continue sua evolução."}</span>
            {mode === "signup" && <div className="auth-first-access-guide" role="note"><strong>Crie a senha do aplicativo</strong><p>Ela não é a senha do Gmail, Hotmail ou outro e-mail. É uma senha nova, somente para entrar no Orquestra Fit.</p><small>Se não souber qual login usar, você pode ativar com CPF + código.</small></div>}
            {mode === "cpf" && <div className="auth-first-access-guide" role="note"><strong>Ativação alternativa segura</strong><p>O CPF confirma o cadastro da academia; o código é de uso único. Depois, o sistema vincula o acesso ao cadastro real.</p></div>}
            <form onSubmit={submit} autoComplete="on">
              {mode === "cpf" ? <>
                <label className="auth-field"><Mail size={20} /><span className="sr-only">CPF</span><input value={activationCpf} onChange={(event) => setActivationCpf(event.target.value)} autoComplete="off" inputMode="numeric" placeholder="CPF cadastrado" aria-label="CPF cadastrado" required /></label>
                <label className="auth-field"><Mail size={20} /><span className="sr-only">Código de ativação</span><input value={activationCode} onChange={(event) => setActivationCode(event.target.value.toUpperCase())} autoComplete="one-time-code" placeholder="Código DF-XXXXXXXX" aria-label="Código de ativação" required /></label>
              </> : <label className="auth-field"><Mail size={20} /><span className="sr-only">{mode === "signup" ? "E-mail ou usuário" : "E-mail, usuário ou CPF"}</span><input value={identifier} onChange={(event) => setIdentifier(event.target.value)} autoComplete="username" inputMode="email" placeholder={mode === "signup" ? "E-mail ou usuário da academia" : "E-mail, usuário ou CPF"} aria-label={mode === "signup" ? "Seu e-mail ou usuário" : "Seu e-mail, usuário ou CPF"} required /></label>}
              <label className="auth-field"><LockKeyhole size={20} /><span className="sr-only">{mode === "signup" ? "Senha do aplicativo" : "Senha"}</span><div className="auth-password-wrap"><input type={showPassword ? "text" : "password"} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={6} placeholder={mode === "signup" ? "Crie sua senha do aplicativo" : "Sua senha"} aria-label={mode === "signup" ? "Crie sua senha do aplicativo" : "Sua senha"} required /><button className="auth-password-toggle" type="button" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}>{showPassword ? <EyeOff size={20} /> : <Eye size={20} />}</button></div></label>
              {mode === "login" && <button className="auth-forgot" type="button" onClick={resetPassword}>Esqueci minha senha?</button>}
              {status && <p className="auth-status" role="status" aria-live="polite">{status}</p>}
              <button type="submit" disabled={submitting}><LogIn size={18} /> {submitting ? "Aguarde..." : mode === "cpf" ? "Validar CPF e ativar" : mode === "signup" ? "Criar acesso" : "Entrar na plataforma"}</button>
            </form>
            {mode !== "cpf" && <><div className="auth-divider"><span>ou</span></div><div className="auth-social-logins">
              <button className="google-login" type="button" onClick={signInWithGoogle} disabled={submitting}><span>G</span> Continuar com Google</button>
              {process.env.NEXT_PUBLIC_AUTH_MICROSOFT_ENABLED === "true" && <button className="google-login microsoft-login" type="button" onClick={signInWithMicrosoft} disabled={submitting}><span aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path fill="#f25022" d="M2 2h9v9H2z"/><path fill="#7fba00" d="M13 2h9v9h-9z"/><path fill="#00a4ef" d="M2 13h9v9H2z"/><path fill="#ffb900" d="M13 13h9v9h-9z"/></svg></span> Continuar com Microsoft</button>}
              {process.env.NEXT_PUBLIC_AUTH_FACEBOOK_ENABLED === "true" && <button className="google-login facebook-login" type="button" onClick={signInWithFacebook} disabled={submitting}><span className="facebook-login-mark" aria-hidden="true">f</span> Continuar com Facebook</button>}
            </div></>}
            <InstallAppNotice />
            {<div className={`auth-first-access${mode === "login" ? " is-highlighted" : ""}`}><span>{mode === "signup" || mode === "cpf" ? "Já possui uma conta?" : "Primeira entrada ou recebeu um código da academia?"}</span>{mode === "login" && <small>Use seu e-mail e senha, ou escolha a ativação por CPF + código.</small>}<button type="button" onClick={() => { setMode((current) => current === "login" ? "signup" : "login"); setStatus(null); }}>{mode === "signup" || mode === "cpf" ? "Voltar para o login" : "Começar primeira entrada"}<ArrowRight size={18} /></button>{mode !== "cpf" && <button type="button" className="auth-link" onClick={() => { setMode("cpf"); setStatus(null); }}>Primeira entrada com CPF + código</button>}</div>}
          </section>
        </section>
      </div>
      {mode === "login" && <button type="button" className="auth-first-access-float" onClick={() => { setMode("signup"); setStatus(null); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
        <span>É seu primeiro acesso?</span><strong>Clique aqui <ArrowRight size={16} aria-hidden="true" /></strong>
      </button>}
    </main>
  );
}
