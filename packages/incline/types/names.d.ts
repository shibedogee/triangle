/**
 * The names that one project defines. It is empty here. The editor writes a small file into each
 * project that fills it in, so that names are completed while typing and a misspelled one is found
 * before the game runs:
 *
 *     declare module 'incline' {
 *       interface ProjectNames {
 *         buttons: 'jump' | 'pause';
 *         axes: 'move_x';
 *       }
 *     }
 *
 * A kind that isn't filled in accepts every string. The editor also lists the names of all `nodes`. `find` takes
 * others too, since scripts make nodes as well, so that list only serves to notice a misspelled one.
 */
export interface ProjectNames {}

/**
 * The nodes in the scenes and prefabs of one project that have a class of their own, by name: elements of the
 * user interface, and nodes with a script. The script editor fills it in too, so that `find('Coins')` is known
 * to be a `Label`, and `find('Player')` to have what its script has:
 *
 *     declare module 'incline' {
 *       interface ProjectNodes {
 *         Coins: Label;
 *         Player: import('./scripts/player.js').default;
 *       }
 *     }
 */
export interface ProjectNodes {}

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
/** A region of a sound from the Audio sheet. */
export type RegionName = Known<'regions'>;
/** A tag. Scripts can also use tags that the project settings don't list. */
export type TagName = Suggested<'tags'>;
/**
 * A file of the project, starting at the project folder: `sprites/player.png`. A leading `res://`
 * is allowed and means the same. The file's name alone, `player.png`, works while no other file
 * has the same name. What a camera draws on a texture is `camera:` and the name of that.
 */
export type AssetPath = Suggested<'assets'>;
