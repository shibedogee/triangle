declare module 'coffeescript' {
  interface CompileOptions {
    readonly bare?: boolean;
    readonly filename?: string;
    readonly sourceMap?: boolean;
    readonly sourceFiles?: readonly string[];
    readonly generatedFile?: string;
  }
  /** Lines and columns count from 0. */
  export interface Location {
    readonly first_line: number;
    readonly first_column: number;
    readonly last_line: number;
    readonly last_column: number;
  }
  const CoffeeScript: {
    compile(source: string, options: CompileOptions & { readonly sourceMap: true }): { js: string; v3SourceMap: string };
  };
  export default CoffeeScript;
}
