"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import { createPortal } from "react-dom";
import { ChevronRight, Download, X } from "lucide-react";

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

function installHelp() {
  const ua = window.navigator.userAgent;
  const ios = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  // Navegadores dentro de outros apps (Google, Instagram, Facebook, WhatsApp) não instalam.
  const inApp = /GSA\/|Instagram|FBAN|FBAV|FB_IAB|WhatsApp|Line\//i.test(ua) || /; wv\)/.test(ua);
  if (ios) {
    if (/crios|fxios|edgios|opios|GSA\//i.test(ua) || inApp) return "No iPhone, abra fit.orquestracs.com no Safari. Depois toque em Compartilhar e em “Adicionar à Tela de Início”.";
    return "Toque em Compartilhar (quadrado com seta) e depois em “Adicionar à Tela de Início”.";
  }
  if (inApp) return "Você abriu por dentro de outro app (Google, Instagram ou WhatsApp). Abra fit.orquestracs.com no Chrome e toque neste botão de novo.";
  return "No Chrome, toque no menu ⋮ (canto superior direito) e escolha “Instalar app” ou “Adicionar à tela inicial”.";
}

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
  const [help] = useState(() => installHelp());
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(<div className="install-guide-backdrop" role="dialog" aria-modal="true" aria-labelledby="install-guide-title" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="install-guide-panel">
      <header>
        <h2 id="install-guide-title">Como baixar o app</h2>
        <button ref={closeRef} type="button" className="install-guide-close" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
      </header>
      <p className="install-guide-now"><strong>No seu celular:</strong> {help}</p>
      <Image src="/branding/orquestra-fit-guia-instalacao.webp" width={941} height={1672} sizes="(max-width: 480px) 100vw, 440px" alt="Passo a passo: 1. Abra o link fit.orquestracs.com no navegador. 2. Android: menu e Instalar aplicativo; iPhone: Compartilhar e Adicionar à Tela de Início. 3. Faça o login. 4. Comece a usar." />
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
