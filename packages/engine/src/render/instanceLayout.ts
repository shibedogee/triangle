/**
 * One record per sprite, the same bytes for both backends. The sprite is a parallelogram in clip
 * space: a corner (the top left one of an unrotated sprite) and the two edges that leave it.
 *
 * The position of an attribute in `INSTANCE_ATTRIBUTES` is its location in the shaders.
 */
export const INSTANCE_ATTRIBUTES = [
  /** Clip space: the edge along the sprite's x axis (x, y), then the one along its y axis. */
  { format: 'float32x4', offset: 0 },
  /** Clip space: the corner. */
  { format: 'float32x2', offset: 16 },
  /** Texture pixels: x and y at the corner, then x and y at the opposite corner. */
  { format: 'float32x4', offset: 24 },
  /** Red, green and blue of the tint. The fourth byte is not used. */
  { format: 'unorm8x4', offset: 40 },
  { format: 'float32', offset: 44 },
] as const;

/** Size of a record in 4-byte words. */
export const INSTANCE_WORDS = 12;

export const INSTANCE_BYTES = INSTANCE_WORDS * 4;
