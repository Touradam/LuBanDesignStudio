import assert from "node:assert/strict";
import type { Browser } from "playwright-core";
import { commit, current, decode, encode, putExtrusion, putSketch, storageKey, zero } from "../lib/model";
import { modifications } from "../lib/features";
import { regions } from "../lib/regions";
import { automatic } from "../lib/relations";
import { blank } from "../lib/sample";
import { plate } from "./profiles.fixture";

function fixture() {
  const doc = blank();
  const p = putSketch(current(doc), { id: "base", name: "Footprint", plane: "XY", visible: false, archived: false,
    entities: plate(), constraints: [
      ...automatic("rectangle", plate(), [0, 0]),
      { version: 1, id: "origin", type: "fixed", refs: [{ entity: "e0", anchor: "a" }], target: [0, 0] },
      { version: 1, id: "width", type: "length", refs: [{ entity: "e0" }], value: 100, label: [50, -10] },
      { version: 1, id: "height", type: "length", refs: [{ entity: "e1" }], value: 60, label: [110, 30] },
    ] });
  return encode(commit(doc, "Base", putExtrusion(p, { kind: "extrude", target: "pad", inputs: ["sketch:base"],
    output: "plate", profile: regions(plate())[0].ref, parameters: { mode: "one-sided", depth: 20, direction: "positive" } },
  { id: "plate", name: "Plate", visible: true, group: "Bodies", position: zero, rotation: zero,
    material: "Copper", shape: { kind: "Extrusion" } })));
}

export async function modifyWorkflow(browser: Browser, url: string, touch = false) {
  const viewport = touch ? { width: 820, height: 1024 } : { width: 1440, height: 900 };
  const page = await browser.newPage({ viewport, hasTouch: touch });
  const errors: string[] = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const click = (name: string) => touch ? button(name).tap() : button(name).click();
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const saved = async () => decode(await page.evaluate(key => localStorage.getItem(key)!, storageKey));
  const wait = (text: string) => page.getByText(text, { exact: true }).first().waitFor();
  const volume = (value: number, digits = 8) => wait(`${value.toLocaleString("en", { maximumSignificantDigits: digits })} mm³`);
  const boss = 120000 + 1500 * Math.PI, drilled = boss - 560 * Math.PI;
  await page.addInitScript(([key, text]) => localStorage.setItem(key, text), [storageKey, fixture()]);
  await page.goto(url);
  await page.locator(".loading").waitFor({ state: "hidden" });
  async function sketch(radius: number, x = 50, height = 20) {
    await field("Camera view").selectOption("Top");
    await field("Selection mode").selectOption("face");
    await page.waitForFunction(() => document.querySelector(".compass g:only-child")?.textContent === "TOP" &&
      document.querySelector(".viewport canvas")?.clientWidth === document.querySelector(".viewport")?.clientWidth);
    const canvas = page.locator(".viewport canvas");
    const rect = (await canvas.boundingBox())!;
    const scale = Math.min(rect.width, rect.height) / (Math.hypot(100, 60, height) * 1.25);
    const position = { x: rect.width / 2 + (x - 50) * scale, y: rect.height / 2 - 31 };
    if (touch) await canvas.tap({ position }); else await canvas.click({ position });
    await wait("1 selected · Plate");
    if (touch) {
      await click("Create Sketch");
      await page.getByRole("dialog").getByRole("button", { name: /Create Sketch on Face/ }).tap();
    } else await click("Create Sketch on Face");
    await click("Circle");
    await field("Center U").fill(String(x)); await field("Center V").fill("30");
    await field("Radius").fill(String(radius));
    await click("Add circle"); await wait("1 closed"); await click("Finish Sketch");
    await click("Extrude");
  }
  async function apply() {
    await click("Apply extrusion"); await button("Extrude").waitFor();
    assert.equal(current(await saved()).parts.length, 1);
  }
  await sketch(10);
  await click("Join");
  assert.equal(await field("Target body").inputValue(), "plate");
  await field("Extrusion depth").fill("13"); await field("Extrusion depth").fill("15");
  await volume(boss, 9);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);
  await click("Original"); await click("Result"); await click("Changes");
  await apply();
  if (!touch) await volume(boss);
  await sketch(4, 50, 35);
  await click("Cut"); await click("Through All");
  assert.equal(await field("Extrusion depth").count(), 0);
  await volume(drilled, 9);
  const before = await saved();
  await click("Reverse direction");
  await page.getByRole("alert").filter({ hasText: /away|misses/ }).waitFor();
  assert.ok(await button("Apply extrusion").isDisabled());
  assert.deepEqual(await saved(), before);
  await click("Reverse direction"); await volume(drilled, 9);
  const path = touch ? process.env.TABLET_CUT_SCREENSHOT : process.env.CUT_SCREENSHOT;
  if (path) {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path });
  }
  await apply();
  const cut = await saved();
  assert.equal(cut.index, before.index + 1);
  assert.equal(modifications(current(cut).features, "plate")[1].parameters.mode, "through");
  if (!touch) {
    await volume(drilled);
    await click("Undo (Ctrl+Z)"); await volume(boss);
    await click("Redo (Ctrl+Y)"); await volume(drilled);
    await click("Edit feature Join 1"); await click("Reverse direction");
    await page.getByRole("alert").filter({ hasText: "no material" }).waitFor();
    await click("Cancel"); assert.deepEqual(await saved(), cut);
    await sketch(5, 20, 35); await click("Cut"); await field("Extrusion depth").fill("8");
    await field("Feature name").fill("Pocket");
    await apply(); await volume(drilled - 200 * Math.PI);
    await click("Edit feature Pocket"); await field("Extrusion depth").fill("6");
    await apply(); await volume(drilled - 150 * Math.PI);
    await click("Edit feature Pocket"); await click("Through All"); await apply();
    await volume(drilled - 500 * Math.PI);
    await click("Undo (Ctrl+Z)"); await volume(drilled - 150 * Math.PI);
    await click("Undo (Ctrl+Z)"); await volume(drilled - 200 * Math.PI);
    const model = await saved();
    const download = page.waitForEvent("download");
    await click("Download");
    const chunks: Buffer[] = [];
    for await (const chunk of await (await download).createReadStream()) chunks.push(Buffer.from(chunk));
    const buffer = Buffer.concat(chunks);
    assert.deepEqual(decode(buffer.toString()), model);
    page.once("dialog", dialog => void dialog.accept());
    await click("Project menu"); await page.locator(".menu").getByRole("button", { name: "New project" }).click();
    await page.locator(".empty").waitFor();
    page.once("dialog", dialog => void dialog.accept());
    const start = performance.now();
    await page.locator("input[type=file]").setInputFiles({ name: "part.luban", mimeType: "application/json", buffer });
    await button("Edit feature Pocket").waitFor();
    console.log("Native Join + through + pocket file to explorer ms", Math.round(performance.now() - start));
    assert.deepEqual(await saved(), model);
    await click("Edit source sketch");
    await page.locator(".dim-label").getByText("100 mm", { exact: true }).dblclick();
    await page.getByRole("dialog").getByLabel("Dimension value").fill("25");
    await click("Update dimension"); await wait("25 mm"); await click("Finish Sketch");
    await page.getByRole("alert").filter({ hasText: "Disconnected Join" }).waitFor();
    assert.deepEqual(await saved(), model);
    await page.locator(".dim-label").getByText("25 mm", { exact: true }).dblclick();
    await page.getByRole("dialog").getByLabel("Dimension value").fill("120");
    await click("Update dimension"); await wait("120 mm"); await click("Finish Sketch");
    await volume(drilled - 200 * Math.PI + 24000);
    await click("Edit extrusion Plate"); await field("Extrusion depth").fill("50"); await apply();
    await volume(360000 + (1500 - 16 * 65 - 200) * Math.PI);
  }
  assert.deepEqual(errors, []);
  assert.equal(await page.locator(".canvas-error").count(), 0);
  console.log(`${touch ? "Tablet" : "Desktop"}: face Join, through boss Cut, failed direction and single-body identity passed`);
  await page.close();
}
