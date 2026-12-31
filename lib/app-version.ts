export const VERSION_CHECK_INTERVAL = 10 * 60_000;
export const VERSION_CHECK_GAP = 60_000;
export const VERSION_SNOOZE = 60 * 60_000;

// Estado compartilhado entre o aviso e o sino: o aviso pode ser adiado, mas o sino mostra até atualizar.
let available = false;
const listeners = new Set<() => void>();
export const newVersionAvailable = () => available;
export function announceNewVersion() {
  available = true;
  listeners.forEach((listener) => listener());
}
export function onNewVersion(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Só avisa quando as duas versões são conhecidas e diferentes: resposta estranha ou falha de rede não vira aviso.
export function hasNewVersion(loaded: unknown, published: unknown) {
  return typeof loaded === "string" && typeof published === "string" && loaded !== "" && published !== "" && loaded !== published;
}
