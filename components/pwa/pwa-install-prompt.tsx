"use client";

import { useEffect, useState } from "react";
import { Download, Share2, X } from "lucide-react";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function isIosDevice() {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
}

export function PwaInstallPrompt() {
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [ios] = useState(() => typeof window !== "undefined" && isIosDevice());
  const [visible, setVisible] = useState(false);
  const [showLauncher, setShowLauncher] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" });
    }

    if (isStandalone()) return;

    // A versão anterior escondia o aviso antes de o navegador entregar o
    // evento de instalação. Isso fazia o botão desaparecer em vários Androids
    // e em todos os iPhones, mesmo com o PWA pronto para ser instalado.
    const dismissed = window.localStorage.getItem("orquestra-fit-pwa-dismissed-v2") === "1";
    if (dismissed) {
      window.setTimeout(() => setShowLauncher(true), 0);
      return;
    }

    const handleInstall = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as BeforeInstallPromptEvent);
      setVisible(true);
    };

    window.addEventListener("beforeinstallprompt", handleInstall);
    const revealTimer = window.setTimeout(() => setVisible(true), 0);

    return () => {
      window.clearTimeout(revealTimer);
      window.removeEventListener("beforeinstallprompt", handleInstall);
    };
  }, [ios]);

  if (!visible && !showLauncher) return null;

  const dismiss = () => {
    window.localStorage.setItem("orquestra-fit-pwa-dismissed-v2", "1");
    setVisible(false);
    setShowLauncher(true);
  };

  const install = async () => {
    if (!installEvent) {
      setShowHelp(true);
      return;
    }
    await installEvent.prompt();
    await installEvent.userChoice;
    setInstallEvent(null);
    setVisible(false);
    setShowLauncher(false);
  };

  return <>
    {visible && <aside className="pwa-install-prompt" aria-live="polite">
      <button className="pwa-install-dismiss" type="button" onClick={dismiss} aria-label="Fechar aviso">
        <X size={16} />
      </button>
      <div className="pwa-install-icon" aria-hidden="true">
        <Download size={19} />
      </div>
      <div className="pwa-install-copy">
        <strong>Leve o Orquestra Fit com você</strong>
        {ios ? (
          <span><Share2 size={13} /> Toque em Compartilhar e depois em “Adicionar à Tela de Início”.</span>
        ) : (
          <span>Adicione o Orquestra Fit à tela inicial para abrir como um aplicativo.</span>
        )}
      </div>
      <button className="pwa-install-action" type="button" onClick={() => void install()}>{ios ? "Como adicionar" : "Adicionar à tela inicial"}</button>
      {showHelp && <p className="pwa-install-help">{ios ? "No Safari, toque em Compartilhar → Adicionar à Tela de Início → Adicionar." : "No Chrome, abra o menu ⋮ e escolha Instalar aplicativo ou Adicionar à tela inicial. Se a opção não aparecer, mantenha esta página aberta por alguns segundos e tente novamente."}</p>}
    </aside>}
    {showLauncher && !visible && <button className="pwa-install-launcher" type="button" onClick={() => { setShowLauncher(false); setShowHelp(false); setVisible(true); }} aria-label="Adicionar o Orquestra Fit à tela inicial">
      <Download size={15} /> Adicionar à tela inicial
    </button>}
  </>;
}
