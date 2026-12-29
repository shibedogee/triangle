/** Draws an icon, and Triangle's sign. */
import { type FileKind, kindOf } from 'triangle/files';
import { drawingOf, type IconName } from './icons.ts';

/** Without a label it says nothing to screen readers, for places that have the words beside it or on their button. */
export function Icon({ name, size = 16, label }: { name: IconName; size?: number; label?: string | undefined }) {
  const drawing = <svg class="icon" data-icon={name} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" dangerouslySetInnerHTML={{ __html: drawingOf(name) }} />;
  return label === undefined ? drawing : <span class="named" role="img" aria-label={label} title={label}>{drawing}</span>;
}

/** Triangle's sign, drawn for small sizes. index.html has it too, for the tab of the browser. */
export const Logo = ({ size = 18 }: { size?: number }) => (
  <svg class="icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M10.5 6.3L8 2 1.5 13.5H7" stroke="#FFB224" stroke-width="2" />
    <path d="M12.2 10.2L14 13.5h-3.6z" fill="#4CC9F0" stroke="#4CC9F0" stroke-width="2" />
  </svg>
);

const KINDS: Partial<Readonly<Record<FileKind, IconName>>> = {
  texture: 'file-image', sheet: 'file-sheet', scene: 'file-scene', prefab: 'file-prefab', shader: 'file-shader', sound: 'file-sound', font: 'file-font', bitmapFont: 'file-font', json: 'file-json', text: 'file-text',
};
/** Endings that say more than the kind. */
const ENDINGS: Readonly<Record<string, IconName>> = {
  ts: 'file-ts', js: 'file-js', mjs: 'file-js', coffee: 'file-coffee', dart: 'file-dart', tilemap: 'file-tilemap', tileset: 'file-tilemap', tmj: 'file-tilemap', tsj: 'file-tilemap', svg: 'file-image', zip: 'zip',
};
export function iconOfFile(path: string): IconName {
  const ending = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return ENDINGS[ending] ?? KINDS[kindOf(path)] ?? 'file-other';
}
