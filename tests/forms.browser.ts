import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, type Page } from "playwright-core";
import { current, decode, storageKey } from "../lib/model";

const url = `http://127.0.0.1:${Number(process.argv[2] ?? 3000)}`;
const archive = resolve("Archive","phase26d");
await mkdir(archive,{ recursive:true });
const dir = await mkdtemp(join(archive,"views-"));
console.log(dir);
const errors:string[] = [];
async function workflow(page:Page,touch:boolean) {
  page.setDefaultTimeout(16000);
  page.on("dialog",d => void d.accept());
  page.on("pageerror",e => errors.push(e.message));
  const button = (name:string) => page.getByRole("button",{ name,exact:true }).and(page.locator("button:not(footer button)"));
  const click = (name:string) => touch ? button(name).tap() : button(name).click();
  const field = (name:string) => page.getByLabel(name,{ exact:true });
  const fill = (name:string,n:number|string) => field(name).fill(String(n));
  const choose = (name:string,v:string) => field(name).selectOption(v);
  const ready = () => page.locator(".tools:not([inert])").waitFor();
  const raw = () => page.evaluate(key => localStorage.getItem(key)!,storageKey);
  const saved = async () => current(decode(await raw()));
  const preview = (kind:string) => button(`Apply ${kind}`).and(page.locator(":enabled")).waitFor();
  const alert = page.locator(".extrusion-options").getByRole("alert");
  const capture = async (name:string) => {
    await page.mouse.move(1,1);
    await page.evaluate(async () => {
      await document.fonts.ready;
      const start = performance.now();
      while (performance.now()-start < 750) await new Promise(requestAnimationFrame);
    });
    assert.equal(await page.locator(".canvas-error").count(),0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({ path:join(dir,`${touch?"tablet":"desktop"}-${name}.png`),animations:"disabled" });
  };
  const fresh = async () => {
    await click("Project menu");
    await page.locator(".menu").getByRole("button",{ name:"New project" }).click();
    await page.locator(".empty").waitFor();
  };
  const start = async (plane:string,offset=0) => {
    await click("Create Sketch");
    await page.getByRole("button",{ name:new RegExp(`^${plane}`) }).click();
    await page.locator("svg.sheet").waitFor();
    if (offset) {
      await fill("Plane offset",offset); await field("Plane offset").press("Enter");
      await page.locator("header .plane-tag").filter({ hasText:`${offset} mm` }).waitFor();
    }
  };
  const finish = async (count:string) => {
    await page.getByText(count,{ exact:true }).waitFor();
    await click("Finish Sketch"); await ready();
  };
  const disk = async (radius:number,offset=0) => {
    await start("XY",offset); await click("Circle"); await fill("Radius",radius);
    await click("Add circle"); await finish("1 closed");
  };
  const apply = async (kind:string) => {
    const before = decode(await raw());
    await preview(kind); await click(`Apply ${kind}`); await ready();
    assert.equal(decode(await raw()).index,before.index+1);
  };
  const explorer = async () => { if (touch && await button("Open explorer").isVisible()) await click("Open explorer"); };
  const open = async (name:string,buffer?:Buffer) => {
    const bytes = buffer ?? await readFile(join(archive,name)), doc = decode(bytes.toString());
    await page.locator("input[type=file]").setInputFiles({ name,mimeType:"application/json",buffer:bytes });
    await page.waitForFunction(([key,id]) => JSON.parse(localStorage.getItem(key) ?? "{}").projectId === id,[storageKey,doc.projectId]);
    await ready(); assert.deepEqual(decode(await raw()),doc);
    await choose("Camera view","Isometric");
  };
  await page.goto(url); await page.locator(".loading").waitFor({ state:"hidden" });
  await fresh(); await disk(5);
  await start("XZ"); await click("Line"); await fill("Length",100); await fill("Angle",90);
  await click("Add line"); await finish("1 open");
  const initial = await raw();
  await click("Sweep"); await choose("Orientation","aligned"); await preview("sweep");
  await capture("sweep"); assert.equal(await raw(),initial);
  await field("Reverse path").check(); await alert.filter({ hasText:/centered/i }).waitFor();
  assert.ok(await button("Apply sweep").isDisabled());
  await capture("invalid");
  await click("Cancel"); await ready(); assert.equal(await raw(),initial);
  await click("Sweep"); await field("Reverse path").check(); await apply("sweep");
  await explorer(); await click("Edit sweep Sweep 1"); await field("Reverse path").uncheck();
  await apply("sweep");
  await click("Undo (Ctrl+Z)"); await ready(); await click("Redo (Ctrl+Y)"); await ready();
  const last = (await saved()).features.at(-1)!;
  assert.ok(last.kind==="form" && last.spec.kind==="sweep" && !last.spec.reverse);
  await fresh(); await click("Box"); await ready();
  await disk(5); await start("XZ"); await click("Line"); await fill("Length",50); await fill("Angle",90);
  await click("Add line"); await finish("1 open");
  await click("Sweep"); await choose("Operation","join"); await apply("sweep");
  await explorer(); await click("Edit sweep Sweep 1"); await choose("Operation","cut"); await apply("sweep");
  assert.equal((await saved()).parts.length,1);
  await fresh(); await disk(10); await disk(16,25); await disk(10,50);
  await click("Parameters"); await click("New parameter"); await fill("Parameter name","Height"); await fill("Value",50);
  const top = (await saved()).sketches[2];
  await field(`Link ${top.name} · plane offset`).click(); await click("Apply"); await ready();
  assert.ok((await saved()).bindings.some(b => b.target===`offset:${top.id}`));
  const base = await raw();
  await click("Loft"); await click("Add section"); await preview("loft");
  await capture("ruled"); await click("Move Section 3 up"); await alert.filter({ hasText:/order|cross/i }).waitFor();
  assert.equal(await raw(),base); assert.ok(await button("Apply loft").isDisabled());
  await click("Move Section 2 down"); await choose("Transition","smooth"); await click("Reverse order");
  await preview("loft"); await capture("smooth"); await apply("loft");
  await explorer(); await click("Edit loft Loft 1"); await choose("Transition","ruled"); await apply("loft");
  await open("LuBan-Pipe-Elbow-V1.luban"); await click("Toggle 10 mm grid (G)"); await capture("elbow");
  await explorer(); await click("Edit sweep Pipe elbow"); await preview("sweep"); await capture("elbow-path");
  await click("Cancel"); await ready();
  if (touch && await button("Collapse explorer").isVisible()) await click("Collapse explorer");
  const pending = page.waitForEvent("download");
  await page.getByTitle("Download native .luban project").click();
  const chunks:Buffer[] = [];
  for await (const chunk of await (await pending).createReadStream()) chunks.push(Buffer.from(chunk));
  await open("LuBan-Transition-Duct-V1.luban"); await capture("duct");
  await explorer(); await click("Edit loft Air passage"); await preview("loft"); await capture("duct-cut");
  await click("Cancel"); await ready();
  await open("Elbow.luban",Buffer.concat(chunks));
  console.log(touch?"Tablet":"Desktop","sketch construction, offsets, binding, reversal, Join/Cut, rollback, history, download and reopen passed");
}
const browser = await chromium.launch({ channel:"chrome",args:["--enable-unsafe-swiftshader"] });
try {
  for (const touch of [false,true]) {
    const viewport = touch ? { width:820,height:1024 } : { width:1600,height:1000 };
    const page = await browser.newPage({ viewport,hasTouch:touch });
    try { await workflow(page,touch); }
    catch (error) { console.error((await page.locator("body").innerText()).slice(-1100),errors); throw error; }
    await page.close();
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
