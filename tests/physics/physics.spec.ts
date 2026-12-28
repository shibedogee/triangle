import { expect, test } from '@playwright/test';

/** Drops a ball on the ground in the page, and returns what the page saw. */
async function dropBall() {
  const url = '/packages/engine/src/physics/index.ts';
  const { createPhysicsWorld } = (await import(
    /* @vite-ignore */ url
  )) as typeof import('../../packages/engine/src/physics/index.ts');
  const world = await createPhysicsWorld<string>();
  const ground = world.createBody(
    { type: 'static', shapes: [{ kind: 'box', width: 20, height: 1 }] },
    'ground',
    { y: 5 },
  );
  const ball = world.createBody({ shapes: [{ kind: 'circle', radius: 0.5 }] }, 'ball');
  const touched: string[] = [];
  ball.onContact((other) => touched.push(other));
  for (let step = 0; step < 180; step++) world.step(1 / 60);
  const result = { y: ball.position.y, touched, top: ground.position.y - 0.5 };
  world.destroy();
  return result;
}

test('Box2D loads and simulates in a browser', async ({ page }) => {
  const files: string[] = [];
  page.on('response', (response) => {
    if (response.url().includes('.wasm')) files.push(new URL(response.url()).pathname);
  });
  await page.goto('/tests/blank.html');
  const { y, touched, top } = await page.evaluate(dropBall);
  expect(y + 0.5).toBeCloseTo(top, 1);
  expect(touched).toEqual(['ground']);
  expect(files).toEqual(['/packages/box2d/dist/box2d-simd.wasm']);
});

test('a page whose security policy forbids eval can still run physics', async ({ page }) => {
  await page.route('**/tests/blank.html', async (route) => {
    const response = await route.fetch();
    const headers = {
      ...response.headers(),
      'content-security-policy': "script-src 'self' 'wasm-unsafe-eval'",
    };
    await route.fulfill({ response, headers });
  });
  await page.goto('/tests/blank.html');
  // Playwright's own `evaluate` is not bound by the policy, but what it imports is.
  const evalWorks = await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.inlineRan = true';
    document.head.append(script);
    return 'inlineRan' in window;
  });
  expect(evalWorks).toBe(false);
  expect((await page.evaluate(dropBall)).touched).toEqual(['ground']);
});
