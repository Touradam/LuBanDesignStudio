import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, type Page } from "playwright-core";
import { current, decode, storageKey } from "../lib/model";

const url = `http://127.0.0.1:${Number(process.argv[2] ?? 3000)}`;
const archive = resolve("Archive", "phase26b");
const dir = await mkdtemp(join(archive, "views-"));
console.log(dir);
const errors: string[] = [];
async function workflow(page: Page, touch: boolean) {
  page.setDefaultTimeout(25000);
  page.on("dialog", d => void d.accept());
  page.on("pageerror", e => errors.push(e.message));
  const button = (name: string) => page.getByRole("button", { name, exact: true }).and(page.locator("button:not(footer button)"));
  const click = (name: string) => touch ? button(name).tap() : button(name).click();
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const choose = (name: string, value: string) => field(name).selectOption(value);
  const fill = (name: string, value: number) => field(name).fill(String(value));
  const raw = () => page.evaluate(key => localStorage.getItem(key)!, storageKey);
  const saved = async () => current(decode(await raw()));
  const ready = () => button("Patterns").and(page.locator(":enabled")).waitFor();
  const preview = () => button("Apply pattern").and(page.locator(":enabled")).waitFor();
  const diagnostic = page.locator(".extrusion-options").getByRole("alert");
  const open = async (name: string, buffer: Buffer) => {
    await page.locator("input[type=file]").setInputFiles({ name, mimeType: "application/json", buffer });
    await page.waitForFunction(([key, id]) => JSON.parse(localStorage.getItem(key) ?? "{}").projectId === id,
      [storageKey, decode(buffer.toString()).projectId]);
    await ready();
    assert.deepEqual(decode(await raw()), decode(buffer.toString()));
  };
  const capture = async (id: string) => {
    await page.mouse.move(1, 1);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await page.locator(".canvas-error").count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    // A camera change remounts the WebGL canvas. Check the actual composited
    // frame, not just the presence of the explorer and preview labels.
    const canvas = page.locator(".viewport canvas, .prism-preview canvas").first();
    for (let attempt = 0; attempt < 8; attempt++) {
      const box = await canvas.boundingBox();
      assert.ok(box);
      const image = await page.screenshot({ animations: "disabled" });
      const painted = await page.evaluate(async ({ box, png }) => {
        const pixels = Uint8Array.from(atob(png), ch => ch.charCodeAt(0));
        const frame = await createImageBitmap(new Blob([pixels], { type: "image/png" }));
        const ctx = new OffscreenCanvas(80, 80).getContext("2d")!;
        ctx.drawImage(frame, box.x + box.width/4, box.y + box.height/4, box.width/2, box.height/2, 0, 0, 80, 80);
        frame.close();
        const data = ctx.getImageData(0,0,80,80).data;
        let dark = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] < 218 && data[i+1] < 224) dark++;
        return dark > 450;
      }, { box, png: image.toString("base64") });
      if (painted) {
        await writeFile(join(dir, `${touch ? "tablet" : "desktop"}-${id}.png`), image, { flag: "wx" });
        return;
      }
    }
    assert.fail(`Empty ${id} capture`);
  };
  const apply = async () => {
    const before = decode(await raw());
    await preview();
    await click("Apply pattern"); await ready();
    assert.equal(decode(await raw()).index, before.index + 1);
  };
  await page.goto(url);
  await page.locator(".loading").waitFor({ state: "hidden" });
  await click("Project menu");
  await page.locator(".menu").getByRole("button", { name: "New project" }).click();
  await page.locator(".empty").waitFor();
  await click("Box"); await ready();
  const before = await raw();
  await click("Patterns");
  await choose("Mirror plane", "YZ");
  await diagnostic.filter({ hasText: "overlaps" }).waitFor();
  assert.ok(await button("Apply pattern").isDisabled());
  await choose("Mirror plane", "XY");
  await preview(); await capture("mirror");
  assert.equal(await raw(), before);
  await apply();
  assert.equal((await saved()).parts.length, 2);
  await click("Undo (Ctrl+Z)"); await ready();
  assert.equal((await saved()).parts.length, 1);
  await click("Redo (Ctrl+Y)"); await ready();
  assert.equal((await saved()).parts.length, 2);
  await click("Parameters"); await click("New parameter");
  await field("Parameter name").fill("Columns"); await choose("Quantity", "scalar"); await fill("Value", 3);
  await click("Apply"); await ready();
  await click("Patterns"); await choose("Pattern tool", "linear");
  await choose("Instance count parameter", (await saved()).parameters[0].id);
  assert.equal(await field("Instance count").inputValue(), "3");
  await field("Second direction").check();
  await fill("Row spacing", 55); await fill("Spacing", 80);
  await field("Reverse direction").check();
  await preview(); await capture("linear"); await apply();
  assert.equal((await saved()).parts.length, 7);
  if (touch) await click("Open explorer");
  await click("Edit pattern Linear Pattern");
  await choose("Instance count parameter", "");
  assert.equal(await field("Instance count").inputValue(), "3");
  await fill("Spacing", 90); await fill("Spacing", 100); await fill("Spacing", 0);
  await diagnostic.filter({ hasText: "Spacing" }).waitFor();
  assert.ok(await button("Apply pattern").isDisabled());
  await click("Cancel"); await ready();
  assert.equal((await saved()).bindings.length, 1);
  const flange = "LuBan-Mounting-Flange-V1.luban", plate = "LuBan-Mounting-Plate-V1.luban";
  await open(flange, await readFile(join(archive, flange)));
  await click("Undo (Ctrl+Z)"); await ready();
  const seed = await raw();
  await click("Patterns"); await choose("Pattern tool", "circular");
  await choose("Pattern source", "modify:Bolt");
  await fill("Instance count", 5); await fill("Total angle", 180);
  await field("Reverse direction").check();
  await preview(); await capture("partial");
  await fill("Total angle", 5);
  await diagnostic.filter({ hasText: "overlaps" }).waitFor();
  assert.ok(await button("Apply pattern").isDisabled());
  assert.equal(await raw(), seed);
  await choose("Instance count parameter", "HoleCount"); await choose("Total angle parameter", "Span");
  await preview(); await capture("circular"); await apply();
  const last = (await saved()).features.at(-1)!;
  assert.ok(last.kind === "pattern" && last.spec.kind === "circular" && last.spec.count === 8);
  const pending = page.waitForEvent("download");
  await page.getByTitle("Download native .luban project").click();
  const chunks: Buffer[] = [];
  for await (const chunk of await (await pending).createReadStream()) chunks.push(Buffer.from(chunk));
  await open(plate, await readFile(join(archive, plate)));
  await field("Camera view").selectOption("Isometric");
  await click("Toggle 10 mm grid (G)"); await capture("plate");
  await open(flange, Buffer.concat(chunks));
  await field("Camera view").selectOption("Isometric");
  await capture("flange");
  console.log(touch ? "Tablet" : "Desktop", "Mirror, rectangular, circular, links, rejection, history, download and reopen passed");
}

const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
try {
  for (const touch of [false, true]) {
    const viewport = touch ? { width: 820, height: 1024 } : { width: 1600, height: 1000 };
    const page = await browser.newPage({ viewport, hasTouch: touch });
    try { await workflow(page, touch); }
    catch (error) { console.error((await page.locator("body").innerText()).slice(-1000), errors); throw error; }
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
