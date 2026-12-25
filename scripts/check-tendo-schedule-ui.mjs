import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const artifacts = path.resolve('.artifacts/tendo-schedule-plans');
await mkdir(artifacts, { recursive: true });
const stylesheet = await readFile('src/renderer/styles.css', 'utf8');
const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { TendoAiScheduleReview } from './src/renderer/TendoAiScheduleReview';
window.applyCalls=0;
const sessions=Array.from({length:60},(_,index)=>{
 const date=new Date(Date.UTC(2026,9,3+Math.floor(index/2))).toISOString().slice(0,10);
 return {id:'session-'+index,date,startsAt:date+'T'+(index%2?'20:00':'14:00')+':00+08:00',
 endsAt:date+'T'+(index%2?'21:00':'15:00')+':00+08:00',selected:true,calendarEventId:'event-'+index,
 seriesIndex:index%2,plannerState:window.testState==='paused'&&index<10?'applied':'pending',error:null,
 plannerItem:{id:'session-'+index,title:'LeetCode'}};});
let plan={id:'plan',accountId:'profile',chatId:'chat',semesterId:'semester',prompt:'LeetCode sessions',
 state:window.testState,createdAt:'2026-10-02T00:00:00Z',approvedAt:window.testState==='paused'?'approved':null,
 error:window.testState==='paused'?'Google could not confirm the last event. Retry rechecks it before creating another.':null,
 finishedAt:null,calendarChecked:true,intent:{mode:window.testMode,title:'LeetCode',startDate:'2026-10-03',endDate:'2026-11-01',
 durationMinutes:60,sessionsPerDay:2,earliest:'14:00',latest:'21:00',fixedTimes:window.testMode==='recurring'?['14:00','20:00']:[],
 excludedTimes:[{start:'18:00',end:'19:00'}],weekdays:[0,1,2,3,4,5,6],frequency:'daily',interval:1,
 planner:true,calendar:true,calendarId:'Personal study',clarification:''},sessions,
 jobs:Array.from({length:window.testMode==='recurring'?2:60},(_,index)=>({id:'event-'+index,title:'LeetCode',sessionIds:[],
 startsAt:sessions[index].startsAt,endsAt:sessions[index].endsAt,recurrence:[],state:'pending',attemptedAt:null,error:null}))};
window.tendo={listPaSchedulePlans:async()=>({ok:true,data:[plan]}),
 applyPaSchedulePlan:async()=>{window.applyCalls++;plan={...plan,state:'applied',approvedAt:'approved'};return {ok:true,data:plan};},
 selectPaScheduleSession:async(_a,_p,id,selected)=>{plan={...plan,sessions:plan.sessions.map(session=>session.id===id?{...session,selected}:session)};return {ok:true,data:plan};},
 dismissPaSchedulePlan:async()=>({ok:true,data:{...plan,state:'dismissed'}})};
createRoot(document.getElementById('root')).render(<div style={{maxWidth:380,margin:'40px auto'}}>
 <TendoAiScheduleReview accountId="profile" initialPlan={plan} onUpdated={()=>{}} onFinished={()=>{}}/>
</div>);
` }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', logLevel: 'silent' });
const browser = await chromium.launch({ headless: true });
try {
  for (const theme of ['light', 'dark']) for (const mode of ['flexible', 'recurring']) for (const state of ['pending', 'paused']) {
    const page = await browser.newPage({ viewport: { width: 960, height: 900 } });
    const errors=[]; page.on('pageerror',(error)=>errors.push(error.message));
    await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
    await page.addStyleTag({content:stylesheet});
    await page.evaluate(({theme,mode,state})=>{document.documentElement.dataset.theme=theme;window.testMode=mode;window.testState=state;},{theme,mode,state});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.getByRole('button',{name:state==='pending'?'Review Schedule Plan':'View schedule progress'}).click();
    const dialog=page.getByRole('dialog',{name:'Review Schedule Plan'});
    await dialog.getByText('1 to 7 of 30 days').waitFor();
    assert.equal(await page.evaluate(()=>window.applyCalls),0);
    assert.equal(await dialog.getByRole('checkbox').count(),state==='pending'&&mode==='flexible'?14:0);
    await dialog.evaluate(async(element)=>{const layer=element.closest('[data-tendo-dialog-layer]');
      await Promise.allSettled(layer.getAnimations({subtree:true}).filter(animation=>animation.effect?.getTiming().iterations!==Infinity).map(animation=>animation.finished));});
    await page.screenshot({path:path.join(artifacts,mode+'-'+state+'-'+theme+'.png')});
    await dialog.getByRole('button',{name:'Next days'}).click();
    await dialog.getByText('8 to 14 of 30 days').waitFor();
    await page.setViewportSize({width:360,height:740});
    assert.equal(await dialog.evaluate(element=>element.scrollWidth>element.clientWidth),false,'Schedule dialog overflows at 360px.');
    if(state==='pending') await page.screenshot({path:path.join(artifacts,mode+'-'+theme+'-360.png')});
    await dialog.getByRole('button',{name:state==='pending'?'Apply 60 sessions':'Retry remaining work'}).click();
    await page.getByText('Schedule Plan saved',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.applyCalls),1); assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('Schedule reviews, pagination and retry passed in both themes and at 360px. Screenshots: '+artifacts);
} finally {await browser.close();}
