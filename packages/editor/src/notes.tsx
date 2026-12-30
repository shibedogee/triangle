/** What the editor says in a line of its own above the picture, until it is closed. */
import { Fragment, type ComponentChildren } from 'preact';
import { backend, isWebGl2Chosen } from './bars.tsx';
import { game, start, stumbled } from './play/play.ts';
import { rendererOf } from './project/graphics.ts';
import { nameOf } from './project/project.ts';
import { ask, kept, project } from './state.ts';
import { Icon } from './ui/icon.tsx';
import { Long } from './ui/long.tsx';
import { press, useWays } from './ui/ways.tsx';

const Note = ({ bad = false, onClose, children }: { bad?: boolean; onClose: () => void; children: ComponentChildren }) => (
  <div class={`note line ${bad ? 'bad' : ''}`} role={bad ? 'alert' : 'note'}><span class="grow">{children}</span><button type="button" aria-label="Close" onClick={onClose}><Icon name="close" size={12} /></button></div>
);

/** Someone who knows it once doesn't need to be told each time. */
const isKnown = kept('knowsWebGL2', false);

const explain = (): Promise<unknown> => ask({
  title: 'The editor is drawing with WebGL2',
  text: 'WebGPU is the newer way for browsers to use the graphics card. This browser doesn’t have it, or has it turned off, or doesn’t trust the driver of the graphics card with it.\n\nNothing is missing: all that Triangle draws works with both and looks the same. Scenes with very many things draw slower.\n\nA browser of this year on an updated system mostly has it. Games that you export pick what each player’s browser has, unless the settings of the project say otherwise.',
  buttons: [{ label: 'Got it', value: 'yes', kind: 'primary' }],
});

/** For a project that would draw with WebGPU, unless someone chose WebGL2 in the editor. */
export function RendererNote() {
  if (isKnown.value || project.value === null || backend.value !== 'webgl2' || isWebGl2Chosen.value || rendererOf(project.value.settings.value.value) !== 'auto') return null;
  return <Note onClose={() => { isKnown.value = true; }}><b>WebGPU is not available here.</b> The editor is drawing with WebGL2. Everything looks the same with it. <a onClick={() => void explain()}>Details</a></Note>;
}

/** A game goes on after a mistake in a script, but nobody should have to find that in the console. */
export function StumbleNote() {
  const { value: stumble } = stumbled;
  return game.value === null || stumble === null ? null : <Stumble {...stumble} />;
}

function Stumble({ error, text, place }: NonNullable<typeof stumbled.value>) {
  const ways = [...useWays({ error, about: { place } }), { label: 'Start again', run: () => start() }];
  return (
    <Note bad onClose={() => { stumbled.value = null; }}>
      <b>The game has a problem.</b> Unhandled error{place === null ? '' : ` in ${nameOf(place.path)}:${place.line}`}: <Long text={/[.!?]$/.test(text) ? text : `${text}.`} most={160} /> The game goes on, the editor is fine and your work is saved.{' '}
      {ways.map((each, index) => <Fragment key={each.label}>{index > 0 && ' · '}<a onClick={() => void press(each)}>{each.label}</a></Fragment>)}
    </Note>
  );
}
