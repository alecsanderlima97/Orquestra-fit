import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { measurementScale, bodyScales, deformBody } from "../lib/anatomy-3d/proportions.ts";

function loadMesh(name) {
  const buf = fs.readFileSync(new URL(`../public/anatomy-3d/${name}.bin`, import.meta.url));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  const [n] = new Uint32Array(ab, 0, 4); const q = new Int16Array(ab, 16, n * 3);
  return Float32Array.from(q, (v) => v / 16000);
}
const widthAt = (pos, yLo, yHi, xLo, xHi) => { let min = Infinity, max = -Infinity; for (let i = 0; i < pos.length; i += 3) { const y = pos[i + 1], x = pos[i]; if (y >= yLo && y <= yHi && x >= xLo && x <= xHi) { min = Math.min(min, x); max = Math.max(max, x); } } return max - min; };

test("measurementScale clamps and ignores invalid values", () => {
  assert.equal(measurementScale(undefined, 33), 1);
  assert.equal(measurementScale(0, 33), 1);
  assert.equal(measurementScale(Number.NaN, 33), 1);
  assert.equal(measurementScale(33, 33), 1);
  assert.equal(measurementScale(100, 33), 1.25);
  assert.equal(measurementScale(10, 33), 0.8);
  assert.ok(Math.abs(bodyScales("feminino", { biceps: 35 }).biceps - 1.2) < 1e-9);
});

test("deformBody grows the arm and keeps the head untouched", () => {
  const orig = loadMesh("male"); const out = new Float32Array(orig.length);
  deformBody(orig, out, "masculino", {});
  assert.deepEqual(out, orig);
  deformBody(orig, out, "masculino", { biceps: 40 });
  const before = widthAt(orig, 0.2, 0.26, 0.22, 1), after = widthAt(out, 0.2, 0.26, 0.22, 1);
  assert.ok(after > before * 1.1, `arm ${before} -> ${after}`);
  for (let i = 0; i < orig.length; i += 3) if (orig[i + 1] > 0.7) assert.equal(out[i], orig[i]);
  deformBody(orig, out, "masculino", { waist: 70 });
  assert.ok(widthAt(out, 0.08, 0.12, -0.24, 0.24) < widthAt(orig, 0.08, 0.12, -0.24, 0.24));
});
