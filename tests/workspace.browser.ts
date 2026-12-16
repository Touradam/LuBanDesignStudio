import assert from "node:assert/strict";
import { chromium, type Page } from "playwright-core";
import { current, decode, legacyKey, storageKey } from "../lib/model";
import { sample } from "../lib/sample";

const url = `http://127.0.0.1:${Number(process.argv[2] ?? 3000)}`;
const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
const errors: string[] = [];
function controls(page: Page) {
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.message));
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
  const click = async (name: string | RegExp) => button(name).click();
  const input = (name: string) => page.getByLabel(name, { exact: true });
  const fill = async (name: string, value: number) => input(name).fill(String(value));
  const wait = (text: string) => page.getByText(text, { exact: true }).first().waitFor();
  const saved = async () => decode(await page.evaluate(key => localStorage.getItem(key)!, storageKey));
  const create = async (plane: string) => {
    await click("Create Sketch");
    await click(new RegExp(`^${plane}`));
    await page.locator("svg.sheet").waitFor();
    await page.waitForFunction(() => Number(document.querySelector("svg.sheet > circle")?.getAttribute("cx")) > 0);
  };
  return { button, click, input, fill, wait, saved, create };
}

async function desktop(page: Page) {
  const { button, click, input, fill, wait, saved, create } = controls(page);
  const sampleDoc = sample();
  const legacy = JSON.stringify({ format: "luban/1", index: sampleDoc.index,
    revisions: sampleDoc.revisions.map(({ label, project: { parts, name } }) => ({ label, project: { parts, name } })) });
  await page.addInitScript(({ legacyKey, legacy }) => {
    if (!localStorage.getItem(legacyKey)) localStorage.setItem(legacyKey, legacy);
  }, { legacyKey, legacy });
  const start = performance.now();
  await page.goto(url);
  await wait("Saved locally");
  await page.locator("canvas").waitFor();
  assert.deepEqual(current(await saved()).parts, current(sampleDoc).parts);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), legacyKey), legacy);
  console.log(`Chrome ${browser.version()}: legacy project and canvas ready in ${Math.round(performance.now() - start)} ms`);
  await create("XY");
  await click("Rectangle");
  await fill("X", -50); await fill("Y", -30);
  await fill("Width", 100); await fill("Height", 60);
  await click("Add rectangle"); await wait("1 closed");
  await click("Circle"); await fill("Radius", 15); await click("Add circle");
  await wait("2 closed");
  const sheet = page.locator("svg.sheet");
  const location = async (x: number, y: number) => sheet.evaluate((svg, [x, y]) => {
    const matrix = svg.querySelector("g[transform]")!.getAttribute("transform")!.match(/-?[\d.]+/g)!.map(Number);
    return { x: matrix[0] + x * matrix[2], y: matrix[1] - y * matrix[2] };
  }, [x, y]);
  await click("Line");
  await sheet.click({ position: await location(-49.7, -29.7) });
  await sheet.click({ position: await location(49.9, 30.1) });
  await wait("Ambiguous branch");
  await click("Undo sketch edit"); await wait("2 closed");
  await click("Line");
  await click("Construction");
  await sheet.click({ position: await location(-49.7, -29.7) });
  await sheet.click({ position: await location(49.9, 30.1) });
  await page.locator(".ink.guide").waitFor();
  await wait("2 closed");
  if (process.env.SKETCH_SCREENSHOT) await page.screenshot({ path: process.env.SKETCH_SCREENSHOT });
  await click("Construction");
  await sheet.click({ position: await location(-65, -10) });
  await sheet.click({ position: await location(-65, 10) });
  await wait("1 open");
  await click("Undo sketch edit"); await wait("0 open");
  await click("Redo sketch edit"); await wait("1 open");
  await click("Undo sketch edit"); await wait("0 open");
  await click("Finish Sketch");
  await button("Edit Sketch 1").waitFor();
  await page.locator("canvas").waitFor();
  await page.waitForFunction(() => document.querySelectorAll(".compass g").length === 3);
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  if (process.env.SOLID_SCREENSHOT) await page.screenshot({ path: process.env.SOLID_SCREENSHOT });
  const sketch = current(await saved()).sketches[0];
  assert.equal(sketch.entities.length, 6);
  assert.deepEqual(sketch.entities[5], { kind: "line", id: sketch.entities[5].id, construction: true, a: [-50, -30], b: [50, 30] });
  assert.deepEqual(sketch.entities[4], { kind: "circle", id: sketch.entities[4].id, construction: false, center: [0, 0], radius: 15 });
  await click("Edit Sketch 1");
  await click("3-point arc");
  for (const [x, y] of [[-20, 10], [0, 20], [20, 10]]) {
    await fill("X", x); await fill("Y", y); await click("Place arc point");
  }
  await wait("1 open"); await click("Undo sketch edit");
  await click("Polyline");
  for (const [x, y] of [[-40, 0], [-30, 10], [-30, -10]]) await sheet.click({ position: await location(x, y) });
  await page.keyboard.press("Escape");
  await wait("8 entities"); await wait("1 open");
  await click("Undo sketch edit"); await click("Undo sketch edit");
  await wait("6 entities");
  await click("Show entity list");
  await click("5. circle");
  await fill("Radius", 16); await input("Radius").press("Enter");
  await click("Undo sketch edit"); await click("Redo sketch edit");
  await click("5. circle"); assert.equal(await input("Radius").inputValue(), "16");
  await click("Multi-select"); await click("6. line · construction");
  await wait("2 selected");
  await page.locator(".sketch-tools").getByRole("button", { name: "Move", exact: true }).click();
  await fill("ΔX", 3); await fill("ΔY", 2); await click("Apply move");
  await wait("2 selected");
  await click("Remove"); await wait("1 closed");
  await click("Undo sketch edit"); await wait("2 closed");
  await click("Undo sketch edit");
  await input("sketch").fill("Footprint"); await input("sketch").press("Enter");
  await click("Finish Sketch"); await button("Edit Footprint").waitFor();
  await click("Hide Footprint"); await click("Show Footprint");
  await click("Archive Footprint"); await click("Restore Footprint");
  const download = page.waitForEvent("download");
  await click("Download");
  const file = await download;
  const chunks: Buffer[] = [];
  for await (const chunk of await file.createReadStream()) chunks.push(Buffer.from(chunk));
  const buffer = Buffer.concat(chunks);
  const exported = decode(buffer.toString());
  assert.deepEqual(exported, await saved());
  assert.equal(current(exported).sketches[0].id, sketch.id);
  await click("Box"); await wait("Add Box");
  assert.equal(current(await saved()).parts.length, 21);
  page.once("dialog", dialog => void dialog.accept());
  await page.locator("input[type=file]").setInputFiles({ name: file.suggestedFilename(), mimeType: "application/json", buffer });
  await page.locator(".panel-foot").filter({ hasText: "20 bodies" }).waitFor();
  assert.deepEqual(await saved(), exported);
  await page.locator("input[type=file]").setInputFiles({
    name: "unknown.luban", mimeType: "application/json", buffer: Buffer.from('{"format":"luban/99"}'),
  });
  await page.getByRole("alert").filter({ hasText: "Unsupported project version" }).waitFor();
  assert.deepEqual(await saved(), exported);
  await page.reload(); await button("Edit Footprint").waitFor();
  assert.deepEqual(await saved(), exported);
  await fill("Vent slots", 6); await input("Vent slots").press("Enter"); await wait("Edit slots");
  await click("Commands"); await click("Use ABS"); await click("Preview change");
  await page.locator(".preview-bar").waitFor();
  assert.equal(current(await saved()).parts[2].material, "Aluminum");
  await page.locator(".preview-bar").getByText("Apply").click();
  await page.locator(".preview-bar").waitFor({ state: "hidden" });
  assert.equal(current(await saved()).parts[2].material, "ABS");
  await click("Undo (Ctrl+Z)");
  assert.equal(current(await saved()).parts[2].material, "Aluminum");
  await click("Properties");
  await input("Display units").selectOption("in");
  assert.equal(Number(await input("Width").inputValue()), +(164 / 25.4).toFixed(6));
  await input("Display units").selectOption("mm");
  assert.equal(await input("Width").inputValue(), "164");
  const before = await saved();
  await create("XY");
  await click("Line"); await fill("Length", 20); await click("Add line");
  await wait("1 open"); await click("Cancel");
  await button("Edit Footprint").waitFor();
  assert.deepEqual(await saved(), before);
  console.log("Desktop: 100 × 60, R15, snapping, profiles, edits, native download/reopen, reload, solid and command checks passed");
}

async function recovery() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const { click, wait } = controls(page);
  await page.addInitScript(key => localStorage.setItem(key, "invalid project bytes"), storageKey);
  await page.goto(url);
  await page.getByRole("alert").filter({ hasText: "Original data retained" }).waitFor();
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), "invalid project bytes");
  const download = page.waitForEvent("download");
  await click("Recover original");
  let contents = "";
  for await (const chunk of await (await download).createReadStream()) contents += chunk.toString();
  assert.equal(contents, "invalid project bytes");
  await click("Save locally"); await wait("Saved locally");
  assert.ok(await page.evaluate(() => Object.keys(localStorage).some(key =>
    key.startsWith("luban:recovery:") && localStorage.getItem(key) === "invalid project bytes")));
  console.log("Recovery: exact rejected bytes retained and downloadable after a failed load");
  await page.close();
}

async function compact(width: number, height: number, plane: string) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: true });
  const { create, click, fill, wait, saved } = controls(page);
  await page.goto(url);
  await page.locator(".loading").waitFor({ state: "hidden" });
  await create(plane);
  await click("Center rectangle"); await fill("Width", 100); await fill("Height", 60);
  await click("Add center rectangle"); await wait("1 closed");
  const rect = await page.locator(".sheet").boundingBox();
  assert.ok(rect && rect.width > 300 && rect.height > 170);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await click("Point");
  await page.locator(".sheet").tap({ position: { x: rect.width / 2, y: rect.height / 2 } });
  await wait("5 entities");
  await click("Finish Sketch"); await click("Open explorer");
  await click("Edit Sketch 1");
  await wait("5 entities");
  assert.ok(await page.getByRole("button", { name: "Undo sketch edit" }).isDisabled());
  await click("Cancel");
  assert.equal(current(await saved()).sketches[0].plane, plane);
  console.log(`${width}x${height}: ${plane} touch placement, finish, reopen and cancel passed`);
  await page.close();
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await desktop(page);
  await page.close();
  await compact(820, 1024, "XZ");
  await compact(960, 640, "YZ");
  await recovery();
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
