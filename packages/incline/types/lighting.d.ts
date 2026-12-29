import type { Color, Point } from './math.js';

/** The forms of light. */
export type LightKind = 'point' | 'cone' | 'directional';

/** What a light is made from. */
export interface LightDef {
  /**
   * `point` shines all around, `cone` to the right side of the node. `directional` is like the sun:
   * it shines on everything, wherever the node is, and goes to its right side. Default `point`.
   */
  readonly kind?: LightKind;
  /** `#RRGGBB`. Default white. */
  readonly color?: string;
  /** Default 1. */
  readonly intensity?: number;
  /** How far it reaches, in meters. Directional light has no end. Default 5. */
  readonly radius?: number;
  /** The width of a cone in radians. Default 0.8. */
  readonly angle?: number;
  /** Whether occluders cast shadows in it. Default false, because shadows cost time. */
  readonly shadows?: boolean;
  /**
   * Meters in front of the picture. It matters for sprites with a normal map. For directional light,
   * how many meters it comes nearer with each meter that it goes sideways. Default 1.
   */
  readonly height?: number;
}

/**
 * Lights up the world around the node, or all of it if the light is directional. It only shows where
 * `Lighting.ambient` is dark.
 */
export interface Light {
  /** The form of the light. */
  kind: LightKind;
  /** The color of the light. */
  color: Color;
  /** 0 is off, 1 is normal. */
  intensity: number;
  /** How far it reaches, in meters. Directional light has no end. */
  radius: number;
  /** The width of a cone in radians. */
  angle: number;
  /** Whether occluders cast shadows in it. */
  shadows: boolean;
  /**
   * Meters in front of the picture. It matters for sprites with a normal map: the lower the light,
   * the more every bump shows. For directional light, how many meters it comes nearer with each
   * meter that it goes sideways: 0 comes from the side, 1 at an angle of 45 degrees, and a large
   * number from the front.
   */
  height: number;
}

/** What an occluder is made from. */
export interface OccluderDef {
  /**
   * The outline in meters around the node. By default the shapes of its body and its solid tiles. A node
   * with neither has the outline of its sprite.
   */
  readonly points?: readonly Point[];
}

/**
 * Casts a shadow in lights that have shadows turned on, in the shape of the node's body or solid tiles. A
 * node with neither casts that of its sprite, as far as its image can be seen.
 */
export interface Occluder {
  /** False casts none. */
  enabled: boolean;
}

/** The light of the running scene. */
export declare const Lighting: {
  /** False draws everything at full brightness, as if there were no lights. Default false. */
  enabled: boolean;
  /** The color of the light that is everywhere. Black is a dark cave. */
  ambient: Color;
};
