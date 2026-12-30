import type { Page } from '@playwright/test';

/** Picks a template on the page of templates, which has all of them. */
export async function pickTemplate(page: Page, template: string | RegExp): Promise<void> {
  await page.getByRole('button', { name: 'Templates', exact: true }).click();
  await page.getByRole('radiogroup', { name: 'Templates' }).getByRole('radio', { name: template }).click();
}

/** What was changed in the settings holds from now on. */
export async function saveSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Save settings', exact: true }).click();
  await page.getByText('No unsaved changes').waitFor();
}

/** Makes a project with the form, and waits for its scene. */
export async function newProject(page: Page, template: string | RegExp, renderer: 'auto' | 'webgpu' | 'webgl2' = 'auto'): Promise<void> {
  await pickTemplate(page, template);
  if (renderer === 'webgl2') await page.getByRole('button', { name: 'WebGL2 only' }).click();
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByLabel('Scene view').waitFor();
  if (renderer !== 'webgpu') return;
  // The form offers what most games need. This one is in the settings.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('radio', { name: /^WebGPU only/ }).click();
  await saveSettings(page);
  await page.locator('.tabs').getByText('Scene', { exact: true }).click();
}
