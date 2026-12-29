/** Finds what CoffeeScript's compiler passes on without a word, and no browser can start with. */
import type { TreeNode } from 'coffeescript';

/** `from` and `to` count the letters of the script. */
export interface Fault { readonly from: number; readonly to: number; readonly message: string }

export const NO_TAGS = "Scripts can't have HTML tags (JSX)";
const TAG = 'This is read as an HTML tag (JSX), which scripts can\'t have. For "less than", put a space after the <';

const isNode = (value: unknown): value is TreeNode => typeof value === 'object' && value !== null && typeof (value as TreeNode).type === 'string' && Array.isArray((value as TreeNode).range);

/** What can be left from where a node is. */
interface Around { readonly isFunction: boolean; readonly isLoop: boolean; readonly isSwitch: boolean }

/** `isWhole` is false if lines were left out, since one of them may have been the loop. */
export function faultsIn({ program }: TreeNode, isWhole = true): Fault[] {
  const faults: Fault[] = [];
  const add = ({ range: [from, to] }: TreeNode, message: string): void => { faults.push({ from, to, message }); };
  const statements = program.body as readonly TreeNode[];
  const isModule = statements.some(({ type }) => /^(?:Im|Ex)port/.test(type));
  const visit = (node: TreeNode, around: Around): void => {
    let inside = around;
    switch (node.type) {
      case 'JSXElement': case 'JSXFragment': return add(node, TAG);
      case 'RegExpLiteral':
        try { new RegExp(node.pattern, node.flags); } catch (error) { add(node, `This pattern isn't valid: ${(error as Error).message.replace(/^Invalid regular expression: (?:\/.*\/\w*: )?/s, '')}`); }
        return;
      case 'BreakStatement': if (isWhole && !around.isLoop && !around.isSwitch) add(node, '"break" can only be in a loop'); return;
      case 'ContinueStatement': if (isWhole && !around.isLoop) add(node, '"continue" can only be in a loop'); return;
      case 'ReturnStatement': if (isModule && isWhole && !around.isFunction) add(node, '"return" can only be in a function'); break;
      case 'For': case 'WhileStatement': inside = { ...around, isLoop: true }; break;
      case 'SwitchStatement': inside = { ...around, isSwitch: true }; break;
      case 'FunctionExpression': case 'ArrowFunctionExpression': case 'ClassMethod': inside = { isFunction: true, isLoop: false, isSwitch: false }; break;
    }
    for (const value of Object.values(node)) {
      for (const each of Array.isArray(value) ? value : [value]) if (isNode(each)) visit(each, inside);
    }
  };
  for (const statement of statements) visit(statement, { isFunction: false, isLoop: false, isSwitch: false });
  for (const each of statements.filter(({ type }) => type === 'ExportDefaultDeclaration').slice(1)) add(each, 'A script can only have one default export');
  return faults;
}

/** What the compiler means if it wants the end of a tag. `start` is where it noticed. */
export function openTag(message: string, source: string, start: number): Fault | null {
  if (!/^missing (?:<\/|\/>)$|JSX/.test(message)) return null;
  const from = source.lastIndexOf('<', start);
  return from < 0 ? null : { from, to: from + /^<[$\w.:-]*/.exec(source.slice(from))![0].length, message: TAG };
}
