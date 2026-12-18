"use client";

import { Download, ExternalLink, Share2 } from "lucide-react";
import { usePwaInstall } from "./pwa-install-context";

export function InstallAppCard({ compact = false }: { compact?: boolean }) {
  const { ios, installed, canInstall, install } = usePwaInstall();

  async function installApp() {
    await install();
  }

  return (
    <section className={`pwa-install-card${compact ? " compact" : ""}`} aria-labelledby="install-app-title">
      <div className="pwa-install-card-icon" aria-hidden="true"><Download size={20} /></div>
      <div className="pwa-install-card-copy">
        <span>ACESSO RÁPIDO</span>
        <strong id="install-app-title">Aplicativo Orquestra Fit</strong>
        {installed ? (
          <p>O aplicativo já está instalado neste dispositivo. Use o atalho da tela inicial ou da área de trabalho.</p>
        ) : ios ? (
          <p><Share2 size={14} /> No Safari, toque em Compartilhar e depois em “Adicionar à Tela de Início”.</p>
        ) : canInstall ? (
          <p>Instale um atalho na tela inicial ou na área de trabalho para abrir sem procurar o endereço.</p>
        ) : (
          <p>Abra o menu do navegador (⋮ ou Compartilhar) e escolha “Instalar aplicativo” ou “Adicionar à tela inicial”.</p>
        )}
      </div>
      {!installed && !ios && canInstall && (
        <button type="button" className="detail-save pwa-install-card-action" onClick={() => void installApp()}>
          <Download size={16} /> Instalar aplicativo
        </button>
      )}
      {!installed && !ios && !canInstall && (
        <span className="pwa-install-card-hint"><ExternalLink size={14} /> Menu do navegador</span>
      )}
    </section>
  );
}
