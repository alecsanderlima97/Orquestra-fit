"use client";

import { ChangeEvent, useRef, useState } from "react";
import { Download, FileJson, ShieldCheck, Upload } from "lucide-react";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase/client";
import { useAccess } from "@/components/auth/access-context";
import { withErrorReference } from "@/lib/errors/presentation";

type BackupRecord = { path: string; data: Record<string, unknown>; subcollections?: BackupRecord[] };
type AcademyBackup = {
  format: "orquestra-fit-academy-backup";
  version: 1;
  project?: string;
  academyId: string;
  academyName?: string;
  exportedAt: string;
  passwordsExcluded?: boolean;
  records: BackupRecord[];
};

type BackupResponse = { ok: boolean; backup?: AcademyBackup; recordCount?: number; dryRun?: boolean; written?: number; exportedAt?: string | null };

function isBackup(value: unknown): value is AcademyBackup {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<AcademyBackup>;
  return candidate.format === "orquestra-fit-academy-backup" && candidate.version === 1 &&
    typeof candidate.academyId === "string" && typeof candidate.exportedAt === "string" && Array.isArray(candidate.records);
}

function filename(academyName: string | undefined) {
  const safeName = (academyName || "academia").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLocaleLowerCase("pt-BR") || "academia";
  return `orquestra-fit-backup-${safeName}-${new Date().toISOString().slice(0, 10)}.orquestra-backup.json`;
}

function downloadBackup(backup: AcademyBackup) {
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename(backup.academyName);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadAcademyBackup(academyId: string) {
  if (!functions) throw new Error("functions/unavailable");
  const callable = httpsCallable<{ academyId: string }, BackupResponse>(functions, "exportAcademyBackup");
  const result = await callable({ academyId });
  if (!result.data.backup || !isBackup(result.data.backup)) throw new Error("functions/invalid-backup");
  downloadBackup(result.data.backup);
  return result.data.backup.records.length;
}

export function BackupRestoreSettings({ onFeedback }: { onFeedback: (message: string) => void }) {
  const access = useAccess();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"export" | "validate" | "import" | null>(null);
  const [selected, setSelected] = useState<AcademyBackup | null>(null);
  const [validated, setValidated] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  async function exportBackup() {
    if (!functions) {
      onFeedback("O backup de demonstração precisa do Firebase configurado.");
      return;
    }
    setBusy("export");
    setStatus(null);
    try {
      const count = await downloadAcademyBackup(access.academyId);
      onFeedback(`Backup baixado com ${count} registro(s).`);
    } catch (error) {
      const message = withErrorReference("Não foi possível gerar o backup agora.", error);
      setStatus(message);
      onFeedback(message);
    } finally {
      setBusy(null);
    }
  }

  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    setSelected(null);
    setValidated(false);
    setStatus(null);
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      if (!isBackup(parsed)) throw new Error("invalid-format");
      if (parsed.academyId !== access.academyId) throw new Error("wrong-academy");
      setSelected(parsed);
      onFeedback("Arquivo carregado. Valide antes de importar.");
    } catch (error) {
      const code = error instanceof Error && error.message === "wrong-academy" ? "Este backup pertence a outra academia." : "Selecione um arquivo .orquestra-backup.json válido.";
      setStatus(code);
      onFeedback(code);
    }
  }

  async function validateImport() {
    if (!selected || !functions) return;
    setBusy("validate");
    setStatus(null);
    try {
      const callable = httpsCallable<{ academyId: string; backup: AcademyBackup; dryRun: true }, BackupResponse>(functions, "importAcademyBackup");
      const result = await callable({ academyId: access.academyId, backup: selected, dryRun: true });
      setValidated(result.data.ok === true);
      onFeedback(`Backup validado: ${result.data.recordCount ?? selected.records.length} registro(s), sem alterar dados.`);
    } catch (error) {
      const message = withErrorReference("O backup não passou na validação e não foi importado.", error);
      setStatus(message);
      onFeedback(message);
    } finally {
      setBusy(null);
    }
  }

  async function importBackup() {
    if (!selected || !validated || !functions) return;
    if (!window.confirm("Importar este backup vai mesclar registros existentes e não apagará dados atuais. Continuar?")) return;
    setBusy("import");
    setStatus(null);
    try {
      const callable = httpsCallable<{ academyId: string; backup: AcademyBackup; dryRun: false }, BackupResponse>(functions, "importAcademyBackup");
      const result = await callable({ academyId: access.academyId, backup: selected, dryRun: false });
      onFeedback(`Backup importado: ${result.data.written ?? selected.records.length} registro(s) mesclado(s).`);
      setSelected(null);
      setValidated(false);
    } catch (error) {
      const message = withErrorReference("Não foi possível importar o backup. Nenhum apagamento foi realizado.", error);
      setStatus(message);
      onFeedback(message);
    } finally {
      setBusy(null);
    }
  }

  return <section className="settings-section settings-card backup-settings-section">
    <div className="settings-section-heading"><div><span>PROTEÇÃO DE DADOS</span><h3>Backup e restauração</h3></div><small>Mesclar sem apagar</small></div>
    <p className="backup-settings-description">Baixe uma cópia portátil dos cadastros, treinos, financeiro, estoque, aulas e configurações da academia. O arquivo não é Excel e pode ser validado antes da restauração.</p>
    <div className="backup-settings-actions">
      <button className="detail-save" type="button" onClick={() => void exportBackup()} disabled={busy !== null}><Download size={17} />{busy === "export" ? "Gerando backup..." : "Baixar backup"}</button>
      <button className="secondary-action" type="button" onClick={() => inputRef.current?.click()} disabled={busy !== null}><Upload size={17} /> Selecionar backup</button>
      <input ref={inputRef} className="sr-only" type="file" accept=".json,.orquestra-backup.json,application/json" onChange={(event) => void selectFile(event)} />
    </div>
    {selected && <div className="backup-selected-file"><FileJson size={18} /><div><strong>{selected.academyName || "Backup da academia"}</strong><span>{selected.records.length} registro(s) · exportado em {new Date(selected.exportedAt).toLocaleString("pt-BR")}</span><small><ShieldCheck size={13} /> A importação é uma mesclagem; dados atuais não serão apagados.</small></div><div className="backup-selected-actions">{!validated && <button type="button" className="secondary-action" onClick={() => void validateImport()} disabled={busy !== null}>{busy === "validate" ? "Validando..." : "Validar arquivo"}</button>}{validated && <button type="button" className="detail-save" onClick={() => void importBackup()} disabled={busy !== null}>{busy === "import" ? "Importando..." : "Importar e mesclar"}</button>}<button type="button" className="text-button" onClick={() => { setSelected(null); setValidated(false); setStatus(null); }}>Cancelar</button></div></div>}
    {status && <p className="backup-settings-status" role="status">{status}</p>}
    <small className="backup-settings-note">Senhas, tokens e credenciais não entram no arquivo. O acesso continua protegido pelo Firebase Authentication.</small>
  </section>;
}
