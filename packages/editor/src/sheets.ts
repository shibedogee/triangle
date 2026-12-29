/** The sheets beside that of the scene, by their names. */
import type { FunctionComponent } from 'preact';

const None: FunctionComponent = () => null;
export const sheets: Readonly<Record<string, FunctionComponent>> & Readonly<Record<'PhysicsLeft' | 'PhysicsRight' | 'PhysicsBar' | 'Credits', FunctionComponent>> = { PhysicsLeft: None, PhysicsRight: None, PhysicsBar: None, Credits: None };
