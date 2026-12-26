import assert from "node:assert/strict";
import { legacyDocument } from "./legacy.fixture";
import type { Browser, Page } from "playwright-core";
import { addBody, box, commit, current, decode, encode, extrusionKey, putExtrusion, putSketch, storageKey, zero } from "../lib/model";
import { blank } from "../lib/sample";
import { regions } from "../lib/regions";
import { automatic } from "../lib/relations";
import { plate, polygon } from "./profiles.fixture";

export async function faceWorkflow(browser: Browser, url: string) {
  const errors: string[] = [];
  const open = async () => {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    p.setDefaultTimeout(15000);
    p.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
    return p;
  };
  let page: Page = await open();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const click = (name: string) => button(name).click();
  const input = (name: string) => page.getByLabel(name, { exact: true });
  const wait = (text: string) => page.getByText(text, { exact: true }).first().waitFor();
  const saved = async () => decode(await page.evaluate(key => localStorage.getItem(key)!, storageKey));
  const doc = blank();
  const parent = { name: "Plate", id: "plate", visible: true, group: "Bodies", position: zero, rotation: zero,
    material: "Copper", shape: { kind: "Extrusion" } } as const;
  const p = addBody(current(doc), { ...parent, id: "stock", name: "Stock", shape: box(4, 6, 10), visible: false });
  const entities = plate(1);
  const drawn = putSketch(p, { name: "Profile", id: "base", plane: "XY", archived: false, visible: true,
    entities, constraints: automatic("rectangle", entities.slice(0, 4), [0, 0]) });
  const model = putExtrusion(drawn, { kind: "extrude", target: "pad", inputs: ["sketch:base"],
    profile: regions(entities)[0].ref, parameters: { mode: "one-sided", depth: 20, direction: "positive" }, output: "plate" }, parent);
  const raw = JSON.stringify(legacyDocument(commit(doc, "Plate", model), 4));
  await page.addInitScript(([key, text]) => localStorage.setItem(key, text), [extrusionKey, raw]);
  await page.goto(url); await wait("Saved locally");
  assert.equal(await page.evaluate(key => localStorage.getItem(key), extrusionKey), raw);
  assert.equal((await saved()).format, "luban/10");

  async function pickTop(height: number, expected: string) {
    await input("Camera view").selectOption("Top");
    await input("Selection mode").selectOption("face");
    // The remounted R3F canvas briefly has the HTML default 300 x 150 size.
    await page.waitForFunction(() => document.querySelector(".compass g:only-child")?.textContent === "TOP" &&
      document.querySelector(".viewport canvas")?.clientWidth === document.querySelector(".viewport")?.clientWidth);
    const canvas = page.locator(".viewport canvas");
    const bounds = await canvas.boundingBox();
    assert.ok(bounds);
    const scale = Math.min(bounds.width, bounds.height) / (Math.hypot(100, 60, height) * 1.25);
    const position = { x: bounds.width / 2 - 30 * scale, y: bounds.height / 2 - 31 + 15 * scale };
    await canvas.click({ position });
    await wait(`1 selected · ${expected}`);
    await wait("Role: end");
  }
  await pickTop(20, "Plate");
  await click("Create Sketch on Face");
  const outlines = page.locator('[aria-label="Supporting face boundaries"] polyline');
  await outlines.nth(4).waitFor({ state: "attached" });
  assert.equal(await outlines.count(), 5);
  assert.equal(await page.locator(".ink").count(), 0);
  await click("Circle");
  await input("Center U").fill("20"); await input("Center V").fill("15"); await input("Radius").fill("10");
  await click("Add circle"); await wait("1 closed");
  await click("Select"); await click("Show entity list"); await click("1. circle");
  await click("Apply constraint"); await wait("Under-constrained · 1 DoF");
  await click("Dimension"); await click("Place dimension");
  await page.locator(".sheet").click({ position: { x: 242, y: 266 } });
  await wait("Fully constrained · 0 DoF");
  if (process.env.FACE_SCREENSHOT) await page.screenshot({ path: process.env.FACE_SCREENSHOT });
  await click("Finish Sketch"); await button("Edit Sketch 2").waitFor();
  const face = current(await saved()).sketches[1];
  assert.ok(face.plane === "UV");
  assert.equal(face.support.reference.body, "plate");
  assert.deepEqual(face.support.reference.roles, ["end"]);
  assert.equal(face.entities.length, 1);
  await click("Edit Sketch 2"); await wait("R10 mm"); await click("Cancel");
  await click("Extrude Sketch 2"); await input("Feature name").fill("Pin");
  await input("Extrusion depth").fill("15"); await click("Apply extrusion");
  await button("Edit extrusion Pin").waitFor();
  await wait("4,712.389 mm³");
  const before = await saved();
  await click("Edit extrusion Plate"); await click("Reverse direction"); await click("Apply extrusion");
  await page.getByRole("alert").filter({ hasText: "normal reversed" }).waitFor();
  assert.deepEqual(await saved(), before); await click("Cancel");
  const download = page.waitForEvent("download");
  await click("Download");
  const chunks: Buffer[] = [];
  for await (const chunk of await (await download).createReadStream()) chunks.push(Buffer.from(chunk));
  const buffer = Buffer.concat(chunks);
  assert.deepEqual(decode(buffer.toString()), before);
  await page.close();
  page = await open();
  await page.goto(url); await page.locator(".loading").waitFor({ state: "hidden" });
  page.once("dialog", d => void d.accept());
  const start = performance.now();
  await page.locator("input[type=file]").setInputFiles({ name: "pin.luban", mimeType: "application/json", buffer });
  await button("Edit extrusion Pin").waitFor();
  console.log("Fresh-context file open to dependent feature ms", Math.round(performance.now() - start));
  assert.deepEqual(await saved(), before);
  await click("Edit extrusion Plate"); await input("Extrusion depth").fill("50");
  await click("Apply extrusion"); await wait("Depth: 50 mm");
  await pickTop(65, "Pin");
  await wait("20, 15, 65"); await wait("4,712.389 mm³");
  assert.deepEqual(current(await saved()).sketches, current(before).sketches);
  await click("Undo (Ctrl+Z)"); await wait("20, 15, 35");
  await click("Redo (Ctrl+Y)"); await wait("20, 15, 65");
  assert.equal(await page.locator(".canvas-error").count(), 0);
  await page.close();

  // A back view sees the sloping 100 mm edge of the 60-80-100 triangle.
  // Its 80 mm projection must become the full 100 mm in the face workspace.
  page = await open();
  const triangle = polygon([[0, 0], [80, 0], [0, 60]]);
  const wedge = putSketch(p, { ...drawn.sketches[0], entities: triangle, constraints: [] });
  const slope = putExtrusion(wedge, { kind: "extrude", target: "wedge", inputs: ["sketch:base"],
    profile: regions(triangle)[0].ref, parameters: { mode: "one-sided", depth: 20, direction: "positive" }, output: "plate" }, parent);
  await page.addInitScript(([key, text]) => localStorage.setItem(key, text), [storageKey, encode(commit(doc, "Incline", slope))]);
  await page.goto(url); await wait("Saved locally");
  await input("Camera view").selectOption("Back");
  await input("Selection mode").selectOption("face");
  await page.waitForFunction(() => document.querySelector(".compass g:only-child")?.textContent === "BACK" &&
    document.querySelector(".viewport canvas")!.clientWidth > 500);
  await page.locator(".viewport canvas").click();
  await wait("Role: outer:line:p1");
  await click("Create Sketch on Face");
  const boundary = page.locator('[aria-label="Supporting face boundaries"]');
  await page.waitForFunction(() => Number(document.querySelector("svg.sheet")?.clientWidth) > 500 &&
    document.querySelector('[aria-label="Supporting face boundaries"]')!.getBoundingClientRect().width > 350);
  // Playwright's painted bounds include the 1.8 px non-scaling stroke.
  // Check the centerline in local units and its projected screen aspect.
  const rect = await boundary.evaluate(el => {
    const box = (el as SVGGraphicsElement).getBBox();
    const screen = el.getBoundingClientRect();
    return { width: box.width, height: box.height, ratio: screen.width / screen.height };
  });
  assert.ok(Math.abs(rect.width - 100) < 1e-5 && Math.abs(rect.height - 20) < 1e-5);
  assert.ok(Math.abs(rect.ratio - 5) < 1e-4);
  assert.equal(await page.locator(".canvas-error").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Face: v4 slot, perforated cap, constrained UV circle, rollback, native reopen, depth replay and inclined wall passed");
  await page.close();
}
