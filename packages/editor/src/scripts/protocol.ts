/** What the script editor asks its worker. Places count letters from the start of the file. */
import type { ForeignScript } from '@triangle/scripts/dart';

export interface Range { readonly from: number; readonly to: number }
export interface TextEdit extends Range { readonly text: string }
export interface Problem extends Range {
  readonly message: string;
  /** A number of TypeScript, a word of Dart, or 0 for what the engine and CoffeeScript say themselves. */
  readonly code: number | string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly fixable: boolean;
  /** What puts it right with one click, such as "Change to 'jump'". */
  readonly fix?: string;
}
export interface Completion { readonly name: string; readonly kind: string; readonly sort: string; readonly insert?: string; readonly source?: string; readonly data?: unknown }
/** What one thing that a call takes is for. */
export interface Part { readonly name: string; readonly docs: string }
export interface Hover extends Range { readonly signature: string; readonly docs: string; readonly parts?: readonly Part[] }
export interface Found extends Range { readonly path: string; readonly line: number; readonly text: string }
export type Definition = Found;
export interface Signature { readonly before: string; readonly parameters: readonly string[]; readonly after: string; readonly active: number; readonly docs: string }
export interface OutlineEntry { readonly name: string; readonly kind: string; readonly depth: number; readonly line: number; readonly from: number; /** The names of what a method takes. */ readonly takes?: readonly string[] }
export interface Fix { readonly title: string; readonly edits: readonly TextEdit[] }

/** A name in a script that belongs to Incline. */
export interface ApiName extends Range { readonly kind: 'class' | 'function' | 'property' }

export interface Asked {
  start: { input: [types: Readonly<Record<string, string>>]; output: null };
  /** Looks at a script of its own, before there is a project. The first one takes long, since all types have to be read. */
  warm: { input: []; output: null };
  /** The text of scripts by path. Null for one that is gone. Checks that are relaxed don't mark what can be missing in TypeScript, or what has no type. */
  update: { input: [changed: Readonly<Record<string, string | null>>, isRelaxed?: boolean]; output: null };
  clear: { input: []; output: null };
  /** The text of `incline.dart`, for projects with scripts in Dart. */
  startDart: { input: [incline: string]; output: null };
  /** What scripts in Dart can use of others, and of those that these need. */
  describeForDart: { input: [paths: readonly string[]]; output: Readonly<Record<string, ForeignScript>> };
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
  /** The script in JavaScript or TypeScript, from the other one or from CoffeeScript. Null if a mistake keeps it from being read. */
  inLanguage: { input: [path: string, to: 'js' | 'ts']; output: string | null };
  fixes: { input: [path: string, from: number, to: number, code: number | string]; output: readonly Fix[] };
  /** The texts that TypeScript would offer in a call, such as the names of nodes in `this.find("")`. */
  texts: { input: [call: { readonly code: string; readonly at: number }]; output: readonly Completion[] };
  /** The text of one of Incline's own type files. */
  typeFile: { input: [name: string]; output: string | null };
}

export type Answer = { readonly id: number; readonly value: unknown } | { readonly id: number; readonly error: string };
