/** The sheets beside that of the scene, by their names. */
import type { FunctionComponent } from 'preact';
import { ScriptSheet } from './scripts/sheet.tsx';

const None: FunctionComponent = () => null;
export const sheets: Readonly<Record<string, FunctionComponent>> & Readonly<Record<'PhysicsLeft' | 'PhysicsRight' | 'PhysicsBar' | 'Credits', FunctionComponent>> = { Script: ScriptSheet, PhysicsLeft: None, PhysicsRight: None, PhysicsBar: None, Credits: None };
