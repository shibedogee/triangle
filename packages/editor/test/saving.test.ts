import { describe, expect, test } from 'vitest';
import { encode, decode, OpenProject, PROJECT_FILE } from '../src/project/project.ts';
import type { Bytes, FileStore } from '../src/project/store.ts';

/** A store whose writes wait until the test lets them through. */
class SlowStore implements FileStore {
  readonly files = new Map<string, Bytes>([
    [PROJECT_FILE, encode(JSON.stringify({ format: 1, name: 'Test', startScene: 'a.scene', display: { width: 640, height: 360 } }))],
    ['a.txt', encode('one')], ['b.txt', encode('one')],
  ]);
  problem: Error | null = null;
  readonly #gates: (() => void)[] = [];
  isOpen = true;

  async #pass(): Promise<void> {
    if (!this.isOpen) await new Promise<void>((resolve) => this.#gates.push(resolve));
    if (this.problem !== null) throw this.problem;
  }
  release(): void {
    this.isOpen = true;
    for (const each of this.#gates.splice(0)) each();
  }
  readAll = async (): Promise<Map<string, Bytes>> => new Map(this.files);
  read = async (path: string): Promise<Bytes | null> => this.files.get(path) ?? null;
  async writeAll(files: ReadonlyMap<string, Bytes>): Promise<void> {
    await this.#pass();
    for (const [path, data] of files) this.files.set(path, data);
  }
  async remove(path: string): Promise<void> {
    await this.#pass();
    this.files.delete(path);
  }
  text = (path: string): string | null => (this.files.has(path) ? decode(this.files.get(path)!) : null);
}

const open = async (): Promise<{ store: SlowStore; project: OpenProject }> => {
  const store = new SlowStore();
  return { store, project: await OpenProject.open({ id: 'x', name: 'Test', kind: 'browser', opened: 0, renderer: 'auto' }, store) };
};
const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('saving', () => {
  test('a file that could not be written stays unsaved', async () => {
    const { store, project } = await open();
    const doc = project.textDoc('a.txt');
    doc.value.value = 'two';
    store.problem = new Error('The disk is full');
    await expect(project.save()).rejects.toThrow('The disk is full');
    expect(doc.dirty.value).toBe(true);
    expect(project.text('a.txt')).toBe('two');
    store.problem = null;
    expect(await project.save()).toBe(1);
    expect(doc.dirty.value).toBe(false);
    expect(store.text('a.txt')).toBe('two');
  });

  test('what changes while it is written is saved the next time', async () => {
    const { store, project } = await open();
    const doc = project.textDoc('a.txt');
    doc.value.value = 'two';
    store.isOpen = false;
    const saving = project.save();
    await turn();
    doc.value.value = 'three';
    store.release();
    await saving;
    expect(store.text('a.txt')).toBe('two');
    expect(doc.dirty.value).toBe(true);
    await project.save();
    expect(store.text('a.txt')).toBe('three');
  });

  test('a file that is deleted while it is saved stays deleted', async () => {
    const { store, project } = await open();
    project.textDoc('a.txt').value.value = 'two';
    store.isOpen = false;
    const saving = project.save();
    await turn();
    const removing = project.remove('a.txt');
    store.release();
    await Promise.all([saving, removing]);
    expect(store.text('a.txt')).toBeNull();
    expect(project.has('a.txt')).toBe(false);
  });

  test('a file that is replaced while it is saved keeps the new content', async () => {
    const { store, project } = await open();
    project.textDoc('a.txt').value.value = 'two';
    store.isOpen = false;
    const saving = project.save();
    await turn();
    const writing = project.write('a.txt', 'new');
    store.release();
    await Promise.all([saving, writing]);
    expect(store.text('a.txt')).toBe('new');
    expect(project.text('a.txt')).toBe('new');
  });

  test('an open file that is replaced shows what is in it now', async () => {
    const { project } = await open();
    const doc = project.textDoc('a.txt');
    project.history.change(doc, 'Write', 'two');
    await project.writeAll(new Map([['a.txt', 'three'], ['c.txt', 'new']]));
    expect(project.textDoc('a.txt')).toBe(doc);
    expect([doc.value.value, doc.dirty.value, project.text('c.txt')]).toEqual(['three', false, 'new']);
    project.history.undo();
    expect(doc.value.value).toBe('three');
    // One that can't be read any more is closed.
    await project.write('b.json', '{}');
    const broken = project.json('b.json');
    await project.write('b.json', '{');
    expect(broken.dirty.value).toBe(false);
    expect(project.text('b.json')).toBe('{');
  });

  test('undo goes back through what is saved already', async () => {
    const { store, project } = await open();
    const doc = project.textDoc('a.txt');
    project.history.change(doc, 'Change', 'two');
    await project.save();
    project.history.undo();
    expect(doc.dirty.value).toBe(true);
    await project.save();
    expect(store.text('a.txt')).toBe('one');
  });
});
