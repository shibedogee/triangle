/** The engine for native games: what scripts import, and what starts a game in a runtime. */
import './native/globals-first.ts';
export * from './incline.ts';
export { startNative, type NativeOptions } from './native/player.ts';
