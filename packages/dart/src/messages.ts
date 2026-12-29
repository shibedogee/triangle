/** What both compilers and the language server say of a mistake, without what doesn't help with a script. */
export const tidy = (message: string): string =>
  message.split('\n').filter((line) => !/^ - '[^']*' is from '/.test(line) && line.trim() !== '').join('\n').trim();
