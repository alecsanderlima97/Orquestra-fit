"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Flame, Share2, Trophy, Zap } from "lucide-react";

type Props = {
  firstName: string;
  workoutName: string;
  durationLabel: string;
  completedSets: number;
  /** Treinos da semana antes deste (este conta +1). */
  weekDoneBefore: number;
  weekGoal: number;
  streakDays: number;
  /** Gestão/professor vendo a área do aluno: nada foi gravado. */
  preview?: boolean;
  onShare: () => void;
  onContinue: () => void;
};

type Particle = { x: number; y: number; vx: number; vy: number; life: number; color: string; size: number };

const FIREWORK_COLORS = ["#f5c46b", "#ffe2a3", "#5fd38d", "#ffffff", "#ff8a5c"];

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Fogos em canvas: poucas explosões, termina sozinho e não roda com movimento reduzido. */
function useFireworks(canvasRef: React.RefObject<HTMLCanvasElement | null>) {
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || prefersReducedMotion()) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = canvas.clientWidth * ratio;
      canvas.height = canvas.clientHeight * ratio;
    };
    resize();
    window.addEventListener("resize", resize);
    const particles: Particle[] = [];
    const burst = (x: number, y: number) => {
      const count = 72;
      for (let index = 0; index < count; index += 1) {
        const angle = (Math.PI * 2 * index) / count + Math.random() * 0.2;
        const speed = (2.8 + Math.random() * 4.6) * ratio;
        particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: 1, color: FIREWORK_COLORS[index % FIREWORK_COLORS.length], size: (2.4 + Math.random() * 2.4) * ratio });
      }
    };
    const timers = [0, 300, 650, 1000, 1400, 1850, 2300].map((delay) => window.setTimeout(() => {
      burst(canvas.width * (0.2 + Math.random() * 0.6), canvas.height * (0.14 + Math.random() * 0.26));
    }, delay));
    let frame = 0;
    const started = performance.now();
    const tick = (now: number) => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      for (let index = particles.length - 1; index >= 0; index -= 1) {
        const particle = particles[index];
        particle.vy += 0.05 * ratio;
        particle.vx *= 0.985;
        particle.vy *= 0.985;
        particle.x += particle.vx;
        particle.y += particle.vy;
        particle.life -= 0.012;
        if (particle.life <= 0) { particles.splice(index, 1); continue; }
        context.globalAlpha = particle.life;
        context.fillStyle = particle.color;
        context.beginPath();
        context.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
      if (now - started < 4200 || particles.length) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, [canvasRef]);
}

export function WorkoutCelebration({ firstName, workoutName, durationLabel, completedSets, weekDoneBefore, weekGoal, streakDays, preview = false, onShare, onContinue }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shareRef = useRef<HTMLButtonElement>(null);
  useFireworks(canvasRef);
  const goal = Math.max(1, weekGoal);
  const done = weekDoneBefore + 1;
  const fromPercent = Math.min(100, Math.round((weekDoneBefore / goal) * 100));
  const toPercent = Math.min(100, Math.round((done / goal) * 100));
  const [percent, setPercent] = useState(fromPercent);

  useEffect(() => {
    shareRef.current?.focus();
    const timer = window.setTimeout(() => setPercent(toPercent), prefersReducedMotion() ? 0 : 900);
    return () => window.clearTimeout(timer);
  }, [toPercent]);

  const goalReached = done >= goal;

  return <div className="workout-celebration" role="dialog" aria-modal="true" aria-labelledby="workout-celebration-title">
    <canvas ref={canvasRef} className="workout-celebration-fireworks" aria-hidden="true" />
    <section className="workout-celebration-sheet">
      <div className="workout-celebration-badge" aria-hidden="true"><Trophy /></div>
      <small>TREINO CONCLUÍDO</small>
      <h2 id="workout-celebration-title">Parabéns, {firstName}!</h2>
      <p>{workoutName} · {durationLabel} · {completedSets} séries</p>

      <div className="workout-celebration-energy" aria-label={`Evolução da semana: ${Math.min(done, goal)} de ${goal} treinos`}>
        <div className="workout-celebration-energy-head">
          <span><Zap aria-hidden="true" /> Energia da semana</span>
          <strong>{Math.min(done, goal)}/{goal}</strong>
        </div>
        <div className="workout-celebration-energy-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <div className="workout-celebration-energy-fill" style={{ width: `${percent}%` }} />
        </div>
        <span className="workout-celebration-energy-note">
          {preview ? "Modo de visualização: este treino não foi gravado." : goalReached ? "Meta da semana batida! Sua evolução foi atualizada." : `+1 treino na sua evolução. Faltam ${goal - done} para a meta da semana.`}
        </span>
        {streakDays > 1 && <span className="workout-celebration-streak"><Flame aria-hidden="true" /> {streakDays} dias seguidos treinando</span>}
      </div>

      <button ref={shareRef} type="button" className="workout-celebration-share" onClick={onShare}>
        <Share2 aria-hidden="true" />
        <span><strong>Compartilhe seu treino</strong><small>Com o filtro da sua academia e seus resultados no story</small></span>
      </button>
      <button type="button" className="workout-celebration-continue" onClick={onContinue}>Ver resumo do treino <ArrowRight aria-hidden="true" /></button>
    </section>
  </div>;
}
