/**
 * Triangle's icons. Every icon is drawn on a grid of 16 × 16 with lines 1 wide, whose middles are on half steps:
 * at 16 px a line fills whole pixels, at 24 px it is 1.5 px wide, and at 32 px it is 2 px wide.
 *
 * An icon is a color and a list of layers. The letter before the colon says what a layer is:
 *   l  a line in the color of the text around it     L  the same shape, filled
 *   a  a line in the color of the icon               f  the same shape, filled (triangles and dots)
 *   w  a faint fill in the color of the icon
 * `f[green]` and the like take another color of the editor than the icon's own.
 */
export const ICON_COLORS = {
  amber: '#FFB224', blue: '#4CC9F0', green: '#5BD68A', red: '#FF6B6B', violet: '#B79CFF', orange: '#E97B5A', pink: '#FF9EC4', teal: '#2DD4BF',
  leaf: '#7BC96F', pale: '#C9CEDA', gray: '#9AA1B2',
} as const;
export type IconColor = keyof typeof ICON_COLORS;

const n = (value: number): string => String(Math.round(value * 100) / 100);
export const circle = (x: number, y: number, r: number): string => `M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0z`;
export function box(x: number, y: number, w: number, h: number, r = 1): string {
  if (r === 0) return `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`;
  const corner = (right: number, down: number): string => `a${n(r)} ${n(r)} 0 0 1 ${n(right * r)} ${n(down * r)}`;
  return `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}${corner(1, 1)}v${n(h - 2 * r)}${corner(-1, 1)}h${n(2 * r - w)}${corner(-1, -1)}v${n(2 * r - h)}${corner(1, -1)}z`;
}
const at = (x: number, y: number, r: number, degrees: number): readonly [number, number] => [x + r * Math.cos((degrees * Math.PI) / 180), y + r * Math.sin((degrees * Math.PI) / 180)];
/** Part of a circle, clockwise from one angle to another. 0 is right and 90 is down. */
const arc = (x: number, y: number, r: number, from: number, to: number): string => `M${at(x, y, r, from).map(n).join(' ')}A${n(r)} ${n(r)} 0 ${to - from > 180 ? 1 : 0} 1 ${at(x, y, r, to).map(n).join(' ')}`;
const closed = (points: readonly (readonly [number, number])[]): string => `M${points.map((point) => point.map(n).join(' ')).join('L')}z`;
/** A small triangle around a place, that points up (0), right (90), down (180) or left (270), or between. */
function tri(x: number, y: number, turn = 0, half = 1.5, length = 2.4): string {
  const angle = ((turn - 90) * Math.PI) / 180;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return closed(([[length / 2, 0], [-length / 2, half], [-length / 2, -half]] as const).map(([u, v]) => [x + u * c - v * s, y + u * s + v * c]));
}
const gear = (x: number, y: number, outer: number, inner: number, teeth: number): string =>
  closed(Array.from({ length: teeth }, (_, tooth) => ([[inner, -14], [outer, -9], [outer, 9], [inner, 14]] as const).map(([r, by]) => at(x, y, r, (360 / teeth) * tooth - 90 + by))).flat());

const PAGE = 'l:M9.5 1.5H4A1.5 1.5 0 0 0 2.5 3v10A1.5 1.5 0 0 0 4 14.5h8a1.5 1.5 0 0 0 1.5-1.5V5.5z';
const FOLD = 'f:M9.6 2.1V5.4H12.9z';
const file = (...more: readonly string[]): readonly string[] => [PAGE, FOLD, ...more];
const LENS = 'l:M10.2 10.2l4 4';
const EYE = 'M1.5 8C3 5 5.3 3.5 8 3.5S13 5 14.5 8C13 11 10.7 12.5 8 12.5S3 11 1.5 8z';
const TRASH = 'M3.5 4.5l.7 8.6a1.5 1.5 0 0 0 1.5 1.4h4.6a1.5 1.5 0 0 0 1.5-1.4l.7-8.6';
const FOLDER = 'M1.5 12V3.5a1 1 0 0 1 1-1h3.2l1.8 2h6a1 1 0 0 1 1 1V12a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 12z';

const ICONS = {
  // Sheets: the tabs at the top, Settings and Export
  scene: ['amber', 'l:' + box(1.5, 2.5, 13, 11, 1.5), 'l:M1.5 10.5h13', 'f:M8 5.4L10.2 9.5H5.8z'],
  script: ['blue', 'l:M4.5 4.5L1.5 8l3 3.5M11.5 4.5l3 3.5-3 3.5', 'a:M9.5 2.5l-3 11'],
  physics: ['green', 'l:M1.5 13.5h13l-13-7z', 'w:' + circle(9.4, 5.4, 3), 'a:' + circle(9.4, 5.4, 3)],
  audio: ['violet', 'l:M1.5 6.5H4L7.5 3v10L4 9.5H1.5z', 'a:' + arc(7.5, 8, 3, -50, 50), 'a:' + arc(7.5, 8, 6, -50, 50)],
  assets: ['amber', 'l:' + FOLDER, 'f:M8 7.4l2.1 3.6H5.9z'],
  shaders: ['orange', 'l:' + circle(8, 8, 6.5), 'f:M12.4 4.6A5.5 5.5 0 0 1 4.6 12.4 8.5 8.5 0 0 0 12.4 4.6z'],
  settings: ['amber', 'l:' + gear(8, 8, 6.6, 5, 8), 'f:M8 6.6l1.4 2.4H6.6z'],
  export: ['amber', 'l:M5 6.5H4A1.5 1.5 0 0 0 2.5 8v5A1.5 1.5 0 0 0 4 14.5h7a1.5 1.5 0 0 0 1.5-1.5V8A1.5 1.5 0 0 0 11 6.5h-1', 'a:M7.5 10.5V4', 'f:' + tri(7.5, 3, 0, 1.8, 2.2)],
  // Tools: above the scene, the tile palette, and the steps of the Bones tool
  select: ['blue', 'w:M3.5 2.5l9.5 5-4.3 1.4L6.5 13z', 'l:M3.5 2.5l9.5 5-4.3 1.4L6.5 13z', 'f:M4.8 4.3L8 7.1 6.4 10z'],
  move: ['red', 'l:M8.5 5v7M5 8.5h7', 'f[green]:' + tri(8.5, 2.9, 0), 'f[green]:' + tri(8.5, 14.1, 180), 'f:' + tri(2.9, 8.5, 270), 'f:' + tri(14.1, 8.5, 90)],
  rotate: ['amber', 'l:' + arc(8, 8.5, 5.5, -30, 250), 'f:' + tri(7.7, 3, 95, 1.8, 2.6), 'f:' + circle(8, 8.5, 0.5)],
  scale: ['amber', 'w:' + box(1.5, 7.5, 7, 7, 1), 'a:' + box(1.5, 7.5, 7, 7, 1), 'l:M1.5 5V3A1.5 1.5 0 0 1 3 1.5h10A1.5 1.5 0 0 1 14.5 3v10a1.5 1.5 0 0 1-1.5 1.5h-2', 'f:M9 4h3v3z'],
  paint: ['leaf', 'l:M13.9 2.1a1.3 1.3 0 0 0-1.8 0L6.5 7.7l1.8 1.8 5.6-5.6a1.3 1.3 0 0 0 0-1.8z', 'f:M5.6 9.3l1.6 1.6c-.6 2-2.6 2.6-4.7 2.6 1.4-1 .9-3.4 3.1-4.2z'],
  collider: ['green', 'l:' + circle(8, 8.6, 2.5), 'a:M8 2.5L14 7l-2.3 6.5H4.3L2 7z', 'f:' + circle(8, 2.5, 0.75), 'f:' + circle(14, 7, 0.75), 'f:' + circle(11.7, 13.5, 0.75), 'f:' + circle(4.3, 13.5, 0.75), 'f:' + circle(2, 7, 0.75)],
  path: ['pink', 'l:M3 11.5C3 5 13 11 13 4.5', 'a:' + circle(3, 13, 1.5), 'f:' + tri(13, 3, 0, 1.6, 2.4)],
  bones: ['amber', 'l:M4.3 9.7L6 6.4l7.5-3.9-3.9 7.5-3.3 1.7z', 'a:' + circle(3.5, 12.5, 2), 'l:M4.9 11.1L13.5 2.5'],
  attach: ['amber', 'l:' + box(1.5, 1.5, 7, 7, 1.5), 'a:' + box(7.5, 7.5, 7, 7, 1.5), 'f:' + circle(8, 8, 1)],
  joint: ['amber', 'l:M7.5 1.5v3M7.5 10.5v3M1.5 7.5h3M10.5 7.5h3', 'a:' + circle(7.5, 7.5, 3), 'f:' + circle(7.5, 7.5, 0.5)],
  pose: ['amber', 'l:M8 6.5v4M8 10.5l-2.5 4M8 10.5l2.5 4M8 7.5l-4.5 2', 'a:M8 7.5l3-1L13 3', 'f:' + circle(13.2, 2.4, 0.7), 'l:' + circle(8, 4, 2)],
  pen: ['leaf', 'l:M11 2.5l2.5 2.5L6 12.5 2.5 13.5 3.5 10z', 'f:M3.4 11.6l1 1-1.3.3z', 'l:M9.2 4.3l2.5 2.5'],
  rectangle: ['leaf', 'w:' + box(2.5, 3.5, 11, 9, 1), 'l:M4.5 3.5h7M4.5 12.5h7M2.5 5.5v5M13.5 5.5v5', 'f:' + circle(2.5, 3.5, 0.6), 'f:' + circle(13.5, 3.5, 0.6), 'f:' + circle(2.5, 12.5, 0.6), 'f:' + circle(13.5, 12.5, 0.6)],
  fill: ['leaf', 'l:M7.5 2.5l5 5-5 5a1.4 1.4 0 0 1-2 0l-3-3a1.4 1.4 0 0 1 0-2z', 'w:M2.5 8.5h9L7.5 12.5h-2z', 'l:M7.5 2.5L6 1', 'f:M13.6 10.2c.8 1.3 1.1 1.9 1.1 2.4a1.1 1.1 0 0 1-2.2 0c0-.5.3-1.1 1.1-2.4z'],
  erase: ['pink', 'l:M6.5 13.5L2.6 9.6a1.4 1.4 0 0 1 0-2l5-5a1.4 1.4 0 0 1 2 0l3.8 3.8a1.4 1.4 0 0 1 0 2L8.5 13.5z', 'w:M5 5.1l6 6-2.5 2.4h-2L2.6 9.6a1.4 1.4 0 0 1 0-2z', 'a:M5 5.1l6 6', 'l:M6.5 13.5h7'],
  pick: ['leaf', 'l:M8.5 5L3.5 10v2.5H6l5-5', 'l:M7.5 4l4.5 4.5M9.7 6.2l2.6-2.6', 'l:M10.3 5.6l1.9-1.9a1.4 1.4 0 0 1 2 2l-2 1.9', 'f:M4 11.2L6.6 9.4 5.5 12H4z'],
  // The view: beside the tools, the View menu and the zoom of pictures
  fit: ['amber', 'l:M1.5 5V3A1.5 1.5 0 0 1 3 1.5h2M11 1.5h2A1.5 1.5 0 0 1 14.5 3v2M14.5 11v2a1.5 1.5 0 0 1-1.5 1.5h-2M5 14.5H3A1.5 1.5 0 0 1 1.5 13v-2', 'f:M8 5.6l2.6 4.6H5.4z'],
  snap: ['red', 'l:M2.5 2.5v5.5a5.5 5.5 0 0 0 11 0V2.5h-4V8a1.5 1.5 0 0 1-3 0V2.5z', 'f:M3 3h3v1.9H3zM10 3h3v1.9h-3z'],
  grid: ['amber', 'l:' + box(1.5, 1.5, 13, 13, 1.5), 'l:M5.5 1.5v13M10.5 1.5v13M1.5 5.5h13M1.5 10.5h13', 'f:M6.5 9.5V7L9 9.5z'],
  colliders: ['green', 'a:M8 1.5L9.43 2.534M10.6 3.38L11.9 4.32M13.07 5.166L14.5 6.2M14.5 6.2L13.95 7.806M13.5 9.12L13 10.58M12.55 11.89L12 13.5M12 13.5L10.24 13.5M8.8 13.5L7.2 13.5M5.76 13.5L4 13.5M4 13.5L3.45 11.89M3 10.58L2.5 9.12M2.05 7.806L1.5 6.2M1.5 6.2L2.93 5.166M4.1 4.32L5.4 3.38M6.57 2.534L8 1.5', 'L:M8 6.3l1.9 3.3H6.1z'],
  'zoom-in': ['amber', 'l:' + circle(6.5, 6.5, 5), LENS, 'a:M6.5 4.5v4M4.5 6.5h4'],
  'zoom-out': ['amber', 'l:' + circle(6.5, 6.5, 5), LENS, 'a:M4.5 6.5h4'],
  screen: ['blue', 'l:' + box(1.5, 2.5, 12, 9, 1.5), 'l:M7.5 11.5v3M5 14.5h5', 'f:M7.5 5.4l1.8 3.2H5.7z'],
  dock: ['amber', 'l:' + box(1.5, 2.5, 13, 11, 1.5), 'w:M1.5 9.5h13V12a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 12z', 'a:M1.5 9.5h13', 'f:' + tri(8, 6, 0, 1.4, 1.8)],
  fullscreen: ['amber', 'l:M5 1.5H3A1.5 1.5 0 0 0 1.5 3v2M11 14.5h2a1.5 1.5 0 0 0 1.5-1.5v-2', 'a:M9.5 6.5l3-3M6.5 9.5l-3 3', 'f:M11.6 2h2.4v2.4zM2 11.6V14h2.4z'],
  // Play and animate: the top bar, the play view, the timeline and the frames of animations
  play: ['amber', 'f:M4.5 3l8.5 5-8.5 5z'],
  pause: ['amber', 'f:M4 3h2.2v10H4zM9.8 3H12v10H9.8z'],
  step: ['amber', 'f:M3 3.6l6.8 4.4L3 12.4z', 'l:M12.5 3v10'],
  restart: ['amber', 'l:' + arc(8, 8.5, 5.5, -35, 245), 'f:' + tri(6.7, 3.2, 80, 1.8, 2.6), 'f:M7 6.8l2.9 1.7L7 10.2z'],
  stop: ['red', 'f:' + box(3.6, 3.6, 8.8, 8.8, 0.8)],
  record: ['red', 'l:' + circle(8, 8, 6), 'f:' + circle(8, 8, 2.8)],
  'to-start': ['amber', 'f:M12.8 3.6L6 8l6.8 4.4z', 'l:M3.5 3v10'],
  previous: ['amber', 'f:M10.5 4L5 8l5.5 4z'],
  next: ['amber', 'f:M5.5 4L11 8l-5.5 4z'],
  loop: ['amber', 'l:M13.5 8v1.5a3 3 0 0 1-3 3H5', 'l:M2.5 8V6.5a3 3 0 0 1 3-3H11', 'f:' + tri(11.8, 3.5, 90, 1.7, 2.2), 'f:' + tri(4.2, 12.5, 270, 1.7, 2.2)],
  'ping-pong': ['amber', 'l:M4.5 5.5h7M4.5 10.5h7', 'f:' + tri(12.6, 5.5, 90, 1.7, 2.2), 'f:' + tri(3.4, 10.5, 270, 1.7, 2.2)],
  once: ['amber', 'l:M2.5 7.5H9', 'f:' + tri(10.2, 7.5, 90, 1.7, 2.2), 'l:M13.5 3.5v8'],
  onion: ['blue', 'a:M5.5 10.5H3A1.5 1.5 0 0 1 1.5 9V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v2.5', 'w:' + box(1.5, 1.5, 9, 9, 1.5), 'l:' + box(5.5, 5.5, 9, 9, 1.5), 'L:M10 8.6l1.6 2.8H8.4z'],
  key: ['amber', 'f:M8 4.2L11.8 8 8 11.8 4.2 8z'],
  'key-empty': ['amber', 'l:M8 3.5L12.5 8 8 12.5 3.5 8z'],
  event: ['blue', 'l:M4.5 1.5v13', 'f:M5.2 3l7.3 3-7.3 3z'],
  curve: ['amber', 'l:M2.5 2v11.5H14', 'a:M4.5 11.5c4.5 0 3.5-8 8-8', 'f:' + circle(12.6, 3.5, 0.7)],
  outline: ['green', 'a:' + box(1.5, 2.5, 13, 11, 1.5), 'L:M6.3 5.2l4.6 2.8-4.6 2.8z'],
  frame: ['orange', 'l:' + box(1.5, 3.5, 13, 9, 1.5), 'l:M4.5 3.5v9M11.5 3.5v9', 'f:M8 6.4l1.2 2.6H6.8z'],
  // Edit: menus and the small buttons in lists and fields
  save: ['amber', 'l:M10.5 1.5H3A1.5 1.5 0 0 0 1.5 3v10A1.5 1.5 0 0 0 3 14.5h10a1.5 1.5 0 0 0 1.5-1.5V5.5z', 'l:M5.5 1.5V5h4.5V1.5', 'f:M8 8.3l2.2 3.7H5.8z'],
  undo: ['amber', 'l:M5 5.5h5a3.5 3.5 0 0 1 0 7H5.5', 'f:' + tri(3.6, 5.5, 270, 2, 2.4)],
  redo: ['amber', 'l:M11 5.5H6a3.5 3.5 0 0 0 0 7h4.5', 'f:' + tri(12.4, 5.5, 90, 2, 2.4)],
  cut: ['red', 'a:' + circle(4, 12, 1.9), 'a:' + circle(12, 12, 1.9), 'l:M5 10.4L11.5 1.5M11 10.4L4.5 1.5'],
  copy: ['amber', 'l:M9.5 5.5V3A1.5 1.5 0 0 0 8 1.5H3A1.5 1.5 0 0 0 1.5 3v5A1.5 1.5 0 0 0 3 9.5h2.5', 'l:' + box(5.5, 5.5, 8, 8, 1.5), 'f:M9.5 8.2l1.6 2.7H7.9z'],
  paste: ['amber', 'l:M10.5 2.5h.5A1.5 1.5 0 0 1 12.5 4v9a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 13V4A1.5 1.5 0 0 1 4 2.5h.5', 'l:' + box(4.5, 1.5, 6, 2, 0.8), 'a:M7.5 6.5v3', 'f:' + tri(7.5, 10.8, 180, 2, 2.4)],
  duplicate: ['amber', 'l:M9.5 5.5V3A1.5 1.5 0 0 0 8 1.5H3A1.5 1.5 0 0 0 1.5 3v5A1.5 1.5 0 0 0 3 9.5h2.5', 'l:' + box(5.5, 5.5, 8, 8, 1.5), 'a:M9.5 7.5v4M7.5 9.5h4'],
  delete: ['red', 'l:' + TRASH, 'l:M2.5 4.5h11M6 4.5V3a1.5 1.5 0 0 1 1.5-1.5h1A1.5 1.5 0 0 1 10 3v1.5', 'a:M6.5 7.5v4M9.5 7.5v4'],
  rename: ['amber', 'l:M4.5 4.5H3A1.5 1.5 0 0 0 1.5 6v3A1.5 1.5 0 0 0 3 10.5h1.5M10.5 4.5H12A1.5 1.5 0 0 1 13.5 6v3a1.5 1.5 0 0 1-1.5 1.5h-1.5', 'a:M6 1.5h.5l1 .8 1-.8H9M7.5 2.3v10.4M6 13.5h.5l1-.8 1 .8H9'],
  'select-all': ['blue', 'a:M1.5 4V3A1.5 1.5 0 0 1 3 1.5h1M6.5 1.5h3M12 1.5h1A1.5 1.5 0 0 1 14.5 3v1M14.5 6.5v3M14.5 12v1a1.5 1.5 0 0 1-1.5 1.5h-1M9.5 14.5h-3M4 14.5H3A1.5 1.5 0 0 1 1.5 13v-1M1.5 9.5v-3', 'l:' + box(4.5, 4.5, 7, 7, 1)],
  add: ['amber', 'l:M8.5 3v11M3 8.5h11'],
  close: ['amber', 'l:M4 4l8 8M12 4l-8 8'],
  check: ['amber', 'l:M3 8.5l3.5 3.5L13 4.5'],
  more: ['amber', 'L:' + circle(3.5, 8, 0.7), 'L:' + circle(8, 8, 0.7), 'L:' + circle(12.5, 8, 0.7)],
  search: ['amber', 'l:' + circle(6.5, 6.5, 5), LENS],
  unfold: ['gray', 'f:M5 6.3h6L8 10.5z'],
  fold: ['gray', 'f:M6.3 5v6L10.5 8z'],
  up: ['amber', 'l:M7.5 12.5V5', 'f:' + tri(7.5, 3.8, 0, 2, 2.4)],
  down: ['amber', 'l:M7.5 2.5v7.5', 'f:' + tri(7.5, 11.2, 180, 2, 2.4)],
  back: ['amber', 'l:M13.5 7.5H5', 'f:' + tri(3.8, 7.5, 270, 2, 2.4)],
  'go-to': ['amber', 'l:M7 3.5H4A1.5 1.5 0 0 0 2.5 5v7A1.5 1.5 0 0 0 4 13.5h7a1.5 1.5 0 0 0 1.5-1.5V9', 'a:M7.5 8.5l4.5-4.5', 'f:M10.2 2.5h3.3v3.3z'],
  reset: ['amber', 'l:' + arc(8, 8.5, 5.5, -145, 150), 'f:' + tri(3.3, 4.8, 235, 1.8, 2.6)],
  range: ['amber', 'l:M1.5 3.5v8M13.5 3.5v8M5 7.5h5', 'f:' + tri(4.6, 7.5, 270, 1.5, 1.8), 'f:' + tri(10.4, 7.5, 90, 1.5, 1.8)],
  lock: ['amber', 'l:' + box(3.5, 7.5, 8, 7, 1.5), 'l:M5.5 7.5V4.5a2 2 0 0 1 4 0v3', 'f:M7.5 9.7L8.8 12H6.2z'],
  unlock: ['gray', 'l:' + box(3.5, 7.5, 8, 7, 1.5), 'l:M5.5 7.5V3.5a2 2 0 0 1 3.9-.5', 'a:M7.5 10v2'],
  shown: ['blue', 'l:' + EYE, 'f:' + circle(8, 8, 1.6)],
  hidden: ['gray', 'l:M1.5 7C3 9.5 5.3 11 8 11s5-1.5 6.5-4', 'l:M3.6 9.3L2.2 11M8 11v2.2M12.4 9.3l1.4 1.7'],
  wire: ['blue', 'l:' + circle(3.5, 11.5, 2), 'l:' + circle(12.5, 4.5, 2), 'a:M5.5 11.5c4 0 1-7 5-7'],
  tidy: ['amber', 'l:M2.5 3.5h11M2.5 9.5h11', 'a:M5.5 6.5h8M5.5 12.5h8', 'f:' + tri(3, 6.5, 90, 1, 1.3), 'f:' + tri(3, 12.5, 90, 1, 1.3)],
  download: ['amber', 'l:M1.5 10.5V12A1.5 1.5 0 0 0 3 13.5h9a1.5 1.5 0 0 0 1.5-1.5v-1.5', 'a:M7.5 2v5', 'f:' + tri(7.5, 8.6, 180, 2.2, 2.6)],
  import: ['amber', 'l:M1.5 10.5V12A1.5 1.5 0 0 0 3 13.5h9a1.5 1.5 0 0 0 1.5-1.5v-1.5', 'a:M7.5 10V5', 'f:' + tri(7.5, 3.4, 0, 2.2, 2.6)],
  commands: ['amber', 'l:' + box(1.5, 2.5, 13, 11, 1.5), 'l:M1.5 6.5h13M4.5 9.5h7M4.5 11.5h4', 'f:' + tri(4.3, 4.5, 90, 0.9, 1.2)],
  shortcuts: ['amber', 'l:' + box(1.5, 3.5, 13, 9, 1.5), 'l:M4 6.5h.01M6.5 6.5h.01M9 6.5h.01M12 6.5h.01M4 9.5h.01M12 9.5h.01', 'a:M6.5 9.5h3'],
  // States: the status bar, messages and marks in scripts
  saved: ['green', 'a:' + circle(7.5, 7.5, 6), 'a:M4.7 7.7l2 2L10.3 5.7'],
  saving: ['gray', 'l:' + circle(7.5, 7.5, 6), 'a:M7.5 4v3.5L10 9'],
  unsaved: ['amber', 'a:' + circle(7.5, 7.5, 6), 'f:' + circle(7.5, 7.5, 2)],
  error: ['red', 'w:M5.5 1.5h5l4 4v5l-4 4h-5l-4-4v-5z', 'a:M5.5 1.5h5l4 4v5l-4 4h-5l-4-4v-5z', 'a:M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4'],
  warning: ['amber', 'w:M7.5 1.5L13.5 12.5h-12z', 'a:M7.5 1.5L13.5 12.5h-12z', 'a:M7.5 5.5v2.5', 'f:' + circle(7.5, 10.2, 0.2)],
  info: ['blue', 'a:' + circle(7.5, 7.5, 6), 'a:M7.5 7v4', 'f:' + circle(7.5, 4.5, 0.2)],
  fix: ['green', 'l:M2.5 13.5l7-7', 'f:M11 1.7l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4L7.7 5l2.4-.9z', 'a:M4.5 2.5v2M3.5 3.5h2M12.5 10.5v2M11.5 11.5h2'],
  live: ['green', 'f:' + circle(8, 8, 1.5), 'a:' + arc(8, 8, 4, -45, 45), 'a:' + arc(8, 8, 4, 135, 225), 'a:' + arc(8, 8, 6.5, -45, 45), 'a:' + arc(8, 8, 6.5, 135, 225)],
  // Files: the file browser. Images still show themselves
  'file-image': ['orange', ...file('a:M4.5 12.5l2.5-3.5 1.5 2 1-1.2 2 2.7')],
  'file-sheet': ['orange', ...file('a:' + box(4.5, 7.5, 7, 5, 0.5), 'a:M6.5 7.5v5M9.5 7.5v5M4.5 9.5h7')],
  'file-scene': ['amber', ...file('a:M4.5 12.5h7', 'f:M8 8.3l1.7 2.7H6.3z')],
  'file-prefab': ['leaf', ...file('a:M7.5 7l3 1.5v3l-3 1.5-3-1.5v-3zM4.5 8.5l3 1.5 3-1.5M7.5 10v3')],
  'file-ts': ['blue', ...file('a:M4 8.5h3M5.5 8.5v4', 'a:M11.7 8.5h-1.2a1 1 0 0 0 0 2h.3a1 1 0 0 1 0 2H9.5')],
  'file-js': ['amber', ...file('a:M7 8.5v2.75a1.25 1.25 0 0 1-2.5 0', 'a:M11.7 8.5h-1.2a1 1 0 0 0 0 2h.3a1 1 0 0 1 0 2H9.5')],
  'file-coffee': ['orange', ...file('a:M4.5 8.5h5V11A1.5 1.5 0 0 1 8 12.5H6A1.5 1.5 0 0 1 4.5 11zM9.5 9h.75a1 1 0 0 1 0 2H9.5')],
  'file-dart': ['teal', ...file('a:M4.5 8.5h.8a2 2 0 0 1 0 4h-.8z', 'a:M9 12.5l1.5-4 1.5 4M9.6 11.5h1.8')],
  'file-shader': ['orange', ...file('a:' + circle(8, 10, 2.8), 'f:M9.8 8.9A2.3 2.3 0 0 1 6.9 11.8 3.5 3.5 0 0 0 9.8 8.9z')],
  'file-sound': ['violet', ...file('a:M4.5 9.5v1.5M6.5 8v4.5M8.5 9v2.5M10.5 7.5v5M12 9.7v1')],
  'file-font': ['pale', ...file('a:M5 12.5l3-6 3 6M6 10.5h4')],
  'file-tilemap': ['leaf', ...file('w:M4.5 7.5h2v2h-2zM9.5 7.5h2v2h-2zM6.5 9.5h3v3h-3z', 'a:' + box(4.5, 7.5, 7, 5, 0), 'a:M6.5 7.5v5M9.5 7.5v5M4.5 9.5h7')],
  'file-json': ['leaf', ...file('a:M6.5 7.5a1 1 0 0 0-1 1v.7a.8.8 0 0 1-.8.8.8.8 0 0 1 .8.8v.7a1 1 0 0 0 1 1M9.5 7.5a1 1 0 0 1 1 1v.7a.8.8 0 0 0 .8.8.8.8 0 0 0-.8.8v.7a1 1 0 0 1-1 1')],
  'file-text': ['gray', ...file('a:M4.5 8.5h7M4.5 10.5h7M4.5 12.5h4')],
  'file-other': ['gray', ...file()],
  folder: ['amber', 'l:' + FOLDER, 'a:M1.5 6.5h13'],
  zip: ['amber', 'l:' + FOLDER, 'a:M8 6.5h1M9 8h1M8 9.5h1M9 11h1M8 12.5h1'],
  // Nodes and components: the tree and the inspector, in place of the colored squares
  node: ['gray', 'a:' + circle(7.5, 7.5, 3), 'a:M7.5 1.5v3M7.5 10.5v3M1.5 7.5h3M10.5 7.5h3'],
  prefab: ['leaf', 'w:M7.5 1.5l6 3v7l-6 3-6-3v-7z', 'a:M7.5 1.5l6 3v7l-6 3-6-3v-7zM1.5 4.5l6 3 6-3M7.5 7.5v7'],
  'node-script': ['blue', 'a:M4.5 4.5L1.5 8l3 3.5M11.5 4.5l3 3.5-3 3.5M9.5 2.5l-3 11'],
  sprite: ['orange', 'w:' + box(1.5, 2.5, 13, 11, 1.5), 'a:' + box(1.5, 2.5, 13, 11, 1.5), 'f:M6.5 7.2l2.7 4H3.8z', 'a:' + circle(11, 6, 1.2)],
  text: ['orange', 'a:M2.5 4.5v-2h10v2M7.5 2.5v11M5.5 13.5h4'],
  drawing: ['orange', 'a:M1.5 12.5c2-6 4-6 4-3s2 3 3 .5', 'w:M13 2l1.5 1.5-5 6-2 .5.5-2z', 'a:M12.7 1.8l1.7 1.7-4.9 6-2.2.7.5-2.2z'],
  animator: ['orange', 'w:' + box(1.5, 2.5, 13, 11, 1.5), 'a:' + box(1.5, 2.5, 13, 11, 1.5), 'a:M4.5 2.5v11M11.5 2.5v11M1.5 5.5h3M1.5 10.5h3M11.5 5.5h3M11.5 10.5h3', 'f:M7 6.5L9.5 8 7 9.5z'],
  tilemap: ['leaf', 'w:M1.5 3A1.5 1.5 0 0 1 3 1.5h4.5v6h-6zM7.5 7.5h6V12a1.5 1.5 0 0 1-1.5 1.5H7.5z', 'a:' + box(1.5, 1.5, 12, 12, 1.5), 'a:M7.5 1.5v12M1.5 7.5h12'],
  particles: ['pale', 'f:' + tri(7.5, 8, 0, 1.5, 2.4), 'f:' + tri(3.5, 4.5, 315, 1, 1.7), 'f:' + tri(12.5, 4, 45, 1, 1.7), 'f:' + tri(3.5, 12.5, 225, 0.8, 1.4), 'f:' + tri(12.8, 12.3, 135, 1, 1.7), 'a:M7.5 1.5v2M7.5 12.5V14'],
  trail: ['pale', 'w:M1.5 13.5C5 13.5 8 10.5 9.8 5.5l2.8 2C10 11 6 13.5 1.5 13.5z', 'a:M1.5 13.5C5 13.5 8 10.5 9.7 6M1.5 13.5c5 0 9-2.5 10.8-5.5', 'a:' + circle(12, 4.5, 2.5)],
  parallax: ['blue', 'a:M1.5 8.5L5 4l3 3.5', 'w:M1.5 13.5L8.5 5.5 14.5 13.5z', 'a:M1.5 13.5l7-8 6 8z', 'a:' + circle(12, 3.5, 1.3)],
  light: ['amber', 'w:M5 6.5L1.5 13.5h12L10 6.5z', 'a:M5 5.5h5M7.5 1.5V3M5 5.5a2.5 2.5 0 0 1 5 0', 'a:M4.5 7.5l-3 6M10.5 7.5l3 6M7.5 8v2M7.5 12v1.5'],
  occluder: ['amber', 'w:M7.5 2L14.5 9v5.5H7L2 9.5h5.5z', 'a:M7.5 2l7 7v5.5H7L2 9.5', 'f:' + box(2, 2, 5.5, 7.5, 0.6)],
  camera: ['violet', 'w:' + box(1.5, 4.5, 9, 8, 1.5), 'a:' + box(1.5, 4.5, 9, 8, 1.5), 'f:M14 6v5l-2.5-2.5z'],
  body: ['green', 'w:' + circle(7.5, 9, 4), 'a:' + circle(7.5, 9, 4), 'a:M2.5 14.5h10M3.5 1.5V4M7.5 1.5v1.3M11.5 1.5V4'],
  mover: ['green', 'w:' + box(2.5, 1.5, 6, 12, 3), 'a:' + box(2.5, 1.5, 6, 12, 3), 'a:M10.5 7.5h1.5', 'f:' + tri(13.2, 7.5, 90, 1.7, 2.2)],
  wall: ['green', 'w:' + box(1.5, 3.5, 13, 8, 1), 'a:' + box(1.5, 3.5, 13, 8, 1), 'a:M1.5 7.5h13M5.5 3.5v4M10.5 7.5v4'],
  trigger: ['green', 'a:M1.5 4V3A1.5 1.5 0 0 1 3 1.5h1M6.5 1.5h3M12 1.5h1A1.5 1.5 0 0 1 14.5 3v1M14.5 6.5v3M14.5 12v1a1.5 1.5 0 0 1-1.5 1.5h-1M9.5 14.5h-3M4 14.5H3A1.5 1.5 0 0 1 1.5 13v-1M1.5 9.5v-3', 'f:' + tri(9.7, 7.5, 90, 2, 2.6), 'a:M4.5 7.5h3.5'],
  emitter: ['violet', 'w:M1.5 6.5H4L7.5 3v10L4 9.5H1.5z', 'a:M1.5 6.5H4L7.5 3v10L4 9.5H1.5z', 'a:' + arc(7.5, 8, 3, -50, 50), 'a:' + arc(7.5, 8, 6, -50, 50)],
  pointer: ['blue', 'a:M5 11.5H3A1.5 1.5 0 0 1 1.5 10V3A1.5 1.5 0 0 1 3 1.5h9A1.5 1.5 0 0 1 13.5 3v2.5', 'f:M7 6.5l7 2.8-3 1.2-1.2 3z'],
  navmesh: ['teal', 'w:M1.5 4.5L7 1.5l7.5 4-2 8.5L4 13.5z', 'a:M1.5 4.5L7 1.5l7.5 4-2 8.5L4 13.5zM7 1.5L8.5 8 1.5 4.5M14.5 5.5l-6 2.5L12.5 14M8.5 8L4 13.5'],
  agent: ['violet', 'w:' + box(3.5, 3.5, 5, 5, 1), 'a:' + box(3.5, 3.5, 5, 5, 1), 'a:M6 12.5h5a1.5 1.5 0 0 0 1.5-1.5V6.5', 'a:' + circle(12.5, 4.5, 2), 'f:' + tri(3.3, 12.5, 90, 1.8, 2.6)],
  'path-node': ['pink', 'a:M3 11.5C3 5 13 11 13 4.5', 'a:' + circle(3, 13, 1.5), 'a:' + circle(13, 3, 1.5)],
  follower: ['pink', 'a:M1.5 12.5h13', 'f:' + circle(2, 12.5, 0.7), 'f:' + circle(14, 12.5, 0.7), 'w:M5 3l6.5 3.7L5 10.4z', 'a:M5 3l6.5 3.7L5 10.4z'],
  timeline: ['pink', 'a:M1.5 3.5h13M1.5 7.5h13M1.5 11.5h13', 'f:' + tri(4.5, 3.5, 180, 1.5, 2), 'f:M10.5 5.8l1.7 1.7-1.7 1.7-1.7-1.7z', 'f:M5.5 9.8l1.7 1.7-1.7 1.7-1.7-1.7z'],
  'camera-texture': ['violet', 'a:' + box(1.5, 1.5, 13, 13, 1.5), 'w:' + box(1.5, 1.5, 13, 13, 1.5), 'a:' + box(3.5, 5.5, 6, 5, 1), 'f:M12 6.3v3.4L10.7 8z'],
  // Shapes of bodies: the Physics sheet and the inspector
  'shape-box': ['green', 'w:' + box(2.5, 2.5, 11, 11, 0), 'a:' + box(2.5, 2.5, 11, 11, 0)],
  'shape-circle': ['green', 'w:' + circle(7.5, 7.5, 6), 'a:' + circle(7.5, 7.5, 6), 'a:M7.5 7.5h6'],
  'shape-capsule': ['green', 'w:' + box(4.5, 1.5, 7, 13, 3.5), 'a:' + box(4.5, 1.5, 7, 13, 3.5)],
  'shape-polygon': ['green', 'w:M8 1.5L14.5 6.2 12 13.5H4L1.5 6.2z', 'a:M8 1.5L14.5 6.2 12 13.5H4L1.5 6.2z'],
  'shape-chain': ['green', 'a:M2 11.5L5.5 5l4 5.5L14 4', 'f:' + circle(2, 11.5, 0.8), 'f:' + circle(5.5, 5, 0.8), 'f:' + circle(9.5, 10.5, 0.8), 'f:' + circle(14, 4, 0.8)],
  // Interface elements: the list of nodes to add, and the tree
  'ui-label': ['blue', 'l:M3 12.5l3.5-9h1l3.5 9M4.3 9.5h5.4', 'a:M13.5 3.5v9'],
  'ui-button': ['blue', 'l:M6 10.5H3A1.5 1.5 0 0 1 1.5 9V5A1.5 1.5 0 0 1 3 3.5h10A1.5 1.5 0 0 1 14.5 5v2', 'l:M4.5 7h4', 'f:M8.5 8.2l5.5 2.2-2.3 1-1 2.3z'],
  'ui-picture': ['blue', 'l:' + box(1.5, 2.5, 13, 11, 1.5), 'f:M6.5 7.2l2.7 4H3.8z', 'l:' + circle(11, 6, 1.2)],
  'ui-panel': ['blue', 'l:' + box(1.5, 2.5, 13, 11, 1.5), 'w:' + box(1.5, 2.5, 13, 11, 1.5), 'a:M1.5 5.5h13'],
  'ui-row': ['blue', 'l:' + box(1.5, 3.5, 13, 9, 1.5), 'f:M4 6.5h1v3H4zM7.5 6.5h1v3h-1zM11 6.5h1v3h-1z'],
  'ui-column': ['blue', 'l:' + box(3.5, 1.5, 9, 13, 1.5), 'f:M6.5 4h3v1h-3zM6.5 7.5h3v1h-3zM6.5 11h3v1h-3z'],
  'ui-grid': ['blue', 'l:' + box(1.5, 1.5, 13, 13, 1.5), 'f:M4.5 4.5H6V6H4.5zM10 4.5h1.5V6H10zM4.5 10H6v1.5H4.5zM10 10h1.5v1.5H10z'],
  'ui-scroll': ['blue', 'l:' + box(1.5, 1.5, 13, 13, 1.5), 'l:M4 4.5h4M4 7.5h4M4 10.5h4', 'f:' + tri(11.5, 4.5, 0, 1, 1.2), 'f:' + tri(11.5, 11.5, 180, 1, 1.2), 'a:M11.5 7v2'],
  'ui-toggle': ['blue', 'l:' + box(1.5, 4.5, 13, 7, 3.5), 'f:' + circle(11, 8, 1.7)],
  'ui-slider': ['blue', 'l:M1.5 8.5h5M12 8.5h2.5', 'a:M9.2 5L12 10.5H6.5z', 'w:M9.2 5L12 10.5H6.5z'],
  'ui-progress': ['blue', 'l:' + box(1.5, 5.5, 13, 5, 2), 'f:' + box(4, 7.8, 4.5, 0.4, 0.2)],
  'ui-input': ['blue', 'l:' + box(1.5, 4.5, 13, 7, 1.5), 'a:M4.5 6.5v3', 'l:M7 8h.01M9.5 8h.01M12 8h.01'],
  // Audio, input and settings: the mixer, key bindings, the dock and the sections of the settings
  muted: ['red', 'l:M1.5 6.5H4L7.5 3v10L4 9.5H1.5z', 'a:M10.5 6l4 4M14.5 6l-4 4'],
  solo: ['violet', 'l:M2.5 10V8a5.5 5.5 0 0 1 11 0v2', 'a:' + box(1.5, 9.5, 3, 4, 1), 'a:' + box(11.5, 9.5, 3, 4, 1), 'w:' + box(1.5, 9.5, 3, 4, 1), 'w:' + box(11.5, 9.5, 3, 4, 1)],
  bus: ['violet', 'l:M3.5 1.5V5M3.5 9.5v4M7.5 1.5v7M7.5 12.5v1M11.5 1.5V3M11.5 7.5v6', 'f:' + tri(3.5, 7, 0, 1.4, 2.2), 'f:' + tri(7.5, 10.5, 0, 1.4, 2.2), 'f:' + tri(11.5, 5.2, 0, 1.4, 2.2)],
  effect: ['violet', 'l:M1.5 8.5h2l1.5-4 3 8', 'a:M8 12.5l2-6 1.5 2h3', 'a:M12.5 1v3M11 2.5h3'],
  normalize: ['violet', 'l:M1.5 2.5h12M1.5 12.5h12', 'a:M3.5 6.5v2M5.5 5v5M7.5 6v3M9.5 4.5v6M11.5 6.5v2'],
  trim: ['violet', 'l:M3.5 1.5v12M11.5 1.5v12', 'a:M5.5 6.5v2M7.5 4.5v6M9.5 6v3', 'f:' + tri(1.5, 7.5, 90, 1.3, 1.7), 'f:' + tri(13.5, 7.5, 270, 1.3, 1.7)],
  tempo: ['violet', 'l:M5.5 1.5h5l2.5 13H3zM3.7 11h8.6', 'a:M8 11l4.5-6.5'],
  keyboard: ['amber', 'l:' + box(1.5, 1.5, 13, 13, 2), 'l:M4.5 11.5h7', 'f:M8 5l1.7 3H6.3z'],
  mouse: ['amber', 'l:' + box(3.5, 1.5, 8, 13, 4), 'l:M3.5 6.5h8', 'w:M7.5 1.5a4 4 0 0 0-4 4v1h4z', 'a:M7.5 1.5v5'],
  gamepad: ['amber', 'l:M5 4.5h6a3.5 3.5 0 0 1 3.3 2.7l.9 4a1.7 1.7 0 0 1-3 1.3L10.5 10.5h-5l-1.7 2a1.7 1.7 0 0 1-3-1.3l.9-4A3.5 3.5 0 0 1 5 4.5z', 'l:M5.5 6.2v2.6M4.2 7.5h2.6', 'f:' + tri(10.7, 7.3, 0, 1, 1.5)],
  stick: ['amber', 'l:M2.5 13.5h10M7.5 13.5v-6', 'a:' + circle(7.5, 5, 2.5), 'f:' + tri(2.3, 5, 270, 1.2, 1.5), 'f:' + tri(12.7, 5, 90, 1.2, 1.5)],
  layers: ['amber', 'w:M8 1.5l6.5 3.5L8 8.5 1.5 5z', 'a:M8 1.5l6.5 3.5L8 8.5 1.5 5z', 'l:M1.5 8L8 11.5 14.5 8M1.5 11L8 14.5 14.5 11'],
  general: ['amber', 'l:M1.5 4.5h6M12 4.5h2.5M1.5 11.5H4M8.5 11.5h6', 'a:' + circle(9.75, 4.5, 2), 'a:' + circle(6.25, 11.5, 2)],
  editor: ['amber', 'l:' + box(1.5, 2.5, 13, 11, 1.5), 'l:M5.5 2.5v11M5.5 9.5h9', 'f:M10 4.6l1.5 2.6H8.5z'],
  console: ['green', 'l:' + box(1.5, 2.5, 13, 11, 1.5), 'a:M4.5 6L7 8l-2.5 2', 'l:M8.5 10.5h3'],
  profiler: ['green', 'l:M2.5 1.5V12A1.5 1.5 0 0 0 4 13.5h10.5', 'a:M5 10.5l2.5-4 2.5 2.5 4-6.5'],
  tiles: ['leaf', 'l:' + box(1.5, 1.5, 5, 5, 1), 'l:' + box(9.5, 1.5, 5, 5, 1), 'l:' + box(1.5, 9.5, 5, 5, 1), 'w:' + box(9.5, 9.5, 5, 5, 1), 'a:' + box(9.5, 9.5, 5, 5, 1)],
  // Projects page: the first page of the editor
  projects: ['amber', 'l:' + box(1.5, 2.5, 5, 4, 1), 'l:' + box(9.5, 2.5, 5, 4, 1), 'l:' + box(1.5, 9.5, 5, 4, 1), 'a:' + box(9.5, 9.5, 5, 4, 1), 'w:' + box(9.5, 9.5, 5, 4, 1)],
  'new-project': ['amber', 'l:M14.5 7.5V4A1.5 1.5 0 0 0 13 2.5H3A1.5 1.5 0 0 0 1.5 4v8A1.5 1.5 0 0 0 3 13.5h5', 'a:M11.5 9v5M9 11.5h5', 'f:M6.5 5.5l1.7 3H4.8z'],
  'open-folder': ['amber', 'l:M13.5 6.5v-1a1 1 0 0 0-1-1h-5l-1.8-2H2.5a1 1 0 0 0-1 1v9', 'w:M4 6.5h10.5l-2 7h-11z', 'a:M4 6.5h10.5l-2 7h-11z'],
  category: ['amber', 'l:M1.5 7V2.5a1 1 0 0 1 1-1H7L14.5 9 9 14.5z', 'f:' + circle(4.7, 4.7, 0.8)],
  sort: ['amber', 'l:M2.5 3.5h7M2.5 8h5M2.5 12.5h3', 'a:M12.5 3v8', 'f:' + tri(12.5, 12.2, 180, 1.7, 2.2)],
  picture: ['amber', 'l:' + box(1.5, 2.5, 13, 11, 1.5), 'l:M1.5 11.5l4-4 3 3 2-2 4 4', 'f:' + circle(10.5, 5.7, 0.8)],
  crop: ['amber', 'l:M4.5 1.5v8a2 2 0 0 0 2 2h8', 'l:M1.5 4.5h8a2 2 0 0 1 2 2v8', 'f:M6.5 9.5V7L9 9.5z'],
  restore: ['green', 'l:' + TRASH, 'l:M2.5 4.5h11', 'a:M7.5 12V9M8.5 12V9', 'f:' + tri(8, 7.8, 0, 1.8, 2)],
  credits: ['pink', 'l:M8 13.5C3.5 10.5 1.5 8.3 1.5 5.7A3.2 3.2 0 0 1 8 4.8a3.2 3.2 0 0 1 6.5.9c0 2.6-2 4.8-6.5 7.8z', 'f:M8 7l1.5 2.6H6.5z'],
} as const satisfies Readonly<Record<string, readonly [IconColor, ...string[]]>>;

export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as readonly IconName[];

interface Layer { readonly d: string; /** Null is the color of the text. */ readonly color: IconColor | null; readonly isLine: boolean; readonly isFilled: boolean }

const layers = new Map<IconName, readonly Layer[]>();
function layersOf(name: IconName): readonly Layer[] {
  let all = layers.get(name);
  if (all === undefined) {
    const [color, ...rest] = ICONS[name] as readonly [IconColor, ...string[]];
    layers.set(name, all = rest.map((layer) => {
      const [, kind, own, d] = /^([lLafw])(?:\[(\w+)\])?:(.+)$/.exec(layer)!;
      return { d: d!, color: kind === 'l' || kind === 'L' ? null : ((own as IconColor | undefined) ?? color), isLine: kind !== 'w', isFilled: 'Lfw'.includes(kind!) };
    }));
  }
  return all;
}

const drawn = new Map<IconName, string>();
/** What goes into an svg element of 16 × 16 units. `--tint` in the styles around it makes all of an icon one color. Filled shapes get a thin line of their own color, so that their corners are a little round. */
export function drawingOf(name: IconName): string {
  let paths = drawn.get(name);
  if (paths === undefined) {
    drawn.set(name, paths = layersOf(name).map(({ d, color, isLine, isFilled }) => {
      const paint = color === null ? 'currentColor' : `var(--tint,${ICON_COLORS[color]})`;
      return `<path d="${d}"${isLine ? ` stroke="${paint}"` : ''}${isFilled ? ` fill="${paint}"` : ''}${isLine ? '' : ' fill-opacity=".2"'}/>`;
    }).join(''));
  }
  return paths;
}

/** Draws an icon around a place on a canvas. `tint` takes the place of its colors. */
export function drawIcon(context: CanvasRenderingContext2D, name: IconName, x: number, y: number, tint?: string): void {
  context.save();
  context.translate(Math.round(x) - 8, Math.round(y) - 8);
  context.lineWidth = 1;
  context.lineCap = context.lineJoin = 'round';
  for (const { d, color, isLine, isFilled } of layersOf(name)) {
    const path = new Path2D(d);
    context.strokeStyle = context.fillStyle = color === null ? '#E6E8EE' : (tint ?? ICON_COLORS[color]);
    context.globalAlpha = isLine ? 1 : 0.2;
    if (isFilled) context.fill(path);
    if (isLine) context.stroke(path);
  }
  context.restore();
}
export const colorOfIcon = (name: IconName): string => ICON_COLORS[ICONS[name][0]];
