"use client";

import { ReactNode, useEffect, useState } from "react";
import { errorReference } from "@/lib/errors/presentation";

export function GlobalErrorReporter({ children }: { children: ReactNode }) {
  const [incident, setIncident] = useState<string | null>(null);

  useEffect(() => {
    const report = (error: unknown) => {
      const code = errorReference(error);
      setIncident(code);
    };
    const onError = (event: ErrorEvent) => report(event.error);
    const onRejection = (event: PromiseRejectionEvent) => report(event.reason);
    const originalConsoleError = console.error;
    const trackedConsoleError: typeof console.error = (...args) => {
      const source = args.find((item) => item && typeof item === "object" && ("code" in item || "digest" in item));
      const incidentSource = source ?? args.find((item) => typeof item === "string") ?? "Unhandled application error";
      const code = errorReference(incidentSource);
      originalConsoleError(`[${code}] Application failure`);
      setIncident(code);
    };
    console.error = trackedConsoleError;
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      if (console.error === trackedConsoleError) console.error = originalConsoleError;
    };
  }, []);

  return <>{children}{incident && <div className="global-error-notice" role="alert"><span>Ocorreu uma falha inesperada. Código do erro: <code>{incident}</code></span><button type="button" onClick={() => setIncident(null)}>Fechar</button></div>}</>;
}
