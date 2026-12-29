/** Dart's language server, for the files of one folder. */
import type { Dartpad, ServerMessage, Workspace } from './dartpad.ts';

export interface Position { readonly line: number; readonly character: number }
export interface PlaceRange { readonly start: Position; readonly end: Position }
export interface Edit { readonly range: PlaceRange; readonly newText: string }
export interface Diagnostic {
  readonly range: PlaceRange;
  /** 1 is an error, 2 a warning. */
  readonly severity?: number;
  readonly code?: string | number;
  readonly message: string;
}

/** What this client can do. The server leaves out or changes what it can't. */
const CAN = {
  general: { positionEncodings: ['utf-16'] },
  textDocument: {
    completion: { completionItem: { documentationFormat: ['markdown'], labelDetailsSupport: true, resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] } }, completionItemKind: { valueSet: Array.from({ length: 25 }, (_, index) => index + 1) } },
    hover: { contentFormat: ['markdown'] },
    signatureHelp: { signatureInformation: { documentationFormat: ['markdown'], parameterInformation: { labelOffsetSupport: true } } },
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ['quickfix', 'source'] } } },
    semanticTokens: { requests: { full: true }, tokenTypes: [], tokenModifiers: [], formats: ['relative'] },
  },
  workspace: { applyEdit: true, configuration: true, workspaceEdit: { documentChanges: true } },
};

/** Whether the server stopped looking for an answer, since something newer was asked or written. */
export const isOutdated = (error: unknown): boolean => [-32800, -32801].includes((error as { code?: number } | null)?.code ?? 0);

export class LanguageServer {
  readonly #folder: Workspace;
  readonly #id: number;
  readonly #waiting = new Map<number, { readonly resolve: (value: never) => void; readonly reject: (error: Error) => void }>();
  readonly #open = new Map<string, { readonly text: string; readonly version: number }>();
  readonly #found = new Map<string, readonly Diagnostic[]>();
  #count = 0;
  #isAnalyzing = false;
  #isSettled = true;
  #onStatus = new Set<() => void>();
  /** The words that `textDocument/semanticTokens/full` answers with numbers for. */
  tokenTypes: readonly string[] = [];

  private constructor(folder: Workspace, id: number) {
    this.#folder = folder;
    this.#id = id;
  }

  /** Starts it in a folder. `files` are there for the server, but nothing is reported about them. */
  static async start(dartpad: Dartpad, folder: Workspace, files: ReadonlyMap<string, string>): Promise<LanguageServer> {
    await folder.show(files);
    const { languageServerId } = await folder.ask<{ languageServerId: number }>('startLanguageServer');
    const server = new LanguageServer(folder, languageServerId);
    dartpad.onServer((id, message) => { if (id === languageServerId) server.#take(message); });
    void dartpad.ended.then((error) => { for (const { reject } of server.#waiting.values()) reject(error); server.#waiting.clear(); });
    const { capabilities } = await server.ask<{ capabilities: { semanticTokensProvider?: { legend: { tokenTypes: string[] } } } }>('initialize', { processId: null, rootUri: server.uriOf('').replace(/\/$/, ''), capabilities: CAN, initializationOptions: { completionBudgetMilliseconds: 500 } });
    server.tokenTypes = capabilities.semanticTokensProvider?.legend.tokenTypes ?? [];
    server.#tell('initialized', {});
    return server;
  }

  uriOf(path: string): string { return `file://${this.#folder.folder.replace(/\/$/, '')}/${path.split('/').map(encodeURIComponent).join('/')}`; }

  /** Null for something outside of the folder, such as Dart's own libraries. */
  pathOf(uri: string): string | null {
    const start = this.uriOf('');
    const path = decodeURIComponent(uri);
    return path.startsWith(start) ? path.slice(start.length) : null;
  }

  #send(message: object): void {
    this.#folder.ask('languageServer/message', { languageServerId: this.#id, message: { jsonrpc: '2.0', ...message } }).catch(() => {});
  }
  #tell(method: string, params: object): void { this.#send({ method, params }); }

  ask<T = unknown>(method: string, params: object): Promise<T> {
    return new Promise((resolve, reject) => {
      this.#count += 1;
      this.#waiting.set(this.#count, { resolve, reject });
      this.#send({ id: this.#count, method, params });
    });
  }

  /** Asks about a file. */
  about<T = unknown>(what: string, path: string, params: object = {}): Promise<T> { return this.ask<T>(`textDocument/${what}`, { textDocument: { uri: this.uriOf(path) }, ...params }); }

  #take(message: ServerMessage): void {
    const { id, method, params, result, error } = message as { id?: number; method?: string; params: Record<string, unknown>; result?: unknown; error?: { code: number; message: string } };
    if (method === 'textDocument/publishDiagnostics') this.#found.set(this.pathOf(params.uri as string) ?? '', params.diagnostics as Diagnostic[]);
    else if (method === '$/analyzerStatus') {
      this.#isAnalyzing = params.isAnalyzing as boolean;
      for (const each of [...this.#onStatus]) each();
    } else if (method !== undefined) {
      if (id !== undefined) this.#send({ id, result: method === 'workspace/configuration' ? (params.items as unknown[]).map(() => ({ showTodos: false, enableSnippets: false })) : null });
    } else {
      const ask = this.#waiting.get(id!);
      this.#waiting.delete(id!);
      if (error === undefined) ask?.resolve(result as never);
      else ask?.reject(Object.assign(new Error(error.message), { code: error.code }));
    }
  }

  /** Lets the server see exactly these files besides those that it started with. */
  show(files: ReadonlyMap<string, string>): void {
    for (const [path, text] of files) {
      const known = this.#open.get(path);
      if (known?.text === text) continue;
      const version = (known?.version ?? 0) + 1;
      this.#open.set(path, { text, version });
      this.#isSettled = false;
      const uri = this.uriOf(path);
      if (known === undefined) this.#tell('textDocument/didOpen', { textDocument: { uri, languageId: 'dart', version, text } });
      else this.#tell('textDocument/didChange', { textDocument: { uri, version }, contentChanges: [{ text }] });
    }
    for (const path of [...this.#open.keys()]) {
      if (files.has(path)) continue;
      this.#open.delete(path);
      this.#found.delete(path);
      this.#isSettled = false;
      this.#tell('textDocument/didClose', { textDocument: { uri: this.uriOf(path) } });
    }
  }

  #status(milliseconds: number): Promise<void> {
    return new Promise((resolve) => {
      const done = (): void => { clearTimeout(timer); this.#onStatus.delete(done); resolve(); };
      const timer = setTimeout(done, milliseconds);
      this.#onStatus.add(done);
    });
  }

  /** What is wrong with a file, once the server has looked at everything that it was shown. */
  async problemsOf(path: string): Promise<readonly Diagnostic[]> {
    if (!this.#isSettled) {
      // Its answer comes after it has read the changes. What it said before was about the text before them.
      await this.about('documentSymbol', path).catch(() => {});
      if (!this.#isAnalyzing) await this.#status(150);
      for (let tries = 0; this.#isAnalyzing && tries < 20; tries += 1) await this.#status(1000);
      this.#isSettled = true;
    }
    return this.#found.get(path) ?? [];
  }

  /** Puts a text into Dart's usual form. Null if a mistake keeps it from being read. */
  async format(text: string): Promise<readonly Edit[] | null> {
    // The server only does that for files. This one has nothing to do with the others.
    const uri = this.uriOf('format.dart');
    this.#tell('textDocument/didOpen', { textDocument: { uri, languageId: 'dart', version: 1, text } });
    try {
      // Unlike other questions, this one doesn't wait until the server has started. It gets nothing then, as if there were a mistake.
      await this.about('documentSymbol', 'format.dart').catch(() => {});
      return await this.ask<readonly Edit[] | null>('textDocument/formatting', { textDocument: { uri }, options: { tabSize: 2, insertSpaces: true } });
    } finally {
      this.#tell('textDocument/didClose', { textDocument: { uri } });
    }
  }
}
