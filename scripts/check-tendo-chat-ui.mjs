import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const artifacts = path.resolve('.artifacts/tendo-chat-organization');
await mkdir(artifacts, { recursive: true });
const stylesheet = await readFile('src/renderer/styles.css', 'utf8');
const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { TendoAiPanel } from './src/renderer/TendoAiPanel';
let preferences = { assistantName:'Jarvis', dailyBriefEnabled:true,dailyBriefTime:'08:00',timeZone:'Asia/Kuala_Lumpur',updatedAt:'' };
let chats = [
 {id:'revision',accountId:'profile',title:'Security exam revision',titleRevision:'r1',createdAt:'2026-10-01T00:00:00Z',updatedAt:'2026-10-01T00:00:00Z',latestUserPrompt:'Can you move my first revision session to 8:30 PM and update Google Calendar as well?'},
 {id:'marks',accountId:'profile',title:'Coursework marks',titleRevision:'r2',createdAt:'2026-10-01T00:00:00Z',updatedAt:'2026-10-01T00:00:00Z',latestUserPrompt:'Set my expected final mark for project management to 70%.'},
 {id:'week',accountId:'profile',title:'Next week at a glance',titleRevision:'r3',createdAt:'2026-09-27T00:00:00Z',updatedAt:'2026-09-27T00:00:00Z',latestUserPrompt:'What is coming up next week, including personal events?'}];
let selectedChatId='revision';
let changed=()=>{};
const ok=data=>Promise.resolve({ok:true,data});
window.tendo = new Proxy({
 getPaStatus:()=>ok({hasApiKey:true,gemmaFallbackEnabled:false}),getPaPreferences:()=>ok(preferences),
 listPaChats:()=>ok({chats,selectedChatId}),listPaMessages:()=>ok([]),getPaGoogleStatus:()=>ok({connected:false,calendars:[],lastSyncedAt:null}),
 createPaChat:()=>{selectedChatId=null;return ok({chats,selectedChatId});},
 selectPaChat:(_id,chatId)=>{selectedChatId=chatId;return ok({chats,selectedChatId});},
 onPaChatsChanged:callback=>{changed=callback;return ()=>{};},
 renamePaChat:(_id,chatId,title)=>{chats=chats.map(chat=>chat.id===chatId?{...chat,title}:chat);return ok({chats,selectedChatId});},
 suggestPaChatTitle:()=>ok({title:'Security finals study plan'}),
 renamePaAssistant:(_id,name)=>{preferences={...preferences,assistantName:name};changed('profile');return ok(preferences);},
}, {get(target,key){if(key in target)return target[key];if(String(key).startsWith('on'))return ()=>()=>{};return ()=>ok([]);}});
createRoot(document.getElementById('root')).render(<TendoAiPanel accountId="profile" page="planner" archiveLabel={null} initialView="list" revision={0} onClose={()=>{}} onOpenSettings={()=>{}} onOpenSource={()=>{}}/>);
` }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', logLevel: 'silent' });
const browser = await chromium.launch({ headless: true });
try {
  for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 960, height: 740 } });
    const errors = []; page.on('pageerror', (error) => errors.push(error.message));
    await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
    await page.addStyleTag({ content: stylesheet });
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByText('Security exam revision', { exact: true }).waitFor();
    assert.equal(await page.getByText('Chats on this device').evaluate((element) => element.closest('button')), null);
    await page.locator('.pa-panel').screenshot({ path: path.join(artifacts, `list-${theme}.png`) });
    const row = page.locator('.pa-chat-row').first();
    const before = await row.boundingBox();
    await row.hover();
    await row.getByRole('button', { name: 'Options for Security exam revision' }).click();
    const after = await row.boundingBox();
    assert.deepEqual(after, before, 'Hover/menu changed row geometry.');
    // The options must also be operable when the pointer has left the row.
    await page.keyboard.press('Escape');
    await page.mouse.move(1, 1);
    const options = row.getByRole('button', { name: 'Options for Security exam revision' });
    await options.focus();
    await options.click();
    await page.getByRole('menuitem', { name: 'Rename chat' }).waitFor();
    await page.screenshot({ path: path.join(artifacts, `menu-${theme}.png`) });
    await page.getByRole('menuitem', { name: 'Rename chat' }).click();
    const dialog = page.getByRole('dialog', { name: 'Rename chat' });
    await dialog.getByRole('button', { name: 'Suggest chat name' }).click();
    const field = dialog.getByRole('textbox', { name: 'Chat name' });
    await field.waitFor();
    await page.waitForFunction(() => document.getElementById('pa-rename-field')?.value === 'Security finals study plan');
    await dialog.evaluate(async (element) => {
      const layer = element.closest('[data-tendo-dialog-layer]');
      await Promise.allSettled(layer.getAnimations({ subtree: true }).filter((animation) => animation.effect?.getTiming().iterations !== Infinity).map((animation) => animation.finished));
    });
    await page.screenshot({ path: path.join(artifacts, `rename-chat-${theme}.png`) });
    await field.fill('My finals plan'); await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText('My finals plan', { exact: true }).waitFor();
    await row.locator('.pa-chat-open').click();
    assert.equal(await page.getByRole('button', { name: 'Find study time for a Planner item' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Create or move a Calendar event' }).count(), 0);
    await page.screenshot({ path: path.join(artifacts, `chat-no-shortcuts-${theme}.png`) });
    await page.getByRole('button', { name: 'Chat title: My finals plan' }).dblclick();
    await page.getByRole('dialog', { name: 'Rename chat' }).getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Assistant name: Jarvis' }).dblclick();
    const assistantDialog = page.getByRole('dialog', { name: 'Rename assistant' });
    assert.equal(await assistantDialog.getByRole('button', { name: 'Suggest chat name' }).count(), 0);
    await assistantDialog.getByRole('textbox').fill('Friday');
    await assistantDialog.evaluate(async (element) => {
      const layer = element.closest('[data-tendo-dialog-layer]');
      await Promise.allSettled(layer.getAnimations({ subtree: true }).filter((animation) => animation.effect?.getTiming().iterations !== Infinity).map((animation) => animation.finished));
    });
    await page.screenshot({ path: path.join(artifacts, `rename-assistant-${theme}.png`) });
    await assistantDialog.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('button', { name: 'Assistant name: Friday' }).waitFor();
    await page.setViewportSize({ width: 360, height: 740 });
    await page.getByRole('button', { name: 'Show chats' }).click();
    const overflow = await page.locator('.pa-panel').evaluate((panel) => panel.scrollWidth > panel.clientWidth);
    assert.equal(overflow, false, 'Chat panel overflow at 360px.');
    await page.locator('.pa-panel').screenshot({ path: path.join(artifacts, `narrow-${theme}.png`) });
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log(`Chat organization UI passed in light/dark mode and 360px layout. Screenshots: ${artifacts}`);
} finally { await browser.close(); }
