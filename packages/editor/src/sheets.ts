/** The sheets beside that of the scene, by their names. */
import type { FunctionComponent } from 'preact';
import { AssetsSheet } from './panels/assets.tsx';
import { AudioSheet } from './panels/audio.tsx';
import { ExportSheet } from './panels/export.tsx';
import { Editing, PhysicsBar, PhysicsDock, PhysicsLeft, PhysicsRight } from './panels/physics.tsx';
import { SettingsSheet } from './settings/page.tsx';
import { ShaderSheet } from './shader/sheet.tsx';
import { ScriptSheet } from './scripts/sheet.tsx';

export const sheets: Readonly<Record<string, FunctionComponent>> & Readonly<Record<'PhysicsLeft' | 'PhysicsRight' | 'PhysicsBar' | 'PhysicsDock' | 'Editing', FunctionComponent>> = { Script: ScriptSheet, Audio: AudioSheet, Assets: AssetsSheet, Shaders: ShaderSheet, Settings: SettingsSheet, Export: ExportSheet, PhysicsLeft, PhysicsRight, PhysicsBar, PhysicsDock, Editing };
