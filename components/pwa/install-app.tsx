"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ChevronRight, Download } from "lucide-react";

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

/** Botão “Instalar app” para o perfil. Some quando o app já está instalado. */
export function InstallAppButton() {
  const prompt = useSyncExternalStore(subscribe, () => deferredPrompt, () => null);
  const [installed, setInstalled] = useState(false);
  const [help, setHelp] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setInstalled(isStandalone()), 0);
    return () => window.clearTimeout(timer);
  }, []);
  if (installed) return null;

  async function install() {
    if (!prompt) { setHelp(installHelp()); return; }
    await prompt.prompt();
    const choice = await prompt.userChoice;
    deferredPrompt = null; notify();
    if (choice.outcome === "accepted") setInstalled(true);
  }

  return <div>
    <button className="profile-link" type="button" onClick={() => void install()} aria-expanded={Boolean(help)}>
      <Download /><span>Instalar app no celular</span><ChevronRight />
    </button>
    {help && <p className="profile-install-help" role="status">{help}</p>}
  </div>;
}
