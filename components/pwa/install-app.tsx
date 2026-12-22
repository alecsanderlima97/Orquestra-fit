"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, Download, EllipsisVertical, Globe, Share, Smartphone, SquarePlus, X } from "lucide-react";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

// O Chrome entrega o evento de instalação uma vez, logo ao abrir a página.
// Guardamos aqui para o botão do perfil poder usar depois.
let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };

function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
}

type Platform = "android" | "ios";

function detectDevice(): { platform: Platform; inApp: boolean } {
  const ua = window.navigator.userAgent;
  const ios = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  // Navegadores dentro de outros apps (Google, Instagram, Facebook, WhatsApp) não instalam.
  const inApp = /GSA\/|Instagram|FBAN|FBAV|FB_IAB|WhatsApp|Line\//i.test(ua) || /; wv\)/.test(ua) || (ios && /crios|fxios|edgios|opios/i.test(ua));
  return { platform: ios ? "ios" : "android", inApp };
}

const installSteps: Record<Platform, Array<{ icon: typeof Globe; text: string }>> = {
  android: [
    { icon: Globe, text: "Abra fit.orquestracs.com no Chrome." },
    { icon: EllipsisVertical, text: "Toque no menu ⋮, no canto superior direito." },
    { icon: Download, text: "Escolha “Instalar app” ou “Adicionar à tela inicial”." },
    { icon: Smartphone, text: "Pronto: o Orquestra Fit aparece na tela do celular." },
  ],
  ios: [
    { icon: Globe, text: "Abra fit.orquestracs.com no Safari." },
    { icon: Share, text: "Toque em Compartilhar, o quadrado com a seta na barra de baixo." },
    { icon: SquarePlus, text: "Escolha “Adicionar à Tela de Início” e toque em Adicionar." },
    { icon: Smartphone, text: "Pronto: o Orquestra Fit aparece na tela do celular." },
  ],
};

/** Registra o service worker e guarda o convite de instalação. Montado uma vez no app. */
export function PwaServiceWorker() {
  useEffect(() => {
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
    const onPrompt = (event: Event) => { event.preventDefault(); deferredPrompt = event as BeforeInstallPromptEvent; notify(); };
    const onInstalled = () => { deferredPrompt = null; notify(); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  }, []);
  return null;
}

function useInstall() {
  const prompt = useSyncExternalStore(subscribe, () => deferredPrompt, () => null);
  const [installed, setInstalled] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setInstalled(isStandalone()), 0);
    return () => window.clearTimeout(timer);
  }, []);
  async function install() {
    // Sem o convite nativo do navegador, mostramos o passo a passo ilustrado.
    if (!prompt) { setGuideOpen(true); return; }
    await prompt.prompt();
    const choice = await prompt.userChoice;
    deferredPrompt = null; notify();
    if (choice.outcome === "accepted") setInstalled(true);
  }
  const guide = guideOpen ? <InstallGuideDialog onClose={() => setGuideOpen(false)} /> : null;
  return { installed, install, guide };
}

function InstallGuideDialog({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [device] = useState(() => detectDevice());
  const [platform, setPlatform] = useState<Platform>(device.platform);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(<div className="install-guide-backdrop" role="dialog" aria-modal="true" aria-labelledby="install-guide-title" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="install-guide-sheet">
      <header>
        <h2 id="install-guide-title">Instale o <b>Orquestra Fit</b></h2>
        <button ref={closeRef} type="button" className="install-guide-close" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
      </header>
      <p className="install-guide-lead">Leva menos de um minuto e o app abre sempre atualizado.</p>
      <div className="install-guide-tabs" role="group" aria-label="Escolha o celular">
        <button type="button" aria-pressed={platform === "android"} onClick={() => setPlatform("android")}>Android</button>
        <button type="button" aria-pressed={platform === "ios"} onClick={() => setPlatform("ios")}>iPhone</button>
      </div>
      {device.inApp && <p className="install-guide-warning">Você abriu por dentro de outro app (Google, Instagram ou WhatsApp). Copie o endereço e abra no {platform === "ios" ? "Safari" : "Chrome"}.</p>}
      <ol className="install-guide-steps">
        {installSteps[platform].map(({ icon: Icon, text }, index) => <li key={text}><span className="install-guide-step-number">{index + 1}</span><Icon size={18} aria-hidden="true" /><p>{text}</p></li>)}
      </ol>
      <button type="button" className="install-guide-ok" onClick={onClose}>Entendi</button>
    </section>
  </div>, document.body);
}

/** Botão “Instalar app” para o perfil. Some quando o app já está instalado. */
export function InstallAppButton() {
  const { installed, install, guide } = useInstall();
  if (installed) return null;
  return <div>
    <button className="profile-link" type="button" onClick={() => void install()}>
      <Download /><span>Instalar app no celular</span><ChevronRight />
    </button>
    {guide}
  </div>;
}

/** Aviso “Baixe o app” para a tela de login. */
export function InstallAppNotice() {
  const { installed, install, guide } = useInstall();
  if (installed) return null;
  return <>
    <button type="button" className="auth-install-notice" onClick={() => void install()}>
      <Download size={18} aria-hidden="true" />
      <span><strong>Baixe o app no celular</strong><small>Toque aqui e veja como instalar no Android ou iPhone.</small></span>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
    {guide}
  </>;
}
