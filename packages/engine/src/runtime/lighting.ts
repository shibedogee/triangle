import { current } from './running.ts';

/** The light of one scene. */
export class LightingState {
  /** False draws everything at full brightness, as if there were no lights. */
  enabled = false;
  /** The color of the light that is everywhere. Black is a dark cave. */
  ambient = 0xffffff;
}

const lighting = (): LightingState => current('Lighting').scenes.main.lighting;

/** The light of the running scene. */
export const Lighting = Object.freeze({
  get enabled(): boolean {
    return lighting().enabled;
  },
  set enabled(enabled: boolean) {
    lighting().enabled = enabled;
  },
  get ambient(): number {
    return lighting().ambient;
  },
  set ambient(ambient: number) {
    lighting().ambient = ambient;
  },
});
