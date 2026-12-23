"use client";

import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import { comboAt, trainingMethod } from "@/lib/workouts/methods";
import type { SessionClock } from "@/lib/workouts/session-clock";
import { ArrowLeft, Check, ChevronDown, ChevronRight, Clock3, Dumbbell, Maximize2, Minus, PersonStanding, Play, Plus, QrCode, Trophy, X } from "lucide-react";

export type WorkoutSessionExercise = {
  name: string;
  group: string;
  sets: number;
  reps: string;
  load: string;
  rest: string;
  gifUrl?: string;
  gifLoading?: boolean;
  videoUrl?: string;
  equipmentName?: string;
  instructions?: string;
  metricMode?: "strength" | "cardio" | "timed";
  comboId?: string;
  method?: string;
};

type Props = {
  name: string;
  clock: SessionClock;
  exercises: WorkoutSessionExercise[];
  completedSets: string[];
  openIndex: number | null;
  setValues: Record<string, { load: string; reps: string }>;
  restTimer: { exerciseIndex: number; total: number; endsAt: number } | null;
  saving: boolean;
  previousSets?: Record<string, { load: string; reps: string }>;
  onBack: () => void;
  onOpen: (index: number | null) => void;
  onToggleSet: (exerciseIndex: number, setIndex: number) => void;
  onValueChange: (id: string, field: "load" | "reps", value: string, exercise: WorkoutSessionExercise) => void;
  onRest: (index: number) => void;
  onStopRest: () => void;
  onAnatomy: (index: number) => void;
  onScan: () => void;
  onFinish: () => void;
};

const MovementDemo = memo(function MovementDemo({ src, name }: { src: string; name: string }) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const [loadedSource, setLoadedSource] = useState<string | null>(null);
  const [visible, setVisible] = useState(true);
  const [pageVisible, setPageVisible] = useState(true);
  const figure = useRef<HTMLElement>(null);
  useEffect(() => {
    const updateVisibility = () => setPageVisible(!document.hidden);
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "220px" });
    if (figure.current) observer?.observe(figure.current);
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", updateVisibility);
    };
  }, []);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setExpanded(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [expanded]);
  const playing = visible && pageVisible;
  if (failedSource === src) return <figure className="workout-demo is-failed" ref={figure}>
    <p>Não foi possível carregar a demonstração.<button type="button" onClick={() => setFailedSource(null)}>Tentar novamente</button></p>
  </figure>;
  return <>
    <figure className="workout-demo" ref={figure}>
      <button type="button" className="workout-demo-thumb" aria-label={`Ver a demonstração de ${name} em tela cheia`} onClick={() => setExpanded(true)}>
        <span className="workout-demo-stage">
          {playing && <img src={src} loading="eager" fetchPriority="high" decoding="async" alt="" onLoad={() => setLoadedSource(src)} onError={() => setFailedSource(src)} />}
          {(!playing || loadedSource !== src) && <span className="workout-demo-status" role="status">{!visible || !pageVisible ? "Pausada" : "Carregando…"}</span>}
          <Maximize2 className="workout-demo-expand" size={13} aria-hidden="true" />
        </span>
        <span className="workout-demo-copy"><strong><Play size={12} aria-hidden="true" /> Demonstração</strong><small>Toque para ver em tela cheia</small></span>
      </button>
    </figure>
    {expanded && <div className="workout-demo-full" data-own-escape role="dialog" aria-modal="true" aria-label={`Demonstração de ${name}`} onClick={() => setExpanded(false)}>
      <img src={src} alt={`Como executar ${name}`} />
      <button type="button" aria-label="Fechar demonstração" autoFocus onClick={() => setExpanded(false)}><X size={20} /></button>
    </div>}
  </>;
});

function MovementDemoPlaceholder() {
  return <figure className="workout-demo workout-demo-pending">
    <div className="workout-demo-thumb" role="status">
      <span className="workout-demo-stage"><span className="workout-demo-status">…</span></span>
      <span className="workout-demo-copy"><strong><Play size={12} aria-hidden="true" /> Demonstração</strong><small>Carregando o GIF. Depende da internet do seu celular.</small></span>
    </div>
  </figure>;
}

function WorkoutTime({ clock }: { clock: SessionClock }) {
  const [seconds, setSeconds] = useState(() => clock.getSeconds());
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds(clock.getSeconds()), 1000);
    return () => window.clearInterval(timer);
  }, [clock]);
  const elapsed = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  return <span className="workout-time" aria-label={`Tempo de treino: ${elapsed}`}><Clock3 size={15} />{elapsed}</span>;
}

function RestCountdown({ endsAt }: { endsAt: number }) {
  const [remaining, setRemaining] = useState(() => Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)));
  useEffect(() => {
    const update = () => setRemaining(Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [endsAt]);
  const label = `${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(remaining % 60).padStart(2, "0")}`;
  return <>{label}</>;
}

function RestRing({ endsAt, total }: { endsAt: number; total: number }) {
  const [remaining, setRemaining] = useState(() => Math.max(0, (endsAt - Date.now()) / 1000));
  useEffect(() => {
    const update = () => setRemaining(Math.max(0, (endsAt - Date.now()) / 1000));
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [endsAt]);
  const seconds = Math.ceil(remaining);
  const fraction = total > 0 ? Math.min(1, remaining / total) : 0;
  return <span className="workout-rest-ring" style={{ "--rest-fraction": fraction } as CSSProperties} aria-hidden="true">
    <span>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>
  </span>;
}

function parseMetricValue(value: string) {
  const parsed = Number.parseFloat(String(value).replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

function metricStep(exercise: WorkoutSessionExercise, field: "load" | "reps") {
  if (field === "load") return exercise.metricMode === "cardio" ? 0.1 : exercise.metricMode === "timed" ? 1 : 2.5;
  return exercise.metricMode === "timed" ? 5 : 1;
}

function formatMetricValue(value: number, step: number) {
  const safeValue = Math.max(0, Math.round(value * 10) / 10);
  if (step < 1 || !Number.isInteger(safeValue)) return safeValue.toFixed(1).replace(".", ",");
  return String(safeValue);
}

function MetricStepper({
  id,
  field,
  label,
  value,
  exercise,
  onValueChange,
}: {
  id: string;
  field: "load" | "reps";
  label: string;
  value: string;
  exercise: WorkoutSessionExercise;
  onValueChange: Props["onValueChange"];
}) {
  const step = metricStep(exercise, field);
  const update = (direction: 1 | -1) => {
    const nextValue = parseMetricValue(value) + direction * step;
    onValueChange(id, field, formatMetricValue(nextValue, step), exercise);
  };

  return <div className="workout-stepper">
    <button type="button" aria-label={`Diminuir ${label}`} onClick={() => update(-1)}><Minus size={18} /></button>
    <input
      aria-label={label}
      inputMode={field === "load" || exercise.metricMode === "cardio" ? "decimal" : "numeric"}
      value={value}
      onChange={(event) => onValueChange(id, field, event.target.value, exercise)}
    />
    <button type="button" aria-label={`Aumentar ${label}`} onClick={() => update(1)}><Plus size={18} /></button>
  </div>;
}

/** Combinado: cartões lado a lado. Desliza com o dedo, pelas letras ou sozinho ao concluir a série. */
function ComboCarousel({ name, start, labels, done, openIndex, onOpen, children }: { name: string; start: number; labels: string[]; done: boolean[]; openIndex: number | null; onOpen: Props["onOpen"]; children: ReactElement[] }) {
  const track = useRef<HTMLDivElement>(null);
  const settle = useRef<number | undefined>(undefined);
  const [visible, setVisible] = useState(0);
  const active = openIndex !== null && openIndex >= start && openIndex < start + labels.length ? openIndex - start : null;
  const slideTo = (position: number) => {
    const card = track.current?.children[position] as HTMLElement | undefined;
    if (!track.current || !card) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    track.current.scrollTo({ left: card.offsetLeft - track.current.offsetLeft, behavior: reduced ? "auto" : "smooth" });
  };
  useEffect(() => { if (active !== null) slideTo(active); }, [active]);
  useEffect(() => () => window.clearTimeout(settle.current), []);
  function handleScroll() {
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      const element = track.current;
      if (!element) return;
      const distances = Array.from(element.children, (card) => Math.abs((card as HTMLElement).offsetLeft - element.offsetLeft - element.scrollLeft));
      // O último cartão pode não encostar na borda esquerda: no fim da trilha, ele é o visível.
      const atEnd = element.scrollLeft > 0 && element.scrollLeft + element.clientWidth >= element.scrollWidth - 2;
      const position = atEnd ? distances.length - 1 : distances.indexOf(Math.min(...distances));
      setVisible(position);
      if (active !== null && position !== active) onOpen(start + position);
    }, 140);
  }
  return <div className="workout-combo-group" role="group" aria-label={`${name}: ${labels.join(" e ")}`}>
    <header><p><strong>{name}</strong> Faça os {labels.length} seguidos e descanse no fim.</p>
      <div className="workout-combo-letters">{labels.map((label, position) => <button key={`${position}-${label}`} type="button" className={done[position] ? "is-done" : undefined} aria-current={position === visible} aria-label={`Ir para ${label}${done[position] ? ", concluído" : ""}`} onClick={() => { slideTo(position); if (active !== null) onOpen(start + position); }}>{done[position] ? <Check size={15} aria-hidden="true" /> : String.fromCharCode(65 + position)}</button>)}</div>
    </header>
    <div className="workout-combo-track" ref={track} onScroll={handleScroll}>{children}</div>
  </div>;
}

function groupCombos(exercises: WorkoutSessionExercise[], cards: ReactElement[], completed: Set<string>, openIndex: number | null, onOpen: Props["onOpen"]) {
  return cards.flatMap((card, index) => {
    const combo = comboAt(exercises, index);
    if (!combo) return [card];
    if (index !== combo.start) return [];
    const members = exercises.slice(combo.start, combo.end + 1);
    return [<ComboCarousel key={`combo-${index}`} name={combo.name} start={combo.start} labels={members.map((item) => item.name)} openIndex={openIndex} onOpen={onOpen}
      done={members.map((item, position) => Array.from({ length: item.sets }).every((_, set) => completed.has(`${combo.start + position}-${set}`)))}>
      {cards.slice(combo.start, combo.end + 1)}
    </ComboCarousel>];
  });
}

export function WorkoutSessionView(props: Props) {
  const { exercises, completedSets, openIndex, restTimer } = props;
  const completedSetLookup = useMemo(() => new Set(completedSets), [completedSets]);
  const totalSets = exercises.reduce((sum, exercise) => sum + exercise.sets, 0);
  const doneSets = exercises.reduce((sum, exercise, index) => {
    for (let set = 0; set < exercise.sets; set += 1) {
      if (completedSetLookup.has(`${index}-${set}`)) sum += 1;
    }
    return sum;
  }, 0);
  const allDone = totalSets > 0 && doneSets >= totalSets;
  const progress = totalSets ? Math.round(doneSets / totalSets * 100) : 0;

  return <div className="workout-flow">
    <header className="workout-topbar">
      <button type="button" className="workout-back" aria-label="Voltar aos treinos" onClick={props.onBack}><ArrowLeft size={20} /></button>
      <span>Seu treino</span>
      <button type="button" className="workout-scan-icon" aria-label="Ler QR da máquina" title="Ler QR da máquina" onClick={props.onScan}><QrCode size={20} /></button>
      <WorkoutTime clock={props.clock} />
    </header>

    <section className="workout-overview" aria-labelledby="workout-heading">
      <span className="workout-eyebrow">TREINO EM ANDAMENTO</span>
      <h1 id="workout-heading">{props.name}</h1>
      <p>{exercises.length} exercícios <span aria-hidden="true">·</span> Um passo de cada vez.</p>
    </section>

    <section className="workout-exercise-list" aria-label="Exercícios do treino">
      <div className="workout-list-heading"><h2>Seus exercícios</h2><span>Toque para abrir</span></div>
      {groupCombos(exercises, exercises.map((exercise, index) => {
        const combo = comboAt(exercises, index);
        // No combinado os cartões abrem juntos: ao deslizar, o próximo já está pronto para marcar.
        const isOpen = combo ? openIndex !== null && openIndex >= combo.start && openIndex <= combo.end : openIndex === index;
        let completed = 0;
        for (let set = 0; set < exercise.sets; set += 1) {
          if (completedSetLookup.has(`${index}-${set}`)) completed += 1;
        }
        const isComplete = completed === exercise.sets;
        const activeRest = restTimer?.exerciseIndex === index ? restTimer : null;
        const isResting = Boolean(activeRest);
        const instructions = exercise.instructions?.trim();
        const hasInstructions = instructions && instructions !== "Orientação objetiva será adicionada pelo professor.";
        const metricLabels = exercise.metricMode === "cardio"
          ? { sets: "Blocos", reps: "Tempo", load: "Velocidade", repsUnit: "min", loadUnit: "km/h" }
          : exercise.metricMode === "timed"
            ? { sets: "Séries", reps: "Tempo", load: "Intensidade", repsUnit: "s", loadUnit: "" }
            : { sets: "Séries", reps: "Repetições", load: "Carga", repsUnit: "rep.", loadUnit: "kg" };
        const panelId = `workout-exercise-${index}`;
        const technique = trainingMethod(exercise.method);
        if (isComplete && !isOpen) return <article className="workout-exercise is-complete is-collapsed" data-workout-index={index} key={`${index}-${exercise.name}`}>
          <button className="workout-exercise-complete-summary" type="button" aria-expanded="false" aria-controls={panelId} onClick={() => props.onOpen(index)}>
            <span className="workout-complete-icon"><Check size={17} /></span>
            <span><small>EXERCÍCIO CONCLUÍDO</small><strong>{exercise.name}</strong></span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </article>;
        return <article className={`workout-exercise ${isOpen ? "is-open" : "is-closed"}${isComplete ? " is-complete" : ""}`} data-workout-index={index} key={`${index}-${exercise.name}`}>
          <button className="workout-exercise-toggle" type="button" aria-expanded={isOpen} aria-controls={panelId} onClick={() => props.onOpen(isOpen ? null : index)}>
            <span className="workout-exercise-meta"><span className="workout-exercise-number">{isComplete ? <Check size={15} /> : String(index + 1).padStart(2, "0")}</span><span>{exercise.group}</span><span className="workout-exercise-state">{isComplete ? "Concluído" : completed ? `${completed}/${exercise.sets} feitas` : isOpen ? "Em foco" : ""}</span></span>
            <span className="workout-exercise-name">{exercise.name}</span>
            {technique && <span className="method-badges"><b>{technique.label}</b></span>}
            <span className="workout-exercise-bottom"><span className="workout-exercise-prescription">{exercise.sets} {metricLabels.sets.toLocaleLowerCase("pt-BR")} <span aria-hidden="true">×</span> {exercise.reps} {metricLabels.repsUnit}</span><span className="workout-exercise-action">{isOpen ? "Recolher" : isComplete ? "Rever" : completed ? "Continuar" : "Iniciar"}{isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</span></span>
          </button>
          {isOpen && <div className="workout-exercise-content" id={panelId}>
            {technique && <p className="workout-method-hint"><strong>{technique.label}:</strong> {technique.hint}</p>}
            {exercise.gifLoading ? <MovementDemoPlaceholder /> : exercise.gifUrl && <MovementDemo src={exercise.gifUrl} name={exercise.name} />}
            <div className="workout-detail-actions">
              {exercise.equipmentName && <span className="workout-equipment"><Dumbbell size={15} aria-hidden="true" />{exercise.equipmentName}</span>}
              <button type="button" onClick={() => props.onAnatomy(index)}><PersonStanding size={16} />Ver músculos</button>
              {exercise.videoUrl && <a href={exercise.videoUrl} target="_blank" rel="noreferrer"><Play size={15} />Ver vídeo</a>}
            </div>
            {hasInstructions && <details className="workout-instructions"><summary>Orientação do professor<ChevronDown size={16} /></summary><p>{instructions}</p></details>}
            <div className="workout-set-heading"><h3>Suas séries</h3><span>{completed}/{exercise.sets} feitas</span></div>
            {props.previousSets?.[exercise.name] && <p className="workout-previous-performance">Último treino: <strong>{props.previousSets[exercise.name].load || "—"}{exercise.metricMode === "strength" ? " kg" : ""} · {props.previousSets[exercise.name].reps || "—"} {metricLabels.repsUnit}</strong></p>}
            <div className="workout-set-labels" aria-hidden="true"><span>Série</span><span>{metricLabels.load}{metricLabels.loadUnit ? ` (${metricLabels.loadUnit})` : ""}</span><span>{metricLabels.reps}{metricLabels.repsUnit ? ` (${metricLabels.repsUnit})` : ""}</span><span>Feito</span></div>
            {Array.from({ length: exercise.sets }).map((_, set) => {
              const id = `${index}-${set}`;
              const done = completedSetLookup.has(id);
              return <div className={`workout-set${done ? " is-done" : ""}`} key={id}>
                <span>{String(set + 1).padStart(2, "0")}</span>
                <MetricStepper id={id} field="load" label={`${metricLabels.load} da série ${set + 1} de ${exercise.name}`} value={props.setValues[id]?.load ?? exercise.load} exercise={exercise} onValueChange={props.onValueChange} />
                <MetricStepper id={id} field="reps" label={`${metricLabels.reps} da série ${set + 1} de ${exercise.name}`} value={props.setValues[id]?.reps ?? exercise.reps} exercise={exercise} onValueChange={props.onValueChange} />
                <button className="workout-set-toggle" type="button" aria-pressed={done} aria-label={`${done ? "Desmarcar" : "Concluir"} série ${set + 1} de ${exercise.name}`} onClick={() => props.onToggleSet(index, set)}>
                  <Check size={22} strokeWidth={3} aria-hidden="true" />
                </button>
              </div>;
            })}
            {combo && !combo.isLast ? <p className="workout-combo-next">Sem descanso: siga direto para <strong>{exercises[index + 1].name}</strong>.</p> : <button type="button" className={`workout-rest${isResting ? " is-running" : ""}`} onClick={() => isResting ? props.onStopRest() : props.onRest(index)}><Clock3 size={18} /><span>{activeRest ? <>Descanso · <RestCountdown endsAt={activeRest.endsAt} /></> : `Descanso de ${exercise.rest}`}</span><strong>{isResting ? "Encerrar" : "Iniciar"}</strong></button>}
          </div>}
        </article>;
      }), completedSetLookup, openIndex, props.onOpen)}
    </section>
    <footer className={`workout-dock${allDone ? " is-ready" : ""}`}>
      {restTimer && !allDone && <div className="workout-dock-rest" aria-label="Descanso em andamento">
        <RestRing endsAt={restTimer.endsAt} total={restTimer.total} />
        <div><strong>Descanso</strong><small role="timer" aria-live="off">Restam <RestCountdown endsAt={restTimer.endsAt} /> · vibra no fim</small></div>
        <button type="button" onClick={props.onStopRest}>Pular</button>
      </div>}
      <div className="workout-dock-progress">
        <div className="workout-progress" role="progressbar" aria-label="Progresso do treino" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>
        <small role="status">{allDone ? "Tudo feito! Falta só concluir." : `${doneSets} de ${totalSets} séries`}</small>
        <button type="button" disabled={!allDone || props.saving} title={!allDone ? "Marque as séries realizadas para concluir." : undefined} onClick={props.onFinish}><Trophy size={allDone ? 24 : 17} />{props.saving ? "Salvando…" : allDone ? "Concluir treino" : "Concluir"}</button>
      </div>
    </footer>
  </div>;
}
