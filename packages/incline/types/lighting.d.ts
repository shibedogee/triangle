import type { Color, Point } from './math.js';

/** What a light is made from. */
export interface LightDef {
  /** `point` shines all around, `cone` to the right side of the node. Default `point`. */
  readonly kind?: 'point' | 'cone';
  /** `#RRGGBB`. Default white. */
  readonly color?: string;
  /** Default 1. */
  readonly intensity?: number;
  /** How far it reaches, in meters. Default 5. */
  readonly radius?: number;
  /** The width of a cone in radians. Default 0.8. */
  readonly angle?: number;
  /** Whether occluders cast shadows in it. Default false, because shadows cost time. */
  readonly shadows?: boolean;
  /** Meters in front of the picture. It matters for sprites with a normal map. Default 1. */
  readonly height?: number;
}

/** Lights up the world around the node. It only shows where `Lighting.ambient` is dark. */
export interface Light {
  /** The form of the light. */
  kind: 'point' | 'cone';
  /** The color of the light. */
  color: Color;
  /** 0 is off, 1 is normal. */
  intensity: number;
  /** How far it reaches, in meters. */
  radius: number;
  /** The width of a cone in radians. */
  angle: number;
  /** Whether occluders cast shadows in it. */
  shadows: boolean;
  /**
   * Meters in front of the picture. It matters for sprites with a normal map: the lower the light,
   * the more every bump shows.
   */
  height: number;
}

/** What an occluder is made from. */
export interface OccluderDef {
  /** The outline in meters around the node. By default the shapes of its body. */
  readonly points?: readonly Point[];
}

/** Casts a shadow in lights that have shadows turned on. */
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
