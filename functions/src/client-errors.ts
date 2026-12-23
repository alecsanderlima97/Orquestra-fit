/**
 * Sanitização dos relatórios de erro enviados pelo app. Só passam campos
 * técnicos em formato restrito: nada de mensagem livre, e-mail ou documento.
 */
export type ClientErrorKind = "unhandled" | "screen" | "login";

export type SanitizedClientError = {
  kind: ClientErrorKind;
  code: string;
  screen: string;
  device: string;
  appVersion: string | null;
};

const CODE_PATTERN = /^(?:[a-z][a-z0-9_-]*\/[a-z0-9_-]{1,60}|ORQ-[A-Z0-9]{4,8}|NEXT-[A-Za-z0-9_-]{4,80})$/;
const LOGIN_CODE_PATTERN = /^(?:auth|functions)\/[a-z0-9_-]{1,60}$/;

function text(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function sanitizeClientError(payload: unknown): SanitizedClientError | null {
  const data = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const kind = data.kind === "unhandled" || data.kind === "screen" || data.kind === "login" ? data.kind : null;
  const code = text(data.code, 100);
  if (!kind || !CODE_PATTERN.test(code)) return null;
  if (kind === "login" && !LOGIN_CODE_PATTERN.test(code)) return null;
  // Só o caminho da rota, sem query nem fragmentos que possam carregar dados.
  const screenRaw = text(data.screen, 80).split(/[?#]/)[0];
  const screen = /^\/[A-Za-z0-9/_-]*$/.test(screenRaw) ? screenRaw : "/";
  const deviceRaw = text(data.device, 60);
  const device = /^[A-Za-z0-9 .()/_-]+$/.test(deviceRaw) ? deviceRaw : "desconhecido";
  const versionRaw = text(data.appVersion, 40);
  const appVersion = /^[A-Za-z0-9._-]+$/.test(versionRaw) ? versionRaw : null;
  return { kind, code, screen, device, appVersion };
}

/** Chave do campo de contador de login (Firestore não aceita "/" em caminhos de campo com ponto). */
export function loginCounterField(code: string) {
  return code.replace(/[^a-z0-9_-]/gi, "_");
}

export const CLIENT_ERROR_HOURLY_LIMIT = 20;
