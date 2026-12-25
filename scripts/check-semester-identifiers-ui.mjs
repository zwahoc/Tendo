import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
const artifacts = path.resolve('.artifacts/semester-identifiers');
await mkdir(artifacts, { recursive: true });
const css = await readFile('src/renderer/styles.css', 'utf8');
const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import{SemesterSelector,ManageSemestersDialog}from'./src/renderer/SemesterControls';
const rows=[{id:'current',accountId:'profile',label:'Next semester',sessionKey:'202609',status:'current',createdAt:'',closedAt:null,updatedAt:''},
 {id:'old',accountId:'profile',label:'September 2026',sessionKey:'202605',status:'closed',createdAt:'',closedAt:'2026-10-30',updatedAt:''}];
function Test(){const[open,setOpen]=useState(false),[manage,setManage]=useState(false);return <div style={{padding:30,display:'flex',justifyContent:'end'}}>
 <SemesterSelector semesters={rows} selectedId={null} open={open} onOpenChange={setOpen} onSelect={()=>{}} onManage={()=>setManage(true)}/>
 {manage&&<ManageSemestersDialog semesters={rows} onClose={()=>setManage(false)} onView={()=>{}} onCloseSemester={async()=>null} onSetIdentifier={async()=>null}/>}
</div>}createRoot(document.getElementById('root')).render(<Test/>);
` }, write: false, bundle: true, format: 'iife', platform: 'browser', jsx: 'automatic', logLevel: 'silent' });
const browser = await chromium.launch({headless:true});
try { for(const theme of ['light','dark']) {
 const page=await browser.newPage({viewport:{width:800,height:740}});
 await page.setContent('<html><body><div id="root"></div></body></html>');await page.addStyleTag({content:css});
 await page.evaluate(theme=>{document.documentElement.dataset.theme=theme},theme);await page.addScriptTag({content:bundle.outputFiles[0].text});
 await page.getByRole('button',{name:'Choose semester, 202609'}).click();
 await page.getByRole('button',{name:'202605 Read only'}).waitFor();
 await page.evaluate(async()=>{await Promise.allSettled(document.getAnimations().filter(animation=>animation.effect?.getTiming().iterations!==Infinity).map(animation=>animation.finished));});
 assert.equal(await page.getByText('September 2026',{exact:true}).count(),0);
 await page.screenshot({path:path.join(artifacts,'selector-'+theme+'.png')});
 await page.getByRole('button',{name:/^Manage semesters/}).click();
 await page.getByRole('button',{name:'Correct identifier'}).first().click();
 const dialog=page.getByRole('dialog',{name:'Correct identifier'});await dialog.waitFor();
 await dialog.getByRole('textbox',{name:'Identifier',exact:true}).fill('202605');
 assert.equal(await dialog.getByRole('button',{name:'Save identifier'}).isDisabled(),true);
 await page.screenshot({path:path.join(artifacts,'correction-'+theme+'.png')});
 await page.setViewportSize({width:360,height:740});assert.equal(await dialog.evaluate(e=>e.scrollWidth>e.clientWidth),false);
 await page.screenshot({path:path.join(artifacts,'correction-'+theme+'-360.png')});await page.close();
}console.log('Semester identifier selector and correction modal passed in both themes and at 360px. '+artifacts);
}finally{await browser.close();}
