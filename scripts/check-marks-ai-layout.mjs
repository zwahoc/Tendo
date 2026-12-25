import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const artifacts = path.resolve('.artifacts/marks-ai-layout');
await mkdir(artifacts, { recursive: true });
const stylesheet = await readFile('src/renderer/styles.css', 'utf8');
const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MarksScreen } from './src/renderer/MarksScreen';
import { TendoAiPanel } from './src/renderer/TendoAiPanel';
import { demoGradeWorkspace } from './src/renderer/demo';
let workspace = {...demoGradeWorkspace,settings:{priorCgpa:3.7947,totalEarnedCredits:85,transferredCredits:36,otherUngradedCredits:2}};
const ok=data=>Promise.resolve({ok:true,data});
window.tendo=new Proxy({
 getGradeWorkspace:()=>ok(workspace),listCourses:()=>ok([]),
 saveGradeSettings:(_id,settings)=>{workspace={...workspace,settings};window.marksLayoutSaves=(window.marksLayoutSaves??0)+1;return ok(workspace);},
 getPaStatus:()=>ok({hasApiKey:false,gemmaFallbackEnabled:false}),getPaPreferences:()=>ok({assistantName:'Jarvis',dailyBriefEnabled:false,dailyBriefTime:'08:00',timeZone:'Asia/Kuala_Lumpur',updatedAt:''}),
 listPaChats:()=>ok({chats:[{id:'chat',accountId:'profile',title:'Exam revision',createdAt:'2026-10-01T00:00:00Z',updatedAt:'2026-10-01T00:00:00Z',latestUserPrompt:'Plan revision sessions.'}],selectedChatId:'chat'}),
 getPaGoogleStatus:()=>ok({connected:false,calendars:[],lastSyncedAt:null}),
}, {get(target,key){if(key in target)return target[key];if(String(key).startsWith('on'))return ()=>()=>{};return ()=>ok([]);}});
createRoot(document.getElementById('root')).render(<div className="app-shell pa-open"><main className="app-content"><MarksScreen accountId="profile" demo={false}/></main><TendoAiPanel accountId="profile" page="marks" archiveLabel={null} initialView="list" revision={0} onClose={()=>document.querySelector('.app-shell').classList.remove('pa-open')} onOpenSettings={()=>{}} onOpenSource={()=>{}}/></div>);
` }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', logLevel: 'silent' });
const browser = await chromium.launch({ headless: true });
try {
  for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 1260, height: 1040 } });
    const errors = []; page.on('pageerror', (error) => errors.push(error.message));
    await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
    await page.addStyleTag({ content: stylesheet });
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByRole('spinbutton', { name: 'Prior CGPA' }).waitFor();
    await page.getByText('47 graded credits', { exact: true }).waitFor();
    for (const aiOpen of [true, false]) {
      await page.evaluate((value) => {
        document.querySelector('.app-shell').classList.toggle('pa-open', value);
        document.querySelector('.pa-panel').hidden = !value;
      }, aiOpen);
      for (const width of [940, 1060, 1260, 1440, 1920, ...(!aiOpen ? [360] : [])]) {
        await page.setViewportSize({ width, height: 1040 });
        const report = await page.evaluate(() => {
          const content = document.querySelector('.app-content').getBoundingClientRect();
          const card = document.querySelector('.cgpa-settings');
          const bounds = card.getBoundingClientRect();
          const panel = document.querySelector('.pa-panel');
          return {
            contentRight: content.right, panelLeft: panel.getBoundingClientRect().left,
            escaped: [...card.querySelectorAll('input,button,.cgpa-divisor')].filter((control) => {
              const rect = control.getBoundingClientRect();
              return rect.right > bounds.right + 1 || rect.left < bounds.left - 1 || rect.bottom > bounds.bottom + 1;
            }).map((control) => control.getAttribute('aria-label') || control.textContent),
            cards: [...document.querySelectorAll('.gpa-summary-card')].map((card) => {
              const bounds = card.getBoundingClientRect();
              const title = card.querySelector('span').getBoundingClientRect();
              const value = card.querySelector('strong').getBoundingClientRect();
              return { height: bounds.height, titleTop: title.top - bounds.top,
                valueRight: bounds.right - value.right, valueBottom: bounds.bottom - value.bottom,
                escaped: value.left < bounds.left || value.right > bounds.right,
                shadow: getComputedStyle(card).boxShadow };
            }),
            baselineInputBottoms: [...card.querySelectorAll('input')].map((input) => input.getBoundingClientRect().bottom),
            overflow: document.querySelector('.marks-screen').scrollWidth > document.querySelector('.marks-screen').clientWidth,
            clippedThresholds: [...document.querySelectorAll('.grade-threshold-check')].some((group) => {
              const bounds = group.getBoundingClientRect();
              return [...group.querySelectorAll('strong,i')].some((text) => {
                const rect = text.getBoundingClientRect();
                return rect.right > bounds.right + 1 || rect.bottom > bounds.bottom + 1;
              });
            }),
          };
        });
        assert.deepEqual(report.escaped, [], `${theme}, AI ${aiOpen}, ${width}: CGPA controls escape their card`);
        if (aiOpen) assert.ok(report.contentRight < report.panelLeft, `${width}: Marks sits behind the AI panel`);
        assert.equal(report.overflow, false, `${width}: Marks has horizontal overflow`);
        assert.equal(report.clippedThresholds, false, `${width}: Pass-threshold values are clipped`);
        for (const card of report.cards) {
          assert.equal(card.height, 110, 'Projection card stretched to match form.');
          assert.equal(card.escaped, false, 'Projection value escaped.');
          assert.ok(card.titleTop < 22 && card.valueRight < 22 && card.valueBottom < 22, 'Projection label/value moved out of approved corners.');
          assert.ok(card.shadow.includes('4px 4px 0px'), 'The 3D card shadow was lost.');
        }
        if (width === 1260) {
          await page.screenshot({ path: path.join(artifacts, `${theme}-${aiOpen ? 'ai-open' : 'ai-closed'}.png`), fullPage: true });
        }
      }
    }
    await page.setViewportSize({ width: 1260, height: 1040 });
    await page.getByRole('spinbutton', { name: 'Transferred credits' }).fill('100');
    await page.getByText('Excluded credits cannot exceed total earned credits.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Save baseline' }).isDisabled(), true);
    await page.getByRole('spinbutton', { name: 'Transferred credits' }).fill('40');
    await page.getByText('43 graded credits', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Save baseline' }).click();
    assert.equal(await page.evaluate(() => window.marksLayoutSaves), 1);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log(`Marks layout passed: light/dark, AI open/closed, 940–1920px desktop and 360px closed-panel layout, 3D shadows, baseline validation/save. Screenshots: ${artifacts}`);
} finally { await browser.close(); }
