/** Asks before Triangle's runtime is downloaded for an export, and shows how far that is. */
import { megabytes } from '../server-download.ts';
import { Button } from '../ui/controls.tsx';
import { Downloaded } from '../ui/downloaded.tsx';
import { Icon } from '../ui/icon.tsx';
import { Long } from '../ui/long.tsx';
import { Modal } from '../ui/overlays.tsx';
import { systemOf } from '@triangle/export';
import { getRuntime, getting, runtimeQuestion, runtimes, stopGetting, titleOf } from './native.ts';

export function RuntimeDialog() {
  const { value: open } = runtimeQuestion;
  if (open === null) return null;
  const { target, answer } = open;
  const { size, place } = runtimes.value[target]!;
  const { progress = null, problem = null } = getting.value[target] ?? {};
  const system = titleOf(systemOf(target));
  const get = async (): Promise<void> => { if (await getRuntime(target)) answer(true); };
  return (
    <Modal title={`This export needs the runtime for ${system}`} onClose={() => { stopGetting(target); answer(false); }} onSubmit={() => void get()} buttons={
      <Button kind="primary" icon={problem === null ? 'download' : 'restart'} type="submit" disabled={progress !== null}>{problem === null ? 'Download and export' : 'Try again'}</Button>
    }>
      <span>Triangle’s runtime for {system} {place === 'old' ? 'is out of date on this computer' : 'isn’t on this computer yet'}. It is a download of {megabytes(size)} MB from Triangle’s page on GitHub, and only needed once.</span>
      {progress !== null && <Downloaded name={`Triangle’s runtime for ${system}`} progress={progress} />}
      {problem !== null && <span class="said bad" role="alert"><Icon name="error" /><span class="grow"><Long text={problem} /></span></span>}
    </Modal>
  );
}
