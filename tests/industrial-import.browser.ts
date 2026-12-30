// File-backed timing and recovery, separate from industrial.browser.ts's blank UI build.
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, type Page } from "playwright-core";
import { current, decode, storageKey } from "../lib/model";
import { change, product } from "./industrial.fixture";

const url = `http://127.0.0.1:${Number(process.argv[2] ?? 3000)}`;
const archive = resolve("Archive/phase26f"), name = `${product}.luban`;
const buffer = await readFile(join(archive,name)), base = decode(buffer.toString());
const folder = await mkdtemp(join(archive,"views-"));
const errors:string[] = [];
const browser = await chromium.launch({channel:"chrome",args:["--enable-unsafe-swiftshader","--enable-precise-memory-info"]});
console.log(folder,browser.version());

async function sample(page:Page,touch:boolean,capture:boolean,length:number) {
  const now = ()=>performance.now();
  const ready = ()=>page.locator(".tools:not([inert])").waitFor();
  const saved = ()=>page.evaluate(key=>localStorage.getItem(key)!,storageKey);
  const memory = ()=>page.evaluate(()=>(performance as Performance & {memory?:{usedJSHeapSize:number}})
    .memory?.usedJSHeapSize ?? 0);
  const button = (name:string)=>page.getByRole("button",{name,exact:true}).and(page.locator("button:not(footer button)"));
  const click = (name:string)=>touch?button(name).tap():button(name).click();
  const panel = page.getByRole("dialog",{name:"Parameters"});
  const value = panel.getByLabel("Value",{exact:true});
  const snapshot = async(id:string)=>{
    if (!capture) return;
    await page.mouse.move(1,1);
    await page.evaluate(async()=>{
      await document.fonts.ready;
      const start = performance.now();
      while (performance.now()-start<700) await new Promise(requestAnimationFrame);
      return true;
    });
    assert.equal(await page.locator(".canvas-error").count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({path:join(folder,`${touch?"tablet":"desktop"}-${id}.png`),animations:"disabled"});
  };
  page.on("dialog",d=>void d.accept());
  page.on("pageerror",err=>errors.push(err.message));
  const start = now();
  await page.goto(url); await ready();
  const startup = now()-start, sampleHeap = await memory();
  const open = now();
  await page.locator("input[type=file]").setInputFiles({name,mimeType:"application/json",buffer});
  await page.waitForFunction(([key,id])=>JSON.parse(localStorage.getItem(key)??"{}").projectId===id,[storageKey,base.projectId]);
  await ready();
  const imported = now()-open, fileHeap = await memory();
  const raw = await saved();
  assert.deepEqual(decode(raw),base);
  await page.getByLabel("Camera view",{exact:true}).selectOption("Isometric");
  if (await button("Open explorer").isVisible()) await click("Open explorer");
  await click("Hide construction geometry");
  if (touch && await button("Collapse explorer").isVisible()) await click("Collapse explorer");
  await click("Toggle 10 mm grid (G)");
  await click("Fit assembly (F)");
  await snapshot("product");
  await click("Parameters");
  await click("Edit OutletBoltCircle"); await value.fill("74"); await click("Apply");
  const alert = panel.getByRole("alert");
  await alert.waitFor();
  assert.match(await alert.innerText(),/clearance/i);
  assert.equal(await saved(),raw);
  await snapshot("rejected");
  await click("Edit ReducerLength"); await value.fill(String(length));
  const previewStart = now();
  await click("Preview"); await button("Back to edit").waitFor();
  const preview = now()-previewStart;
  assert.equal(await saved(),raw);
  await snapshot("preview");
  const accepting = now();
  await click("Apply"); await panel.waitFor({state:"hidden"}); await ready();
  const apply = now()-accepting, edited = await saved();
  const after = decode(edited);
  assert.equal(after.index,base.index+1);
  assert.deepEqual(current(after),current(change(base,{ReducerLength:length})));
  const undoStart = now();
  await click("Undo (Ctrl+Z)"); await ready();
  const undo = now()-undoStart;
  assert.deepEqual(current(decode(await saved())),current(base));
  const redoStart = now();
  await click("Redo (Ctrl+Y)"); await ready();
  const redo = now()-redoStart;
  assert.equal(await saved(),edited);
  await click("Fit assembly (F)");
  await snapshot("extended");
  const finalHeap = await memory();
  return {startup,imported,preview,apply,undo,redo,sampleHeap,fileHeap,finalHeap};
}
try {
  for (const touch of [false,true]) {
    const viewport = touch?{width:820,height:1024}:{width:1600,height:1000};
    const runs = [];
    for (let i=0;i<5;i++) {
      const page = await browser.newPage({viewport,hasTouch:touch});
      try { runs.push(await sample(page,touch,i===0,180-i)); }
      catch (err) { console.error((await page.locator("body").innerText()).slice(-1200)); throw err; }
      finally { await page.close(); }
    }
    for (const key of Object.keys(runs[0]) as (keyof typeof runs[number])[]) {
      const values = runs.map(r=>r[key]).sort((a,b)=>a-b);
      console.log(touch?"tablet":"desktop",key,"n=5 median/p95",values[2].toFixed(1),values[4].toFixed(1));
    }
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
