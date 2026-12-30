/** Lets the bodies of the open scene fall and collide in the Physics sheet, without its scripts. */
import { batch, computed, effect, type Signal, signal } from '@preact/signals';
import { loadPhysics, type PreviewStats, STEP } from 'triangle/editor';
import { attempt, project, scenePath, sheetStatus } from '../state.ts';
import { stage } from './stage.ts';

export { STEP };

export const isRunning: Signal<boolean> = signal(false);
/** How many steps of a sixtieth of a second were made since the start. */
export const steps: Signal<number> = signal(0);
/** 1 is as fast as in the game. */
export const speed: Signal<number> = signal(1);
export const stats: Signal<PreviewStats | null> = signal(null);

const makeWorld: Signal<Awaited<ReturnType<typeof loadPhysics>> | null> = signal(null);
const settings = computed(() => JSON.stringify(project.value?.settings.value.value.world ?? {}));
let shownAt = 0;
let stepMs = 0;

sheetStatus.Physics = () => (isRunning.value ? 'Physics preview running' : steps.value > 0 ? 'Physics preview paused' : null);

/** Gives the scene bodies as long as the Physics sheet is open. */
export function followScene(): () => void {
  if (makeWorld.peek() === null) void attempt('Could not load the physics engine', async () => { makeWorld.value = await loadPhysics(); });
  const ends = [
    effect(() => {
      const [view, make] = [stage.view.value, makeWorld.value];
      const { gravity, subSteps } = JSON.parse(settings.value) as { gravity?: readonly [number, number]; subSteps?: number };
      if (view === null || make === null) return;
      view.usePhysics(() => make({ ...(gravity && { gravity }), ...(subSteps && { subSteps }) }));
      stage.draw();
    }),
    effect(() => { void scenePath.value; reset(); }),
    effect(() => { if (isRunning.value) requestAnimationFrame((time) => run(time, time, 0)); }),
    // The scene can have changed.
    effect(() => { void stage.drawn.value; show(); }),
  ];
  return () => {
    ends.forEach((end) => end());
    stage.view.peek()?.usePhysics(null);
    batch(() => { isRunning.value = false; steps.value = 0; stats.value = null; });
  };
}

function run(time: number, last: number, rest: number): void {
  if (!isRunning.peek()) return;
  // After a stop, such as in a tab that nobody sees, it goes on from there.
  const due = rest + (Math.min(time - last, 100) / 1000 / STEP) * speed.peek();
  const count = Math.floor(due);
  if (count > 0) make(count);
  requestAnimationFrame((next) => run(next, time, due - count));
}

function make(count: number): void {
  const view = stage.view.peek();
  if (view === null) return;
  view.stepPhysics(count);
  steps.value = view.physicsSteps;
  const took = view.physicsStats?.stepMs ?? 0;
  stepMs = stepMs === 0 ? took : stepMs * 0.95 + took * 0.05;
  stage.draw();
}

/** Numbers that change with every picture can't be read. */
function show(): void {
  const now = performance.now();
  if (isRunning.peek() && now - shownAt < 100) return;
  shownAt = now;
  const next = stage.view.peek()?.physicsStats ?? null;
  stats.value = next && { ...next, stepMs: steps.peek() === 0 ? 0 : stepMs };
}

export function toggle(): void {
  isRunning.value = !isRunning.peek();
}

export function step(): void {
  isRunning.value = false;
  make(1);
}

/** Puts the bodies back to where the scene has them. */
export function reset(): void {
  isRunning.value = false;
  stepMs = 0;
  stage.view.peek()?.resetPhysics();
  steps.value = 0;
  stage.draw();
}

/** Goes to a time by simulating everything up to there. */
export function goTo(count: number): void {
  const wasRunning = isRunning.peek();
  if (count < steps.peek()) reset();
  make(count - steps.peek());
  isRunning.value = wasRunning;
}
