/**
 * What the script editor puts before each script, so that TypeScript knows the names of Incline in it without an
 * import: one line that imports them. The build does the same in its own way (`packages/scripts`). Names that the
 * script makes or imports itself are left out, and so win.
 */
import ts from 'typescript-js';

/** A name of Incline. Types are only there while a script is written. */
export interface InclineName { readonly kind: 'class' | 'const' | 'interface' | 'type'; readonly isValue: boolean }

const isExported = (node: ts.Statement): boolean => ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword) === true;

/** All that one of Incline's type files exports. */
export function namesIn(text: string): Map<string, InclineName> {
  const names = new Map<string, InclineName>();
  for (const node of ts.createSourceFile('a.d.ts', text, ts.ScriptTarget.ES2022).statements) {
    if (!isExported(node)) continue;
    if (ts.isClassDeclaration(node)) names.set(node.name!.text, { kind: 'class', isValue: true });
    else if (ts.isVariableStatement(node)) for (const { name } of node.declarationList.declarations) names.set((name as ts.Identifier).text, { kind: 'const', isValue: true });
    else if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
      const { text: name } = node.name;
      // `Color` is both.
      if (!names.has(name)) names.set(name, { kind: ts.isInterfaceDeclaration(node) ? 'interface' : 'type', isValue: false });
    }
  }
  return names;
}

/** What a script calls its own at its top level. */
function ownNames(js: string, isTs: boolean): Set<string> {
  const file = ts.createSourceFile(isTs ? 'a.ts' : 'a.js', js, ts.ScriptTarget.ES2022, false, isTs ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const names = new Set<string>();
  const add = (name: ts.BindingName): void => {
    if (ts.isIdentifier(name)) names.add(name.text);
    else for (const element of name.elements) if (ts.isBindingElement(element)) add(element.name);
  };
  const addImport = ({ name, namedBindings }: ts.ImportClause): void => {
    if (name !== undefined) names.add(name.text);
    if (namedBindings === undefined) return;
    if (ts.isNamespaceImport(namedBindings)) names.add(namedBindings.name.text);
    else for (const each of namedBindings.elements) names.add(each.name.text);
  };
  const visit = (node: ts.Node, isTop: boolean): void => {
    // Types that comments of JavaScript make.
    for (const { tags = [] } of (node as { readonly jsDoc?: readonly ts.JSDoc[] }).jsDoc ?? []) {
      for (const tag of tags) {
        if ((ts.isJSDocTypedefTag(tag) || ts.isJSDocCallbackTag(tag)) && tag.name !== undefined) names.add(tag.name.text);
        else if (ts.isJSDocImportTag(tag) && tag.importClause !== undefined) addImport(tag.importClause);
      }
    }
    if (ts.isVariableDeclarationList(node)) {
      // `var` in a block belongs to the whole script.
      if (isTop || !(node.flags & ts.NodeFlags.BlockScoped)) node.declarations.forEach(({ name }) => add(name));
    } else if (ts.isImportDeclaration(node)) {
      if (node.importClause !== undefined) addImport(node.importClause);
    } else if (ts.isFunctionLike(node) || ts.isClassLike(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node) || ts.isImportEqualsDeclaration(node)) {
      if (isTop && node.name !== undefined && ts.isIdentifier(node.name)) names.add(node.name.text);
      return;
    }
    ts.forEachChild(node, (child) => visit(child, isTop && ts.isVariableStatement(node)));
  };
  for (const statement of file.statements) visit(statement, true);
  visit(file.endOfFileToken, true);
  return names;
}

/** The line to put before a script, with its end. `js` is the script, or the JavaScript that it becomes. */
export function headFor(js: string, isTs: boolean, incline: ReadonlyMap<string, InclineName>): string {
  const own = ownNames(js, isTs);
  const free = [...incline].filter(([name]) => !own.has(name));
  const list = (all: typeof free): string => all.map(([name]) => name).join(', ');
  // This only counts before all code.
  const unchecked = /^(?:\s|\/\/(?!\s*@ts-).*|\/\*[\s\S]*?\*\/)*\/\/\s*@ts-nocheck/.test(js) ? '// @ts-nocheck\n' : '';
  // JavaScript can only import types in a comment.
  const types = isTs ? '' : `/** @import { ${list(free.filter(([, { isValue }]) => !isValue))} } from 'incline' */ `;
  return `${unchecked}${types}import { ${list(isTs ? free : free.filter(([, { isValue }]) => isValue))} } from 'incline';\n`;
}
