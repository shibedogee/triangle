/** Shows messages that can have any length. */
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { brief } from '../brief.ts';

/** What the cut texts in the page say in full. */
const wholes = new WeakMap<Element, string>();

/** A message with the start of what it says, and a button for the rest. Whoever copies it gets all of it. */
export function Long({ text, most }: { text: string; most?: number }) {
  const [isWhole, setWhole] = useState(false);
  const short = useMemo(() => brief(text, most), [text, most]);
  const shown = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => { if (shown.current !== null) wholes.set(shown.current, text); });
  if (short === text) return <>{text}</>;
  return (
    <span class="long">
      <span ref={shown} class={isWhole ? 'whole' : 'brief'}>{isWhole ? text : short}</span>{' '}
      <button type="button" class="show-all" title={`${text.length.toLocaleString('en')} characters`} onClick={(event) => { event.stopPropagation(); setWhole(!isWhole); }}>{isWhole ? 'Show less' : 'Show all'}</button>
    </span>
  );
}

/** For the page's `copy` event: puts the full texts in place of the cut ones that are selected as a whole. */
export function copyWhole(event: ClipboardEvent): void {
  const selection = getSelection();
  if (event.defaultPrevented || event.clipboardData === null || selection === null || selection.isCollapsed || (event.target as Element).closest?.('input, textarea, [contenteditable]')) return;
  const range = selection.getRangeAt(0);
  let all = selection.toString();
  let at = 0;
  let isChanged = false;
  for (const element of document.querySelectorAll('.long > .brief')) {
    const [inside, whole] = [element.firstChild!, wholes.get(element)];
    const short = element.textContent;
    if (whole === undefined || range.comparePoint(inside, 0) !== 0 || range.comparePoint(inside, short.length) !== 0) continue;
    const start = all.indexOf(short, at);
    if (start < 0) continue;
    all = all.slice(0, start) + whole + all.slice(start + short.length).replace(/^\s*Show all/, '');
    at = start + whole.length;
    isChanged = true;
  }
  if (!isChanged) return;
  event.clipboardData.setData('text/plain', all);
  event.preventDefault();
}
