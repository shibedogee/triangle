declare module 'coffeescript' {
  interface CompileOptions {
    readonly bare?: boolean;
    readonly filename?: string;
    readonly sourceMap?: boolean;
    readonly sourceFiles?: readonly string[];
    readonly generatedFile?: string;
    readonly ast?: boolean;
  }
  /** Lines and columns count from 0. */
  export interface Location {
    readonly first_line: number;
    readonly first_column: number;
    readonly last_line: number;
    readonly last_column: number;
    readonly range?: readonly [number, number];
  }
  /** Of the syntax tree. `range` counts letters from the start. */
  export interface TreeNode {
    readonly type: string;
    readonly range: readonly [number, number];
    // The compiler has no types for its nodes.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    readonly [key: string]: any;
  }
  export interface SourceMap {
    /** From a line and column of the JavaScript to those of the source. All count from 0. */
    sourceLocation(place: readonly [line: number, column: number]): readonly [line: number, column: number] | null | undefined;
  }
  const CoffeeScript: {
    compile(source: string, options: CompileOptions & { readonly sourceMap: true }): { js: string; v3SourceMap: string; sourceMap: SourceMap };
    compile(source: string, options: CompileOptions & { readonly ast: true }): TreeNode;
    compile(source: string, options: CompileOptions): string;
    /** `generated` ones, such as the brackets of a call without any, aren't in the source. */
    tokens(source: string): (readonly [kind: string, value: string, place: Location & { readonly range: readonly [number, number] }, ...rest: unknown[]] & { readonly generated?: boolean })[];
  };
  export default CoffeeScript;
}
