"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { db } from "@/lib/firebase/client";

type ErrorRow = {
  id: string;
  source: "inesperado" | "tela" | "sistema";
  code: string;
  academyId: string | null;
  userId: string | null;
  role: string;
  screen: string;
  device: string | null;
  appVersion: string | null;
  summary: string | null;
  at: Date | null;
};

type LoginDay = { dateKey: string; total: number; counts: Record<string, number> };

type MemberLookup = Record<string, Record<string, { name: string; role?: string | null }>>;

function toDate(value: unknown) {
  if (value && typeof value === "object" && "toDate" in value && typeof (value as { toDate?: unknown }).toDate === "function") return (value as { toDate: () => Date }).toDate();
  return null;
}

const loginLabels: Record<string, string> = {
  "auth_invalid-credential": "Login ou senha incorretos",
  "auth_wrong-password": "Senha incorreta",
  "auth_user-not-found": "Usuário não existe",
  "auth_too-many-requests": "Muitas tentativas",
  "auth_network-request-failed": "Sem internet",
  "auth_user-disabled": "Acesso bloqueado",
};

/** Erros do app para a Central do desenvolvedor. Só leitura. */
export function DeveloperErrors({ academies, members }: { academies: Array<{ id: string; name: string }>; members: MemberLookup }) {
  const [platformRows, setPlatformRows] = useState<ErrorRow[]>([]);
  const [vaultRows, setVaultRows] = useState<Record<string, ErrorRow[]>>({});
  const [loginDays, setLoginDays] = useState<LoginDay[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(() => (db ? "loading" : "ready"));
  const [search, setSearch] = useState("");
  const [academyFilter, setAcademyFilter] = useState("");

  useEffect(() => {
    if (!db) return;
    const firestore = db;
    const unsubscribers = [
      onSnapshot(query(collection(firestore, "platformErrors"), orderBy("createdAt", "desc"), limit(150)), (snapshot) => {
        setPlatformRows(snapshot.docs.map((item) => {
          const data = item.data();
          return {
            id: item.id, source: data.kind === "unhandled" ? "inesperado" : "tela", code: String(data.code ?? ""), academyId: data.academyId ?? null,
            userId: data.userId ?? null, role: String(data.role ?? ""), screen: String(data.screen ?? "/"), device: data.device ?? null,
            appVersion: data.appVersion ?? null, summary: null, at: toDate(data.createdAt),
          } satisfies ErrorRow;
        }));
        setStatus("ready");
      }, () => setStatus("error")),
      onSnapshot(query(collection(firestore, "platformLoginErrors"), orderBy("dateKey", "desc"), limit(7)), (snapshot) => {
        setLoginDays(snapshot.docs.map((item) => {
          const data = item.data();
          return { dateKey: String(data.dateKey ?? item.id), total: Number(data.total ?? 0), counts: (data.counts ?? {}) as Record<string, number> };
        }));
      }, () => undefined),
      ...academies.map((academy) => onSnapshot(query(collection(firestore, "academies", academy.id, "errorVault"), orderBy("createdAt", "desc"), limit(50)), (snapshot) => {
        setVaultRows((current) => ({
          ...current,
          [academy.id]: snapshot.docs.map((item) => {
            const data = item.data();
            return {
              id: `${academy.id}-${item.id}`, source: "sistema", code: String(data.code ?? ""), academyId: academy.id, userId: data.userId ?? null,
              role: String(data.role ?? ""), screen: String(data.screen ?? ""), device: null, appVersion: null,
              summary: typeof data.summary === "string" ? data.summary : null, at: toDate(data.createdAt),
            } satisfies ErrorRow;
          }),
        }));
      }, () => undefined)),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [academies]);

  const academyName = useMemo(() => Object.fromEntries(academies.map((academy) => [academy.id, academy.name])), [academies]);

  const rows = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pt-BR");
    return [...platformRows, ...Object.values(vaultRows).flat()]
      .filter((row) => !academyFilter || row.academyId === academyFilter)
      .filter((row) => {
        if (!term) return true;
        const person = row.academyId && row.userId ? members[row.academyId]?.[row.userId]?.name ?? "" : "";
        return `${row.code} ${row.screen} ${row.summary ?? ""} ${person}`.toLocaleLowerCase("pt-BR").includes(term);
      })
      .sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0))
      .slice(0, 200);
  }, [platformRows, vaultRows, academyFilter, search, members]);

  const topCodes = useMemo(() => {
    const counter = new Map<string, number>();
    rows.forEach((row) => counter.set(row.code, (counter.get(row.code) ?? 0) + 1));
    return [...counter.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [rows]);

  const loginTotals = useMemo(() => {
    const totals = new Map<string, number>();
    loginDays.forEach((day) => Object.entries(day.counts).forEach(([code, count]) => totals.set(code, (totals.get(code) ?? 0) + Number(count || 0))));
    return [...totals.entries()].sort((a, b) => b[1] - a[1]);
  }, [loginDays]);

  return <section className="dev-errors" aria-labelledby="dev-errors-title">
    <header className="dev-errors-head">
      <div><span>Desenvolvedor</span><h3 id="dev-errors-title">Erros do sistema</h3></div>
      <div className="dev-errors-filters">
        <label><span className="sr-only">Buscar erro</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Código, tela ou usuário" /></label>
        <label><span className="sr-only">Academia</span><select value={academyFilter} onChange={(event) => setAcademyFilter(event.target.value)}><option value="">Todas as academias</option>{academies.map((academy) => <option key={academy.id} value={academy.id}>{academy.name}</option>)}</select></label>
      </div>
    </header>
    <div className="dev-errors-stats">
      <div><small>Mais frequentes</small>{topCodes.length ? <ul>{topCodes.map(([code, count]) => <li key={code}><code>{code}</code><b>{count}</b></li>)}</ul> : <p>Nenhum erro registrado.</p>}</div>
      <div><small>Falhas de login · 7 dias</small>{loginTotals.length ? <ul>{loginTotals.map(([code, count]) => <li key={code}><span>{loginLabels[code] ?? code.replace("_", "/")}</span><b>{count}</b></li>)}</ul> : <p>Nenhuma falha de login registrada.</p>}<em>Sem e-mail: só o tipo e a quantidade.</em></div>
    </div>
    {status === "loading" && <p className="dev-errors-empty">Carregando erros…</p>}
    {status === "error" && <p className="dev-errors-empty" role="alert">Não foi possível carregar os erros. Confira se as regras do Firebase foram publicadas.</p>}
    {status === "ready" && rows.length === 0 && <p className="dev-errors-empty">Nenhum erro encontrado com esses filtros.</p>}
    {status === "ready" && rows.length > 0 && <div className="dev-errors-list" role="list">
      {rows.map((row) => {
        const person = row.academyId && row.userId ? members[row.academyId]?.[row.userId] : undefined;
        return <article key={row.id} role="listitem">
          <em className={`dev-errors-tag ${row.source}`}>{row.source}</em>
          <div><strong><code>{row.code}</code></strong><small>{row.summary || `Tela ${row.screen}`}</small></div>
          <div><strong>{person?.name ?? (row.role === "developer" ? "Desenvolvedor" : "Usuário não identificado")}</strong><small>{row.academyId ? academyName[row.academyId] ?? "Academia" : "Sem academia"} · {row.role || "—"}</small></div>
          <small>{[row.device, row.appVersion].filter(Boolean).join(" · ") || "—"}</small>
          <time>{row.at ? row.at.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "agora"}</time>
        </article>;
      })}
    </div>}
  </section>;
}
