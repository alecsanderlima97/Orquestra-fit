// Assistente de montagem por regras (sem IA paga). Duas funções:
// 1) describeCatalogGif: a partir do GIF do catálogo, sugere nome em português,
//    músculos e região. É sugestão: o professor confere antes de salvar.
// 2) buildWorkoutPlan / pickAlternative: monta uma ficha a partir da biblioteca
//    da academia, na ordem preparação → multiarticular → isolado → cardio → finalização.

export type AssistantPhase = "Preparação" | "Treino principal" | "Cardio" | "Finalização";
export type AssistantBodyRegion = "Membros superiores" | "Tronco anterior" | "Tronco posterior" | "Região central" | "Membros inferiores";
export type AssistantExerciseType = "Força" | "Peso corporal" | "Alongamento" | "Cardio";

export type CatalogGifSource = { name: string; equipment: string; muscle: string };
export type GifSuggestion = {
  name: string;
  muscleGroup: string;
  secondaryMuscles: string;
  anatomyRegion: string;
  bodyRegion: AssistantBodyRegion;
  phase: AssistantPhase;
  exerciseType: AssistantExerciseType;
};

function normalize(value: string) {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function gifTokens(name: string) {
  const [movement, part = ""] = name.split("_");
  const text = ` ${movement.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, " ")} `
    .replace(/ (male|female|fix\d*|converted|version|v\d+|\d+) /g, " ")
    .replace(/\s+/g, " ");
  return { text, part: part.toLowerCase() };
}

const has = (text: string, phrase: string) => text.includes(` ${phrase} `);

// Ordem importa: frases mais específicas primeiro.
const movementNames: Array<[string[], string]> = [
  [["close grip bench press"], "Supino fechado"],
  [["incline bench press", "incline press"], "Supino inclinado"],
  [["decline bench press", "decline press"], "Supino declinado"],
  [["bench press", "chest press"], "Supino"],
  [["leg press"], "Leg press"],
  [["leg extension"], "Cadeira extensora"],
  [["lying leg curl"], "Mesa flexora"],
  [["seated leg curl"], "Cadeira flexora"],
  [["leg curl", "hamstring curl"], "Flexora"],
  [["straight arm pulldown"], "Pulldown com braços estendidos"],
  [["lat pulldown", "pulldown", "pull down"], "Puxada"],
  [["pushdown", "pressdown", "push down"], "Tríceps na polia"],
  [["pec deck", "fly", "flye", "flyes"], "Crucifixo"],
  [["crossover", "cross over"], "Crossover"],
  [["lateral raise", "side raise"], "Elevação lateral"],
  [["front raise"], "Elevação frontal"],
  [["rear delt", "reverse fly", "deltoid rear", "reverse raise", "skier"], "Crucifixo inverso"],
  [["y raise"], "Elevação em Y"],
  [["t raise"], "Elevação em T"],
  [["scapula raise", "scapular"], "Elevação escapular"],
  [["arnold press"], "Desenvolvimento Arnold"],
  [["shoulder press", "overhead press", "military press"], "Desenvolvimento"],
  [["upright row"], "Remada alta"],
  [["bent over row"], "Remada curvada"],
  [["seated row"], "Remada sentada"],
  [["face pull"], "Face pull"],
  [["row"], "Remada"],
  [["hammer curl"], "Rosca martelo"],
  [["preacher curl"], "Rosca Scott"],
  [["concentration curl"], "Rosca concentrada"],
  [["wrist curl"], "Rosca de punho"],
  [["reverse curl"], "Rosca inversa"],
  [["lying extension"], "Tríceps testa"],
  [["skull crusher", "skullcrusher", "lying triceps extension"], "Tríceps testa"],
  [["triceps extension", "tricep extension", "overhead extension"], "Tríceps francês"],
  [["dip", "dips"], "Mergulho"],
  [["front squat"], "Agachamento frontal"],
  [["goblet squat"], "Agachamento goblet"],
  [["sumo squat"], "Agachamento sumô"],
  [["hack squat"], "Agachamento hack"],
  [["bulgarian", "split squat"], "Agachamento búlgaro"],
  [["squat"], "Agachamento"],
  [["lunge", "lunges"], "Afundo"],
  [["step up"], "Step-up"],
  [["romanian deadlift", "stiff leg deadlift", "stiff"], "Stiff"],
  [["sumo deadlift"], "Levantamento terra sumô"],
  [["deadlift"], "Levantamento terra"],
  [["hip thrust"], "Elevação pélvica"],
  [["glute bridge", "bridge"], "Ponte de glúteo"],
  [["calf raise", "calf"], "Panturrilha"],
  [["shrug"], "Encolhimento"],
  [["crunch"], "Abdominal"],
  [["sit up"], "Abdominal completo"],
  [["leg raise", "knee raise", "hip raise", "hanging leg"], "Elevação de pernas"],
  [["rollout"], "Rollout"],
  [["side bend", "side bent"], "Flexão lateral de tronco"],
  [["finger curl", "finger curls"], "Rosca de dedos"],
  [["squeeze", "gripper"], "Preensão manual"],
  [["rack pull"], "Levantamento terra parcial"],
  [["back extension", "reverse extensions", "reverse extension"], "Extensão lombar"],
  [["jerk"], "Arremesso"],
  [["cluster"], "Clean"],
  [["plank"], "Prancha"],
  [["pallof press"], "Pallof"],
  [["wood chop", "woodchop", "woodchopper", "chop"], "Lenhador"],
  [["twist"], "Rotação de tronco"],
  [["pullover"], "Pullover"],
  [["chin up"], "Barra fixa supinada"],
  [["pull up"], "Barra fixa"],
  [["push up"], "Flexão de braços"],
  [["hyperextension"], "Hiperextensão lombar"],
  [["good morning"], "Good morning"],
  [["swing", "swings"], "Swing"],
  [["snatch"], "Arranco"],
  [["clean"], "Clean"],
  [["thruster"], "Thruster"],
  [["farmers walk", "farmers carry", "carry"], "Caminhada do fazendeiro"],
  [["abduction"], "Abdução de quadril"],
  [["adduction"], "Adução de quadril"],
  [["external rotation"], "Rotação externa de ombro"],
  [["internal rotation"], "Rotação interna de ombro"],
  [["kickback"], "Coice"],
  [["stretch"], "Alongamento"],
  [["burpee"], "Burpee"],
  [["treadmill", "run"], "Esteira"],
  [["elliptical"], "Elíptico"],
  [["bike", "bicycle"], "Bicicleta"],
  [["rowing", "ergometer"], "Remo ergômetro"],
  [["battling ropes"], "Corda naval"],
  [["wall sit"], "Cadeirinha isométrica"],
  [["v up"], "Abdominal V"],
  [["slam"], "Arremesso de bola no chão"],
  [["pose"], "Postura de yoga"],
  [["step"], "Step"],
  [["cossack"], "Agachamento cossaco"],
  [["windmill"], "Moinho"],
  [["pull through"], "Pull through"],
  [["lateral walk"], "Caminhada lateral"],
  [["femoral"], "Flexora"],
  [["neck"], "Exercício de pescoço"],
  [["kickbacks"], "Coice"],
  [["extension", "extensions", "extensi", "extens"], "Extensão"],
  [["curl", "curls"], "Rosca"],
  [["rotation", "rotatio", "rotate"], "Rotação"],
  [["raise", "raises"], "Elevação"],
  [["press"], "Desenvolvimento"],
];

const bodyweightMoves = ["pull up", "chin up", "push up", "dip", "dips", "hanging", "burpee", "plank"];

function equipmentSuffix(text: string, folder: string, base: string) {
  if (normalize(base).includes("polia")) return "";
  if (has(text, "smith")) return "no Smith";
  if (has(text, "medicine ball")) return "com medicine ball";
  if (has(text, "ring") || has(text, "trx")) return "no TRX";
  if (has(text, "stability ball")) return "na bola";
  if (has(text, "ez") || has(text, "sz")) return "com barra W";
  if (has(text, "barbell")) return "com barra";
  if (has(text, "dumbbell") || has(text, "dumbbells")) return "com halteres";
  if (has(text, "cable")) return "na polia";
  if (has(text, "kettlebell")) return "com kettlebell";
  if (has(text, "band") || has(text, "banded")) return "com elástico";
  if (has(text, "lever") || has(text, "machine") || has(text, "sled")) return "na máquina";
  if (has(text, "bottle")) return "com garrafa";
  if (has(text, "plate") || has(text, "weighted")) return "com anilha";
  if (bodyweightMoves.some((move) => has(text, move))) return "";
  const f = normalize(folder);
  if (f.includes("barras")) return "com barra";
  if (f.includes("halteres")) return "com halteres";
  if (f.includes("cabo") || f.includes("polia")) return "na polia";
  if (f.includes("maquina")) return "na máquina";
  if (f.includes("kettlebell")) return "com kettlebell";
  if (f.includes("superband")) return "com elástico";
  return "";
}

function modifiers(text: string, base: string) {
  const list: string[] = [];
  const b = normalize(base);
  const first = b.split(" ")[0];
  const feminine = first.endsWith("a") || first.endsWith("ao") || first === "abducao" || first === "aducao";
  const g = (word: string) => feminine ? word.replace(/o$/, "a") : word;
  if (has(text, "incline") && !b.includes("inclinado")) list.push(g("inclinado"));
  if (has(text, "decline") && !b.includes("declinado")) list.push(g("declinado"));
  if (has(text, "seated") && !b.includes("sentad") && !b.includes("cadeira")) list.push(g("sentado"));
  if (has(text, "standing")) list.push("em pé");
  if (has(text, "lying") && !b.includes("mesa") && !b.includes("testa")) list.push(g("deitado"));
  if (has(text, "single") || has(text, "one") || has(text, "unilateral")) list.push("unilateral");
  else if (has(text, "alternate") || has(text, "alternating")) list.push(g("alternado"));
  return list;
}

type MuscleProfile = Omit<GifSuggestion, "name">;

function folderFromPart(folder: string, text: string, part: string) {
  const f = normalize(folder);
  if (part.startsWith("str") || f.includes("yoga") || f.includes("miofascial")) return "ALONGAMENTO";
  if (part.startsWith("cardio")) return "CARDIO";
  if (part.startsWith("sh")) return "OMBROS";
  if (part.startsWith("waist")) return "ABDOMINAIS";
  if (part.startsWith("forearm")) return "ANTEBRAÇO";
  if (part.startsWith("calv")) return "PANTURRILHAS";
  if (part.startsWith("chest")) return "PEITO";
  if (["funcional", "bola pilates", "medicine ball", "miniband", "parede", "peso", "step", "trx", "geral"].includes(f)) {
    if (part.startsWith("back")) return "COSTAS";
    if (part.startsWith("thig") || part.startsWith("hip")) return "PERNA";
  }
  if (part.startsWith("up")) {
    if (has(text, "curl") || has(text, "curls")) return "BICEPS";
    if (has(text, "raise")) return "OMBROS";
    if (["extension", "extensions", "pushdown", "pressdown", "kickback", "dip", "dips", "press", "crusher"].some((word) => has(text, word))) return "TRICEPS";
  }
  return folder;
}

function muscleProfile(rawFolder: string, text: string, part: string): MuscleProfile {
  const f = normalize(folderFromPart(rawFolder, text, part));
  const main = (muscleGroup: string, secondaryMuscles: string, anatomyRegion: string, bodyRegion: AssistantBodyRegion): MuscleProfile => ({ muscleGroup, secondaryMuscles, anatomyRegion, bodyRegion, phase: "Treino principal", exerciseType: "Força" });
  if (f.includes("mobilidade")) return { muscleGroup: "Mobilidade", secondaryMuscles: "", anatomyRegion: "Articulações", bodyRegion: f.includes("ombro") ? "Membros superiores" : "Membros inferiores", phase: "Preparação", exerciseType: "Alongamento" };
  if (f.includes("alongamento") || has(text, "stretch")) return { muscleGroup: "Mobilidade", secondaryMuscles: "", anatomyRegion: "Alongamento geral", bodyRegion: "Região central", phase: "Finalização", exerciseType: "Alongamento" };
  if (f.includes("cardio") || f.includes("corda naval") || f.includes("burpee")) return { muscleGroup: "Cardio", secondaryMuscles: "Pernas, core", anatomyRegion: "Condicionamento cardiovascular", bodyRegion: "Membros inferiores", phase: "Cardio", exerciseType: "Cardio" };
  if (f.includes("abdomina")) return main("Abdômen", "Oblíquos, core", "Região central", "Região central");
  if (f.includes("ndebraco") || f.includes("antebraco")) return main("Antebraço", "Bíceps", "Antebraço", "Membros superiores");
  if (f.includes("bicep")) return main("Bíceps", "Antebraço", "Parte anterior do braço", "Membros superiores");
  if (f.includes("tricep")) return main("Tríceps", "Ombros", "Parte posterior do braço", "Membros superiores");
  if (f.includes("trapezio")) return main("Trapézio", "Ombros", "Trapézio", "Tronco posterior");
  if (f.includes("ombro")) return main("Ombros", "Trapézio, tríceps", "Deltoides", "Membros superiores");
  if (f.includes("costas")) return has(text, "shrug") ? main("Trapézio", "Ombros", "Trapézio", "Tronco posterior") : has(text, "hyperextension") || has(text, "good morning") ? main("Lombar", "Glúteos, posteriores", "Lombar", "Tronco posterior") : main("Costas", "Bíceps, ombro posterior", "Dorsais", "Tronco posterior");
  if (f.includes("peito")) return main("Peito", "Tríceps, ombro anterior", "Peitoral", "Tronco anterior");
  if (f.includes("panturrilha") || has(text, "calf")) return main("Panturrilhas", "", "Panturrilha", "Membros inferiores");
  // Pernas: refina pelo movimento.
  const legs = main("Quadríceps", "Glúteos, posteriores", "Coxas e glúteos", "Membros inferiores");
  if (has(text, "adduction")) return { ...legs, muscleGroup: "Adutores", secondaryMuscles: "Glúteos", anatomyRegion: "Parte interna da coxa" };
  if (has(text, "hip thrust") || has(text, "bridge") || has(text, "kickback") || has(text, "abduction") || has(text, "glute")) return { ...legs, muscleGroup: "Glúteos", secondaryMuscles: "Posteriores", anatomyRegion: "Glúteos" };
  if (has(text, "curl") || has(text, "deadlift") || has(text, "stiff") || has(text, "good morning")) return { ...legs, muscleGroup: "Posteriores", secondaryMuscles: "Glúteos, lombar", anatomyRegion: "Posteriores da coxa" };
  if (part.startsWith("hips")) return { ...legs, muscleGroup: "Glúteos", secondaryMuscles: "Quadríceps, posteriores", anatomyRegion: "Glúteos e coxas" };
  if (f.includes("peso corporal")) return { ...legs, exerciseType: "Peso corporal" };
  return legs;
}

export function describeCatalogGif(item: CatalogGifSource): GifSuggestion {
  const { text, part } = gifTokens(item.name);
  const profile = muscleProfile(item.muscle, text, part);
  let base = movementNames.find(([phrases]) => phrases.some((phrase) => has(text, phrase)))?.[1] ?? "";
  if (base === "Rosca" && ["Posteriores"].includes(profile.muscleGroup)) base = "Flexora";
  if (base === "Extensão" && profile.muscleGroup === "Tríceps") base = "Tríceps francês";
  if (base === "Coice") base = profile.muscleGroup === "Glúteos" ? "Coice de glúteo" : "Tríceps coice";
  if (!base) base = profile.muscleGroup === "Mobilidade" ? (profile.phase === "Finalização" ? "Alongamento" : "Mobilidade") : `Exercício de ${profile.muscleGroup.toLowerCase()}`;
  const suffix = profile.exerciseType === "Força" ? equipmentSuffix(text, item.equipment, base) : "";
  const name = [base, ...modifiers(text, base), suffix].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  return { name, ...profile };
}

// ---------- Gerador de ficha ----------

export type AssistantGoal = "Hipertrofia" | "Emagrecimento" | "Força" | "Adaptação";
export type AssistantFocus = "Corpo inteiro" | "Superiores" | "Inferiores" | "Peito e tríceps" | "Costas e bíceps" | "Pernas e glúteos" | "Ombros e abdômen";
export type AssistantSize = "Rápido" | "Padrão" | "Completo";

export const assistantGoals: AssistantGoal[] = ["Hipertrofia", "Emagrecimento", "Força", "Adaptação"];
export const assistantFocuses: AssistantFocus[] = ["Corpo inteiro", "Superiores", "Inferiores", "Peito e tríceps", "Costas e bíceps", "Pernas e glúteos", "Ombros e abdômen"];
export const assistantSizes: Array<{ value: AssistantSize; minutes: number; main: number }> = [
  { value: "Rápido", minutes: 30, main: 4 },
  { value: "Padrão", minutes: 45, main: 6 },
  { value: "Completo", minutes: 60, main: 8 },
];

const focusSlots: Record<AssistantFocus, string[]> = {
  "Corpo inteiro": ["Quadríceps", "Peito", "Costas", "Posteriores", "Ombros", "Glúteos", "Abdômen", "Bíceps"],
  Superiores: ["Peito", "Costas", "Ombros", "Costas", "Bíceps", "Tríceps", "Abdômen", "Peito"],
  Inferiores: ["Quadríceps", "Posteriores", "Glúteos", "Quadríceps", "Panturrilhas", "Abdômen", "Glúteos", "Posteriores"],
  "Peito e tríceps": ["Peito", "Peito", "Ombros", "Tríceps", "Peito", "Tríceps", "Abdômen", "Tríceps"],
  "Costas e bíceps": ["Costas", "Costas", "Costas", "Bíceps", "Trapézio", "Bíceps", "Abdômen", "Antebraço"],
  "Pernas e glúteos": ["Quadríceps", "Glúteos", "Posteriores", "Quadríceps", "Glúteos", "Panturrilhas", "Posteriores", "Abdômen"],
  "Ombros e abdômen": ["Ombros", "Ombros", "Ombros", "Trapézio", "Abdômen", "Abdômen", "Ombros", "Abdômen"],
};

const lowerRegions = ["Membros inferiores"];
const upperRegions = ["Membros superiores", "Tronco anterior", "Tronco posterior"];
const focusRegions: Record<AssistantFocus, string[]> = {
  "Corpo inteiro": [], Superiores: upperRegions, Inferiores: lowerRegions, "Peito e tríceps": upperRegions, "Costas e bíceps": upperRegions, "Pernas e glúteos": lowerRegions, "Ombros e abdômen": [...upperRegions, "Região central"],
};

function preferRegion(candidates: AssistantExercise[], regions: string[]) {
  if (!regions.length) return candidates;
  const matching = candidates.filter((exercise) => exercise.bodyRegion && regions.includes(exercise.bodyRegion));
  return matching.length ? matching : candidates;
}

const similarGroups: Record<string, string[]> = { Abdômen: ["Core"], Core: ["Abdômen"], Glúteos: ["Quadríceps"], Posteriores: ["Glúteos"], Trapézio: ["Costas"], Antebraço: ["Bíceps"], Panturrilhas: ["Quadríceps"] };

const compoundWords = ["agachamento", "supino", "remada", "puxada", "leg press", "terra", "desenvolvimento", "stiff", "elevacao pelvica", "hip thrust", "afundo", "barra fixa", "mergulho", "bulgaro", "step-up", "flexao de bracos", "good morning", "clean", "thruster"];

export type AssistantExercise = { id: string; name: string; muscleGroup: string; bodyRegion?: string; phase?: string; exerciseType?: string; recommendedLevels?: string[]; gifUrl?: string; gifMaleUrl?: string; gifFemaleUrl?: string; gifOptimizedUrl?: string };
export type AssistantDetail = { sets: string; reps: string; load: string; rest: string };
export type AssistantRequest = { goal: AssistantGoal; focus: AssistantFocus; size: AssistantSize; level?: string; random?: () => number };

export function isCompound(name: string) {
  const n = normalize(name);
  return compoundWords.some((word) => n.includes(word));
}

function hasGif(exercise: AssistantExercise) {
  return Boolean(exercise.gifUrl || exercise.gifMaleUrl || exercise.gifFemaleUrl || exercise.gifOptimizedUrl);
}

function phaseOf(exercise: AssistantExercise) {
  return exercise.phase ?? "Treino principal";
}

function pick<T>(items: T[], random: () => number) {
  return items[Math.min(items.length - 1, Math.floor(random() * items.length))];
}

function rank(candidates: AssistantExercise[], level: string | undefined, preferCompound: boolean | null, random: () => number) {
  const scored = candidates.map((exercise) => {
    let score = 0;
    if (hasGif(exercise)) score += 4;
    if (level && exercise.recommendedLevels?.includes(level)) score += 2;
    if (preferCompound !== null && isCompound(exercise.name) === preferCompound) score += 3;
    return { exercise, score: score + random() * 2.5 };
  });
  return scored.sort((a, b) => b.score - a.score).map((entry) => entry.exercise);
}

export function trainingParameters(goal: AssistantGoal, compound: boolean): AssistantDetail {
  if (goal === "Força") return compound ? { sets: "5", reps: "5", load: "0", rest: "120" } : { sets: "3", reps: "8", load: "0", rest: "90" };
  if (goal === "Emagrecimento") return { sets: "3", reps: "15", load: "0", rest: "40" };
  if (goal === "Adaptação") return { sets: "2", reps: "12", load: "0", rest: "60" };
  return compound ? { sets: "4", reps: "10", load: "0", rest: "90" } : { sets: "3", reps: "12", load: "0", rest: "60" };
}

export function buildWorkoutPlan(exercises: AssistantExercise[], request: AssistantRequest) {
  const random = request.random ?? Math.random;
  const size = assistantSizes.find((item) => item.value === request.size) ?? assistantSizes[1];
  const used = new Set<string>();
  const take = (exercise: AssistantExercise | undefined) => { if (exercise) used.add(exercise.id); return exercise; };
  const available = (phase: string, groups?: string[]) => exercises.filter((exercise) => !used.has(exercise.id) && phaseOf(exercise) === phase && (!groups || groups.includes(exercise.muscleGroup)));

  const regions = focusRegions[request.focus];
  const warmup = take(rank(preferRegion(available("Preparação"), regions), request.level, null, random)[0]);
  const main: AssistantExercise[] = [];
  const seenGroups = new Map<string, number>();
  for (const group of focusSlots[request.focus].slice(0, size.main)) {
    const occurrence = seenGroups.get(group) ?? 0;
    seenGroups.set(group, occurrence + 1);
    const preferCompound = occurrence === 0 && request.goal !== "Adaptação" ? true : occurrence === 0 ? null : false;
    let ranked = rank(available("Treino principal", [group]), request.level, preferCompound, random);
    if (!ranked.length) ranked = rank(available("Treino principal", similarGroups[group] ?? []), request.level, preferCompound, random);
    const chosen = take(ranked[0]);
    if (chosen) main.push(chosen);
  }
  // Multiarticulares antes dos isolados dentro do mesmo grupo muscular.
  const groupOrder = [...new Set(main.map((exercise) => exercise.muscleGroup))];
  main.sort((a, b) => groupOrder.indexOf(a.muscleGroup) - groupOrder.indexOf(b.muscleGroup) || Number(isCompound(b.name)) - Number(isCompound(a.name)));

  const cardio = request.goal === "Emagrecimento" || size.value === "Completo" ? take(pick(rank(available("Cardio"), request.level, null, random).slice(0, 3), random)) : undefined;
  const finishers = available("Finalização");
  const isStretch = (exercise: AssistantExercise) => exercise.exerciseType === "Alongamento" || exercise.muscleGroup === "Mobilidade";
  // Sem alongamento marcado como finalização, usa um alongamento da preparação ainda não escolhido.
  const stretches = finishers.filter(isStretch).length ? finishers.filter(isStretch) : available("Preparação").filter(isStretch);
  const cooldown = size.value === "Rápido" ? undefined : take(rank(preferRegion(stretches.length ? stretches : finishers, regions), request.level, null, random)[0]);

  const ordered = [warmup, ...main, cardio, cooldown].filter((exercise): exercise is AssistantExercise => Boolean(exercise));
  return {
    exerciseIds: ordered.map((exercise) => exercise.id),
    mainParameters: Object.fromEntries(main.map((exercise) => [exercise.id, trainingParameters(request.goal, isCompound(exercise.name))])) as Record<string, AssistantDetail>,
    minutes: size.minutes,
    name: `${request.focus} · ${request.goal}`,
  };
}

export function pickAlternative(exercises: AssistantExercise[], current: AssistantExercise, excludeIds: string[], random: () => number = Math.random) {
  const exclude = new Set([...excludeIds, current.id]);
  const samePhase = exercises.filter((exercise) => !exclude.has(exercise.id) && phaseOf(exercise) === phaseOf(current));
  const sameGroup = samePhase.filter((exercise) => exercise.muscleGroup === current.muscleGroup);
  const pool = sameGroup.length ? sameGroup : samePhase.filter((exercise) => (similarGroups[current.muscleGroup] ?? []).includes(exercise.muscleGroup));
  if (!pool.length) return undefined;
  const withGif = pool.filter(hasGif);
  return pick(withGif.length ? withGif : pool, random);
}
