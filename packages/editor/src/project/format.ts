/** Writes JSON so that people can read it and a change of one value changes one line. */
const WIDTH = 110;

const inline = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).filter(([, each]) => each !== undefined);
    if (entries.length === 0) return '{}';
    return `{ ${entries.map(([key, each]) => `${JSON.stringify(key)}: ${inline(each)}`).join(', ')} }`;
  }
  return JSON.stringify(typeof value === 'number' ? tidy(value) : value) ?? 'null';
};

/** Moving things with the mouse leaves numbers such as 1.2000000000000002. */
const tidy = (value: number): number => Number(value.toPrecision(10));

function write(value: unknown, indent: string, before: number): string {
  const short = inline(value);
  if (typeof value !== 'object' || value === null) return short;
  if (indent.length + before + short.length <= WIDTH && indent !== '') return short;
  const deeper = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every((each) => typeof each === 'number')) return wrapNumbers(value as number[], indent);
    return `[\n${value.map((each) => deeper + write(each, deeper, 0)).join(',\n')}\n${indent}]`;
  }
  const entries = Object.entries(value).filter(([, each]) => each !== undefined);
  if (entries.length === 0) return '{}';
  const lines = entries.map(([key, each]) => {
    const name = `${JSON.stringify(key)}: `;
    return deeper + name + write(each, deeper, name.length);
  });
  return `{\n${lines.join(',\n')}\n${indent}}`;
}

function wrapNumbers(values: readonly number[], indent: string): string {
  const lines: string[] = [];
  let line = '';
  for (const value of values) {
    const next = `${tidy(value)}, `;
    if (line.length + next.length > WIDTH) {
      lines.push(line.trimEnd());
      line = '';
    }
    line += next;
  }
  lines.push(line.slice(0, -2));
  return `[\n${lines.map((each) => `${indent}  ${each}`).join('\n')}\n${indent}]`;
}

export const formatJson = (value: unknown): string => `${write(value, '', 0)}\n`;
