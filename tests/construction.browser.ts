import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, type Page } from "playwright-core";
import { current, decode, storageKey } from "../lib/model";

const archive = resolve("Archive","phase26e");
const dir = await mkdtemp(join(archive,"views-"));
const url = `http://127.0.0.1:${Number(process.argv[2] ?? 3000)}`;
console.log(dir);
const errors:string[] = [];
async function workflow(page:Page,touch:boolean) {
  page.setDefaultTimeout(18000);
  page.on("dialog",d=>void d.accept());
  page.on("pageerror",error=>errors.push(error.message));
  const button = (name:string)=>page.getByRole("button",{name,exact:true}).and(page.locator("button:not(footer button)"));
  const click = (name:string)=>touch ? button(name).tap() : button(name).click();
  const label = (name:string)=>page.getByLabel(name,{exact:true});
  const fill = (name:string,value:string|number)=>label(name).fill(String(value));
  const choose = (name:string,value:string)=>label(name).selectOption(value);
  const ready = ()=>page.locator(".tools:not([inert])").waitFor();
  const raw = ()=>page.evaluate(key=>localStorage.getItem(key)!,storageKey);
  const saved = async()=>current(decode(await raw()));
  const activate = (name:string)=>button(name).and(page.locator(":enabled")).waitFor();
  const explorer = async()=>{ if (await button("Open explorer").isVisible()) await click("Open explorer"); };
  const closeDrawer = async()=>{ if (touch && await button("Collapse explorer").isVisible()) await click("Collapse explorer"); };
  const capture = async(name:string)=>{
    await page.mouse.move(1,1);
    await page.evaluate(async()=>{
      await document.fonts.ready;
      const start = performance.now();
      while (performance.now()-start<650) await new Promise(requestAnimationFrame);
    });
    assert.equal(await page.locator(".canvas-error").count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({path:join(dir,`${touch?"tablet":"desktop"}-${name}.png`),animations:"disabled"});
  };
  const construct = async(kind:string)=>{
    await closeDrawer(); await click("Construct"); await click(kind);
    await label("Construction method").waitFor();
  };
  const apply = async(kind:string)=>{
    const before = decode(await raw());
    await activate(`Apply ${kind}`); await click(`Apply ${kind}`); await ready();
    assert.equal(decode(await raw()).index,before.index+1);
  };
  const open = async(name:string,bytes?:Buffer)=>{
    await closeDrawer();
    const buffer=bytes ?? await readFile(join(archive,name)), doc=decode(buffer.toString());
    await page.locator("input[type=file]").setInputFiles({name,mimeType:"application/json",buffer});
    await page.waitForFunction(([key,id])=>JSON.parse(localStorage.getItem(key)??"{}").projectId===id,[storageKey,doc.projectId]);
    await ready(); assert.deepEqual(decode(await raw()),doc);
    await choose("Camera view","Isometric");
  };
  const cancel = async(before:string)=>{
    assert.equal(await raw(),before);
    await click("Cancel"); await ready(); assert.equal(await raw(),before);
  };
  await page.goto(url); await ready(); await click("Project menu");
  await page.locator(".menu").getByRole("button",{name:"New project"}).click();
  await page.locator(".empty").waitFor();
  await click("Parameters"); await click("New parameter"); await fill("Parameter name","Elevation");
  await fill("Value",50); await click("Apply"); await ready();
  const before = await raw();
  await construct("Plane");
  await choose("Distance parameter",(await saved()).parameters[0].id);
  await page.getByText("Origin (mm): 0, 0, 50",{exact:true}).waitFor();
  await capture("plane"); assert.equal(await raw(),before); await apply("plane");
  assert.equal((await saved()).parts.length,0);
  await click("Create Sketch"); await click("Plane 1");
  await click("Center rectangle"); await fill("Width",40); await fill("Height",30);
  await click("Add center rectangle"); await page.getByText("1 closed",{exact:true}).waitFor();
  await click("Finish Sketch"); await ready();
  assert.equal((await saved()).sketches[0].plane,"Datum");
  await click("Extrude"); await fill("Extrusion depth",10);
  await page.getByText("12,000 mm³",{exact:true}).first().waitFor();
  await apply("extrusion");
  await click("Parameters"); await click("Edit Elevation"); await fill("Value",75);
  await click("Apply"); await ready();
  await explorer(); await click("Edit plane Plane 1");
  await page.getByText("Origin (mm): 0, 0, 75",{exact:true}).waitFor();
  await cancel(await raw());
  await explorer(); await click("Dependencies of Plane 1");
  await page.getByText(/Used by: Sketch 1/).waitFor();
  await click("Hide Plane 1"); await ready(); await button("Show Plane 1").waitFor();
  await click("Show Plane 1"); await ready();
  await click("Hide construction geometry"); await click("Show construction geometry");
  for (const z of [0,100]) {
    await construct("Point"); await fill("X",20); await fill("Y",10); await fill("Z",z);
    await apply("point");
  }
  const original = await raw();
  await construct("Axis");
  await page.getByText("Direction: 0, 0, 1",{exact:true}).waitFor();
  await capture("axis");
  await choose("Second point",await label("First point").inputValue());
  await page.getByRole("alert").filter({hasText:/distinct/}).waitFor();
  assert.ok(await button("Apply axis").isDisabled()); await capture("invalid"); await cancel(original);
  await construct("Axis"); await apply("axis");
  await click("Undo (Ctrl+Z)"); await ready(); await click("Redo (Ctrl+Y)"); await ready();
  assert.ok((await saved()).features.some(f=>f.kind==="datum" && f.name==="Axis 1"));
  await construct("Plane"); await choose("Construction method","angled"); await fill("Angle",30);
  await page.getByText(/Normal: 0, -0.5, 0.866025/).waitFor(); await capture("angled"); await apply("plane");
  await construct("Plane");
  const support = label("Plane or planar face");
  const end = await support.locator("option").filter({hasText:/· end$/}).getAttribute("value");
  assert.ok(end);
  await support.selectOption(end); await fill("Distance",-3);
  await page.getByText("Origin (mm): 0, 0, 82",{exact:true}).waitFor(); await apply("plane");
  await explorer(); await click("Edit plane Plane 3");
  assert.equal(await support.inputValue(),end);
  await activate("Apply plane"); await cancel(await raw());
  await open("LuBan-Parametric-Reducer-V1.luban");
  await click("Toggle 10 mm grid (G)"); await capture("reducer");
  await click("Parameters"); await click("Edit Length"); await fill("Value",160); await click("Apply"); await ready();
  await explorer(); await click("Edit plane Section midplane");
  await page.getByText("Origin (mm): 0, 0, 80",{exact:true}).waitFor();
  await capture("midplane"); await cancel(await raw()); await closeDrawer();
  const pending = page.waitForEvent("download");
  await page.getByTitle("Download native .luban project").click();
  const chunks:Buffer[] = [];
  for await (const chunk of await (await pending).createReadStream()) chunks.push(Buffer.from(chunk));
  const resized = await raw();
  await open("LuBan-Offset-Mounting-Plate-V1.luban");
  await capture("plate"); await explorer(); await click("Edit pattern Bolt circle");
  assert.equal(await label("Rotation axis").inputValue(),"datum:axis");
  await page.getByText(/Validated preview · 6/).waitFor(); await cancel(await raw());
  await closeDrawer(); await click("Parameters"); await click("Edit AxisX"); await fill("Value",-16);
  await click("Apply"); await ready(); await explorer(); await click("Edit axis Bolt circle axis");
  await page.getByText("Origin (mm): -16, 10, 0",{exact:true}).waitFor();
  await capture("moved-axis");
  const valid = await raw();
  await choose("Reference plane","plane:XZ");
  await page.getByRole("alert").waitFor();
  assert.ok(await button("Apply axis").isDisabled()); await cancel(valid);
  await open("Resized.luban",Buffer.concat(chunks));
  assert.deepEqual(await saved(),current(decode(resized)));
  console.log(touch?"Tablet":"Desktop","construction, binding, sketch, extrude, visibility, rollback, reducer, offset plate and native round trip passed");
}
const browser = await chromium.launch({channel:"chrome",args:["--enable-unsafe-swiftshader"]});
try {
  for (const touch of [false,true]) {
    const viewport = touch ? {width:820,height:1024} : {width:1600,height:1000};
    const page = await browser.newPage({viewport,hasTouch:touch});
    try { await workflow(page,touch); }
    catch (error) { console.error((await page.locator("body").innerText()).slice(-1500),errors); throw error; }
    await page.close();
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
