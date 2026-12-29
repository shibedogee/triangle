/** What the script editor asks its worker. Places count letters from the start of the file. */

export interface Range { readonly from: number; readonly to: number }
export interface TextEdit extends Range { readonly text: string }
export interface Problem extends Range {
  readonly message: string;
  /** Of TypeScript, or 0 for CoffeeScript's own. */
  readonly code: number;
  readonly severity: 'error' | 'warning' | 'info';
  readonly fixable: boolean;
  /** What puts it right with one click, such as "Change to 'jump'". */
  readonly fix?: string;
}
export interface Completion { readonly name: string; readonly kind: string; readonly sort: string; readonly insert?: string; readonly source?: string; readonly data?: unknown }
export interface Hover extends Range { readonly signature: string; readonly docs: string }
export interface Found extends Range { readonly path: string; readonly line: number; readonly text: string }
export type Definition = Found;
export interface Signature { readonly before: string; readonly parameters: readonly string[]; readonly after: string; readonly active: number; readonly docs: string }
export interface OutlineEntry { readonly name: string; readonly kind: string; readonly depth: number; readonly line: number; readonly from: number }
export interface Fix { readonly title: string; readonly edits: readonly TextEdit[] }

/** A name in a script that belongs to Incline. */
export interface ApiName extends Range { readonly kind: 'class' | 'function' | 'property' }

export interface Asked {
  start: { input: [types: Readonly<Record<string, string>>]; output: null };
  /** The text of scripts by path. Null for one that is gone. */
  update: { input: [changed: Readonly<Record<string, string | null>>]; output: null };
  clear: { input: []; output: null };
  check: { input: [path: string]; output: readonly Problem[] };
  complete: { input: [path: string, at: number]; output: { readonly list: readonly Completion[]; readonly isMember: boolean } };
  details: { input: [path: string, at: number, name: string, source?: string, data?: unknown]; output: { readonly signature: string; readonly docs: string; readonly edits: readonly TextEdit[] } | null };
  /** The names of Incline in a script. Nothing is known about what is `unread` because of a mistake. */
  api: { input: [path: string]; output: { readonly names: readonly ApiName[]; readonly unread: readonly Range[] } };
  /** What comments say about fields that a script's default class has, or gets from the one that it extends. */
  fieldDocs: { input: [path: string, names: readonly string[]]; output: Readonly<Record<string, string>> };
  hover: { input: [path: string, at: number]; output: Hover | null };
  definition: { input: [path: string, at: number]; output: readonly Definition[] };
  references: { input: [path: string, at: number]; output: readonly Found[] };
  signature: { input: [path: string, at: number]; output: Signature | null };
  outline: { input: [path: string]; output: readonly OutlineEntry[] };
  /** Null if a mistake keeps the script from being read. */
  format: { input: [path: string]; output: readonly TextEdit[] | null };
  fixes: { input: [path: string, from: number, to: number, code: number]; output: readonly Fix[] };
  /** The text of one of Incline's own type files. */
  typeFile: { input: [name: string]; output: string | null };
}

export type Answer = { readonly id: number; readonly value: unknown } | { readonly id: number; readonly error: string };
