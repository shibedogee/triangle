/** How long the last frames took, and what took the time. */
import { meanOf, TIMES } from './live.tsx';
import { frames, game, tick } from './play.ts';

export function Profiler() {
  void tick.value;
  const running = game.value;
  if (running === null) return <div class="row mut">Start the game to see how long its frames take.</div>;
  const recent = frames.slice(-60);
  const worst = Math.max(...frames.map(({ total }) => total), 0);
  const top = Math.max(16.7, worst);
  const total = meanOf(recent, 'total');
  const bar = (name: string, ms: number, color: string) => <div key={name} class="mono" style="display: grid; grid-template-columns: 80px 1fr 64px; gap: 8px; align-items: center"><span class="mut cut" title={name}>{name}</span><span style="height: 8px; background: var(--well); border-radius: 2px"><span style={`display: block; height: 8px; border-radius: 2px; width: ${Math.min((ms / (total || 1)) * 100, 100)}%; background: ${color}`} /></span><span>{ms.toFixed(2)} ms</span></div>;
  return (
    <div style="display: flex; gap: 18px; padding: 10px 14px; flex-wrap: wrap">
      <div style="width: 250px; display: flex; flex-direction: column; gap: 6px">
        <span><b class="mono">{total.toFixed(2)} ms</b> <span class="mut">a frame, the longest {worst.toFixed(1)} ms</span></span>
        {TIMES.map(([key, name, color]) => bar(name, meanOf(recent, key), color))}
        {[...running.debug.measured].map(([label, ms]) => bar(label, ms, 'var(--muted)'))}
        <span class="mut">{running.stats.fps.toFixed(0)} fps · {running.stats.drawCalls} draw calls · {running.stats.bodies} bodies. The browser’s and the GPU’s own work isn’t in it.</span>
      </div>
      <svg viewBox="0 0 480 100" style="flex: 1; min-width: 260px; height: 110px; background: var(--well); border-radius: 4px" preserveAspectRatio="none" role="img" aria-label="Milliseconds of the last 240 frames">
        <line x1="0" x2="480" y1={100 - (16.7 / top) * 96} y2={100 - (16.7 / top) * 96} stroke="var(--bad)" stroke-dasharray="4 4" vector-effect="non-scaling-stroke" />
        {frames.map((frame, index) => { let y = 100; return TIMES.map(([key, , color]) => { const height = (frame[key] / top) * 96; y -= height; return <rect key={`${index}${key}`} x={index * 2} y={y} width="1.6" height={height} fill={color} />; }); })}
      </svg>
      <span class="mut small" style="width: 100%">The dashed line is 16.7 ms, the time of a frame at 60 Hz.</span>
    </div>
  );
}
