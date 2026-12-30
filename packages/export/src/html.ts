/** The HTML of an exported game. */

export interface PageTexts {
  readonly title: string;
  /** Behind the game while it loads, and beside it where the page has another shape. */
  readonly background: string;
  /** The address of the picture for the browser's tab. */
  readonly icon: string | null;
  /** The address of a picture that is there while the game loads. */
  readonly loadingImage: string | null;
  /** The size of the game in the page, in CSS pixels. Without it, the game fills the page. */
  readonly size: { readonly width: number; readonly height: number } | null;
  /** A whole page for browsers that can't show the game, as HTML. */
  readonly noSupport: string | null;
  /** For what comes before the end of the body: the address of the start module, or its code with the files of the game. */
  readonly start: { readonly src: string } | { readonly code: string; readonly files: Readonly<Record<string, string>> };
}

const escape = (text: string): string =>
  text.replace(/[&<>"]/g, (sign) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[sign]!);

/** Data for the code of the page. Nothing in it may end the element. */
const dataElement = (id: string, value: unknown): string =>
  `<script type="application/json" id="${id}">${JSON.stringify(value).replaceAll('<', '\\u003c')}</script>\n    `;

export function pageHtml({ title, background, icon, loadingImage, size, noSupport, start }: PageTexts): string {
  const inside = 'code' in start;
  // The files are no code, so the source map doesn't have them once more. No name of a file may end the element.
  const script = inside
    ? `${dataElement('files', start.files)}<script type="module">\n${start.code.replaceAll('</script', '<\\/script')}\n</script>`
    : `<script type="module" src="${escape(start.src)}"></script>`;
  // Browsers don't load modules from a file on the disk, and would only show an empty page.
  const fileHint = inside
    ? ''
    : `
    <script>
      if (location.protocol === 'file:') {
        var message = document.getElementById('message');
        message.textContent = 'This game has to be opened from a web server, not from a file. To open it from the disk, export it as one HTML file.';
        message.hidden = false;
      }
    </script>`;
  const canvas = size === null
    ? 'width: 100%; height: 100%;'
    : `position: fixed; inset: 0; margin: auto; width: min(${size.width}px, 100%); height: min(${size.height}px, 100%);`;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <title>${escape(title)}</title>
    <link rel="icon" href="${icon === null ? 'data:,' : escape(icon)}">
    <style>
      * { box-sizing: border-box; }
      html, body { height: 100%; margin: 0; overflow: hidden; background: ${background}; }
      canvas { display: block; ${canvas} outline: none; touch-action: none; }${size === null ? '' : '\n      html:fullscreen canvas { width: 100%; height: 100%; }'}
      #loading { position: fixed; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px; padding: 24px; pointer-events: none; }
      #loading img { min-height: 0; max-width: min(90vw, 960px); max-height: 70vh; object-fit: contain; }
      progress { flex: none; width: min(60vw, 320px); height: 8px; accent-color: #ffb224; }
      #message { position: fixed; inset: 0; margin: auto; width: min(90vw, 480px); height: fit-content; max-height: 80vh; overflow: auto; overflow-wrap: anywhere; padding: 20px; box-sizing: border-box; background: #2a181b; color: #ffd9d9; border-radius: 8px; font: 16px/1.4 system-ui, sans-serif; }
      #message button { display: block; margin-top: 14px; padding: 8px 16px; border: 0; border-radius: 6px; background: #ffb224; color: #12141a; font: inherit; cursor: pointer; }
    </style>
  </head>
  <body>
    <canvas tabindex="0" aria-label="${escape(title)}"></canvas>
    <div id="loading">${loadingImage === null ? '' : `<img src="${escape(loadingImage)}" alt="">`}<progress max="1" value="0" aria-label="Loading"></progress></div>
    <p id="message" role="alert" hidden></p>
    <noscript><p style="color: #ffd9d9">This game needs JavaScript.</p></noscript>${fileHint}
    ${noSupport === null ? '' : dataElement('no-support', noSupport)}${script}
  </body>
</html>
`;
}
