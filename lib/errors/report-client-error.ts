import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase/client";

type ReportKind = "unhandled" | "screen" | "login";

/** Aparelho e navegador em formato curto, sem identificar a pessoa. */
export function coarseDevice(userAgent: string) {
  const os = /iPhone|iPad|iPod/.test(userAgent) ? "iOS" : /Android/.test(userAgent) ? "Android" : /Windows/.test(userAgent) ? "Windows" : /Mac OS X/.test(userAgent) ? "Mac" : /Linux/.test(userAgent) ? "Linux" : "Outro";
  const browser = /SamsungBrowser/.test(userAgent) ? "Samsung" : /Edg\//.test(userAgent) ? "Edge" : /CriOS|Chrome\//.test(userAgent) ? "Chrome" : /FxiOS|Firefox\//.test(userAgent) ? "Firefox" : /Safari\//.test(userAgent) ? "Safari" : "Outro";
  return `${os} ${browser}`;
}

/**
 * Envia o código de erro exibido ao usuário para a Central do desenvolvedor.
 * Silencioso: nunca interrompe a tela nem mostra outra falha se o envio falhar.
 */
export function reportClientError(kind: ReportKind, code: string) {
  if (typeof window === "undefined" || !functions) return;
  const dedupeKey = `orquestra-fit:reported-error:${kind}:${code}`;
  try {
    const last = Number(window.sessionStorage.getItem(dedupeKey) ?? 0);
    if (last && Date.now() - last < 60_000) return;
    window.sessionStorage.setItem(dedupeKey, String(Date.now()));
  } catch {
    // Sem sessionStorage o envio continua; o servidor também limita por hora.
  }
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches ? " app" : "";
  void httpsCallable(functions, "reportClientError")({
    kind,
    code,
    screen: window.location.pathname,
    device: `${coarseDevice(window.navigator.userAgent)}${standalone}`,
    appVersion: process.env.NEXT_PUBLIC_APP_VERSION ?? null,
  }).catch(() => undefined);
}
