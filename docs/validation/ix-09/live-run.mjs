// Run after npm run build: node docs/validation/ix-09/live-run.mjs
// Uses a scratch board, its own port, and real Claude Code. The result and run records stay beside this script;
// screenshots go to a %TEMP% folder it prints.
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { launch } from '../../../dist/server/host.js';
const here = dirname(fileURLToPath(import.meta.url));
const folder = await mkdtemp(join(tmpdir(), 'frames-ix09-'));
const shots = await mkdtemp(join(tmpdir(), 'frames-ix09-shots-'));
console.log('Screenshots:', shots);
await mkdir(join(folder, '.frames'), {recursive:true});
await writeFile(join(folder, '.frames/agents.json'), JSON.stringify({version:1, agents:{'claude-code':{enabled:true}}}));
const host = await launch(folder, {port:38419,noOpen:true,share:true,funnel:async (local,sharing) => {
  sharing.publicOrigin = new URL(local.replace('127.0.0.1','localhost')).origin;
  return {publicUrl:sharing.publicOrigin+'/',closed:new Promise(()=>{}),stop:async()=>{}};
}});
const browser = await chromium.launch();
const page = await browser.newPage({viewport:{width:1280,height:900}});
const peer = await (await browser.newContext({viewport:{width:1280,height:900},extraHTTPHeaders:{'X-Forwarded-For':'203.0.113.7'}})).newPage();
const result = {task:'IX-09', date:new Date().toISOString(),folder,host:host.url,events:[]};
for (const [who,target] of [['host',page],['guest',peer]]) target.on('response',async response=>{
  const header = response.headers()['x-frames-effect'];
  if (!header) return;
  const effect=JSON.parse(decodeURIComponent(header));
  if (result.events.some(e=>e.who===who&&e.id===effect.id)) return;
  result.events.push({who,...effect});
  await target.waitForTimeout(450);
  await target.screenshot({path:join(shots,`live-${who}-${effect.kind}-${effect.card?'card':'agent'}.png`)}).catch(()=>{});
});
const wait = async (predicate, timeout=180000) => {
  for (const start=Date.now(); Date.now()-start<timeout;) {if(await predicate()) return; await new Promise(r=>setTimeout(r,500));}
  throw new Error('Timed out waiting for live result');
};
try {
  await peer.goto(host.publicUrl);
  await peer.evaluate(async()=>{
    const {id}=await(await fetch('/api/me')).json();
    await fetch('/api/commands',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'join',commands:[{type:'rename',participantId:id,name:'Grace'}]})});
  });
  await peer.reload(); await page.goto(host.url);
  await page.getByRole('toolbar',{name:'Board tools'}).getByRole('button',{name:'Discussion',exact:true}).click();
  const field=page.getByRole('combobox',{name:'Message'});
  const ask=async text=>{await field.fill('@Claude Code '+text);await field.press('Enter');};
  result.request1='We shipped! Celebrate with us.';
  await ask(result.request1);
  await wait(()=>result.events.filter(e=>e.kind==='confetti'&&!e.card).length===2);
  await new Promise(r=>setTimeout(r,11000));
  result.request2='Build a small roulette HTML game named Roulette with a Spin button and three choices. Use shared state so everyone sees the winner, and make it celebrate the winner.';
  await ask(result.request2);
  let card;
  await wait(async()=>{const b=await(await fetch(host.url+'api/board')).json();card=b.objects.find(o=>o.type==='document');return !!card;});
  await wait(async()=>{const b=await(await fetch(host.url+'api/board')).json();return b.discussions.flatMap(d=>d.messages).filter(m=>m.id.startsWith('agent-result-')).length>=2;},120000);
  result.card=card.id;
  await page.getByRole('button',{name:'Run',exact:true}).first().click();
  await peer.getByRole('button',{name:'Run',exact:true}).first().click();
  await peer.frameLocator('iframe').getByRole('button',{name:/spin/i}).click();
  await wait(()=>result.events.filter(e=>e.kind==='confetti'&&e.card).length===2,30000);
  await new Promise(r=>setTimeout(r,11000));
  await field.fill('/rain'); await field.press('Enter');
  await wait(()=>result.events.filter(e=>e.kind==='rain').length===2,10000);
  await page.waitForTimeout(1500);
  result.passed=true;
} catch(error) {result.error=String(error);result.passed=false;}
finally {
  await writeFile(join(here,'live-result.json'),JSON.stringify(result,null,2));
  await cp(join(folder,'.frames/runs'),join(here,'runs'),{recursive:true}).catch(()=>{});
  await browser.close();await host.stop();
}
console.log(JSON.stringify(result,null,2));
if(!result.passed)process.exitCode=1;
