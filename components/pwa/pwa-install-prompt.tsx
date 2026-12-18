"use client";

import { Download, Share2, X } from "lucide-react";
import { usePwaInstall } from "./pwa-install-context";

export function PwaInstallPrompt() {
  const { ios, installed, canInstall, install, dismissPrompt, promptDismissed } = usePwaInstall();

  if (installed || promptDismissed || (!ios && !canInstall)) return null;

  return (
    <aside className="pwa-install-prompt" aria-live="polite">
      <button className="pwa-install-dismiss" type="button" onClick={dismissPrompt} aria-label="Fechar aviso">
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
          <span>Instale no celular ou computador para abrir mais rápido, como um aplicativo.</span>
        )}
      </div>
      {!ios && canInstall && (
        <button className="pwa-install-action" type="button" onClick={() => void install()}>
          Instalar
        </button>
      )}
    </aside>
  );
}
