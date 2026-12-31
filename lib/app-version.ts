export const VERSION_CHECK_INTERVAL = 10 * 60_000;
export const VERSION_CHECK_GAP = 60_000;
export const VERSION_SNOOZE = 15 * 60_000;

// Só avisa quando as duas versões são conhecidas e diferentes: resposta estranha ou falha de rede não vira aviso.
export function hasNewVersion(loaded: unknown, published: unknown) {
  return typeof loaded === "string" && typeof published === "string" && loaded !== "" && published !== "" && loaded !== published;
}
