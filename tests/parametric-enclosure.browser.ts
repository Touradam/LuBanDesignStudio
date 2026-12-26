import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, type Page } from "playwright-core";
import { current, decode, storageKey } from "../lib/model";
import { productV2, resize } from "./parametric-enclosure.fixture";

const archive = resolve("Archive", "phase25f");
const name = `${productV2}.luban`;
const buffer = await readFile(join(archive, name));
const base = decode(buffer.toString());
const dir = await mkdtemp(join(archive, "views-"));
console.log(dir);
const url = `http://127.0.0.1:${Number(process.argv[2] ?? 3000)}`;
const errors: string[] = [];
async function workflow(page: Page, touch: boolean) {
  page.setDefaultTimeout(30000);
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", d => void d.accept());
  const button = (name: string) => page.getByRole("button", { name, exact: true }).and(page.locator("button:not(footer button)"));
  const click = (name: string) => touch ? button(name).tap() : button(name).click();
  const panel = page.getByRole("dialog", { name: "Parameters" });
  const field = (name: string) => panel.getByLabel(name, { exact: true });
  const saved = () => page.evaluate(key => localStorage.getItem(key)!, storageKey);
  const capture = async (id: string) => {
    await page.mouse.move(3, 3);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await page.locator(".canvas-error").count(), 0);
    await page.screenshot({ path: join(dir, `${id}.png`), animations: "disabled" });
  };
  const volume = async (width: number) => {
    const number = 63282.46282264366 + (width - 120) * (80 * 32 - 74 * 29);
    await page.locator(".right").getByText(`${number.toLocaleString("en", { maximumSignificantDigits: 8 })} mm³`,
      { exact: true }).first().waitFor();
  };
  await page.goto(url);
  await page.locator(".loading").waitFor({ state: "hidden" });
  const start = performance.now();
  await page.locator("input[type=file]").setInputFiles({ name, mimeType: "application/json", buffer });
  await page.waitForFunction(key => !!localStorage.getItem(key), storageKey);
  console.log(touch ? "Tablet" : "Desktop", "V2 import ms", Math.round(performance.now() - start));
  const original = await saved();
  assert.deepEqual(decode(original), base);
  await page.getByLabel("Camera view", { exact: true }).selectOption("Isometric");
  await click("Toggle 10 mm grid (G)");
  if (!touch) {
    await click("Select output Enclosure base");
    await volume(120);
    await capture("01-original");
  }
  await click("Parameters");
  await click("Edit EnclosureWidth");
  assert.equal(await field("Value").inputValue(), "120");
  await capture(touch ? "07-tablet" : "02-parameters");
  await field("Search parameters").fill("CavityWidth");
  await click("Edit CavityWidth");
  assert.equal(await field("Expression").inputValue(), "EnclosureWidth - 2 * WallThickness");
  if (!touch) await capture("03-expression");
  await field("Search parameters").fill("");
  await click("Edit ExternalRadius");
  await field("Value").fill("2");
  await click("Apply");
  const alert = panel.getByRole("alert");
  await alert.waitFor();
  assert.match(await alert.innerText(), /fillet radius/);
  assert.equal(await saved(), original);
  if (!touch) await capture("04-invalid");
  await click("Edit EnclosureWidth");
  await field("Value").fill("140");
  const edit = performance.now();
  await click("Preview");
  await button("Back to edit").waitFor();
  console.log(touch ? "Tablet" : "Desktop", "width preview ms", Math.round(performance.now() - edit));
  assert.equal(await saved(), original);
  await click("Apply");
  await panel.waitFor({ state: "hidden" });
  const after = decode(await saved());
  assert.equal(after.index, base.index + 1);
  assert.deepEqual(current(after), current(resize(base, { EnclosureWidth: 140 })));
  if (touch) await click("Open inspector");
  await volume(140);
  if (!touch) {
    await capture("05-resized");
    await click("Edit source sketch");
    const dimension = page.locator(".dim-label").getByText("EnclosureWidth = 140 mm", { exact: true });
    await dimension.waitFor();
    await page.getByText(/Fully constrained · 0 DoF/).waitFor();
    await page.getByText("Checking boundaries…").waitFor({ state: "hidden" });
    await capture("06-linked-sketch");
    await dimension.dblclick();
    await page.getByRole("dialog", { name: "Linked dimension" }).waitFor();
    await page.keyboard.press("Escape");
    await click("Cancel");
    await click("Edit extrusion Enclosure base");
    assert.ok(await page.getByLabel("Extrusion depth", { exact: true }).isDisabled());
    await click("Cancel");
  } else await capture("08-tablet-resized");
  await click("Undo (Ctrl+Z)"); await volume(120);
  await click("Redo (Ctrl+Y)"); await volume(140);
  assert.deepEqual(decode(await saved()), after);
  const download = page.waitForEvent("download");
  await page.getByTitle("Download native .luban project").click();
  const chunks: Buffer[] = [];
  for await (const chunk of await (await download).createReadStream()) chunks.push(Buffer.from(chunk));
  assert.deepEqual(decode(Buffer.concat(chunks).toString()), after);
  console.log("V2 search, validation, preview, width, volume, undo/redo and download verified");
}

const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
try {
  for (const touch of [false, true]) {
    const viewport = touch ? { width: 820, height: 1024 } : { width: 1600, height: 1000 };
    const page = await browser.newPage({ viewport, hasTouch: touch });
    try { await workflow(page, touch); }
    catch (e) { console.error((await page.locator("body").innerText()).slice(-900)); throw e; }
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
