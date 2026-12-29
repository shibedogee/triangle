import { render } from 'preact';
import { App } from './app.tsx';
import { copyWhole } from './ui/long.tsx';
import './ui/style.css';

document.addEventListener('copy', copyWhole);
render(<App />, document.getElementById('app')!);
