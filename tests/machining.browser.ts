import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, type Page } from "playwright-core";
import { current, decode, storageKey } from "../lib/model";

const url = `http://127.0.0.1:${Number(process.argv[2] ?? 3000)}`;
const archive = resolve("Archive","phase26c"), dir = await mkdtemp(join(archive,"views-"));
console.log(dir);
const errors: string[] = [];
async function workflow(page: Page, touch: boolean) {
  page.setDefaultTimeout(18000);
  page.on("dialog", d => void d.accept());
  page.on("pageerror", e => errors.push(e.message));
  const button = (name: string) => page.getByRole("button", { name, exact:true }).and(page.locator("button:not(footer button)"));
  const click = (name: string) => touch ? button(name).tap() : button(name).click();
  const field = (name: string) => page.getByLabel(name, { exact:true });
  const choose = (name: string, value: string) => field(name).selectOption(value);
  const fill = (name: string, value: number) => field(name).fill(String(value));
  const raw = () => page.evaluate(key => localStorage.getItem(key)!,storageKey);
  const saved = async () => current(decode(await raw()));
  const ready = () => page.locator(".tools:not([inert])").waitFor();
  const preview = (kind: string) => button(`Apply ${kind}`).and(page.locator(":enabled")).waitFor();
  const capture = async (id: string) => {
    await page.mouse.move(1,1);
    await page.evaluate(async () => {
      await document.fonts.ready;
      const start = performance.now();
      while (performance.now()-start < 650) await new Promise(requestAnimationFrame);
    });
    assert.equal(await page.locator(".canvas-error").count(),0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1));
    await page.screenshot({ path: join(dir,`${touch ? "tablet" : "desktop"}-${id}.png`), animations:"disabled" });
  };
  const apply = async (kind: string) => {
    const before = decode(await raw());
    await preview(kind); await click(`Apply ${kind}`); await ready();
    assert.equal(decode(await raw()).index,before.index+1);
  };
  const box = async () => {
    await click("Project menu");
    await page.locator(".menu").getByRole("button",{ name:"New project" }).click();
    await page.locator(".empty").waitFor();
    await click("Box"); await ready();
  };
  const open = async (name: string) => {
    const buffer = await readFile(join(archive,name)), doc = decode(buffer.toString());
    await page.locator("input[type=file]").setInputFiles({ name,mimeType:"application/json",buffer });
    await page.waitForFunction(([key,id]) => JSON.parse(localStorage.getItem(key) ?? "{}").projectId === id,
      [storageKey,doc.projectId]);
    await ready();
    assert.deepEqual(decode(await raw()),doc);
    await choose("Camera view","Isometric");
  };
  await page.goto(url); await page.locator(".loading").waitFor({ state:"hidden" });
  await box();
  await click("Parameters"); await click("New parameter");
  await field("Parameter name").fill("Wall"); await choose("Quantity","length"); await fill("Value",3);
  await click("Apply"); await ready();
  const before = await raw(), wall = (await saved()).parameters[0].id;
  await click("Shell");
  if (touch) await choose("Planar face","Z+");
  else {
    const stockView = page.locator(".finish-views canvas").first();
    await field("Planar face").locator('option[value="Z+"]').waitFor({ state:"attached" });
    await stockView.waitFor();
    await page.waitForTimeout(850); // Wait for the initial Bounds camera fit before picking.
    const rect = (await stockView.boundingBox())!;
    await stockView.click({ position:{ x:rect.width/2, y:rect.height*0.395 } });
    await page.locator(".finish-edge").filter({ hasText:"Top · Z+" }).waitFor();
  }
  await choose("Shell direction","outward"); await preview("shell");
  await choose("Shell direction","inward"); await choose("Planar face","Z-"); await preview("shell");
  await choose("Planar face","Z-"); await choose("Wall thickness parameter",wall);
  await preview("shell"); await capture("shell"); assert.equal(await raw(),before);
  await apply("shell");
  const accepted = await raw();
  assert.equal((await saved()).bindings[0].parameter,wall);
  await click("Undo (Ctrl+Z)"); await ready(); assert.equal((await saved()).bindings.length,0);
  await click("Redo (Ctrl+Y)"); await ready();
  if (touch) await click("Open explorer");
  await click("Edit shell Shell 1"); await preview("shell");
  await choose("Wall thickness parameter","");
  assert.equal(await field("Wall thickness").inputValue(),"3");
  await fill("Wall thickness",4); await fill("Wall thickness",80);
  await page.locator(".finish-options [role=alert]").waitFor();
  assert.ok(await button("Apply shell").isDisabled());
  await click("Cancel"); await ready(); assert.equal(await raw(),accepted);
  await box();
  const stock = await raw();
  await click("Hole"); await choose("Planar face","Z+"); await preview("hole");
  await choose("Hole extent","blind"); await fill("Blind depth",8); await preview("hole");
  await choose("Hole type","countersink"); await fill("Included angle",90);
  await fill("Opening diameter",10); await fill("Hole diameter",6);
  await page.getByText("Transition depth: 2 mm").waitFor(); await capture("sink");
  await choose("Hole extent","through"); await choose("Hole type","counterbore");
  await fill("Counterbore depth",4); await fill("Position U",-12); await fill("Position V",0);
  await preview("hole"); await capture("seat"); assert.equal(await raw(),stock);
  await apply("hole");
  const seed = (await saved()).features.at(-1)!;
  assert.ok(seed.kind === "hole" && seed.sizes.type === "counterbore");
  await click("Patterns"); await choose("Pattern source",`hole:${seed.target}`);
  await choose("Mirror plane","YZ"); await apply("pattern");
  const pair = await raw();
  if (touch) await click("Open explorer");
  await click("Edit hole Hole 1"); await preview("hole");
  await fill("Position U",-28); await page.getByRole("alert").filter({ hasText:"clearance" }).waitFor();
  assert.ok(await button("Apply hole").isDisabled()); assert.equal(await raw(),pair);
  await fill("Position U",-15); await apply("hole");
  assert.equal((await saved()).features.at(-1)?.kind,"pattern");
  await open("LuBan-Mounting-Flange-V2.luban");
  await click("Toggle 10 mm grid (G)"); await capture("flange");
  if (touch) await click("Open explorer");
  await click("Edit hole Bolt seat"); await preview("hole");
  assert.equal(await field("Opening diameter parameter").inputValue(),"Opening");
  await choose("Opening diameter parameter",""); await fill("Opening diameter",12);
  await preview("hole"); await capture("linked"); await click("Cancel"); await ready();
  if (touch && await button("Collapse explorer").isVisible()) await click("Collapse explorer");
  await open("LuBan-Electronic-Enclosure-V3.luban");
  await capture("closed");
  if (touch) await click("Open explorer");
  await click("Hide Enclosure lid"); await ready();
  if (touch) await click("Collapse explorer");
  await capture("enclosure");
  await choose("Camera view","Top"); await capture("mounts");
  console.log(touch ? "Tablet" : "Desktop","shell, advanced holes, links, mirror, rollback, history and reopen passed");
}

const browser = await chromium.launch({ channel:"chrome", args:["--enable-unsafe-swiftshader"] });
try {
  for (const touch of [false,true]) {
    const viewport = touch ? { width:820,height:1024 } : { width:1600,height:1000 };
    const page = await browser.newPage({ viewport,hasTouch:touch });
    try { await workflow(page,touch); }
    catch (error) { console.error((await page.locator("body").innerText()).slice(-900),errors); throw error; }
    await page.close();
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
