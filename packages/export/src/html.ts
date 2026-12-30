/** The HTML of an exported game. */

export interface PageTexts {
  readonly title: string;
  /** Behind the game while it loads, and beside it where the page has another shape. */
  readonly background: string;
  /** The address of the picture for the browser's tab. */
  readonly icon: string | null;
  /** For what comes before the end of the body: the address of the start module, or its code with the files of the game. */
  readonly start: { readonly src: string } | { readonly code: string; readonly files: Readonly<Record<string, string>> };
}

const escape = (text: string): string =>
  text.replace(/[&<>"]/g, (sign) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[sign]!);

export function pageHtml({ title, background, icon, start }: PageTexts): string {
  const inside = 'code' in start;
  // The files are no code, so the source map doesn't have them once more. No name of a file may end the element.
  const script = inside
    ? `<script type="application/json" id="files">${JSON.stringify(start.files).replaceAll('<', '\\u003c')}</script>
    <script type="module">\n${start.code.replaceAll('</script', '<\\/script')}\n</script>`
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
      canvas { display: block; width: 100%; height: 100%; outline: none; touch-action: none; }
      progress { position: fixed; inset: 0; margin: auto; width: min(60vw, 320px); height: 8px; accent-color: #ffb224; }
      #message { position: fixed; inset: 0; margin: auto; width: min(90vw, 480px); height: fit-content; max-height: 80vh; overflow: auto; overflow-wrap: anywhere; padding: 20px; box-sizing: border-box; background: #2a181b; color: #ffd9d9; border-radius: 8px; font: 16px/1.4 system-ui, sans-serif; }
      #message button { display: block; margin-top: 14px; padding: 8px 16px; border: 0; border-radius: 6px; background: #ffb224; color: #12141a; font: inherit; cursor: pointer; }
    </style>
  </head>
  <body>
    <canvas tabindex="0" aria-label="${escape(title)}"></canvas>
    <progress max="1" value="0" aria-label="Loading"></progress>
    <p id="message" role="alert" hidden></p>
    <noscript><p style="color: #ffd9d9">This game needs JavaScript.</p></noscript>${fileHint}
    ${script}
  </body>
</html>
`;
}
