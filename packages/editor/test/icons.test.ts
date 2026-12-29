import { describe, expect, test } from 'vitest';
import { iconOfFile } from '../src/ui/icon.tsx';
import { colorOfIcon, drawingOf, ICON_NAMES } from '../src/ui/icons.ts';

describe('icons', () => {
  test('are drawn from numbers that make sense, in the color of the text and their own', () => {
    for (const name of ICON_NAMES) {
      const drawing = drawingOf(name);
      expect(drawing, name).toMatch(/^(<path d="M[-\d. MLHVAaCcSsQqmlhvzt]+"( stroke="[^"]+")?( fill="[^"]+")?( fill-opacity="\.2")?\/>)+$/);
      expect(colorOfIcon(name), name).toMatch(/^#[0-9A-F]{6}$/);
      // --tint takes the place of each color of its own.
      expect(drawing.replaceAll(/var\(--tint,#[0-9A-F]{6}\)/g, ''), name).not.toContain('#');
    }
  });

  test('tell files apart', () => {
    expect(['a.ts', 'a.js', 'a.coffee', 'a.dart', 'A.PNG', 'a.png.sheet', 'a.scene', 'a.wav', 'a.wgsl', 'a.woff2', 'a.tileset', 'LICENSE'].map(iconOfFile)).toEqual([
      'file-ts', 'file-js', 'file-coffee', 'file-dart', 'file-image', 'file-sheet', 'file-scene', 'file-sound', 'file-shader', 'file-font', 'file-tilemap', 'file-other',
    ]);
  });
});
