import assert from "node:assert/strict";
import { OcctKernel } from "occt-wasm";
import type { Browser, Page } from "playwright-core";
import { Geometry } from "../lib/geometry";
import { adapter } from "../lib/kernel";
import { commit, current, decode, encode, storageKey } from "../lib/model";
import { regions } from "../lib/regions";
import { blank } from "../lib/sample";
import { assembly, block, featured, plate } from "./combine.fixture";

async function nativeRoundTrip(page: Page) {
  const k = await OcctKernel.init();
  const engine = new Geometry({ analyze: async entities => regions(entities), dispose() {},
    build: async jobs => jobs.map(job => adapter(k).build(job.recipe)) });
  const history = await featured(engine);
  const doc = Object.entries(history).reduce((d, [name, p]) => commit(d, name, p), blank());
  assert.equal(k.shapeCount, 0);
  engine.dispose(); k[Symbol.dispose]();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const open = async (buffer: Buffer) => {
    page.once("dialog", d => void d.accept());
    await page.locator("input[type=file]").setInputFiles({ name: "combined.luban", mimeType: "application/json", buffer });
    await button("Edit Combine pair").waitFor();
    assert.deepEqual(decode(await page.evaluate(key => localStorage.getItem(key)!, storageKey)), doc);
  };
  await open(Buffer.from(encode(doc)));
  const download = page.waitForEvent("download");
  await button("Download").click();
  const chunks: Buffer[] = [];
  for await (const chunk of await (await download).createReadStream()) chunks.push(Buffer.from(chunk));
  const bytes = Buffer.concat(chunks);
  assert.deepEqual(decode(bytes.toString()), doc);
  page.once("dialog", d => void d.accept());
  await button("Project menu").click();
  await page.locator(".menu").getByRole("button", { name: "New project" }).click();
  await page.locator(".empty").waitFor();
  const start = performance.now();
  await open(bytes);
  console.log("Mixed native download to reopened history ms", Math.round(performance.now() - start));
  const result = (depth: number) => page.locator(".combine-volumes").getByText(`${(120000 + 860 * Math.PI - 200 * depth)
    .toLocaleString("en", { maximumSignificantDigits: 9 })} mm³`, { exact: true }).waitFor();
  await button("Select output A").click();
  await result(10);
  await button("Select tool of pair").click();
  const depth = page.getByLabel("Depth", { exact: true });
  await depth.fill("12"); await depth.press("Enter");
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)!).index === 6, storageKey);
  await button("Select output A").click(); await result(12);
  await button("Undo (Ctrl+Z)").click(); await result(10);
  await button("Redo (Ctrl+Y)").click(); await result(12);
}

export async function combineWorkflow(browser: Browser, url: string, touch = false) {
  const viewport = touch ? { width: 820, height: 1024 } : { width: 1440, height: 900 };
  const page = await browser.newPage({ viewport, hasTouch: touch });
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on("pageerror", err => { errors.push(err.message); console.error(err.message); });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const click = (name: string) => touch ? button(name).tap() : button(name).click();
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const saved = () => page.evaluate(key => localStorage.getItem(key)!, storageKey);
  const volume = (n: number) => page.locator(".combine-volumes div:last-child dd")
    .filter({ hasText: new RegExp(`^${n.toLocaleString("en")} mm³$`) }).waitFor();
  const base = assembly(plate, block, { ...block, id: "C", name: "Separated", visible: false, position: [200, 0, 0] });
  const original = encode(commit(blank(), "Stock", base));
  await page.addInitScript(([key, text]) => localStorage.setItem(key, text), [storageKey, original]);
  await page.goto(url);
  await page.locator(".loading").waitFor({ state: "hidden" });
  await click("Combine");
  const a = field("Target body"), b = field("Tool body");
  assert.equal(await a.inputValue(), "A");
  assert.ok(await b.locator("option[value=A]").isDisabled());
  if (!touch) {
    await a.selectOption("B");
    await click("Pick target in viewport");
    const canvas = page.locator(".combine-mode canvas");
    await canvas.waitFor();
    // A visible canvas can precede the first Three.js draw and pick handlers.
    // Wait for the real renderer, not just the DOM node, before the single pick.
    await page.waitForFunction(() => {
      const element = document.querySelector<HTMLCanvasElement>(".combine-mode canvas[data-engine]");
      const gl = element?.getContext("webgl2");
      return gl && !gl.isContextLost() && !!gl.getParameter(gl.CURRENT_PROGRAM);
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await canvas.click();
    await page.waitForFunction(() => document.querySelector<HTMLSelectElement>("[aria-label='Target body']")?.value === "A");
  }
  await page.locator(".combine-list button[title=B]").click();
  await volume(136000);
  await click("Subtract"); await click("Intersect"); await click("Subtract"); await volume(104000);
  await click("Swap"); await volume(16000);
  await click("Swap"); await volume(104000);
  for (const v of ["Inputs", "Common", "Result", "Changes"]) await click(v);
  await b.selectOption("C");
  await page.getByRole("alert").filter({ hasText: "No measurable" }).waitFor();
  assert.ok(await button("Apply Combine").isDisabled());
  await click("Union");
  await page.getByRole("alert").filter({ hasText: "Disconnected Union" }).waitFor();
  await click("Intersect");
  await page.getByRole("alert").filter({ hasText: "No measurable" }).waitFor();
  await click("Cancel"); await button("Combine").waitFor();
  assert.equal(await saved(), original);
  await click("Combine"); await b.selectOption("B"); await click("Subtract"); await volume(104000);
  await field("Feature name").fill("Notch");
  assert.equal(await saved(), original);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);
  const path = touch ? process.env.TABLET_COMBINE_SCREENSHOT : process.env.COMBINE_SCREENSHOT;
  if (path) {
    await page.waitForTimeout(800); // Allow the camera fit animation to settle for inspection.
    await page.screenshot({ path });
  }
  await click("Apply Combine"); await button("Combine").waitFor();
  const cut = decode(await saved());
  assert.equal(cut.index, 2);
  assert.deepEqual(current(cut).parts, base.parts);
  const f = current(cut).features.at(-1)!;
  assert.ok(f.kind === "combine" && f.operation === "subtract" && !f.keepTool);
  assert.deepEqual(f.inputs, ["body:A", "body:B"]);
  if (!touch) {
    await button("Restore tool B").waitFor();
    await click("Edit Combine Notch"); await field("Keep Tool").check();
    await click("Union"); await volume(136000); await click("Apply Combine");
    await button("Hide B").waitFor(); await volume(136000);
    await click("Edit Combine Notch"); await click("Intersect"); await volume(16000);
    await click("Apply Combine"); await button("Combine").waitFor(); await volume(16000);
    await click("Undo (Ctrl+Z)"); await volume(136000);
    await click("Undo (Ctrl+Z)"); await volume(104000);
    await click("Restore tool B"); await button("Hide B").waitFor();
    await click("Undo (Ctrl+Z)"); await button("Restore tool B").waitFor();
    await click("Redo (Ctrl+Y)"); await button("Hide B").waitFor();
    await nativeRoundTrip(page);
  }
  assert.deepEqual(errors, []);
  assert.equal(await page.locator(".canvas-error").count(), 0);
  console.log(`${touch ? "Tablet" : "Desktop"} Combine: input selection, previews, swap, rejection, cancel and Apply passed`);
  await page.close();
}
