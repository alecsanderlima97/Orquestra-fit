#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const localConfigPath = path.join(projectRoot, "config", "controlid-device.local.json");
const templateConfigPath = path.join(projectRoot, "config", "controlid-device.template.json");
const args = new Set(process.argv.slice(2));

function printHelp() {
  console.log([
    "Uso:",
    "  npm run controlid:check   verifica somente a rede e a interface web",
    "  npm run controlid:info    consulta informações autenticadas do equipamento",
    "  npm run controlid:pair    vincula este computador à academia usando um código de uso único",
    "  npm run controlid:online-config  ativa o modo Online Pro e Push uma vez",
    "  npm run controlid:turnstile-config  configura entrada horária controlada e saída anti-horária livre",
    "  npm run controlid:sync    sincroniza usuários e eventos de acesso uma vez",
    "  npm run controlid:watch   mantém a sincronização ativa neste computador",
    "",
    "A senha nunca é lida do arquivo de configuração. Para --info, informe-a apenas",
    "pela variável local CONTROLID_DEVICE_PASSWORD.",
    "Para --pair, o código pode ser informado por CONTROLID_PAIRING_TOKEN ou solicitado no terminal.",
  ].join("\n"));
}

function fail(message) {
  console.error(`Control iD: ${message}`);
  process.exitCode = 1;
}

async function readJson(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

async function saveLocalConfig(values) {
  const current = await readJson(localConfigPath) || {};
  await fs.writeFile(localConfigPath, `${JSON.stringify({ ...current, ...values }, null, 2)}\n`, "utf8");
}

async function loadConfig() {
  const local = await readJson(localConfigPath);
  const template = await readJson(templateConfigPath);
  const deviceUrl = String(process.env.CONTROLID_DEVICE_URL || local?.deviceUrl || template?.deviceUrl || "").trim();
  if (!deviceUrl) throw new Error("defina CONTROLID_DEVICE_URL ou configure o perfil local");

  let parsed;
  try {
    parsed = new URL(deviceUrl);
  } catch {
    throw new Error("CONTROLID_DEVICE_URL não é uma URL válida");
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error("CONTROLID_DEVICE_URL deve usar http ou https");
  }
  parsed.pathname = parsed.pathname.replace(/\/$/, "");
  parsed.search = "";
  parsed.hash = "";

  const configuredPort = Number(process.env.CONTROLID_DEVICE_PORT || local?.port || template?.port || parsed.port || 80);
  if (!Number.isInteger(configuredPort) || configuredPort < 1 || configuredPort > 65535) {
    throw new Error("CONTROLID_DEVICE_PORT deve estar entre 1 e 65535");
  }
  if (!parsed.port) parsed.port = String(configuredPort);

  const configuredGatewayId = String(process.env.CONTROLID_GATEWAY_ID || local?.gatewayId || "").trim();
  return {
    baseUrl: parsed.toString().replace(/\/$/, ""),
    gatewayId: configuredGatewayId || `orquestra-fit-${randomUUID()}`,
    pairingEndpoint: String(process.env.CONTROLID_PAIRING_ENDPOINT || local?.pairingEndpoint || template?.pairingEndpoint || "").trim(),
    pullEndpoint: String(process.env.CONTROLID_PULL_ENDPOINT || local?.pullEndpoint || template?.pullEndpoint || "").trim(),
    reportEndpoint: String(process.env.CONTROLID_REPORT_ENDPOINT || local?.reportEndpoint || template?.reportEndpoint || "").trim(),
    gatewaySecret: String(process.env.CONTROLID_GATEWAY_SECRET || local?.gatewaySecret || "").trim(),
    accessLogCursor: Number.isInteger(Number(local?.accessLogCursor)) ? Number(local.accessLogCursor) : 0,
    academyId: String(local?.academyId || "").trim(),
    onlineEndpoint: String(process.env.CONTROLID_ONLINE_ENDPOINT || local?.onlineEndpoint || "").trim(),
    model: String(local?.model || template?.model || "Control iD"),
    firmware: String(local?.firmware || template?.firmware || "").trim(),
    login: String(process.env.CONTROLID_DEVICE_LOGIN || "").trim(),
    password: process.env.CONTROLID_DEVICE_PASSWORD || "",
    timeoutMs: Math.min(Math.max(Number(process.env.CONTROLID_DEVICE_TIMEOUT_MS || 8000), 1000), 30000),
    syncIntervalMs: Math.min(Math.max(Number(process.env.CONTROLID_SYNC_INTERVAL_MS || 15000), 5000), 300000),
  };
}

async function pairingToken() {
  const fromEnv = String(process.env.CONTROLID_PAIRING_TOKEN || "").trim();
  if (fromEnv) return fromEnv;
  if (!process.stdin.isTTY) throw new Error("informe CONTROLID_PAIRING_TOKEN ao executar sem terminal interativo");
  const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await terminal.question("Cole o código de pareamento (não será salvo): ")).trim();
  } finally {
    terminal.close();
  }
}

async function request(config, endpoint, options = {}, session) {
  const url = new URL(endpoint, `${config.baseUrl}/`);
  if (session) url.searchParams.set("session", session);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        Accept: "application/json, text/html;q=0.9",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return { response, body };
  } catch (error) {
    if (error?.name === "AbortError") throw new Error(`tempo esgotado após ${config.timeoutMs} ms`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function jsonRequest(config, endpoint, payload, headers = {}, session) {
  const { body } = await request(config, endpoint, { method: "POST", headers, body: JSON.stringify(payload) }, session);
  try { return JSON.parse(body); } catch { throw new Error("resposta JSON inválida"); }
}

async function probe(config) {
  const { response, body } = await request(config, "/");
  const isControlId = /control\s*i\s*d/i.test(body);
  return { reachable: true, status: response.status, controlIdInterface: isControlId };
}

async function login(config) {
  if (!config.login || !config.password) {
    throw new Error("credenciais ausentes; informe CONTROLID_DEVICE_LOGIN e CONTROLID_DEVICE_PASSWORD somente no computador local");
  }
  const { body } = await request(config, "/login.fcgi", {
    method: "POST",
    body: JSON.stringify({ login: config.login, password: config.password }),
  });
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error("resposta de login inválida");
  }
  if (typeof parsed.session !== "string" || parsed.session.length < 8) throw new Error("login recusado pelo equipamento");
  return parsed.session;
}

async function pair(config) {
  if (!config.pairingEndpoint) throw new Error("endpoint de pareamento ausente; configure CONTROLID_PAIRING_ENDPOINT");
  const token = await pairingToken();
  if (!token) throw new Error("código de pareamento vazio");
  const response = await fetch(config.pairingEndpoint, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      token,
      gatewayId: config.gatewayId,
      deviceUrl: config.baseUrl,
      devicePort: Number(new URL(config.baseUrl).port || 80),
      model: config.model,
      firmware: config.firmware || null,
    }),
  });
  const body = await response.text();
  let parsed;
  try { parsed = JSON.parse(body); } catch { parsed = null; }
  if (!response.ok) throw new Error(parsed?.error || `pareamento recusado (HTTP ${response.status})`);
  if (typeof parsed?.gatewaySecret !== "string" || parsed.gatewaySecret.length < 32) throw new Error("pareamento concluído sem segredo do gateway; gere um novo código");
  await saveLocalConfig({ gatewayId: config.gatewayId, academyId: parsed.academyId || "", gatewaySecret: parsed.gatewaySecret, pullEndpoint: config.pullEndpoint, reportEndpoint: config.reportEndpoint, accessLogCursor: 0 });
  if (typeof parsed.onlineEndpoint === "string") await saveLocalConfig({ onlineEndpoint: parsed.onlineEndpoint });
  return parsed;
}

async function configureOnline(config) {
  if (!config.onlineEndpoint) throw new Error("endpoint online ausente; faça um novo pareamento no Orquestra Fit");
  const session = await login(config);
  const existing = await jsonRequest(config, "/load_objects.fcgi", {
    object: "devices",
    fields: ["id", "name", "ip"],
    where: [{ object: "devices", field: "ip", operator: "=", value: config.onlineEndpoint }],
    limit: 1,
  }, {}, session);
  const found = Array.isArray(existing?.devices) ? existing.devices[0] : null;
  let serverId = Number(found?.id);
  if (!Number.isInteger(serverId) || serverId <= 0) {
    const created = await jsonRequest(config, "/create_objects.fcgi", { object: "devices", values: [{ name: "Orquestra Fit", ip: config.onlineEndpoint, public_key: "" }] }, {}, session);
    serverId = Array.isArray(created?.ids) && Number.isInteger(Number(created.ids[0])) ? Number(created.ids[0]) : 0;
  }
  if (!serverId) throw new Error("equipamento não retornou o ID do servidor online");
  await jsonRequest(config, "/set_configuration.fcgi", {
    online_client: { server_id: String(serverId), extract_template: "0", max_request_attempts: "3" },
    general: { online: "1", local_identification: "1", ihm_enterprise_mode: "0" },
    push_server: { push_remote_address: config.onlineEndpoint, push_request_timeout: "5000", push_request_period: "5" },
  }, {}, session);
  await configureTurnstileWithSession(config, session);
  await saveLocalConfig({ onlineConfiguredAt: new Date().toISOString(), onlineServerId: serverId });
  return { onlineEndpoint: config.onlineEndpoint, onlineServerId: serverId, mode: "pro", push: true, turnstile: turnstilePolicySummary() };
}

function turnstilePolicyPayload() {
  return {
    // Control iD documenta catra_default_fsm=2 como "saída anti-horária
    // liberada". O sentido de entrada fica definido como horário (0).
    // single_liberate_mode=0 mantém a saída livre; com 1, a Control iD
    // libera somente a entrada. Assim, somente a entrada passa pela
    // autorização do Orquestra Fit e a saída não consome limites.
    sec_box: {
      catra_default_fsm: "2",
      catra_side_to_enter: "0",
      catra_single_liberate_mode: "0",
      catra_timeout: "5000",
    },
  };
}

function turnstilePolicySummary() {
  return {
    entry: "clockwise",
    exit: "anticlockwise",
    exitAlwaysOpen: true,
    entryControlledByFit: true,
    releaseTimeoutMs: 5000,
  };
}

async function configureTurnstileWithSession(config, session) {
  await jsonRequest(config, "/set_configuration.fcgi", turnstilePolicyPayload(), {}, session);
  return turnstilePolicySummary();
}

async function configureTurnstile(config) {
  const session = await login(config);
  const policy = await configureTurnstileWithSession(config, session);
  await saveLocalConfig({ turnstileConfiguredAt: new Date().toISOString(), turnstilePolicy: policy });
  return policy;
}

async function loadAccessLogs(config, session) {
  const cursor = Math.max(0, config.accessLogCursor || 0);
  const payload = {
    object: "access_logs",
    fields: ["id", "event", "user_id", "time"],
    where: [{ object: "access_logs", field: "id", operator: ">", value: cursor }],
    limit: 100,
    order: ["id", "ascending"],
  };
  const result = await jsonRequest(config, "/load_objects.fcgi", payload, {}, session);
  const logs = Array.isArray(result?.access_logs) ? result.access_logs : [];
  const nextCursor = logs.reduce((max, item) => Math.max(max, Number(item?.id) || 0), cursor);
  return { logs, nextCursor };
}

async function upsertDeviceUser(config, session, payload) {
  const registration = String(payload.registration || "").trim();
  const name = String(payload.name || "Aluno").trim().slice(0, 120);
  if (!registration) throw new Error("matrícula do aluno ausente");
  const lookup = await jsonRequest(config, "/load_objects.fcgi", {
    object: "users",
    fields: ["id", "registration", "name"],
    where: [{ object: "users", field: "registration", operator: "=", value: registration }],
    limit: 1,
  }, {}, session);
  const found = Array.isArray(lookup?.users) ? lookup.users[0] : null;
  const endTime = Number.isInteger(Number(payload.endTime)) ? Math.max(0, Number(payload.endTime)) : 0;
  const value = { registration, name, begin_time: 0, end_time: endTime };
  if (Number.isInteger(Number(found?.id))) {
    const userId = Number(found.id);
    await jsonRequest(config, "/create_or_modify_objects.fcgi", { object: "users", values: [{ id: userId, ...value }] }, {}, session);
    return { deviceUserId: userId, registration, mode: "updated" };
  }
  const created = await jsonRequest(config, "/create_objects.fcgi", { object: "users", values: [value] }, {}, session);
  const userId = Array.isArray(created?.ids) && Number.isInteger(Number(created.ids[0])) ? Number(created.ids[0]) : null;
  if (!userId) throw new Error("equipamento não retornou o ID do usuário criado");
  return { deviceUserId: userId, registration, mode: "created" };
}

async function report(config, payload) {
  if (!config.reportEndpoint || !config.gatewaySecret) throw new Error("gateway sem segredo; execute o pareamento novamente");
  return fetch(config.reportEndpoint, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "X-Orquestra-Gateway-Secret": config.gatewaySecret },
    body: JSON.stringify({ gatewayId: config.gatewayId, ...payload }),
  }).then(async (response) => {
    const body = await response.text();
    let parsed; try { parsed = JSON.parse(body); } catch { parsed = null; }
    if (!response.ok) throw new Error(parsed?.error || `relatório recusado (HTTP ${response.status})`);
    return parsed;
  });
}

async function sync(config) {
  if (!config.pullEndpoint || !config.reportEndpoint || !config.gatewaySecret) throw new Error("pareie novamente o gateway para habilitar a sincronização segura");
  const pulled = await fetch(config.pullEndpoint, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "X-Orquestra-Gateway-Secret": config.gatewaySecret },
    body: JSON.stringify({ gatewayId: config.gatewayId }),
  }).then(async (response) => {
    const body = await response.text();
    let parsed; try { parsed = JSON.parse(body); } catch { parsed = null; }
    if (!response.ok) throw new Error(parsed?.error || `comandos recusados (HTTP ${response.status})`);
    return parsed;
  });
  const session = await login(config);
  const commands = Array.isArray(pulled?.commands) ? pulled.commands : [];
  for (const command of commands) {
    try {
      const payload = command?.payload && typeof command.payload === "object" ? command.payload : {};
      if (command.type !== "upsert_user" || payload.operation !== "upsert_user") throw new Error("operação de sincronização não suportada");
      const result = await upsertDeviceUser(config, session, payload);
      await report(config, { commandId: String(command.id), success: true, result });
    } catch (error) {
      await report(config, { commandId: String(command.id), success: false, result: { error: error instanceof Error ? error.message : "falha desconhecida" } });
    }
  }
  const logs = await loadAccessLogs(config, session);
  if (logs.logs.length > 0) await report(config, { events: logs.logs });
  await saveLocalConfig({ accessLogCursor: logs.nextCursor });
  return { gatewayId: config.gatewayId, commands: commands.length, events: logs.logs.length, accessLogCursor: logs.nextCursor };
}

async function watch(config) {
  let stopping = false;
  const stop = () => { stopping = true; };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  console.log(`Control iD: sincronização contínua ativa a cada ${Math.round(config.syncIntervalMs / 1000)}s.`);
  while (!stopping) {
    try {
      console.log(JSON.stringify({ mode: "sync", ...(await sync(config)), accessCommandsEnabled: false }));
    } catch (error) {
      console.error(`Control iD: ${error instanceof Error ? error.message : "falha na sincronização"}`);
    }
    if (!stopping) await new Promise((resolve) => setTimeout(resolve, config.syncIntervalMs));
  }
  process.removeListener("SIGINT", stop);
  process.removeListener("SIGTERM", stop);
}

function safeSystemInfo(value) {
  const network = value?.network && typeof value.network === "object" ? value.network : {};
  return {
    serial: typeof value?.serial === "string" ? value.serial : null,
    firmware: typeof value?.version === "string" ? value.version : null,
    deviceId: typeof value?.device_id === "string" ? value.device_id : null,
    online: Boolean(value?.online),
    onlineAvailable: Boolean(value?.online_available),
    network: {
      ip: typeof network.ip === "string" ? network.ip : null,
      port: Number.isInteger(network.web_server_port) ? network.web_server_port : null,
      sslEnabled: Boolean(network.ssl_enabled),
      dhcpEnabled: Boolean(network.dhcp_enabled),
    },
  };
}

async function main() {
  if (args.has("--help") || args.has("-h")) return printHelp();
  const mode = args.has("--info") ? "info" : args.has("--pair") ? "pair" : args.has("--online-config") ? "online-config" : args.has("--turnstile-config") ? "turnstile-config" : args.has("--watch") ? "watch" : args.has("--sync") ? "sync" : "check";
  const config = await loadConfig();
  const result = { mode, deviceUrl: config.baseUrl, model: config.model, accessCommandsEnabled: false };
  if (mode === "pair") {
    const paired = await pair(config);
    console.log(JSON.stringify({ mode, gatewayId: config.gatewayId, ...paired, accessCommandsEnabled: false }, null, 2));
    return;
  }
  if (mode === "online-config") {
    console.log(JSON.stringify({ mode, ...(await configureOnline(config)), accessCommandsEnabled: false }, null, 2));
    return;
  }
  if (mode === "turnstile-config") {
    console.log(JSON.stringify({ mode, turnstile: await configureTurnstile(config), accessCommandsEnabled: false }, null, 2));
    return;
  }
  if (mode === "sync") {
    console.log(JSON.stringify({ mode, ...(await sync(config)), accessCommandsEnabled: false }, null, 2));
    return;
  }
  if (mode === "watch") {
    await watch(config);
    return;
  }
  result.probe = await probe(config);
  if (mode === "info") {
    const session = await login(config);
    const { body } = await request(config, "/system_information.fcgi", { method: "POST", body: "{}" }, session);
    let info;
    try {
      info = JSON.parse(body);
    } catch {
      throw new Error("resposta de informações do sistema inválida");
    }
    result.system = safeSystemInfo(info);
  }
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => fail(error instanceof Error ? error.message : "falha desconhecida"));
