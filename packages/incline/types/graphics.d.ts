import type { AssetPath, LayerName } from './names.js';
import type { Color, Point, Ramp, Rect, Vec2 } from './math.js';
import type { EffectList } from './effects.js';
import type { Node2D } from './node.js';

/** An image that is ready to be drawn. `Assets.texture(path)` returns it. */
export interface Texture {
  /** Pixels. */
  readonly width: number;
  /** Pixels. */
  readonly height: number;
}

/** A pixel rectangle inside a texture. */
export interface Frame {
  /** Left edge. */
  readonly x: number;
  /** Top edge. */
  readonly y: number;
  /** Pixels. */
  readonly width: number;
  /** Pixels. */
  readonly height: number;
}

/**
 * How a picture is mixed with what is behind it. `add` makes light, `multiply` makes shade and
 * `screen` is a softer `add`.
 */
export type BlendMode = 'normal' | 'add' | 'multiply' | 'screen' | 'overlay' | 'erase';

/** What everything that is drawn has. */
interface Drawn {
  /** Multiplied with the picture. White, `0xffffff`, leaves it as it is. */
  tint: Color;
  /** 0 is invisible, 1 is solid. It doesn't pass on to the nodes below; `node.opacity` does. */
  alpha: number;
  /** How it is mixed with what is behind it. */
  blend: BlendMode;
}

/** How an image fills a size that isn't its own. */
export type SpriteFit =
  /** Makes it larger or smaller. */
  | 'stretch'
  /** Repeats it. */
  | 'tile'
  /** Keeps the corners and stretches the rest, for panels and buttons. */
  | 'nineSlice'
  /** Keeps the corners and repeats the rest. */
  | 'nineTile';

/** Pixels at each side of an image. */
export interface Edges {
  /** From the left. */
  readonly left: number;
  /** From the top. */
  readonly top: number;
  /** From the right. */
  readonly right: number;
  /** From the bottom. */
  readonly bottom: number;
}

/** What a sprite is made from. */
export interface SpriteDef {
  /** Path of the image. */
  readonly texture: AssetPath;
  /**
   * The part of the image to show: pixels, or the name of a slice. Default all of it. The slices are in
   * the `.sheet` file beside the image. One can have edges and an anchor, for example from Aseprite.
   */
  readonly frame?: Frame | string;
  /** Width and height in meters. By default the size in pixels / `pixelsPerMeter`. */
  readonly size?: readonly [width: number, height: number];
  /** The point of the image that sits at the node, 0 to 1. By default the one of the slice or of the image, which its `.sheet` file has, or [0.5, 0.5]. */
  readonly anchor?: readonly [x: number, y: number];
  /** Default false. */
  readonly flipX?: boolean;
  /** Default false. */
  readonly flipY?: boolean;
  /** `#RRGGBB`. Default white, which leaves the image as it is. */
  readonly tint?: string;
  /** 0 to 1. Default 1. */
  readonly alpha?: number;
  /** Default `normal`. */
  readonly blend?: BlendMode;
  /** Default `stretch`. */
  readonly fit?: SpriteFit;
  /** The corners for `nineSlice` and `nineTile`. By default those of the slice. */
  readonly edges?: Edges;
  /**
   * An image whose colors say which way the surface faces, for lights: red is right, green is up and
   * blue is ahead. It is laid out like the texture, and can have another size. Without one, light
   * falls on the sprite evenly.
   */
  readonly normalMap?: AssetPath;
}

/** The image that a node shows, at the node's place. */
export interface Sprite extends Drawn {
  /** The whole image. */
  texture: Texture;
  /**
   * The part to show, or null for all of it. It can be set to the name of a slice from the asset
   * editor. An `Animator` changes it. That leaves `edges` and `anchor` as they are.
   */
  get frame(): Frame | null;
  set frame(frame: Frame | string | null);
  /**
   * Meters, before the scale of the node. Until it is set, it comes from the pixels of the frame
   * or texture and the project's `pixelsPerMeter`, and changes along with them.
   */
  width: number;
  /** Like `width`. */
  height: number;
  /** The point of the image that sits at the node, 0 to 1. (0.5, 0.5) is the center. */
  readonly anchor: Vec2;
  /** Mirrors it left to right. */
  flipX: boolean;
  /** Mirrors it top to bottom. */
  flipY: boolean;
  /** How the image fills `width` and `height`. */
  fit: SpriteFit;
  /** The corners for `nineSlice` and `nineTile`. */
  edges: Edges | null;
  /** Moves the image inside a sprite with the fit `tile`, in meters. */
  readonly tileOffset: Vec2;
  /**
   * An image whose colors say which way the surface faces, for lights: red is right, green is up and
   * blue is ahead. It is laid out like the texture, and turns and flips along with the sprite. Null
   * lets light fall on the sprite evenly.
   */
  normalMap: Texture | null;
}

/** Where lines of text begin or end. */
export type TextAlign = 'left' | 'center' | 'right';

/** What text is made from. */
export interface TextDef {
  /** The words. `\n` starts a new line. */
  readonly text: string;
  /** Path of a font, or of a bitmap font. Default the project's font. */
  readonly font?: AssetPath;
  /** Height of a line in meters. Default 0.5. */
  readonly size?: number;
  /** `#RRGGBB`. Default white. */
  readonly color?: string;
  /** Default `center`. */
  readonly align?: TextAlign;
  /** Lines longer than this many meters go on in the next one. Default never. */
  readonly wrap?: number;
  /** A line around the letters: its color, `#RRGGBB`, and its width in meters. Bitmap fonts have none. */
  readonly outline?: { readonly color: string; readonly width: number };
  /** Shows only so many letters. Default all. */
  readonly visibleLetters?: number;
}

/**
 * Text in the world, with its middle at the height of the node. For text on the screen, use a
 * `label` of the user interface.
 */
export interface Text extends Drawn {
  /** The words. */
  text: string;
  /** Path of the font. */
  font: AssetPath;
  /** Height of a line in meters. */
  size: number;
  /** The color of the letters. */
  color: Color;
  /** `left` begins at the node, `right` ends there, and `center` has its middle there. */
  align: TextAlign;
  /** Lines longer than this many meters go on in the next one. Null is never. */
  wrap: number | null;
  /** Shows only so many letters, for text that appears bit by bit. Null shows all. */
  visibleLetters: number | null;
  /** How many letters it has, for `visibleLetters`. */
  readonly letterCount: number;
  /** A line around the letters, or null. Bitmap fonts have none. */
  outline: { readonly color: Color; readonly width: number } | null;
  /** How wide the text is now, in meters. */
  readonly width: number;
  /** How high the text is now, in meters. */
  readonly height: number;
}

/** How a shape is filled and outlined. Without a fill only the line is drawn. */
export interface DrawStyle {
  /** Color of the inside. */
  readonly fill?: Color;
  /** 0 to 1. Default 1. */
  readonly fillAlpha?: number;
  /** Color of the line. */
  readonly stroke?: Color;
  /** Meters. Default 0.05. */
  readonly lineWidth?: number;
}

/** What a drawing is made from. A script draws the rest. */
export interface DrawingDef {
  /** 0 to 1. Default 1. */
  readonly alpha?: number;
  /** Default `normal`. */
  readonly blend?: BlendMode;
}

/**
 * Lines and shapes at the node, in meters. They stay until `clear`, so draw again only when
 * something changes. Every call returns the drawing, so calls can follow each other.
 */
export interface Drawing extends Drawn {
  /** Takes everything away. */
  clear(): this;
  /** A line through these points. */
  line(points: readonly Point[], style: DrawStyle): this;
  /** A rectangle. `x` and `y` are the top left corner. */
  rect(x: number, y: number, width: number, height: number, style: DrawStyle & { readonly corner?: number }): this;
  /** A circle. */
  circle(x: number, y: number, radius: number, style: DrawStyle): this;
  /** Part of a ring, from one angle clockwise to another. */
  arc(x: number, y: number, radius: number, from: number, to: number, style: DrawStyle): this;
  /** A closed shape through these points. */
  polygon(points: readonly Point[], style: DrawStyle): this;
}

/** What a trail is made from. */
export interface TrailDef {
  /** How many seconds a point of the trail lasts. Default 0.5. */
  readonly lifetime?: number;
  /** Meters, from the newest to the oldest point. Default [0.2, 0]. */
  readonly width?: Ramp;
  /** Colors from the newest to the oldest point. Default white. */
  readonly color?: string | readonly string[];
  /** From the newest to the oldest point, 0 to 1. Default [1, 0]. */
  readonly alpha?: Ramp;
  /** An image that is stretched along the trail, its left side at the newest point. */
  readonly texture?: AssetPath;
  /** Default `normal`. */
  readonly blend?: BlendMode;
}

/** A ribbon that follows the node, such as the swing of a sword or smoke. */
export interface Trail {
  /** False stops adding to it. What is there fades out. */
  active: boolean;
  /** How many seconds a point lasts. */
  lifetime: number;
  /** Meters, from the newest to the oldest point. */
  width: Ramp;
  /** From the newest to the oldest point. */
  color: Color | readonly Color[];
  /** From the newest to the oldest point, 0 to 1. */
  alpha: Ramp;
  /** How it is mixed with what is behind it. */
  blend: BlendMode;
  /** Takes the whole trail away, for example before a teleport. */
  clear(): void;
}

/** How a background layer moves. */
export interface ParallaxDef {
  /** 1 moves with the world, 0 stays with the camera. 0.5 looks far away. Default [0.5, 0.5]. */
  readonly factor?: readonly [x: number, y: number];
  /** Repeats the picture without end, sideways, up and down, or both. Default `none`. */
  readonly repeat?: 'none' | 'x' | 'y' | 'both';
  /** Moves on its own, in m/s, such as clouds. Default [0, 0]. */
  readonly drift?: readonly [x: number, y: number];
}

/** Moves a node and those below it against the camera, to look farther away or nearer. */
export interface Parallax {
  /** 1 moves with the world, 0 stays with the camera. More than 1 is in front. */
  readonly factor: Vec2;
  /** Repeats the picture without end. */
  repeat: 'none' | 'x' | 'y' | 'both';
  /** Moves on its own, in m/s. */
  readonly drift: Vec2;
}

/** A drawing layer from the project settings. */
export interface Layer {
  /** The layer's name. */
  readonly name: LayerName;
  /** Nodes on the layer start at this z, which is a whole number like theirs. */
  readonly z: number;
  /** Hides everything on the layer. */
  visible: boolean;
  /**
   * `z` draws in the order of the scene tree. `y` draws nodes that are lower on the screen later,
   * for games seen from above. Each node counts by itself there, so give a character that is made of
   * parts `drawsAsOne`.
   */
  sortBy: 'z' | 'y';
  /** Changes how the whole layer looks. */
  readonly effects: EffectList;
}

/** Things that only some graphics APIs or browsers can do. */
export type GraphicsFeature = 'compute' | 'floatTextures' | 'msaa';

/** How the game is drawn. */
export declare const Graphics: {
  /** What draws the game in this browser. */
  readonly backend: 'webgpu' | 'webgl2';
  /** Whether this browser and graphics API can do something. */
  supports(feature: GraphicsFeature): boolean;
  /** The color behind everything. */
  background: Color;
  /** How many pixels of an image make a meter. It is set in the project settings. */
  readonly pixelsPerMeter: number;
  /** A layer from the project settings. Throws if there is none with this name. */
  layer(name: LayerName): Layer;
  /** All layers, the ones at the back first. */
  readonly layers: readonly Layer[];
  /** Takes a picture of the game as it is now, as a PNG. */
  screenshot(): Promise<Blob>;
  /**
   * Makes a texture that a camera can draw on, in whole pixels:
   * `node.camera.texture = Graphics.createCameraTexture(160, 90)`.
   */
  createCameraTexture(width: number, height: number): Texture;
  /** Draws a node and those below it into a new texture, for example for a map or a photo. */
  capture(node: Node2D, area?: Rect): Promise<Texture>;
};
