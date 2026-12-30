/** The Animation tab below the scene: the animations of the selected sprite's image, with the image to take frames from. */
import { batch } from '@preact/signals';
import { active, chosenFile, project, workspace } from '../state.ts';
import { Button, Empty } from '../ui/controls.tsx';
import { AnimationPanel, Preview } from './frames.tsx';
import { anchorNow, Guess, isSmooth } from './import-settings.tsx';
import { animationOf, imageNow, useSheet } from './open-sheet.ts';
import { Carried, SheetImage } from './slice.tsx';

export function AnimationDock() {
  const { value: open } = project;
  const sprite = active.value?.def.sprite;
  const own = sprite?.texture;
  const image = own !== undefined && open!.paths.value.includes(own) ? own : imageNow();
  const tools = useSheet(image);
  if (image === null) return <Empty title="No image"><span>Select a sprite, or choose an image in the file browser.</span></Empty>;
  if (tools === null || tools.image !== image) return <Empty title="Reading the image…" />;
  const larger = <Button small flat icon="go-to" title="Slice it and work on it with more room, in the Assets sheet" onClick={() => batch(() => { chosenFile.value = image; workspace.value = 'Assets'; })}>Larger</Button>;
  const anchor = (sprite?.texture === image ? sprite.anchor : undefined) ?? anchorNow(tools);
  return (
    <div class="animate">
      {tools.type === 'sheet'
        ? <AnimationPanel tools={tools}>{larger}</AnimationPanel>
        : <div class="panel animating"><div class="head"><span class="title grow cut">Animation</span>{larger}</div><Guess tools={tools} /></div>}
      {animationOf(tools) !== null && <Preview tools={tools} anchor={anchor} smooth={isSmooth(tools)} background={open!.settings.value.value.display?.background ?? '#000'} />}
      <SheetImage tools={tools} anchor={anchor} />
      <Carried />
    </div>
  );
}
