/** Answers the script editor in a worker, so that typing never waits. */
import { answers } from './answers.ts';
import type { Answer, Asked } from './protocol.ts';

onmessage = ({ data: { id, what, input } }: MessageEvent<{ id: number; what: keyof Asked; input: never }>) => {
  let answer: Answer;
  try {
    answer = { id, value: (answers[what] as (...input: unknown[]) => unknown)(...(input as unknown[])) };
  } catch (error) {
    answer = { id, error: error instanceof Error ? (error.stack ?? error.message) : String(error) };
  }
  postMessage(answer);
};
