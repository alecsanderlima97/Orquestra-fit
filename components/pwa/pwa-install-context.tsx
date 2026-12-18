"use client";

import { createContext, ReactNode, useContext, useEffect, useState } from "react";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform?: string }>;
};

type PwaInstallContextValue = {
  ios: boolean;
  installed: boolean;
  canInstall: boolean;
  install: () => Promise<"accepted" | "dismissed" | "unavailable">;
  dismissPrompt: () => void;
  promptDismissed: boolean;
};

const PwaInstallContext = createContext<PwaInstallContextValue | null>(null);

function isIosDevice() {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
}

export function PwaInstallProvider({ children }: { children: ReactNode }) {
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [promptDismissed, setPromptDismissed] = useState(false);

  useEffect(() => {
    const initialStateTimer = window.setTimeout(() => {
      setIos(isIosDevice());
      setInstalled(isStandalone());
      setPromptDismissed(window.localStorage.getItem("orquestra-fit-pwa-dismissed") === "1");
    }, 0);

    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error) => {
        console.warn("Não foi possível preparar a instalação do aplicativo.", error);
      });
    }

    const handleInstall = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setInstalled(true);
      setInstallEvent(null);
    };
    window.addEventListener("beforeinstallprompt", handleInstall);
    window.addEventListener("appinstalled", handleInstalled);
    return () => {
      window.clearTimeout(initialStateTimer);
      window.removeEventListener("beforeinstallprompt", handleInstall);
      window.removeEventListener("appinstalled", handleInstalled);
    };
  }, []);

  const install = async () => {
    if (!installEvent) return "unavailable" as const;
    await installEvent.prompt();
    const result = await installEvent.userChoice;
    setInstallEvent(null);
    if (result.outcome === "accepted") setInstalled(true);
    return result.outcome;
  };

  const dismissPrompt = () => {
    window.localStorage.setItem("orquestra-fit-pwa-dismissed", "1");
    setPromptDismissed(true);
  };

  const value: PwaInstallContextValue = {
    ios,
    installed,
    canInstall: Boolean(installEvent),
    install,
    dismissPrompt,
    promptDismissed,
  };

  return <PwaInstallContext.Provider value={value}>{children}</PwaInstallContext.Provider>;
}

export function usePwaInstall() {
  const value = useContext(PwaInstallContext);
  if (!value) throw new Error("usePwaInstall precisa estar dentro de PwaInstallProvider");
  return value;
}
