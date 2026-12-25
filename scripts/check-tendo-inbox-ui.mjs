import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const artifacts = path.resolve('.artifacts/tendo-inbox');
await mkdir(artifacts, { recursive: true });
const css = await readFile('src/renderer/styles.css', 'utf8');
const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {TendoAiPanel} from './src/renderer/TendoAiPanel';
import {TendoAiSources} from './src/renderer/TendoAiSources';
const brief={accountId:'test-profile',date:'2026-11-02',text:'Your synthetic daily brief is ready.',modelId:'test',generatedAt:'2026-11-02T00:00:00Z',readAt:null};
const reminder={id:'pending',accountId:'test-profile',text:'Check the practice notes tomorrow.',state:'pending',readAt:null};
const ok=data=>Promise.resolve({ok:true,data});
window.tendo=new Proxy({
getPaStatus:()=>ok({hasApiKey:false}),getPaPreferences:()=>ok({assistantName:'Jarvis'}),
listPaChats:()=>ok({chats:[],selectedChatId:null}),listPaBriefs:()=>ok([brief]),listPaFollowUps:()=>ok([reminder]),
markAllPaInboxRead:()=>ok({briefs:[{...brief,readAt:'2026-11-02T01:00:00Z'}],followUps:[reminder]})
},{get(target,key){if(key in target)return target[key];if(String(key).startsWith('on'))return ()=>()=>{};return ()=>ok([]);}});
createRoot(document.getElementById('root')).render(<>
<TendoAiPanel accountId="test-profile" page="planner" archiveLabel={null} initialView="inbox" revision={0} onClose={()=>{}} onOpenSettings={()=>{}} onOpenSource={()=>{}}/>
<TendoAiSources sources={[{kind:'calendar',id:'synthetic',label:'Synthetic meeting',snapshot:{checkedAt:'2026-11-02T01:00:00Z',fields:[{label:'Details',value:'<p>Bring notes &amp; questions.</p><p>Room A<br>Second floor</p><img src="https://example.test/pixel" onerror="window.executed=true"><iframe src="https://example.test/frame"></iframe><script>window.executed=true</script>'}]}}]} onCheckSource={()=>ok(null).then(()=>null)} onOpenSource={()=>{}} onOpenCalendar={()=>Promise.resolve(null)}/>
</>);
` }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', logLevel: 'silent' });
const browser = await chromium.launch({ headless: true });
try {
  for (const theme of ['light', 'dark']) {
    for (const width of [960, 360]) {
      const page = await browser.newPage({ viewport: { width, height: 740 } });
      const errors = [], requests = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('request', (request) => { if (request.url().includes('example.test')) requests.push(request.url()); });
      await page.route('https://example.test/**', (route) => route.abort());
      await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
      await page.addStyleTag({ content: css });
      await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await page.getByText('1 unread', { exact: true }).waitFor();
      const panel = page.locator('.pa-panel');
      assert.equal(await panel.evaluate((el) => el.scrollWidth > el.clientWidth), false);
      await panel.screenshot({ path: path.join(artifacts, `inbox-${theme}-${width}.png`) });
      await page.getByRole('button', { name: 'Mark all as read' }).click();
      await page.getByText('0 unread', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Mark all as read' }).isDisabled(), true);
      assert.equal(await page.getByRole('button', { name: 'Cancel', exact: true }).isEnabled(), true);
      await page.getByRole('button', { name: 'Sources, 1 cited record' }).click();
      const dialog = page.getByRole('dialog', { name: 'Sources for this answer' });
      assert.equal(await dialog.locator('dd').innerText(), 'Bring notes & questions.\nRoom A\nSecond floor');
      assert.equal(await dialog.locator('script,img,iframe').count(), 0);
      assert.equal(await page.evaluate(() => window.executed), undefined);
      assert.deepEqual(requests, [], 'Calendar markup initiated external requests');
      assert.equal(await dialog.evaluate((el) => el.scrollWidth > el.clientWidth), false);
      await dialog.evaluate(async (el) => {
        const layer = el.closest('[data-tendo-dialog-layer]');
        await Promise.allSettled(layer.getAnimations({ subtree: true })
          .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
          .map((animation) => animation.finished));
      });
      await page.screenshot({ path: path.join(artifacts, `sources-${theme}-${width}.png`) });
      assert.deepEqual(errors, []);
      await page.close();
    }
  }
  console.log('PA inbox and inert Calendar details passed in both themes at 960px and 360px.');
  console.log('Screenshots:', artifacts);
} finally { await browser.close(); }
