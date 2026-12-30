/** Addresses, as far as games use them: a scheme, a host, a path, a query and a fragment. */
export class NativeUrl {
  readonly protocol: string;
  readonly host: string;
  readonly #hasHost: boolean;
  #path: string;
  search: string;
  hash: string;

  constructor(url: string | NativeUrl, base?: string | NativeUrl) {
    const text = String(url).trim();
    const [, scheme, rest = ''] = /^([a-z][a-z\d+.-]*:)(.*)$/is.exec(text) ?? [];
    const [, authority, path = '', search = '', hash = ''] = /^(?:\/\/([^/?#]*))?([^?#]*)(\?[^#]*)?(#.*)?$/s.exec(scheme === undefined ? text : rest)!;
    this.search = search;
    this.hash = hash;
    if (scheme !== undefined) {
      this.protocol = scheme.toLowerCase();
      this.#hasHost = authority !== undefined;
      this.host = authority ?? '';
      this.#path = this.#hasHost ? tidy(path || '/') : path;
      return;
    }
    if (base === undefined) throw new TypeError(`"${text}" isn’t a whole address`);
    const from = typeof base === 'string' ? new NativeUrl(base) : base;
    this.protocol = from.protocol;
    this.#hasHost = true;
    this.host = authority ?? from.host;
    if (authority === undefined && path === '') {
      this.#path = from.pathname;
      if (search === '') this.search = from.search;
    } else this.#path = tidy(authority !== undefined || path.startsWith('/') ? path || '/' : from.pathname.replace(/[^/]*$/, '') + path);
  }

  get pathname(): string {
    return this.#path;
  }

  set pathname(path: string) {
    this.#path = this.#hasHost ? tidy(path.startsWith('/') ? path : `/${path}`) : path;
  }

  get origin(): string {
    return `${this.protocol}//${this.host}`;
  }

  get href(): string {
    return `${this.protocol}${this.#hasHost ? `//${this.host}` : ''}${this.#path}${this.search}${this.hash}`;
  }

  toString(): string {
    return this.href;
  }

  toJSON(): string {
    return this.href;
  }
}

/** Goes through `.` and `..`, and writes characters that addresses don't have as numbers. */
function tidy(path: string): string {
  const parts: string[] = [];
  const all = path.split('/').slice(1);
  all.forEach((part, index) => {
    const isLast = index === all.length - 1;
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
    if (isLast && (part === '.' || part === '..')) parts.push('');
  });
  return `/${parts.join('/')}`.replace(/[^\w/%:@!$&'()*+,;=.~-]/gu, encodeURIComponent);
}
