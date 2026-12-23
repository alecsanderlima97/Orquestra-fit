"use client";

import { useEffect, useState } from "react";
import { errorReference } from "@/lib/errors/presentation";
import { reportClientError } from "@/lib/errors/report-client-error";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [code] = useState(() => errorReference(error));
  useEffect(() => { reportClientError("screen", code); }, [code]);
  return <main className="app-error-screen" role="alert"><h1>Não foi possível abrir esta tela</h1><p>Atualize a página ou tente novamente.</p><p>Código do erro: <code>{code}</code></p><button onClick={reset}>Tentar novamente</button></main>;
}
