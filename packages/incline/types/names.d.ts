/**
 * The names that one project defines. It is empty here. The editor writes a small file into each
 * project that fills it in, so that names are completed while typing and a misspelled one is an
 * error before the game runs:
 *
 *     declare module 'incline' {
 *       interface ProjectNames {
 *         buttons: 'jump' | 'pause';
 *         axes: 'move_x';
 *       }
 *     }
 *
 * A kind that isn't filled in accepts every string.
 */
export interface ProjectNames {}

/**
 * The elements of the user interface in the scenes and prefabs of one project, by name, each with its
 * class. The script editor fills it in too, so that `find('Coins')` is known to be a `Label`:
 *
 *     declare module 'incline' {
 *       interface ProjectElements {
 *         Coins: Label;
 *       }
 *     }
 */
export interface ProjectElements {}

/** The names of one kind, or any string if the project doesn't list them. */
type Known<Kind extends string> = ProjectNames extends Record<Kind, infer Names extends string>
  ? Names
  : string;

/** Completes the names that are known, and still accepts names put together while the game runs. */
type Suggested<Kind extends string> = Known<Kind> | (string & {});

/** An input action of the kind "button" from the project settings. */
export type ButtonName = Known<'buttons'>;
/** An input action of the kind "axis" from the project settings. */
export type AxisName = Known<'axes'>;
/** A drawing layer from the project settings. */
export type LayerName = Known<'layers'>;
/** A collision category from the project settings. */
export type CategoryName = Known<'categories'>;
/** A bus of the audio mixer. */
export type BusName = Known<'buses'>;
/** A tag. Scripts can also use tags that the project settings don't list. */
export type TagName = Suggested<'tags'>;
/**
 * A file of the project, starting at the project folder: `sprites/player.png`. A leading `res://`
 * is allowed and means the same. The file's name alone, `player.png`, works while no other file
 * has the same name. What a camera draws on a texture is `camera:` and the name of that.
 */
export type AssetPath = Suggested<'assets'>;
