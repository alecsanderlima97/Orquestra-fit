/**
 * Deforma o corpo 3D de acordo com as medidas da avaliação (bíceps, peito, cintura e coxa).
 * Representação aproximada: cada região é escalada em relação a uma medida de referência
 * do perfil, com limites para não distorcer o modelo. Puro (sem three.js) para poder ser testado.
 */
export type BodyProfile = "masculino" | "feminino";
export type BodyMeasurements = { biceps?: number; chest?: number; waist?: number; thigh?: number };

/** Medidas (cm) que correspondem ao modelo 3D sem deformação. */
export const MEASUREMENT_REFERENCE: Record<BodyProfile, Required<BodyMeasurements>> = {
  masculino: { biceps: 33, chest: 100, waist: 85, thigh: 56 },
  feminino: { biceps: 28, chest: 92, waist: 72, thigh: 56 },
};

export const SCALE_LIMITS = { min: 0.8, max: 1.25 };

/** Fator de escala (raio) a partir da circunferência; valor ausente ou inválido = 1. */
export function measurementScale(value: number | undefined, reference: number) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 1;
  // Raio acompanha a circunferência, com efeito visual atenuado (0,8) para não caricaturar.
  return Math.min(SCALE_LIMITS.max, Math.max(SCALE_LIMITS.min, 1 + (value / reference - 1) * 0.8));
}

export function bodyScales(profile: BodyProfile, measurements: BodyMeasurements) {
  const ref = MEASUREMENT_REFERENCE[profile];
  return {
    biceps: measurementScale(measurements.biceps, ref.biceps),
    chest: measurementScale(measurements.chest, ref.chest),
    waist: measurementScale(measurements.waist, ref.waist),
    thigh: measurementScale(measurements.thigh, ref.thigh),
  };
}

// Distância |x| que separa braço e tronco, por altura (medida na malha de cada perfil).
const ARM_BOUNDARY: Record<BodyProfile, [number, number][]> = {
  masculino: [[0.42, 0.2], [0.35, 0.199], [0.3, 0.201], [0.25, 0.208], [0.2, 0.216], [0.15, 0.239], [0.1, 0.262], [0.05, 0.284], [0, 0.292], [-0.05, 0.299], [-0.12, 0.333]],
  feminino: [[0.42, 0.17], [0.35, 0.169], [0.3, 0.172], [0.25, 0.186], [0.2, 0.205], [0.15, 0.23], [0.1, 0.25], [0.05, 0.268], [0, 0.273], [-0.05, 0.281], [-0.12, 0.296]],
};

function armBoundary(profile: BodyProfile, y: number) {
  const table = ARM_BOUNDARY[profile];
  if (y >= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    const [y0, b0] = table[i - 1], [y1, b1] = table[i];
    if (y >= y1) return b0 + ((y - y0) / (y1 - y0)) * (b1 - b0);
  }
  return table[table.length - 1][1];
}

const smooth = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};
/** 1 dentro de [lo, hi], cai suavemente até 0 em `feather` fora da faixa. */
const band = (y: number, lo: number, hi: number, feather: number) => smooth(lo - feather, lo, y) * (1 - smooth(hi, hi + feather, y));

const gauss = (y: number, mid: number, sigma: number) => Math.exp(-((y - mid) ** 2) / (2 * sigma * sigma));

const ARM_TOP = 0.42, ARM_BOTTOM = -0.14, LEG_TOP = -0.17;
const BIN = 0.01;

type Box = { minX: number; maxX: number; minZ: number; maxZ: number };
const emptyBox = (): Box => ({ minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity });
const grow = (box: Box, x: number, z: number) => { if (x < box.minX) box.minX = x; if (x > box.maxX) box.maxX = x; if (z < box.minZ) box.minZ = z; if (z > box.maxZ) box.maxZ = z; };
const center = (box: Box) => box.minX === Infinity ? null : { x: (box.minX + box.maxX) / 2, z: (box.minZ + box.maxZ) / 2 };

/**
 * Escreve em `out` as posições deformadas a partir de `orig` (x, y, z intercalados).
 * Braços e coxas escalam em torno do próprio eixo; peito e cintura em torno do tronco.
 */
export function deformBody(orig: Float32Array, out: Float32Array, profile: BodyProfile, measurements: BodyMeasurements) {
  const s = bodyScales(profile, measurements);
  out.set(orig);
  if (s.biceps === 1 && s.chest === 1 && s.waist === 1 && s.thigh === 1) return s;

  // Centro de cada braço, perna e do tronco por fatia de altura (caixa envolvente).
  const bins = new Map<number, { armL: Box; armR: Box; legL: Box; legR: Box; torso: Box }>();
  const binOf = (y: number) => Math.round(y / BIN);
  const count = orig.length / 3;
  for (let i = 0; i < count; i++) {
    const x = orig[i * 3], y = orig[i * 3 + 1], z = orig[i * 3 + 2];
    const key = binOf(y);
    let entry = bins.get(key);
    if (!entry) { entry = { armL: emptyBox(), armR: emptyBox(), legL: emptyBox(), legR: emptyBox(), torso: emptyBox() }; bins.set(key, entry); }
    if (y < LEG_TOP) grow(x < 0 ? entry.legL : entry.legR, x, z);
    else if (y <= ARM_TOP && y >= ARM_BOTTOM && Math.abs(x) > armBoundary(profile, y)) grow(x < 0 ? entry.armL : entry.armR, x, z);
    else grow(entry.torso, x, z);
  }

  // Centro médio de fatias vizinhas: contorno liso, sem degraus entre fatias.
  type Part = "armL" | "armR" | "legL" | "legR" | "torso";
  const smoothedCenter = (y: number, part: Part) => {
    const key = binOf(y); let sx = 0, sz = 0, n = 0;
    for (let k = key - 3; k <= key + 3; k++) { const e = bins.get(k); const c = e && center(e[part]); if (c) { sx += c.x; sz += c.z; n++; } }
    return n ? { x: sx / n, z: sz / n } : null;
  };

  for (let i = 0; i < count; i++) {
    const x = orig[i * 3], y = orig[i * 3 + 1], z = orig[i * 3 + 2];
    const entry = bins.get(binOf(y));
    if (!entry) continue;
    let factor = 1; let pivot: { x: number; z: number } | null = null;

    if (y < LEG_TOP) {
      // Coxa: pico no meio da coxa, some suave até o quadril e o joelho; lado interno cresce menos (evita cruzar as pernas).
      const c = smoothedCenter(y, x < 0 ? "legL" : "legR");
      const w = gauss(y, -0.38, 0.09) * smooth(LEG_TOP, LEG_TOP - 0.1, y);
      if (c && w > 0.001 && s.thigh !== 1) { const inner = Math.abs(x) < Math.abs(c.x); factor = 1 + (s.thigh - 1) * w * (inner && s.thigh > 1 ? 0.35 : 1); pivot = c; }
    } else {
      const boundary = armBoundary(profile, y);
      if (y <= ARM_TOP && y >= ARM_BOTTOM && Math.abs(x) > boundary) {
        // Braço inteiro acompanha o bíceps; antebraço com metade do efeito.
        const upper = band(y, 0.1, 0.33, 0.07), forearm = 0.5 * band(y, -0.08, 0.1, 0.06);
        const w = Math.max(upper, forearm);
        if (w > 0 && s.biceps !== 1) { factor = 1 + (s.biceps - 1) * w; pivot = smoothedCenter(y, x < 0 ? "armL" : "armR"); }
      } else {
        const edge = 1 - smooth(boundary - 0.05, boundary, Math.abs(x)); // suaviza a junção com o ombro
        // Cintura se espalha suavemente para abdômen e quadril (sem degrau).
        const chest = gauss(y, 0.33, 0.06) * edge, waist = gauss(y, 0.1, 0.085) * edge;
        const delta = (s.chest - 1) * chest + (s.waist - 1) * waist;
        if (Math.abs(delta) > 0.0005) { factor = 1 + delta; const c = smoothedCenter(y, "torso"); pivot = c ? { x: 0, z: c.z } : null; }
      }
    }
    if (pivot && factor !== 1) {
      out[i * 3] = pivot.x + (x - pivot.x) * factor;
      out[i * 3 + 2] = pivot.z + (z - pivot.z) * factor;
    }
  }
  return s;
}
