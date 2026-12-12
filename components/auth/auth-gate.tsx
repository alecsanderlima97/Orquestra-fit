"use client";

import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import { FacebookAuthProvider, GoogleAuthProvider, OAuthProvider, browserLocalPersistence, inMemoryPersistence, signOut, createUserWithEmailAndPassword, getRedirectResult, onAuthStateChanged, sendPasswordResetEmail, setPersistence, signInWithEmailAndPassword, signInWithPopup, signInWithRedirect, updateProfile, User } from "firebase/auth";
import { Activity, ArrowRight, Dumbbell, Eye, EyeOff, HeartPulse, LockKeyhole, LogIn, Mail, PersonStanding, Trophy, Volume2, VolumeX } from "lucide-react";
import { loginSoundEnabled, playPlateClang, setLoginSoundEnabled, startLoginMusic, stopLoginMusic } from "@/lib/audio/login-soundtrack";
import { auth, isFirebaseConfigured } from "@/lib/firebase/client";
import { AcademyGate } from "./academy-gate";
import { AccessProvider } from "./access-context";
import { KioskSession } from "@/components/kiosk/kiosk-session";
import { OrquestraLoader } from "@/components/ui/orquestra-loader";

type AuthGateProps = { children: ReactNode; kiosk?: boolean };

export function AuthGate({ children, kiosk = false }: AuthGateProps) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(isFirebaseConfigured);
  const [redirectError, setRedirectError] = useState<string | null>(null);
  const [localLoggedOut, setLocalLoggedOut] = useState(false);
  const loginScreenShown = useRef(false);

  useEffect(() => {
    if (kiosk || loading || !isFirebaseConfigured) return;
    if (!user) { loginScreenShown.current = true; return; }
    if (!loginScreenShown.current) return;
    // Entrou pela tela de login nesta visita: encerra a trilha e toca as anilhas.
    loginScreenShown.current = false;
    stopLoginMusic(0.35);
    playPlateClang();
  }, [user, kiosk, loading]);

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
    if (kiosk) {
      let unsubscribe = () => {};
      // Never reuse a personal session when this shared terminal is opened.
      void (async () => {
        await firebaseAuth.authStateReady();
        if (!mounted) return;
        await signOut(firebaseAuth);
        await setPersistence(firebaseAuth, inMemoryPersistence);
        if (!mounted) return;
        unsubscribe = onAuthStateChanged(firebaseAuth, (nextUser) => {
          if (!mounted) return;
          setUser(nextUser);
          setLoading(false);
        });
      })().catch(() => {
        if (mounted) setRedirectError("Não foi possível preparar o acesso temporário. Atualize a página para tentar novamente.");
      });
      return () => { mounted = false; unsubscribe(); };
    }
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
        setRedirectError(code === "auth/unauthorized-domain"
          ? "Este endereço ainda não foi autorizado no Firebase. Adicione o domínio aos domínios autorizados."
          : "O provedor não conseguiu concluir o acesso. Tente novamente.");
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
  }, [kiosk]);

  if (!isFirebaseConfigured) {
    if (kiosk) return <LoginPanel kiosk unavailable />;
    if (localLoggedOut) return <main className="auth-loading"><div><h1>Sessão encerrada</h1><p>O modo local está pronto para uma nova demonstração.</p><button className="detail-save" onClick={() => setLocalLoggedOut(false)}>Entrar no modo demonstração</button></div></main>;
    return <AccessProvider value={{ user: { uid: "local-demo", displayName: "Gestor", email: "gestor@orquestra.fit" } as User, userId: "local-demo", academyId: "local-academy", role: "admin", accountType: "developer" }}>{children}</AccessProvider>;
  }
  if (loading) return <main className="auth-loading"><OrquestraLoader label={redirectError || "Carregando acesso seguro"} /></main>;
  if (!user) return <LoginPanel kiosk={kiosk} initialStatus={redirectError} />;

  if (kiosk) return <KioskSession key={user.uid}><AcademyGate user={user}>{children}</AcademyGate></KioskSession>;

  return <AcademyGate user={user}>{children}</AcademyGate>;
}

function normalizeUsername(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, ".");
}

function usernameAuthEmail(username: string) {
  return `${normalizeUsername(username)}@accounts.orquestra-fit.local`;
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

function LoginPanel({ initialStatus, kiosk = false, unavailable = false }: { initialStatus?: string | null; kiosk?: boolean; unavailable?: boolean }) {
  const [identifier, setIdentifier] = useState(() => kiosk || typeof window === "undefined" ? "" : window.localStorage.getItem("orquestra_fit_last_email") ?? window.localStorage.getItem("orquestra_fit_last_username") ?? "");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [status, setStatus] = useState<string | null>(initialStatus ?? null);
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const withSoundtrack = !kiosk && !unavailable;
  const [soundOn, setSoundOn] = useState(() => typeof window === "undefined" ? true : loginSoundEnabled());

  useEffect(() => {
    if (!withSoundtrack || !soundOn) return;
    // Navegadores só liberam som depois de um gesto: a trilha começa no primeiro toque ou tecla.
    const start = () => startLoginMusic();
    window.addEventListener("pointerdown", start, { once: true });
    window.addEventListener("keydown", start, { once: true });
    return () => { window.removeEventListener("pointerdown", start); window.removeEventListener("keydown", start); };
  }, [withSoundtrack, soundOn]);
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
      const isEmail = identifier.includes("@");
      if (!isEmail) {
        const normalizedUsername = normalizeUsername(identifier);
        if (!/^[a-z0-9][a-z0-9._-]{2,30}$/.test(normalizedUsername)) {
          setStatus("Use um nome de usuário com 3 a 31 caracteres, sem acentos ou espaços.");
          return;
        }
        if (!kiosk) window.localStorage.setItem("orquestra_fit_last_username", normalizedUsername);
        if (mode === "signup") {
          const credential = await createUserWithEmailAndPassword(auth, usernameAuthEmail(normalizedUsername), password);
          await updateProfile(credential.user, { displayName: normalizedUsername });
        } else {
          await signInWithEmailAndPassword(auth, usernameAuthEmail(normalizedUsername), password);
        }
      } else {
        if (!kiosk) window.localStorage.setItem("orquestra_fit_last_email", identifier.trim());
        if (mode === "signup") await createUserWithEmailAndPassword(auth, identifier.trim(), password);
        else await signInWithEmailAndPassword(auth, identifier.trim(), password);
      }
    } catch (error) {
      const code = (error as { code?: string }).code;
      setStatus(authenticationMessage(code, mode === "signup"));
    } finally {
      setSubmitting(false);
    }
  }

  async function resetPassword() {
    if (!auth || !identifier.trim() || !identifier.includes("@")) {
      setStatus("Informe seu e-mail para receber a redefinição de senha.");
      return;
    }
    try {
      await sendPasswordResetEmail(auth, identifier.trim());
      setStatus("Enviamos as instruções de redefinição para seu e-mail.");
    } catch {
      setStatus("Não foi possível enviar a redefinição agora.");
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
        setStatus("O navegador interno bloqueou a entrada. Abra este endereço no Safari ou Chrome e toque novamente em Continuar com Google.");
        return;
      }
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
        setStatus("A janela de entrada foi fechada antes da confirmação. Tente novamente.");
        return;
      }
      setStatus(code === "auth/unauthorized-domain"
        ? "Este endereço não está autorizado no Firebase. Confirme localhost, fit.orquestracs.com e orquestra-fit.vercel.app nos domínios autorizados."
        : `Não foi possível entrar com o Google${code ? ` (${code})` : ""}.`);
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
      if (code === "auth/popup-blocked") {
        setStatus("O navegador bloqueou a janela da Microsoft. Permita pop-ups ou abra o sistema no Chrome ou Edge e tente novamente.");
      } else if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
        setStatus("A janela de acesso da Microsoft foi fechada antes da confirmação. Tente novamente.");
      } else if (code === "auth/unauthorized-domain") {
        setStatus("Este endereço ainda não está autorizado no Firebase para entrar com Microsoft.");
      } else if (code === "auth/operation-not-allowed") {
        setStatus("A entrada Microsoft ainda não foi habilitada nas configurações do Firebase.");
      } else if (code === "auth/account-exists-with-different-credential") {
        setStatus("Este e-mail já possui outro método de acesso no Orquestra Fit. Entre pelo método já cadastrado para continuar.");
      } else {
        setStatus("Não foi possível entrar com a conta Microsoft. Confira se o provedor está habilitado e tente novamente.");
      }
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
      if (code === "auth/popup-blocked") {
        setStatus("O navegador bloqueou a janela do Facebook. Permita pop-ups ou tente novamente no Chrome ou Safari.");
      } else if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
        setStatus("A janela de acesso do Facebook foi fechada antes da confirmação. Tente novamente.");
      } else if (code === "auth/unauthorized-domain") {
        setStatus("Este endereço ainda não está autorizado no Firebase para entrar com Facebook.");
      } else if (code === "auth/operation-not-allowed") {
        setStatus("A entrada pelo Facebook ainda não foi habilitada nas configurações do Firebase.");
      } else if (code === "auth/account-exists-with-different-credential") {
        setStatus("Este e-mail já possui outro método de acesso no Orquestra Fit. Entre pelo método já cadastrado para continuar.");
      } else if (code === "auth/missing-email") {
        setStatus("O Facebook não compartilhou um e-mail. Autorize o compartilhamento ou use a conta vinculada ao convite.");
      } else {
        setStatus("Não foi possível entrar com o Facebook. Confira se o provedor está habilitado e tente novamente.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className={kiosk ? "auth-page kiosk-login" : "auth-page"}>
      {withSoundtrack && <button type="button" className="auth-sound-toggle" aria-pressed={soundOn} aria-label={soundOn ? "Desligar música" : "Ligar música"} title={soundOn ? "Desligar música" : "Ligar música"} onPointerDown={(event) => event.stopPropagation()} onClick={toggleSound}>{soundOn ? <Volume2 size={18} /> : <VolumeX size={18} />}</button>}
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
            <h1 id="login-title">{kiosk ? <>Seu treino.<br /><b>Pronto para você.</b></> : mode === "signup" ? "Crie seu acesso" : <>Bem-vindo <b>de volta!</b></>}</h1>
            <span>{kiosk ? "Entre para consultar sua ficha, imprimir ou salvar em PDF." : mode === "signup" ? "Cadastre seu acesso e valide o código enviado pela academia." : "Acesse sua conta e continue sua evolução."}</span>
            <form onSubmit={submit} autoComplete={kiosk ? "off" : "on"}>
              <label className="auth-field"><Mail size={20} /><span className="sr-only">E-mail ou usuário</span><input value={identifier} onChange={(event) => setIdentifier(event.target.value)} autoComplete="username" inputMode="email" placeholder="Seu e-mail" aria-label="Seu e-mail ou usuário" required /></label>
              <label className="auth-field"><LockKeyhole size={20} /><span className="sr-only">Senha</span><div className="auth-password-wrap"><input type={showPassword ? "text" : "password"} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={6} placeholder="Sua senha" required /><button className="auth-password-toggle" type="button" onClick={() => setShowPassword((current) => !current)} aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}>{showPassword ? <EyeOff size={20} /> : <Eye size={20} />}</button></div></label>
              {mode === "login" && <button className="auth-forgot" type="button" onClick={resetPassword}>Esqueci minha senha?</button>}
              {status && <p className="auth-status" role="status" aria-live="polite">{status}</p>}
              {unavailable && <p role="status">O acesso aos treinos precisa da conexão com a academia.</p>}
              <button type="submit" disabled={submitting || unavailable}><LogIn size={18} /> {submitting ? "Aguarde..." : kiosk ? "Acessar meus treinos" : mode === "signup" ? "Criar acesso" : "Entrar na plataforma"}</button>
            </form>
            {!unavailable && <><div className="auth-divider"><span>ou</span></div><div className="auth-social-logins">
              <button className="google-login" type="button" onClick={signInWithGoogle} disabled={submitting}><span>G</span> Continuar com Google</button>
              {!kiosk && process.env.NEXT_PUBLIC_AUTH_MICROSOFT_ENABLED === "true" && <button className="google-login microsoft-login" type="button" onClick={signInWithMicrosoft} disabled={submitting}><span aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path fill="#f25022" d="M2 2h9v9H2z"/><path fill="#7fba00" d="M13 2h9v9h-9z"/><path fill="#00a4ef" d="M2 13h9v9H2z"/><path fill="#ffb900" d="M13 13h9v9h-9z"/></svg></span> Continuar com Microsoft</button>}
              {process.env.NEXT_PUBLIC_AUTH_FACEBOOK_ENABLED === "true" && <button className="google-login facebook-login" type="button" onClick={signInWithFacebook} disabled={submitting}><span className="facebook-login-mark" aria-hidden="true">f</span> Continuar com Facebook</button>}
            </div></>}
            {kiosk ? <p className="kiosk-first-access">Primeiro acesso? Entre com Google ou seu e-mail e senha aqui, ou use o QR code para acessar pelo celular. Se precisar, peça ajuda à recepção.</p> : <div className="auth-first-access"><span>{mode === "signup" ? "Já possui uma conta?" : "Primeiro acesso?"}</span><button type="button" onClick={() => { setMode((current) => current === "login" ? "signup" : "login"); setStatus(null); }}>{mode === "signup" ? "Voltar para o login" : "Ativar minha conta"}<ArrowRight size={18} /></button></div>}
          </section>
        </section>
      </div>
    </main>
  );
}
