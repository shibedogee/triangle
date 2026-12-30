/** A comment that begins with `**` describes what is right below it, in every language. */
import { buildScripts } from '@triangle/scripts';
import * as esbuild from 'esbuild';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { answers } from '../src/scripts/answers.ts';
import { typeFiles } from '../static-files.ts';

beforeAll(() => { answers.start(typeFiles()); });
beforeEach(() => { answers.clear(); });

const SPEED = 'Speed in meters per second.';
const LEAP = 'Jumps, if there is ground.\nTwo lines tell it.';
const DOOR = 'Opens and closes.';

const SCRIPTS = {
  'scripts/a.ts': `/** ${DOOR} */
export default class Door extends Node2D {
  /** ${SPEED} */
  @expose speed = 5;
  // Not for anyone else.
  @expose secret = 1;
  /**
   * Jumps, if there is ground.
   * Two lines tell it.
   * @param power How high.
   */
  leap(power: number) { return power; }
}
/** Tells the time. */
export const tell = () => 1;
`,
  'scripts/a.js': `/** ${DOOR} */
export default class Door extends Node2D {
  static exposed = { speed: { min: 0 }, secret: {} };
  /** ${SPEED} */
  speed = 5;
  // Not for anyone else.
  secret = 1;
  /**
   * Jumps, if there is ground.
   * Two lines tell it.
   * @param {number} power How high.
   */
  leap(power) { return power; }
}
/** Tells the time. */
export const tell = () => 1;
`,
  'scripts/a.coffee': `#** ${DOOR}
export default class Door extends Node2D
  @exposed: ['speed', 'secret']
  #** ${SPEED}
  speed: 5
  # Not for anyone else.
  secret: 1
  ###**
  Jumps, if there is ground.
  Two lines tell it.
  @param {number} power How high.
  ###
  leap: (power) -> power

#** Tells the time.
export tell = -> 1
`,
} as const;

/** Uses the script above in each language. */
const USERS = {
  'scripts/user.ts': "import Door, { tell } from './a';\nconst door = new Door();\ndoor.speed;\ndoor.leap(1);\ntell();\n",
  'scripts/user.js': "import Door, { tell } from './a';\nconst door = new Door();\ndoor.speed;\ndoor.leap(1);\ntell();\n",
  'scripts/user.coffee': "import Door, { tell } from './a'\ndoor = new Door()\ndoor.speed\ndoor.leap 1\ntell()\n",
} as const;

describe.each(Object.keys(SCRIPTS) as (keyof typeof SCRIPTS)[])('the comments of %s', (path) => {
  test.each(Object.keys(USERS) as (keyof typeof USERS)[])('show in %s where the names are used and offered', (user) => {
    const code = USERS[user];
    answers.update({ [path]: SCRIPTS[path], [user]: code });
    expect(answers.check(user).filter(({ severity }) => severity !== 'info')).toEqual([]);
    const docs = (word: string): string | undefined => answers.hover(user, (word === 'Door' ? code.indexOf(word) : code.lastIndexOf(word)) + 1)?.docs;
    expect(docs('speed')).toBe(SPEED);
    expect(docs('leap')).toBe(LEAP);
    expect(answers.hover(user, code.lastIndexOf('leap') + 1)?.parts).toEqual([{ name: 'power', docs: 'How high.' }]);
    expect(docs('tell')).toBe('Tells the time.');
    expect(docs('Door')).toBe(DOOR);
    const at = code.indexOf('speed');
    expect(answers.complete(user, at).list.map(({ name }) => name)).toContain('leap');
    expect(answers.details(user, at, 'leap')?.docs).toContain(LEAP);
    expect(answers.signature(user, code.indexOf('leap') + 5)?.docs).toContain('How high.');
  });

  test('show where they are written, and a plain comment does not', () => {
    const code = SCRIPTS[path];
    answers.update({ [path]: code });
    expect(answers.hover(path, code.lastIndexOf('speed') + 1)?.docs).toBe(SPEED);
    expect(answers.hover(path, code.lastIndexOf('secret') + 1)?.docs).toBe('');
  });

  test('describe the fields for the inspector', () => {
    answers.update({ [path]: SCRIPTS[path] });
    expect(answers.fieldDocs(path, ['speed', 'secret'])).toEqual({ speed: SPEED });
  });

  test('do so for a script that extends it, too, unless that has its own', () => {
    answers.update({
      [path]: SCRIPTS[path],
      'scripts/b.js': "import Door from './a';\nexport default class Gate extends Door {\n  /** How shy it is. */\n  secret = 2;\n  speed = 3;\n}\n",
      'scripts/b.coffee': "import Door from './a'\nexport default class Gate extends Door\n  #** How shy it is.\n  secret: 2\n  speed: 3\n",
    });
    for (const user of ['scripts/b.js', 'scripts/b.coffee']) expect(answers.fieldDocs(user, ['speed', 'secret'])).toEqual({ speed: SPEED, secret: 'How shy it is.' });
  });

  test('change nothing in the script that runs', async () => {
    const codeOf = async (text: string): Promise<string> => (await buildScripts({ esbuild, scripts: [path], read: async (each) => (each === path ? text : null), incline: './incline.js', minify: true })).code;
    const without = path.endsWith('.coffee') ? SCRIPTS[path].replace(/###[\s\S]*?###|#.*/g, '') : SCRIPTS[path].replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
    expect(await codeOf(SCRIPTS[path])).toBe(await codeOf(without));
  });
});

describe('in CoffeeScript', () => {
  const A = 'scripts/a.coffee';
  const docsOf = (comment: string): string | undefined => {
    const code = `class Door\n${comment}\n  speed: 5\n`;
    answers.update({ [A]: code });
    return answers.hover(A, code.lastIndexOf('speed') + 1)?.docs;
  };

  test.each<[comment: string, docs: string]>([
    ['  #** One line', 'One line'],
    ['  #** One\n  #** and another', 'One\nand another'],
    ['  #**One', 'One'],
    ['  ###** One ###', 'One'],
    ['  ###* One ###', 'One'],
    ['  #** One\n  # not this', 'One'],
    ['  #** With */ in it', 'With ∗/ in it'],
    ['  # One', ''],
    ['  ### One ###', ''],
    ['  #* One', ''],
    ['  #*******\n  # Doors', ''],
    ['  ###*******\n  Doors\n  *******###', ''],
  ])('%j says %j', (comment, docs) => expect(docsOf(comment)?.trim()).toBe(docs));

  test('one line can also give types', () => {
    const code = "class Door\n  #** @type {Label | null}\n  label: null\n  #** @param {number} much\n  move: (much) -> much.toFixd()\n  read: -> @label.texd\n";
    answers.update({ [A]: code });
    expect(answers.check(A).filter(({ severity }) => severity !== 'info').map(({ from, to }) => code.slice(from, to))).toEqual(['toFixd', 'texd']);
  });
});
