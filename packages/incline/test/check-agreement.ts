/**
 * Compares the engine with the definitions in `types`, for `npm run typecheck`. The comparison
 * itself is in `agreement.ts`.
 *
 * It uses a copy of the engine's types in which everything speaks of the nodes of the definitions.
 * Otherwise a difference in one part of a node would be one in every type that has to do with nodes.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const copy = join(root, 'node_modules/.cache/agreement');
const types = join(import.meta.dirname, '../types');

// A new type that nobody compares would never fail.
const compared = readFileSync(join(import.meta.dirname, 'agreement.ts'), 'utf8');
const missing = readdirSync(types)
  .flatMap((name) => [
    ...readFileSync(join(types, name), 'utf8').matchAll(/^export (?:declare )?(?:interface|type|class|const) (\w+)/gm),
  ])
  .map(([, name]) => name!)
  .filter((name) => !new RegExp(`\\b${name}\\b`).test(compared));
if (missing.length > 0) {
  console.error(`packages/incline/test/agreement.ts doesn't compare: ${missing.join(', ')}`);
  process.exit(1);
}

function tsc(project: string): void {
  const compiler = join(root, 'node_modules/typescript/bin/tsc');
  const { status } = spawnSync(process.execPath, [compiler, '-p', join(import.meta.dirname, project)], {
    cwd: root,
    stdio: 'inherit',
  });
  if (status !== 0) process.exit(status ?? 1);
}

rmSync(copy, { recursive: true, force: true });
tsc('tsconfig.engine.json');

for (const name of readdirSync(copy, { recursive: true, encoding: 'utf8' })) {
  if (!name.endsWith('.d.ts')) continue;
  const file = join(copy, name);
  let text = readFileSync(file, 'utf8');
  // `Node2D` and `SceneNode` are taken out of the lists of names that come from the engine's file.
  text = text.replaceAll(/^import (?:type )?\{([^}]*)\} from '[./]+\/node\.ts';$/gm, (line) => line.replaceAll(/(type )?\b(Node2D|SceneNode),?/g, ''));
  text = text.replace(/^(export \{.*)\bNode2D\b/m, '$1EngineNode as Node2D').replace(/^(export \{.*)\bSceneNode\b/m, '$1EngineSceneNode as SceneNode');
  if (name.endsWith('/node.d.ts')) text = text.replace('class SceneNode', 'class EngineSceneNode').replace('class Node2D extends SceneNode', 'class EngineNode extends EngineSceneNode');
  writeFileSync(file, `import { type Node2D, SceneNode } from 'defined';\n${text}`);
}
tsc('tsconfig.json');
