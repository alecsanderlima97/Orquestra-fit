"use client";

import { useEffect, useState } from "react";
import { errorReference } from "@/lib/errors/presentation";
import { reportClientError } from "@/lib/errors/report-client-error";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [code] = useState(() => errorReference(error));
  useEffect(() => { reportClientError("screen", code); }, [code]);
  return <html lang="pt-BR"><body><main className="app-error-screen" role="alert"><h1>O sistema encontrou uma falha</h1><p>Tente carregar novamente. Se continuar, informe o código ao suporte.</p><p>Código do erro: <code>{code}</code></p><button onClick={reset}>Tentar novamente</button></main></body></html>;
}
