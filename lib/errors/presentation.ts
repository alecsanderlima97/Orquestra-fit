/** Retorna um código seguro para suporte sem incluir mensagem ou dados pessoais. */
export function errorReference(error?: unknown) {
  if (typeof error === "string") {
    const embeddedCode = error.match(/\b(?:auth|firestore|functions|storage|next)\/[a-z0-9_-]+\b/i)?.[0];
    if (embeddedCode) return embeddedCode;
  }
  const code = error && typeof error === "object" && "code" in error ? (error as { code?: unknown }).code : null;
  if (typeof code === "string" && /^[a-z][a-z0-9_-]*\/[a-z0-9_-]+$/i.test(code)) return code;
  const digest = error && typeof error === "object" && "digest" in error ? (error as { digest?: unknown }).digest : null;
  if (typeof digest === "string" && /^[a-zA-Z0-9_-]{4,80}$/.test(digest)) return `NEXT-${digest}`;
  const random = globalThis.crypto?.getRandomValues?.(new Uint32Array(1))[0] ?? Math.floor(Math.random() * 0xffffffff);
  return `ORQ-${random.toString(36).slice(0, 6).toUpperCase().padStart(6, "0")}`;
}

export function withErrorReference(message: string, error?: unknown) {
  return `${message} Código do erro: ${errorReference(error)}.`;
}

export function isSystemFailureMessage(message: string) {
  return /não foi possível|falha ao|falha no|indisponível|erro inesperado|tente novamente|\berror\b|\berro\b/i.test(message);
}
