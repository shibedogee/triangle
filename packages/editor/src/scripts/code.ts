/** The text field for code, which knows the language of each file. */
import { autocompletion, type Completion as Choice, type CompletionContext, type CompletionResult, closeBrackets, closeBracketsKeymap, completionKeymap, startCompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab, toggleComment } from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { type Diagnostic, lintGutter, setDiagnostics } from '@codemirror/lint';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, type Extension, Prec, StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, hoverTooltip, keymap, lineNumbers, rectangularSelection, showTooltip, type Tooltip } from '@codemirror/view';
import { brief, shortNames } from '../brief.ts';
import { coffeeScript } from './coffeescript.ts';
import { API_COLORS, colors } from './colors.ts';
import { askNow } from './language.ts';
import { dart } from './dart-colors.ts';
import type { Asked, Problem, Signature } from './protocol.ts';
import { glsl, wgsl } from './shading.ts';

const theme = EditorView.theme({
  '&': { backgroundColor: 'var(--well)', color: 'var(--text)' },
  '.cm-gutters': { backgroundColor: 'var(--well)', color: 'var(--muted)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'rgb(255 255 255 / .035)' }, '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: '#2b4a5a !important' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '.cm-tooltip': { backgroundColor: 'var(--raised)', border: '1px solid var(--strong)', borderRadius: '6px', color: 'var(--text)', boxShadow: '0 8px 24px rgb(0 0 0 / .5)' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--select-wash)', color: '#fff' },
  '.cm-tooltip.cm-completionInfo': { maxWidth: '420px', padding: '8px 10px', whiteSpace: 'pre-wrap' },
  '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--text)', borderColor: 'var(--line)' },
  '.cm-textfield': { backgroundColor: 'var(--well)', border: '1px solid var(--border)', borderRadius: '4px', color: 'var(--text)' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--raised)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: '4px' },
  ...Object.fromEntries(Object.entries(API_COLORS).map(([kind, color]) => [`.cm-api-${kind}`, { color }])),
  '.cm-foldPlaceholder': { backgroundColor: 'var(--raised)', border: '1px solid var(--border)', color: 'var(--muted)' },
  '.cm-searchMatch': { backgroundColor: 'rgb(255 178 36 / .25)' }, '.cm-searchMatch-selected': { backgroundColor: 'rgb(255 178 36 / .5)' },
  '.cm-matchingBracket': { backgroundColor: 'rgb(76 201 240 / .25) !important' },
  '.cm-hint': { maxWidth: '560px', padding: '8px 10px', fontFamily: 'var(--mono)', fontSize: '12px', whiteSpace: 'pre-wrap' },
  '.cm-hint .docs': { fontFamily: 'Inter, sans-serif', color: 'var(--muted)', marginTop: '5px' },
}, { dark: true });

/** One that was put away is in the same language as before. */
const shaderIn = (path: string): Extension | null => ({ wgsl, glsl })[/\.(wgsl|glsl)(?:\.\d+)?(?:\.archived)?$/i.exec(path)?.[1]?.toLowerCase() ?? ''] ?? null;

export function languageOf(path: string): Extension {
  const shader = shaderIn(path);
  if (shader !== null) return shader;
  if (path.endsWith('.coffee')) return coffeeScript;
  if (path.endsWith('.dart')) return dart;
  if (path.endsWith('.md')) return EditorView.lineWrapping;
  return javascript({ typescript: path.endsWith('.ts') });
}

const KINDS: Readonly<Record<string, string>> = { method: 'method', function: 'function', property: 'property', getter: 'property', setter: 'property', class: 'class', interface: 'interface', type: 'type', alias: 'variable', const: 'constant', let: 'variable', var: 'variable', parameter: 'variable', keyword: 'keyword', module: 'namespace', enum: 'enum', 'enum member': 'constant', string: 'text' };

function hint(signature: string, docs: string): HTMLElement {
  const element = document.createElement('div');
  element.className = 'cm-hint';
  element.textContent = brief(signature);
  if (docs !== '') {
    const below = document.createElement('div');
    below.className = 'docs';
    below.textContent = docs;
    element.append(below);
  }
  return element;
}

const completeFor = (path: string) => async (context: CompletionContext): Promise<CompletionResult | null> => {
  const word = context.matchBefore(/[\w$]*/)!;
  const before = context.state.sliceDoc(Math.max(word.from - 1, 0), word.from);
  const quoted = context.matchBefore(/["'`][^"'`\n]*/);
  if (!context.explicit && word.from === word.to && !/[.@"'/]/.test(before)) return null;
  const { list, isMember } = await askNow('complete', path, context.pos);
  if (list.length === 0 || context.aborted) return null;
  const inText = quoted !== null && list.every(({ kind }) => kind === 'string' || kind === 'directory' || kind === 'script');
  const from = inText ? quoted.from + 1 : word.from;
  const options = list.map(({ name, kind, sort, insert, source, data }): Choice => ({
    label: name, type: KINDS[kind] ?? 'variable', boost: isMember || inText ? 0 : sort <= '11' ? 2 : sort <= '15' ? 0 : -10, ...(source !== undefined && { detail: source }),
    info: async () => { const found = await askNow('details', path, context.pos, name, source, data); return found === null ? null : hint(found.signature, found.docs); },
    apply: (view, _choice, start, end) => {
      const indent = /^\s*/.exec(view.state.doc.lineAt(start).text)![0];
      const text = (insert ?? name).replaceAll('\n', `\n${indent}`);
      const isDotted = text.startsWith('?.') || text.startsWith('[');
      view.dispatch({ changes: { from: isDotted ? start - 1 : start, to: end, insert: text }, selection: { anchor: (isDotted ? start - 1 : start) + text.length }, userEvent: 'input.complete' });
      if (source === undefined) return;
      const length = view.state.doc.length;
      // The import that the name needs, at the top.
      void askNow('details', path, start, name, source, data).then((found) => {
        if (!found || found.edits.length === 0 || view.state.doc.length !== length) return;
        view.dispatch({ changes: found.edits.map(({ from: at, to, text: line }) => ({ from: at, to, insert: line })) });
      }).catch(console.warn);
    },
  }));
  // Dart only answers with what fits the letters that are there.
  return { from, options, ...(!path.endsWith('.dart') && { validFor: inText ? /^[^"'`\n]*$/ : /^[\w$]*$/ }) };
};

const setSignature = StateEffect.define<{ readonly at: number; readonly value: Signature } | null>();
const signatureField = StateField.define<Tooltip | null>({
  create: () => null,
  update(tooltip, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(setSignature)) continue;
      if (effect.value === null) return null;
      const { at, value: { before, parameters, after, active, docs } } = effect.value;
      return {
        pos: at, above: true,
        create: () => {
          const dom = hint('', docs);
          const line = document.createElement('div');
          line.append(before, ...parameters.flatMap((each, index) => {
            const part = document.createElement(index === active ? 'b' : 'span');
            part.textContent = each;
            if (index === active) part.style.color = 'var(--accent)';
            return index === 0 ? [part] : [', ', part];
          }), after);
          dom.prepend(line);
          return { dom };
        },
      };
    }
    return transaction.docChanged && tooltip !== null ? { ...tooltip, pos: transaction.changes.mapPos(tooltip.pos) } : tooltip;
  },
  provide: (field) => showTooltip.from(field),
});

/** Shows what the function takes that is being called. */
const signatures = (path: string): Extension => [
  signatureField,
  EditorView.updateListener.of(({ view, docChanged, selectionSet, transactions }) => {
    const isShown = view.state.field(signatureField) !== null;
    if (!docChanged && !(selectionSet && isShown)) return;
    const typed = transactions.some((each) => each.isUserEvent('input'));
    const { head } = view.state.selection.main;
    const last = view.state.sliceDoc(head - 1, head);
    // CoffeeScript calls without parentheses: `Random.range 1, 2`.
    const isCall = path.endsWith('.coffee') && /[\w$)\]?] $/.test(view.state.sliceDoc(head - 2, head));
    if (!isShown && !(typed && (isCall || last === '(' || last === ',' || last === ')'))) return;
    void askNow('signature', path, head).then((value) => {
      if (view.state.selection.main.head !== head) return;
      if (value === null && !isShown) return;
      view.dispatch({ effects: setSignature.of(value === null ? null : { at: head, value }) });
    }).catch(console.warn);
  }),
  keymap.of([{ key: 'Escape', run: (view) => { if (view.state.field(signatureField) === null) return false; view.dispatch({ effects: setSignature.of(null) }); return true; } }]),
];

type Names = Asked['api']['output'];
const setNames = StateEffect.define<Names>();
const NAME_MARKS = { class: Decoration.mark({ class: 'cm-api-class' }), function: Decoration.mark({ class: 'cm-api-function' }), property: Decoration.mark({ class: 'cm-api-property' }) };
/** Colors the names of Incline. They stay with their words until the types are looked at again. */
export const nameField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, { changes, effects }) {
    const kept = marks.map(changes);
    const found = effects.find((each) => each.is(setNames))?.value as Names | undefined;
    if (found === undefined) return kept;
    // A line that is still being written keeps the colors that it had.
    return kept.update({
      filter: (from, to) => found.unread.some((each) => from >= each.from && to <= each.to),
      add: found.names.map(({ from, to, kind }) => NAME_MARKS[kind].range(from, to)), sort: true,
    });
  },
  // Inside of the marks for the grammar, so that these colors win.
  provide: (field) => Prec.highest(EditorView.decorations.from(field)),
});

/** `doc` is what was asked about. If the text has changed since then, the places are wrong, and the next answer is near. */
export function showNames(view: EditorView, doc: EditorState['doc'], names: Names): void {
  if (view.state.doc.eq(doc)) view.dispatch({ effects: setNames.of(names) });
}

const base: Extension = [
  lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), foldGutter(), drawSelection(), EditorState.allowMultipleSelections.of(true), indentOnInput(), bracketMatching(), closeBrackets(), rectangularSelection(), highlightActiveLine(), highlightSelectionMatches(),
  lintGutter(), indentUnit.of('  '), EditorState.tabSize.of(2), syntaxHighlighting(colors), theme,
  keymap.of([...closeBracketsKeymap, { key: 'Mod-/', run: toggleComment }, ...defaultKeymap.filter(({ key }) => key !== 'Mod-/'), ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, { key: 'Ctrl-Space', run: startCompletion }, indentWithTab]),
];

export interface CodeOptions {
  readonly path: string;
  readonly text: string;
  readonly onChange?: (text: string) => void;
  readonly onCursor?: (at: number) => void;
  /** Extra keys and the like. */
  readonly extensions?: Extension;
  readonly readOnly?: boolean;
}

/** Makes the state of a file: its text, its own undo, and what helps with its language. */
export function codeState({ path, text, onChange, onCursor, extensions = [], readOnly = false }: CodeOptions): EditorState {
  const isShader = shaderIn(path) !== null;
  const isScript = !isShader && !readOnly;
  return EditorState.create({
    doc: text,
    extensions: [
      extensions, base, languageOf(path), EditorState.readOnly.of(readOnly),
      isScript ? [
        autocompletion({ override: [completeFor(path)], activateOnTyping: true, maxRenderedOptions: 80 }),
        hoverTooltip(async (_view, at) => { const found = await askNow('hover', path, at); return found === null ? null : { pos: found.from, end: found.to, above: true, create: () => ({ dom: hint(found.signature, found.docs) }) }; }, { hoverTime: 350 }),
        signatures(path), nameField,
      ] : isShader ? autocompletion() : [],
      EditorView.updateListener.of(({ state, docChanged, selectionSet }) => {
        if (docChanged) onChange?.(state.doc.toString());
        if (docChanged || selectionSet) onCursor?.(state.selection.main.head);
      }),
    ],
  });
}

/** `ts(2304)`, or `dart(undefined_identifier)`. */
export const codeName = (code: Problem['code']): string => (typeof code === 'number' ? `ts(${code})` : `dart(${code})`);

/** What can be put right with a click has a button for that where the problem is described. */
export function showProblems(view: EditorView, problems: readonly Problem[], onFix?: (problem: Problem) => void): void {
  const { length } = view.state.doc;
  view.dispatch(setDiagnostics(view.state, problems.map((problem): Diagnostic => {
    const { from, to, message, severity, code, fix } = problem;
    return { from: Math.min(from, length), to: Math.min(Math.max(to, from + 1), length), message: brief(message), severity, ...(code !== 0 && { source: codeName(code) }), ...(fix !== undefined && onFix !== undefined && { actions: [{ name: shortNames(fix), apply: () => onFix(problem) }] }) };
  })));
}

export { Compartment, EditorView };
