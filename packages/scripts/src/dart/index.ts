/** What the editor and Dart's tools need of the build. */
export { relativePath } from '../paths.ts';
export { type Compiled, dartLibrary, type DartTools } from './build.ts';
export { declarationsOf, type Declared } from './declare.ts';
export { type DartLibrary, DartScripts, exposedIn, type ForeignClass, type ForeignScript, makeProgram } from './program.ts';
export { type DartClass, type DartField, type DartScript, readDart } from './read.ts';
