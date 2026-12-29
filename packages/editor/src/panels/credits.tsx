/** Whose work is in the editor and in exported games. */
import { useEffect, useState } from 'preact/hooks';
import { messageOf } from '../state.ts';
import { Button } from '../ui/controls.tsx';

interface License { readonly name: string; readonly version: string; readonly license: string; readonly text: string }
interface Credits { readonly game: readonly License[]; readonly editor: readonly License[] }

export function CreditsPage() {
  const [credits, setCredits] = useState<Credits | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [words, setWords] = useState('');
  const [chosen, setChosen] = useState<License | null>(null);
  const load = (): void => {
    setError(null);
    fetch(new URL('credits.json', document.baseURI)).then((response) => { if (!response.ok) throw new Error(`credits.json: ${response.status}`); return response.json() as Promise<Credits>; }).then(setCredits, (reason: unknown) => setError(messageOf(reason)));
  };
  useEffect(load, []);
  const list = (title: string, about: string, licenses: readonly License[]) => (
    <>
      <h2>{title}</h2><span class="mut">{about}</span>
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 0 24px">
        {licenses.filter(({ name, license }) => `${name} ${license}`.toLowerCase().includes(words.toLowerCase())).map((each) => <button key={each.name + each.version} type="button" class="item" style="background: none; border: 0; border-bottom: 1px solid var(--line); padding: 0 4px; height: 28px; cursor: pointer; text-align: left" onClick={() => setChosen(each)}><span class="grow cut">{each.name} <span class="mut">{each.version}</span></span><span class="mono mut">{each.license}</span></button>)}
      </div>
    </>
  );
  // What games contain is in the editor too, because it runs them.
  const own = new Set(credits?.game.map(({ name }) => name));
  return (
    <div style="flex: 1; min-height: 0; display: flex; background: var(--line); gap: 1px">
      <div class="page">
        <div style="display: flex; gap: 12px; align-items: center"><h1 class="grow">Credits and licenses</h1><input class="field" style="width: 240px" type="search" placeholder="Search" aria-label="Search the credits" value={words} onInput={(event) => setWords(event.currentTarget.value)} /></div>
        <span>Triangle is built on the work of many others. Click a name to read its license.</span>
        {error !== null && <div class="note bad" style="margin: 0">{error} <a onClick={load}>Try again</a></div>}
        {credits !== null && list('In every exported game', 'The engine, its renderer, physics and sound. Exports carry these licenses in THIRD-PARTY-NOTICES.txt.', credits.game)}
        {credits !== null && list('In the editor only', 'The code editor, the compilers and the interface.', credits.editor.filter(({ name }) => !own.has(name)))}
        <span class="mut">The interface shows the fonts Inter, JetBrains Mono and Space Grotesk, all under the SIL Open Font License 1.1, from Google Fonts.</span>
      </div>
      {chosen !== null && <div class="panel" style="width: 460px"><div class="head"><span class="grow cut">{chosen.name} {chosen.version}</span><Button small flat icon="close" onClick={() => setChosen(null)} /></div><pre class="scroll" style="margin: 0; padding: 14px; font: 11px/1.5 var(--mono); white-space: pre-wrap">{chosen.text}</pre></div>}
    </div>
  );
}
