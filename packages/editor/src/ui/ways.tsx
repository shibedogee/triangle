/** What helps against a failure, beside its message: changes that solve it with one click, or the way to where it is. */
import { useMemo } from 'preact/hooks';
import { shortNames } from '../brief.ts';
import { remediesOf, type Trouble } from '../remedies.ts';
import { type Action, attempt, project, type Remedy } from '../state.ts';
import { Button } from './controls.tsx';
import { Long } from './long.tsx';

export const press = ({ label, run }: Action): Promise<unknown> => attempt(`“${label}” didn’t work`, run);

/** As links, or as buttons where there is nothing else to press. */
export function Ways({ ways, large = false }: { ways: readonly (Action & Partial<Remedy>)[]; large?: boolean }) {
  if (ways.length === 0) return null;
  if (large) return <>{ways.map((each, index) => <Button key={each.label} kind={index === 0 ? 'primary' : undefined} icon={each.icon ?? (each.fixes ? 'fix' : 'go-to')} onClick={() => void press(each)}>{shortNames(each.label)}</Button>)}</>;
  return <span class="ways">{ways.map((each) => <button key={each.label} type="button" onClick={(event) => { event.stopPropagation(); void press(each); }}>{shortNames(each.label)}</button>)}</span>;
}

/** What helps, for the files as they are now. `here` is what one is looking at already, so nothing has to go there. */
export function useWays({ error, about: { place, node } }: Omit<Trouble, 'message'>, here?: string): ReturnType<typeof remediesOf> {
  const open = project.value;
  const ways = useMemo(() => remediesOf(error, { ...(place && { place }), ...(node && { node }) }), [error, place, node?.file, node?.id, node?.part, open?.history.version.value, open?.paths.value]);
  return here === undefined ? ways : ways.filter(({ label }) => label !== `Show ${here}`);
}

/** Goes on with something once a change has solved the problem. */
export const solving = (ways: readonly Remedy[], onSolved: () => void): readonly Remedy[] =>
  ways.map((way) => (way.fixes ? { ...way, run: async () => { await way.run(); onSolved(); } } : way));

/** A problem with what helps against it. */
export function Problem({ message, here, onSolved = () => {}, ...trouble }: Trouble & { here?: string; onSolved?: () => void }) {
  const ways = solving(useWays(trouble, here), onSolved);
  return <span class="trouble"><span><Long text={message} /></span><Ways ways={ways} /></span>;
}
