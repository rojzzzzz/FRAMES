import { test as base, type Page, type Route } from '@playwright/test';
export { expect } from '@playwright/test';

/**
 * Runs in every page before the app. A browser new to the board sees itself on every board it loads as the next "Collaborator N",
 * without saving anything, so tests that are not about the join menu open the board straight away and the board history stays
 * as before; the host still adds the participant on their first save. join-menu.spec.ts imports Playwright directly to meet the menu.
 */
export function preJoin() {
  if (window !== window.top || location.pathname !== '/' || (window as { framesPreJoin?: boolean }).framesPreJoin) return;
  (window as { framesPreJoin?: boolean }).framesPreJoin = true;
  const original = window.fetch.bind(window);
  let me: Promise<string> | undefined, name: string | undefined;
  type Participants = Record<string, { id: string; name: string; kind: string }>;
  function present(participants: Participants, id: string) {
    if (participants[id]) return;
    if (!name) {
      const names = new Set(Object.values(participants).map(p => p.name.toLocaleLowerCase()));
      let number = Object.keys(participants).length;
      while (names.has(`collaborator ${number}`)) number++;
      name = `Collaborator ${number}`;
    }
    participants[id] = { id, name, kind: 'human' };
  }
  window.fetch = async (input, init) => {
    const response = await original(input, init);
    const path = new URL(input instanceof Request ? input.url : String(input), location.href).pathname;
    if (response.status !== 200 || (path !== '/api/board' && path !== '/api/commands')) return response;
    me ??= original('/api/me').then(async reply => (await reply.json()).id as string);
    const board = await response.json() as { participants: Participants };
    present(board.participants, await me);
    return new Response(JSON.stringify(board), { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}

export const test = base.extend<object, { preJoinBrowser: void }>({
  context: async ({ context }, use) => { await context.addInitScript(preJoin); await use(context); },
  // Pages and contexts a test opens itself pre-join too.
  preJoinBrowser: [async ({ browser }, use) => {
    const newContext = browser.newContext.bind(browser), newPage = browser.newPage.bind(browser);
    browser.newContext = async options => { const context = await newContext(options); await context.addInitScript(preJoin); return context; };
    browser.newPage = async options => { const page = await newPage(options); await page.context().addInitScript(preJoin); return page; };
    await use();
    Object.assign(browser, { newContext, newPage });
  }, { scope: 'worker', auto: true }],
});

/**
 * The host's answer to a board poll asked without the news digest, and without the digest in its headers: the host never holds
 * the poll, the page never hears news to send back, so it polls every 750 ms and a route a test adds later meets its next poll
 * within that time.
 */
export async function unheldPoll(route: Route) {
  const url = new URL(route.request().url());
  url.searchParams.delete('news');
  const response = await route.fetch({ url: url.href });
  const headers = { ...response.headers() };
  delete headers['x-frames-news'];
  return { response, headers };
}

/** Keeps a page's board polls from being held, for tests that change its polls' answers while it is open. */
export async function pollUnheld(page: Page) {
  await page.route('**/api/board?*', async route => { await route.fulfill(await unheldPoll(route)); });
}
