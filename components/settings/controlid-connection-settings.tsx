"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Download, Link2, RefreshCw, ShieldCheck } from "lucide-react";
import { httpsCallable } from "firebase/functions";
import { collection, getDocs, onSnapshot } from "firebase/firestore";
import { useAccess } from "@/components/auth/access-context";
import { db, functions } from "@/lib/firebase/client";

type Device = {
  id: string;
  gatewayId?: string;
  deviceUrl?: string;
  devicePort?: number;
  model?: string;
  firmware?: string | null;
  status?: string;
  accessCommandsEnabled?: boolean;
  gatewaySecretHash?: string;
  accessSyncStatus?: string;
  controlIdOnlineEndpoint?: string;
  controlIdPushEnabled?: boolean;
  controlIdOnlineStatus?: string;
  controlIdOnlineLastSeenAt?: unknown;
  controlIdOnlineLastPushAt?: unknown;
  pairedAt?: unknown;
  updatedAt?: unknown;
};

type Props = { onFeedback: (message: string) => void };

const bridgeDownloadUrl = "/OrquestraBridgeSetup.cmd";
const CONTROL_ID_ONLINE_WINDOW_MS = 2 * 60 * 1000;

function timestampMillis(value: unknown) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (!value || typeof value !== "object") return null;
  const candidate = value as { toMillis?: unknown; toDate?: unknown; seconds?: unknown; _seconds?: unknown };
  if (typeof candidate.toMillis === "function") {
    const millis = Number(candidate.toMillis());
    return Number.isFinite(millis) ? millis : null;
  }
  if (typeof candidate.toDate === "function") {
    const date = candidate.toDate();
    return date instanceof Date ? date.getTime() : null;
  }
  const seconds = Number(candidate.seconds ?? candidate._seconds);
  return Number.isFinite(seconds) ? seconds * 1000 : null;
}

function isRecent(value: unknown) {
  const millis = timestampMillis(value);
  return millis !== null && millis >= Date.now() - CONTROL_ID_ONLINE_WINDOW_MS;
}

function hasRecentControlIdActivity(device: Device) {
  const activity = [device.controlIdOnlineLastSeenAt, device.controlIdOnlineLastPushAt]
    .map(timestampMillis)
    .filter((value): value is number => value !== null);
  return activity.length > 0 && Math.max(...activity) >= Date.now() - CONTROL_ID_ONLINE_WINDOW_MS;
}

function deviceTimestamp(device: Device) {
  return Math.max(
    timestampMillis(device.updatedAt) ?? 0,
    timestampMillis(device.pairedAt) ?? 0,
    timestampMillis(device.controlIdOnlineLastSeenAt) ?? 0,
  );
}

function isControlIdOnline(device: Device) {
  return device.controlIdOnlineStatus === "online" && hasRecentControlIdActivity(device);
}

function deviceStatus(device: Device) {
  if (!isControlIdOnline(device)) return null;
  if (device.controlIdPushEnabled && isRecent(device.controlIdOnlineLastPushAt)) return "Online + Push ativo";
  return "Conectada";
}

export function ControlIdConnectionSettings({ onFeedback }: Props) {
  const access = useAccess();
  const [devices, setDevices] = useState<Device[]>([]);
  const [pairingCode, setPairingCode] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const canManage = access.role === "admin";
  const onlineDevices = devices.filter(isControlIdOnline);
  const latestDevice = devices.reduce<Device | null>((latest, device) => !latest || deviceTimestamp(device) >= deviceTimestamp(latest) ? device : latest, null);

  useEffect(() => {
    if (!canManage || !db) return undefined;
    return onSnapshot(collection(db, "academies", access.academyId, "accessDevices"), (snapshot) => {
      setDevices(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<Device, "id">) })));
    }, () => setDevices([]));
  }, [access.academyId, canManage]);

  const createPairing = async () => {
    if (!functions) {
      onFeedback("O serviço seguro de pareamento não está configurado.");
      return;
    }
    setLoading(true);
    try {
      const callable = httpsCallable<{ academyId: string; expiresInMinutes: number }, { token: string; expiresAt: string }>(functions, "createControlIdPairing");
      const result = await callable({ academyId: access.academyId, expiresInMinutes: 15 });
      setPairingCode(result.data.token);
      setExpiresAt(result.data.expiresAt);
      onFeedback("Código de pareamento gerado. Use-o no computador que ficará ligado à catraca.");
    } catch {
      onFeedback("Não foi possível gerar o código de pareamento.");
    } finally {
      setLoading(false);
    }
  };

  const copyCode = async () => {
    if (!pairingCode) return;
    await navigator.clipboard?.writeText(pairingCode);
    onFeedback("Código copiado. Ele expira em poucos minutos e só pode ser usado uma vez.");
  };

  const copyOnlineEndpoint = async (endpoint: string) => {
    await navigator.clipboard?.writeText(endpoint);
    onFeedback("Endereço online copiado. Use-o somente no computador de configuração da catraca.");
  };

  const refreshStatus = async () => {
    if (!db) {
      onFeedback("O status da catraca só pode ser atualizado com o Firebase conectado.");
      return;
    }
    setRefreshing(true);
    try {
      const snapshot = await getDocs(collection(db, "academies", access.academyId, "accessDevices"));
      setDevices(snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<Device, "id">) })));
      onFeedback("Status da catraca atualizado. O botão não gera um novo código.");
    } catch {
      onFeedback("Não foi possível atualizar o status da catraca agora.");
    } finally {
      setRefreshing(false);
    }
  };

  if (!canManage) return null;

  return <section className="settings-section settings-card controlid-settings-section">
    <div className="settings-section-heading"><div><span>CONTROLE DE ACESSO</span><h3>Conexão com a catraca</h3></div><small>Control iD · pareamento local</small></div>
    <p className="controlid-settings-copy">Gere um código temporário nesta tela e use-o uma vez no computador conectado à mesma rede da catraca. O pareamento entrega também um endereço exclusivo para ativar o modo Online Pro + Push. Depois da configuração inicial, a catraca conversa diretamente com o Orquestra Fit, sem Codex ou processo local permanente.</p>
    <p className="controlid-settings-helper">O IP abaixo é apenas a identificação do último equipamento configurado. A etiqueta verde só aparece quando a catraca confirma comunicação online recente. Se ela já estiver configurada, use “Atualizar status”; gere um novo pareamento apenas se a configuração do aparelho tiver sido substituída.</p>
    {onlineDevices.length > 0 ? <div className="controlid-device-list">{onlineDevices.map((device) => <article key={device.id}><div><strong>{device.model || "Control iD"}</strong><small className="controlid-device-address"><span>IP local</span> {device.deviceUrl || "não informado"}{device.devicePort ? `:${device.devicePort}` : ""}</small><small className="controlid-device-firmware"><span>Firmware</span> {device.firmware || "não informado"}</small>{device.controlIdOnlineEndpoint && <small className="controlid-online-endpoint">Online: {device.controlIdOnlineEndpoint} <button type="button" onClick={() => void copyOnlineEndpoint(device.controlIdOnlineEndpoint!)}>Copiar</button></small>}</div><span className="controlid-device-status"><Check size={13} /> {deviceStatus(device)}</span></article>)}</div> : latestDevice ? <article className="controlid-last-device"><div><strong>{latestDevice.model || "Control iD"}</strong><small className="controlid-device-address"><span>IP local</span> {latestDevice.deviceUrl || "não informado"}{latestDevice.devicePort ? `:${latestDevice.devicePort}` : ""}</small><small className="controlid-device-firmware"><span>Firmware</span> {latestDevice.firmware || "não informado"}</small></div><small className="controlid-device-offline-note">Sem comunicação confirmada agora</small></article> : <p className="controlid-empty">Nenhuma catraca configurada ainda.</p>}
    <div className="controlid-pairing-actions"><button className="detail-secondary" type="button" onClick={() => void refreshStatus()} disabled={refreshing}><RefreshCw size={15} /> {refreshing ? "Atualizando…" : "Atualizar status"}</button><button className="detail-save" type="button" onClick={() => void createPairing()} disabled={loading}><Link2 size={15} /> {loading ? "Gerando código…" : "Gerar novo pareamento"}</button>{pairingCode && <button className="detail-secondary" type="button" onClick={() => void copyCode()}><Copy size={15} /> Copiar código</button>}<a className="detail-secondary controlid-bridge-download" href={bridgeDownloadUrl} download="OrquestraBridgeSetup.cmd"><Download size={15} /> Baixar configurador Windows</a></div>
    {pairingCode && <div className="controlid-pairing-result"><div><span>CÓDIGO DE USO ÚNICO</span><code>{pairingCode}</code><small>Expira em {new Date(expiresAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}. Baixe o configurador Windows, dê duplo clique no arquivo e informe este código; não é necessário instalar Codex nem usar comandos.</small></div><Link2 size={19} /></div>}
    <div className="controlid-settings-note"><ShieldCheck size={16} /><span>O pareamento vincula a academia e o equipamento. O modo Online Pro + Push deve ser ativado uma vez no computador local; depois o Fit poderá autorizar ou bloquear acessos conforme o status financeiro.</span></div>
  </section>;
}
