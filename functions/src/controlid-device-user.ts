/**
 * ID numérico do usuário no Control iD. Ausente, nulo e zero significam "sem ID":
 * `Number(null)` vale 0 e já fez o sistema tratar aluno sem ID como se tivesse.
 */
export function controlIdDeviceUserId(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * ID que o equipamento já devolveu para esta matrícula. Serve para atualizar o
 * mesmo usuário quando o cadastro ficou sem o ID, em vez de criar outro.
 */
export function knownDeviceUserId(command: { status?: unknown; result?: unknown; payload?: unknown } | null | undefined): number | null {
  if (command?.status !== "succeeded") return null;
  const result = (command.result ?? {}) as { deviceUserId?: unknown };
  const payload = (command.payload ?? {}) as { deviceUserId?: unknown };
  return controlIdDeviceUserId(result.deviceUserId) ?? controlIdDeviceUserId(payload.deviceUserId);
}
