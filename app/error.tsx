"use client";

import { useState } from "react";
import { errorReference } from "@/lib/errors/presentation";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [code] = useState(() => errorReference(error));
  return <main className="app-error-screen" role="alert"><h1>Não foi possível abrir esta tela</h1><p>Atualize a página ou tente novamente.</p><p>Código do erro: <code>{code}</code></p><button onClick={reset}>Tentar novamente</button></main>;
}
