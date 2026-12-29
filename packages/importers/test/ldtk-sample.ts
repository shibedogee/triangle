/** A small project of LDtk, with what matters of each part. Tests change it before they write it. */
import { emptyPicture, encodePng } from '../src/png.ts';

const layer = (uid: number, identifier: string, type: string, more: object = {}) => ({
  uid, identifier, type, gridSize: 16, parallaxFactorX: 0, parallaxFactorY: 0, parallaxScaling: true, tilePivotX: 0, tilePivotY: 0, intGridValues: [], ...more,
});

const layerIn = (layerDefUid: number, __identifier: string, __type: string, more: object = {}) => ({
  layerDefUid, __identifier, __type, __gridSize: 16, __cWid: 8, __opacity: 1, __pxTotalOffsetX: 0, __pxTotalOffsetY: 0, __tilesetDefUid: null, visible: true,
  intGridCsv: [] as number[], autoLayerTiles: [] as object[], gridTiles: [] as object[], entityInstances: [] as object[], ...more,
});

const entity = (iid: string, __identifier: string, defUid: number, px: readonly [number, number], more: object = {}) => ({
  iid, __identifier, defUid, px, __pivot: [0.5, 1], __tags: [], __tile: null, width: 16, height: 16, fieldInstances: [] as object[], ...more,
});

const field = (__identifier: string, __type: string, __value: unknown) => ({ __identifier, __type, __value });

/** 8 by 4 cells. The lowest row is made of walls. */
const floor = Array.from({ length: 32 }, (_, index) => (index >= 24 ? 1 : index === 9 ? 3 : 0));

const level = (identifier: string, worldX: number, layerInstances: object[], more: object = {}) => ({
  identifier, iid: `level ${identifier}`, worldX, worldY: 0, worldDepth: 0, pxWid: 128, pxHei: 64, __bgColor: '#204060', bgRelPath: null, __bgPos: null,
  fieldInstances: [] as object[], externalRelPath: null, layerInstances: layerInstances as object[] | null, ...more,
});

export const sample = () => ({
  jsonVersion: '1.5.3',
  worldLayout: 'Free',
  worlds: [] as object[],
  defs: {
    layers: [
      layer(1, 'Front', 'Tiles'),
      layer(2, 'Things', 'Entities'),
      layer(3, 'Walls', 'IntGrid', { intGridValues: [{ value: 1, identifier: 'stone', color: '#FF0000' }, { value: 3, identifier: 'ledge', color: '#00FF00' }] }),
      layer(4, 'Hills', 'Tiles', { parallaxFactorX: 0.5, parallaxFactorY: 0.25 }),
    ],
    entities: [
      { uid: 10, identifier: 'Player', tileRenderMode: 'FitInside' },
      { uid: 11, identifier: 'Lift', tileRenderMode: 'NineSlice', nineSliceBorders: [1, 2, 3, 4], resizableX: true, tileOpacity: 0.5 },
    ],
    tilesets: [
      { uid: 20, identifier: 'Cave', relPath: 'art/cave.png', pxWid: 32, pxHei: 16, tileGridSize: 16, spacing: 0, padding: 0, customData: [{ tileId: 1, data: 'soft' }], enumTags: [{ enumValueId: 'Wet', tileIds: [0, 1] }] },
      { uid: 21, identifier: 'Icons', relPath: null, pxWid: 512, pxHei: 1024, tileGridSize: 16, spacing: 0, padding: 0 },
    ],
  },
  levels: [
    level('Start', 0, [
      layerIn(1, 'Front', 'Tiles', { __tilesetDefUid: 20, __pxTotalOffsetX: 8, gridTiles: [{ px: [16, 0], src: [16, 0], f: 1 }] }),
      layerIn(2, 'Things', 'Entities', {
        entityInstances: [
          entity('p', 'Player', 10, [24, 48], { __tile: { tilesetUid: 20, x: 16, y: 0, w: 16, h: 16 }, width: 32, height: 24, __tags: ['hero'] }),
          entity('l1', 'Lift', 11, [64, 32], {
            __tile: { tilesetUid: 20, x: 0, y: 0, w: 16, h: 16 }, width: 48,
            fieldInstances: [
              field('speed', 'Float', 1.5), field('path', 'Array<Point>', [{ cx: 0, cy: 1 }, { cx: 3, cy: 1 }]), field('next', 'EntityRef', { entityIid: 'l2' }),
              field('color', 'Color', '#112233'), field('note', 'String', null), field('kind', 'LocalEnum.Kind', 'Fast'),
            ],
          }),
        ],
      }),
      layerIn(3, 'Walls', 'IntGrid', {
        __tilesetDefUid: 20, intGridCsv: floor,
        // A row on the grid, a tile on top of the first, one beside the grid, and a clear one.
        autoLayerTiles: [
          ...Array.from({ length: 8 }, (_, column) => ({ px: [column * 16, 48], src: [0, 0], f: 0, a: 1 })),
          { px: [0, 48], src: [16, 0], f: 2, a: 1 }, { px: [20, 42], src: [16, 0], f: 0, a: 1 }, { px: [32, 0], src: [0, 0], f: 0, a: 0.5 },
        ],
      }),
      layerIn(4, 'Hills', 'Tiles', { __tilesetDefUid: 20, gridTiles: [{ px: [0, 16], src: [0, 0], f: 0 }] }),
    ], { fieldInstances: [field('music', 'String', 'calm')] }),
    level('Next', 128, [layerIn(2, 'Things', 'Entities', { entityInstances: [entity('l2', 'Lift', 11, [16, 16]), entity('l3', 'Lift', 11, [32, 16], { __tile: { tilesetUid: 21, x: 0, y: 0, w: 16, h: 16 } })] })]),
  ],
});

/** Two tiles of 16 by 16 pixels: a red one, and one that is half blue and half clear. */
export function samplePicture(): Promise<Uint8Array<ArrayBuffer>> {
  const picture = emptyPicture(32, 16);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 32; x++) if (x < 16 || y < 8) picture.data.set(x < 16 ? [255, 0, 0, 255] : [0, 0, 255, 255], (y * 32 + x) * 4);
  }
  return encodePng(picture);
}
