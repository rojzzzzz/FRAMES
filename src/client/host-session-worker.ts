import { exchangeHostLink } from './host-link';

let saved: string | undefined;
const updates = new BroadcastChannel('frames-host-session');
// One request at a time, so a tab asking while another's code is being traded gets the credential that trade brings.
let queue = Promise.resolve();

async function trade(code: string) {
  // A used or invalid code brings nothing, so a page that opens one cannot replace a good session.
  const credential = await exchangeHostLink(code);
  if (!credential || credential === saved) return;
  saved = credential;
  updates.postMessage(saved);
}

self.addEventListener('connect', event => {
  const port = (event as MessageEvent).ports[0];
  if (!port) return;
  port.onmessage = (event: MessageEvent<unknown>) => {
    const code = event.data;
    queue = queue.then(async () => {
      if (typeof code === 'string') await trade(code);
      port.postMessage(saved);
    });
  };
});
