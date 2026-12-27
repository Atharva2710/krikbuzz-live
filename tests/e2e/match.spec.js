import { randomUUID } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { applyDelivery, initialState } from '../../apps/api/cricket.js';

async function openMatch(page) {
  const runtimeErrors = [];
  page.on('pageerror', (error) => runtimeErrors.push(error.message));
  await page.goto('/');
  expect(runtimeErrors).toEqual([]);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(' vs ');
  await expect(page.getByRole('region', { name: 'Match scoreboard' }).getByText('Live now', { exact: true })).toBeVisible();
}

function sectionLinks(page) {
  return page.getByRole('navigation', { name: 'Match centre sections' });
}

async function expectAccessible(page) {
  const audit = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const defects = audit.violations.map(({ id, nodes }) => ({
    id, elements: nodes.map(({ target }) => target.join(' ')),
  }));
  expect(defects).toEqual([]);
}

test('follows the delivery stream and navigates the responsive match centre', async ({ page }) => {
  await openMatch(page);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to match content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();

  const feed = page.getByRole('region', { name: 'Ball-by-ball' });
  const delivery = feed.getByRole('listitem').first();
  await expect(delivery).toBeVisible();
  const first = await delivery.innerText();
  await expect.poll(() => delivery.innerText(), { timeout: 12000 }).not.toBe(first);

  await sectionLinks(page).getByRole('link', { name: 'Scorecard' }).click();
  const scorecard = page.getByRole('region', { name: 'Scorecard' });
  await expect(scorecard.getByRole('heading', { level: 3 })).toHaveCount(2);
  await expect(sectionLinks(page).getByRole('link', { name: 'Scorecard' }))
    .toHaveAttribute('aria-current', 'page');
  const overflow = await page.evaluate(() => (
    document.documentElement.scrollWidth - document.documentElement.clientWidth
  ));
  expect(overflow).toBeLessThanOrEqual(1);
});

test('keeps team crests compact and leaves room for full names and scores', async ({ page }) => {
  const { state } = applyDelivery(initialState(), { batRuns: 4 });
  state.scorecards[0].runs = 124;
  state.scorecards[0].wickets = 7;
  await page.route('**/api/matches', route => route.fulfill({ json: { matches: [{ id: 'demo', state, lastSeq: 1 }] } }));
  await page.route('**/api/matches/demo/balls?since=*', route => route.fulfill({ json: { balls: [] } }));
  await page.routeWebSocket('**/ws?*', () => {});

  await page.goto('/');
  const board = page.getByRole('region', { name: 'Match scoreboard' });
  await expect(board.getByRole('heading', { level: 1 })).toHaveText('MI vs RCB');
  const cards = board.locator('.score-block');
  await expect(cards.first()).toContainText('Mumbai Indians');
  await expect(cards.first()).toContainText('124/7');
  await expect(cards.last()).toContainText('Royal Challengers Bengaluru');
  await expect(cards.last()).toContainText('Yet to bat');

  await expect.poll(() => cards.locator('img').evaluateAll(images => images.filter(img => img.naturalWidth > 0).length)).toBe(2);

  for (const width of [320, 679, 680, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const [first, last] = await cards.evaluateAll(elements => elements.map(card => {
      const bounds = card.getBoundingClientRect();
      const badge = card.querySelector('.team-crest').getBoundingClientRect();
      const detail = card.querySelector('.score-detail');
      return {
        top: bounds.top,
        squareCrest: badge.width === badge.height && badge.width >= 48 && badge.width <= 70,
        loadedCrest: card.querySelector('img').naturalWidth > 0,
        contentFits: detail.scrollWidth <= detail.clientWidth + 1 && detail.getBoundingClientRect().left > badge.right,
      };
    }));
    for (const card of [first, last]) {
      expect(card.squareCrest && card.loadedCrest && card.contentFits, `card at ${width}px`).toBe(true);
    }
    expect(first.top === last.top).toBe(width >= 680);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test('signs up, signs out and signs back in through the keyboard-accessible dialog', async ({ page }) => {
  await openMatch(page);
  const signIn = page.getByRole('button', { name: 'Sign in', exact: true });
  await signIn.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Sign in to Krikbuzz' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(signIn).toBeFocused();

  await signIn.press('Enter');
  await dialog.getByRole('button', { name: 'New to Krikbuzz? Create an account' }).click();
  const id = randomUUID();
  const email = `e2e-${id}@example.com`;
  const password = 'E2E match password #18';
  await dialog.getByLabel('Display name').fill(`E2E Fan ${id.slice(0, 8)}`);
  await dialog.getByLabel('Email').fill(email);
  await dialog.getByLabel('Password').fill(password);
  await dialog.getByRole('button', { name: 'Create account', exact: true }).click();
  const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
  await expect(signOut).toBeVisible();
  await expect(dialog).toBeHidden();

  await signOut.click();
  await signIn.click();
  await dialog.getByLabel('Email').fill(email);
  await dialog.getByLabel('Password').fill(password);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(signOut).toBeVisible();
});

test('shows verified evidence and opens a historical score snapshot', async ({ page }) => {
  await openMatch(page);
  const ask = page.getByRole('region', { name: 'Ask the match' });
  await ask.getByRole('button', { name: 'What is the score?' }).click();
  await expect(ask.getByRole('status')).toContainText(/\d+\/\d+ after \d+\.\d+ overs/);
  await expect(ask.getByRole('listitem')).toContainText(/delivery #\d+/i);

  const quotedResult = (await ask.getByRole('status').innerText()).match(/(\d+\/\d+) after (\d+\.\d+) overs/);
  expect(quotedResult).toBeTruthy();
  const [reference] = await ask.getByRole('listitem').allTextContents();
  const sequence = reference.match(/#(\d+)/)?.[1];
  expect(sequence).toBeTruthy();
  await ask.getByRole('button', { name: new RegExp('delivery #' + sequence, 'i') }).click();
  const tools = page.getByRole('region', { name: 'Match Time Machine' });
  await expect(tools).toBeVisible();
  await expect(page.getByText(`Viewing delivery #${sequence}.`, { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: `Viewing delivery #${sequence}.` })).toBeFocused();
  const scoreboard = page.getByRole('region', { name: 'Match scoreboard' });
  const battingScore = scoreboard.locator('.current-score');
  await expect(battingScore).toContainText(quotedResult[1]);
  await expect(battingScore).toContainText(quotedResult[2] + ' overs');
  const score = await scoreboard.innerText();
  const liveHead = async () => (await (await page.request.get('/api/matches')).json()).matches[0].lastSeq;
  const initialHead = await liveHead();
  await expect.poll(liveHead, { timeout: 10000 }).toBeGreaterThan(initialHead);
  const next = tools.getByRole('button', { name: 'Next delivery' });
  await expect(next).toBeEnabled({ timeout: 10000 });
  expect(await scoreboard.innerText()).toBe(score);
  await next.click();
  await expect(page.getByText(`Viewing delivery #${Number(sequence) + 1}.`, { exact: true })).toBeVisible();
  await tools.getByRole('button', { name: 'Previous delivery' }).click();
  await expect(page.getByText(`Viewing delivery #${sequence}.`, { exact: true })).toBeVisible();
  let releaseSnapshot;
  const heldSnapshot = new Promise(resolve => { releaseSnapshot = resolve; });
  await page.route('**/api/matches/demo/snapshot?seq=' + (Number(sequence) + 1), async route => {
    const saved = await route.fetch();
    await heldSnapshot;
    await route.fulfill({ response: saved }).catch(() => {});
  });
  const requested = page.waitForRequest(url => new URL(url.url()).searchParams.get('seq') === String(Number(sequence) + 1));
  await next.click();
  await requested;
  try {
    await page.getByRole('button', { name: 'Return to live' }).click();
    await expect(page.getByRole('main')).toBeFocused();
  } finally {
    releaseSnapshot();
  }
  await expect(tools.getByRole('button', { name: 'Open snapshot' })).toBeEnabled();
  await expect(page.getByText(`Viewing delivery #${sequence}.`, { exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Return to live' })).toBeHidden();
});

test('selects a completed match and distinct extra deliveries by cricket coordinates', async ({ page }) => {
  const history = '/api/matches/demo/history';
  const cycle = 71;
  let state = initialState(cycle);
  const deliveries = [
    { extra: 'wide', extraRuns: 1 }, { extra: 'no-ball', extraRuns: 1 },
    { batRuns: 1 }, {}, {}, {}, {}, {},
  ].map((outcome, index) => {
    const delivery = applyDelivery(state, outcome);
    state = delivery.state;
    return { ...delivery, seq: 200 + index, createdAt: '2026-12-26T06:00:00.000Z' };
  });
  const match = { cycle, teams: state.teams, startedAt: deliveries[0].createdAt, status: 'completed', result: 'Royal Challengers Bengaluru won by 9 wickets' };
  await page.route(url => url.pathname === history, route => route.fulfill({ json: { cycles: [match], nextBefore: null } }));
  await page.route(url => url.pathname === history + '/' + cycle, route => route.fulfill({ json: {
    match, innings: [{ innings: 1, overs: [{ over: 1, firstSeq: 200, lastSeq: 207, overEnded: true, inningsEnded: false }] }],
    matchInfo: { teams: state.teams, oversPerInnings: 5 },
  } }));
  await page.route(url => url.pathname === history + '/' + cycle + '/innings/1/overs/1',
    route => route.fulfill({ json: { deliveries, nextAfter: null } }));
  await page.route('**/api/matches/demo/snapshot?seq=*', route => {
    const seq = Number(new URL(route.request().url()).searchParams.get('seq'));
    return route.fulfill({ json: { ball: deliveries.find(ball => ball.seq === seq) } });
  });

  await openMatch(page);
  await sectionLinks(page).getByRole('link', { name: 'Time Machine' }).click();
  const tools = page.getByRole('region', { name: 'Match Time Machine' });
  await expect(tools.getByRole('combobox', { name: 'Match', exact: true })).toHaveValue(String(cycle));
  await expect(tools.getByRole('combobox', { name: 'Innings', exact: true })).toHaveValue('1');
  await expect(tools.getByRole('combobox', { name: 'Over', exact: true })).toHaveValue('1');
  const ball = tools.getByRole('combobox', { name: 'Ball', exact: true });
  await expect(ball.locator('option')).toHaveText([
    '0.1wd · Wd · delivery 1 of over', '0.1nb · Nb · delivery 2 of over', '0.1 · 1 · delivery 3 of over',
    '0.2 · 0 · delivery 4 of over', '0.3 · 0 · delivery 5 of over', '0.4 · 0 · delivery 6 of over',
    '0.5 · 0 · delivery 7 of over', '0.6 · 0 · delivery 8 of over',
  ]);
  await ball.selectOption('201');
  await tools.getByRole('button', { name: 'Open snapshot' }).click();
  const scoreboard = page.getByRole('region', { name: 'Match scoreboard' });
  await expect(scoreboard.locator('.current-score')).toContainText('2/0');
  await expect(scoreboard.locator('.current-score')).toContainText('0.0 overs');
  await tools.getByRole('button', { name: 'End of over' }).click();
  await expect(scoreboard.locator('.current-score')).toContainText('3/0');
  await expect(scoreboard.locator('.current-score')).toContainText('1.0 overs');
  await sectionLinks(page).getByRole('link', { name: 'Match Info' }).click();
  const info = page.getByRole('region', { name: 'Match Info' });
  await expect(info.getByRole('heading', { name: 'Playing XI' })).toBeVisible();
  await expect(info.getByRole('listitem')).toHaveCount(22);
  await expect(info.getByText('In progress', { exact: true })).toBeVisible();
  await expect(info.getByText(match.result, { exact: true })).toHaveCount(0);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Return to live' }).click();
});

test('passes WCAG A/AA automated checks in the feed, scorecard and sign-in dialog', async ({ page }) => {
  await openMatch(page);
  await expectAccessible(page);

  await sectionLinks(page).getByRole('link', { name: 'Scorecard' }).click();
  await expect(page.getByRole('region', { name: 'Scorecard' })).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectAccessible(page);
});

test('reloads a saved scorecard while offline', async ({ page, context }) => {
  test.skip(process.env.E2E_VERIFY_OFFLINE !== '1', 'Run against the production frontend with its service worker enabled.');
  await openMatch(page);
  await sectionLinks(page).getByRole('link', { name: 'Scorecard' }).click();
  const scorecard = page.getByRole('region', { name: 'Scorecard' });
  const teams = scorecard.getByRole('heading', { level: 3 });
  await expect(teams).toHaveCount(2);
  const expectedTeams = await teams.allTextContents();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  await context.setOffline(true);
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText(/showing your saved scorecard/i)).toBeVisible();
    await expect(teams).toHaveText(expectedTeams);
  } finally {
    await context.setOffline(false);
  }
});

test('refreshes the offline shell on a same-worker deployment and excludes API data', async ({ page, context }) => {
  test.skip(process.env.E2E_VERIFY_OFFLINE !== '1', 'Run against the packaged frontend.');
  await openMatch(page);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.evaluate(async () => {
    const cache = await caches.open('krikbuzz-shell-v1');
    const saved = await cache.match('/');
    const html = await saved.text();
    await cache.put('/', new Response(html + '<!-- previous-offline-release -->', { headers: { 'content-type': 'text/html' } }));
  });
  await page.reload();
  await expect.poll(() => page.evaluate(async () => {
    const saved = await (await caches.open('krikbuzz-shell-v1')).match('/');
    return (await saved.text()).includes('previous-offline-release');
  })).toBe(false);
  const account = await page.request.post('/api/auth/signup', {
    data: { name: 'Offline cache fixture', email: `offline-${randomUUID()}@example.test`, password: 'offline-fixture-password' },
  });
  expect(account.status()).toBe(201);
  const { token } = await account.json();
  const privateStatus = await page.evaluate(async bearer => {
    const response = await fetch('/api/matches/demo/predictions', { headers: { Authorization: 'Bearer ' + bearer } });
    return response.status;
  }, token);
  expect(privateStatus).toBe(200);
  const cachePaths = await page.evaluate(async () => {
    const store = await caches.open('krikbuzz-shell-v1');
    return (await store.keys()).map(entry => new URL(entry.url).pathname);
  });
  expect(cachePaths.some(path => path.startsWith('/api/'))).toBe(false);
  await context.setOffline(true);
  try {
    await page.reload();
    await expect(page.getByText(/Offline · showing your saved scorecard/)).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
