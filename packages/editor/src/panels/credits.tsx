/** Whose work is in the editor and in exported games. */
import { useEffect, useState } from 'preact/hooks';
import type { Credit, CreditGroup } from '../../credits.ts';
import { page } from '../launcher/page.ts';
import { attempt, messageOf, project, toast } from '../state.ts';
import { Button } from '../ui/controls.tsx';

/** Without the line ends inside of a paragraph, which are made for another width. */
const flowing = (text: string): string => text.replace(/(\S.{40,}[a-z,;])\n(?=[a-z"(“]|[A-Z]{2}|[A-Z][a-z]+(?: [a-z]|\())/gi, '$1 ');

export function CreditsPage() {
  const [groups, setGroups] = useState<readonly CreditGroup[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Credit | null>(null);
  const load = (): void => {
    setError(null);
    fetch(new URL('credits.json', document.baseURI)).then((response) => { if (!response.ok) throw new Error(`credits.json: ${response.status}`); return response.json() as Promise<readonly CreditGroup[]>; })
      .then((read) => { setGroups(read); setChosen(read[0]!.rows[0]!); }, (reason: unknown) => setError(messageOf(reason)));
  };
  useEffect(load, []);
  const copy = (): void => void attempt('Could not copy the notices', async () => {
    await navigator.clipboard.writeText(groups.flatMap(({ rows }) => rows).map(({ name, text }) => `${name}\n\n${text}\n`).join(`\n${'-'.repeat(80)}\n\n`));
    toast('good', 'Copied all notices');
  });
  return (
    <>
      <main class="page credits">
        <div class="heading"><h1 class="grow">Credits</h1><Button icon="copy" disabled={groups.length === 0} onClick={copy}>Copy all notices</Button>
          {project.value !== null && <Button icon="close" title="Back to the project (Esc)" onClick={() => { page.value = null; }} />}</div>
        <div class="mut" style="max-width: 640px">Triangle is built with the work of these people. Exported games carry the notices they need in THIRD-PARTY-NOTICES.txt.</div>
        {error !== null && <div class="note bad" style="margin: 0">{error} <a onClick={load}>Try again</a></div>}
        {groups.map(({ title, rows }) => (
          <section key={title}><h2>{title}</h2>
            {rows.map((each) => <button key={each.name} type="button" aria-pressed={each === chosen} onClick={() => setChosen(each)}><span>{each.name}</span><span class="mut cut" title={each.by}>{each.by}</span><span class="mono">{each.license}</span></button>)}</section>
        ))}
      </main>
      <aside class="panel credit">{chosen !== null && <><h2>{chosen.name}</h2><div class="mut">{chosen.use} · {chosen.license}</div><div class="mono notice">{flowing(chosen.text)}</div></>}</aside>
    </>
  );
}
