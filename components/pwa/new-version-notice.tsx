"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { RefreshCw, X } from "lucide-react";
import { announceNewVersion, hasNewVersion, newVersionAvailable, onNewVersion, VERSION_CHECK_GAP, VERSION_CHECK_INTERVAL, VERSION_SNOOZE } from "@/lib/app-version";

export function useNewVersion() {
  return useSyncExternalStore(onNewVersion, newVersionAvailable, () => false);
}

export function NewVersionNotice() {
  const available = useNewVersion();
  const [snoozed, setSnoozed] = useState(false);

  useEffect(() => {
    if (available) return;
    let lastCheck = Date.now();
    async function check() {
      if (document.visibilityState !== "visible" || Date.now() - lastCheck < VERSION_CHECK_GAP) return;
      lastCheck = Date.now();
      try {
        const response = await fetch("/api/version", { cache: "no-store" });
        if (!response.ok) return;
        const { version } = await response.json() as { version?: unknown };
        if (hasNewVersion(process.env.NEXT_PUBLIC_APP_VERSION, version)) announceNewVersion();
      } catch {
        // Sem internet: tenta de novo na próxima vez.
      }
    }
    const onReturn = () => void check();
    const timer = window.setInterval(onReturn, VERSION_CHECK_INTERVAL);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [available]);

  useEffect(() => {
    if (!snoozed) return;
    const timer = window.setTimeout(() => setSnoozed(false), VERSION_SNOOZE);
    return () => window.clearTimeout(timer);
  }, [snoozed]);

  return <div role="status">
    {available && !snoozed && <div className="new-version-notice">
      <p><strong>Nova versão disponível</strong><span>Termine e salve o que estiver fazendo antes de atualizar.</span></p>
      <button type="button" className="new-version-update" onClick={() => window.location.reload()}><RefreshCw size={16} aria-hidden="true" /> Atualizar</button>
      <button type="button" className="new-version-later" aria-label="Lembrar em 1 hora" title="Lembrar em 1 hora" onClick={() => setSnoozed(true)}><X size={18} aria-hidden="true" /></button>
    </div>}
  </div>;
}
