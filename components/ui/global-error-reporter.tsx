"use client";

import { ReactNode, useEffect, useState } from "react";
import { errorReference } from "@/lib/errors/presentation";
import { reportClientError } from "@/lib/errors/report-client-error";

export function GlobalErrorReporter({ children }: { children: ReactNode }) {
  const [incident, setIncident] = useState<string | null>(null);

  useEffect(() => {
    const report = (error: unknown) => {
      const code = errorReference(error);
      reportClientError("unhandled", code);
      setIncident(code);
    };
    const onError = (event: ErrorEvent) => report(event.error);
    const onRejection = (event: PromiseRejectionEvent) => report(event.reason);
    // console.error também é usado por handlers que já trataram a falha
    // (por exemplo, uma consulta opcional sem índice). Não transforme esse
    // log em um alerta para o cliente: somente exceções não tratadas acima
    // devem interromper a experiência e gerar um código de suporte.
    const originalConsoleError = console.error;
    const trackedConsoleError: typeof console.error = (...args) => {
      originalConsoleError(...args);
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
