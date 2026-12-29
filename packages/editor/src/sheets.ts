/** The sheets beside that of the scene, by their names. */
import type { FunctionComponent } from 'preact';
import { AssetsSheet } from './panels/assets.tsx';
import { AudioSheet } from './panels/audio.tsx';
import { CreditsPage } from './panels/credits.tsx';
import { ExportSheet } from './panels/export.tsx';
import { PhysicsBar, PhysicsLeft, PhysicsRight } from './panels/physics.tsx';
import { SettingsSheet } from './panels/settings.tsx';
import { ShaderSheet } from './shader/sheet.tsx';
import { ScriptSheet } from './scripts/sheet.tsx';

export const sheets: Readonly<Record<string, FunctionComponent>> & Readonly<Record<'PhysicsLeft' | 'PhysicsRight' | 'PhysicsBar' | 'Credits', FunctionComponent>> = { Script: ScriptSheet, Audio: AudioSheet, Assets: AssetsSheet, Shaders: ShaderSheet, Settings: SettingsSheet, Export: ExportSheet, PhysicsLeft, PhysicsRight, PhysicsBar, Credits: CreditsPage };
