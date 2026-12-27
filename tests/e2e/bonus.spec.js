import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('shows Safari install steps, including on narrow screens', async ({ page, isMobile }) => {
  await page.addInitScript(mobile => {
    const userAgent = mobile
      ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Version/26.0 Mobile Safari/604.1'
      : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.0 Safari/605.1.15';
    Object.defineProperty(navigator, 'userAgent', { value: userAgent });
  }, isMobile);
  if (isMobile) await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/cricket-icon-192.png');
  const install = page.getByRole('button', { name: 'Install Krikbuzz Live' });
  await expect(install).toBeVisible();
  await install.click();
  const dialog = page.getByRole('dialog', { name: 'Install Krikbuzz Live' });
  await expect(dialog.getByText(isMobile ? 'Add to Home Screen' : 'Add to Dock', { exact: true })).toBeVisible();
  if (isMobile) await expect(dialog.getByText('Open as Web App', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(install).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
});

test('submits a browser-mocked voice transcript to the real Ask endpoint', async ({ page }) => {
  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start() {
        queueMicrotask(() => {
          this.onresult({ results: [[{ transcript: 'What is the score?' }]] });
          this.onend();
        });
      }

      abort() {}
    };
  });

  await page.goto('/');
  const ask = page.getByRole('region', { name: 'Ask the match' });
  await ask.getByRole('button', { name: 'Speak a question' }).click();
  await expect(ask.getByLabel('Ask a match question')).toHaveValue('What is the score?');
  await ask.getByRole('button', { name: 'Send question' }).click();
  await expect(ask.getByRole('status')).toContainText(/\d+\/\d+ after \d+\.\d+ overs/);
  await expect(ask.getByRole('listitem')).toContainText(/delivery #\d+/i);
});

test('enables and disables wicket alerts with a browser-mocked push subscription', async ({ page }) => {
  test.skip(process.env.E2E_VERIFY_OFFLINE !== '1', 'Run against the production frontend with its service worker enabled.');
  const payload = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/krikbuzz-e2e-only',
    keys: { p256dh: 'A'.repeat(87), auth: 'A'.repeat(22) },
  };

  await page.addInitScript((subscription) => {
    let active = null;
    Notification.requestPermission = async () => 'granted';
    PushManager.prototype.getSubscription = async () => active;
    PushManager.prototype.subscribe = async ({ applicationServerKey, userVisibleOnly }) => {
      if (!userVisibleOnly || applicationServerKey[0] !== 0) throw new Error('Unexpected subscription options');
      active = {
        toJSON: () => subscription,
        async unsubscribe() {
          active = null;
          return true;
        },
      };
      return active;
    };
  }, payload);

  const requests = [];
  await page.route('**/api/matches/demo/push/key', (route) => route.fulfill({
    json: { publicKey: 'AA' },
  }));
  await page.route('**/api/matches/demo/push', async (route) => {
    const request = route.request();
    const method = request.method();
    requests.push({
      method,
      authorized: Boolean(request.headers().authorization?.startsWith('Bearer ')),
      body: request.postDataJSON(),
    });
    if (method === 'DELETE') await route.fulfill({ status: 204 });
    else await route.fulfill({ status: 201, json: { subscribed: true } });
  });

  const id = randomUUID();
  const credentials = { email: `push-e2e-${id}@example.com`, password: 'E2E push password #18' };
  const registration = await page.request.post('/api/auth/signup', {
    data: { ...credentials, name: `E2E Push ${id.slice(0, 8)}` },
  });
  expect(registration.status()).toBe(201);
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email').fill(credentials.email);
  await dialog.getByLabel('Password').fill(credentials.password);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  const bell = page.getByRole('button', { name: 'Wicket notifications' });
  await bell.click();
  await expect(page.getByText(/Wicket notifications are on/)).toBeVisible();
  await bell.click();
  await expect(page.getByText('Wicket notifications are off.', { exact: true })).toBeVisible();
  expect(requests).toEqual([
    { method: 'POST', authorized: true, body: payload },
    { method: 'DELETE', authorized: true, body: payload },
  ]);
});

test('requests server voice commentary and exposes browser playback controls', async ({ page }) => {
  await page.route('**/api/matches/demo/ai/features', route => route.fulfill({ json: { voice: true } }));
  await page.route('**/api/matches/demo/balls/*/voice', route => route.fulfill({
    json: { audio: 'SUQzBAAAAAAABFRTU0U=' },
  }));
  await page.goto('/');
  await page.getByRole('button', { name: /Listen to delivery #\d+/ }).first().click();
  const clip = page.locator('audio[controls]');
  await expect(clip).toHaveAttribute('aria-label', /Commentary for delivery #\d+/);
  await expect(clip).toHaveAttribute('src', /^data:audio\/mpeg;base64,/);
});
