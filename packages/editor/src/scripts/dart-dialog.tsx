/** Asks before Dart is downloaded, and shows how far that is. */
import { useRef, useState } from 'preact/hooks';
import { messageOf } from '../state.ts';
import { Button } from '../ui/controls.tsx';
import { Icon } from '../ui/icon.tsx';
import { Long } from '../ui/long.tsx';
import { Modal } from '../ui/overlays.tsx';
import { dartQuestion, downloadDart } from './dart-install.ts';

export function DartDialog() {
  const open = dartQuestion.value;
  return open === null ? null : <DartBox key={open.title} {...open} />;
}

const inMegabytes = (bytes: number): string => (bytes / 1e6).toFixed(0);

function DartBox({ title, text, then, without, answer }: NonNullable<typeof dartQuestion.value>) {
  /** Null as long as nothing is downloaded. */
  const [progress, setProgress] = useState<readonly [bytes: number, all: number] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const end = useRef(new AbortController());
  const get = async (): Promise<void> => {
    if (progress !== null) return;
    setProblem(null);
    setProgress([0, 40e6]);
    const { signal } = (end.current = new AbortController());
    try {
      await downloadDart((...now) => setProgress(now), signal);
      answer('there');
    } catch (error) {
      if (signal.aborted) return;
      setProblem(messageOf(error));
      setProgress(null);
    }
  };
  const leave = (to: 'without' | null): void => { end.current.abort(); answer(to); };
  return (
    <Modal title={title} onClose={() => leave(null)} onSubmit={() => void get()} buttons={<>
      {without && <Button onClick={() => leave('without')}>{without.label}</Button>}
      <Button kind="primary" icon={problem === null ? 'download' : 'restart'} type="submit" disabled={progress !== null}>{problem === null ? `Download and ${then}` : 'Try again'}</Button>
    </>}>
      <span>{text} It is a download of 40 MB from its maker, Google, and only needed once.</span>
      {without && <span class="mut">{without.about}</span>}
      {progress !== null && <label style="display: grid; gap: 5px"><progress max={progress[1]} value={progress[0]} aria-label="Download of Dart" /><span class="mono mut">{progress[0] < progress[1] ? `${inMegabytes(progress[0])} of ${inMegabytes(progress[1])} MB` : 'Unpacking…'}</span></label>}
      {problem !== null && <span class="row" role="alert" style="padding: 0; gap: 6px; color: var(--bad-text); align-items: start"><Icon name="error" /><span class="grow"><Long text={problem} /></span></span>}
    </Modal>
  );
}
