import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const artifacts = path.resolve('.artifacts/tendo-calendar-deletion');
await mkdir(artifacts, { recursive: true });
const stylesheet = await readFile('src/renderer/styles.css', 'utf8');
const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { TendoAiCalendarReview } from './src/renderer/TendoAiCalendarReview';
window.applyCalls = 0;
const proposal = {id:'delete-test',accountId:'profile',chatId:'chat',kind:'delete',calendarId:'primary',eventId:'occurrence',
 title:'LeetCode study',startsAt:'2026-10-03T20:30:00+08:00',endsAt:'2026-10-03T21:30:00+08:00',
 previousStartsAt:null,previousEndsAt:null,expectedEtag:'version',sourcePlannerItemId:null,sourcePlannerUpdatedAt:null,
 createdAt:'2026-10-01T00:00:00Z',expiresAt:'2026-10-01T00:15:00Z',state:'pending',appliedEventId:null,
 deletion:{scope:window.testScope,targetId:'series',selectedEtag:'instance',originalStartsAt:'2026-10-03T20:30:00+08:00',
 calendarName:'Personal study',sendUpdates:'all',guestCount:1,organizerIsSelf:true,
 beforeRecurrence:['RRULE:FREQ=DAILY'],afterRecurrence:window.testScope==='following'?['RRULE:FREQ=DAILY;UNTIL=20261003T122959Z']:null,
 exceptions:window.testScope==='following'?[{id:'moved',etag:'v1',originalStartsAt:'2026-10-05T20:30:00+08:00',title:'Moved session',applied:false}]:[]}};
window.tendo = {
 applyPaCalendarProposal:async()=>{window.applyCalls++;return {ok:true,data:{...proposal,state:'applied',deletion:{...proposal.deletion,outcome:'deleted'}}};},
 dismissPaCalendarProposal:async()=>({ok:true,data:{...proposal,state:'dismissed'}}),
 refreshPaGoogleEvents:async()=>({ok:true,data:[]})};
createRoot(document.getElementById('root')).render(<div style={{maxWidth:380,margin:'40px auto'}}>
 <TendoAiCalendarReview accountId="profile" initialProposal={proposal} onUpdated={()=>{}}/>
</div>);
` }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', logLevel: 'silent' });
const browser = await chromium.launch({ headless: true });
try {
  for (const theme of ['light', 'dark']) for (const scope of ['single', 'occurrence', 'following', 'series']) {
    const page = await browser.newPage({ viewport: { width: 960, height: 800 } });
    const errors = []; page.on('pageerror', (error) => errors.push(error.message));
    await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
    await page.addStyleTag({ content: stylesheet });
    await page.evaluate(({ theme, scope }) => { document.documentElement.dataset.theme = theme; window.testScope = scope; }, { theme, scope });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByRole('button', { name: 'Review Calendar change' }).click();
    const dialog = page.getByRole('dialog', { name: 'Review Calendar deletion' });
    await dialog.waitFor();
    assert.equal(await page.evaluate(() => window.applyCalls), 0, 'Opening Review performed a deletion.');
    await dialog.getByText('Ask Google to notify invited guests').waitFor();
    if (scope === 'following') await dialog.getByText('This occurrence and all following occurrences').waitFor();
    if (scope === 'series') await dialog.getByText('The entire recurring series, including past occurrences').waitFor();
    await dialog.evaluate(async (element) => {
      const layer = element.closest('[data-tendo-dialog-layer]');
      await Promise.allSettled(layer.getAnimations({ subtree: true })
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity).map((animation) => animation.finished));
    });
    await page.screenshot({ path: path.join(artifacts, `${scope}-${theme}.png`) });
    await page.setViewportSize({ width: 360, height: 740 });
    assert.equal(await dialog.evaluate((element) => element.scrollWidth > element.clientWidth), false, 'Deletion dialog overflows at 360px.');
    if (scope === 'following') await page.screenshot({ path: path.join(artifacts, `following-${theme}-360.png`) });
    await dialog.getByRole('button', { name: 'Apply deletion' }).click();
    await page.waitForFunction(() => window.applyCalls === 1);
    await page.getByText('Calendar change saved', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log(`Calendar deletion reviews passed for all scopes in light/dark mode and 360px layout. Screenshots: ${artifacts}`);
} finally { await browser.close(); }
