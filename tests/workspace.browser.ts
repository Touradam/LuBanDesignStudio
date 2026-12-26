import assert from "node:assert/strict";
import { legacyDocument } from "./legacy.fixture";
import { chromium, type Page } from "playwright-core";
import { commit, constrainedKey, current, decode, encode, legacyKey, phaseTwoKey, putSketch, storageKey } from "../lib/model";
import { blank, sample } from "../lib/sample";
import { fixture } from "./solver.bench";
import { ownerOf } from "../lib/features";
import { selection } from "./selection.browser";
import { faceWorkflow } from "./face.browser";
import { modifyWorkflow } from "./modifications.browser";
import { combineWorkflow } from "./combine.browser";
import { finishWorkflow } from "./finish.browser";

const url = `http://127.0.0.1:${Number(process.argv[2] ?? 3000)}`;
const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
const errors: string[] = [];
function controls(page: Page) {
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => { console.error(error.message); errors.push(error.message); });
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

async function constrainedPlate(page: Page) {
  const { click, fill, wait, create } = controls(page);
  await page.goto(url);
  await page.locator(".loading").waitFor({ state: "hidden" });
  await create("XY");
  await click("Rectangle"); await fill("Width", 100); await fill("Height", 60);
  await click("Add rectangle"); await wait("1 closed");
  await click("Select"); await click("Show entity list"); await click("1. line");
  await click("Apply constraint"); await wait("Under-constrained · 2 DoF");
  const sheet = page.locator(".sheet");
  const box = await sheet.boundingBox();
  assert.ok(box);
  await click("Dimension"); await click("Place dimension");
  await sheet.click({ position: { x: box.width / 2 + 140, y: box.height / 2 + 65 } });
  await wait("Under-constrained · 1 DoF");
  await click("2. line"); await click("Dimension"); await click("Place dimension");
  await sheet.click({ position: { x: box.width / 2 - 65, y: box.height / 2 - 90 } });
  await wait("Fully constrained · 0 DoF");
}

async function extrusionPersistence() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const { click, fill, wait, input, saved, button } = controls(page);
  await constrainedPlate(page);
  await click("Circle"); await fill("Center X", 50); await fill("Center Y", 30); await fill("Radius", 15);
  await click("Add circle"); await wait("2 closed"); await click("Finish Sketch");
  const volume = (width: number, depth = 30) => wait(`${((width * 60 - 225 * Math.PI) * depth)
    .toLocaleString("en", { maximumSignificantDigits: 8 })} mm³`);
  await click("Extrude Sketch 1"); await input("Feature name").fill("Plate");
  await click("Apply extrusion"); await volume(100, 20);
  await input("Material").selectOption("Copper");
  await click("Edit extrusion Plate"); await fill("Extrusion depth", 30);
  await click("Apply extrusion"); await volume(100);
  async function edit(from: number, to: number) {
    await click("Edit source sketch");
    await page.locator(".dim-label").getByText(`${from} mm`, { exact: true }).dblclick();
    await page.getByRole("dialog").getByLabel("Dimension value").fill(String(to));
    await click("Update dimension"); await wait(`${to} mm`);
    await click("Finish Sketch"); await volume(to);
  }
  await edit(100, 150);
  const before = await saved();
  const output = current(before).parts.at(-1)!;
  assert.equal(output.material, "Copper");
  const download = page.waitForEvent("download");
  await click("Download");
  const chunks: Buffer[] = [];
  for await (const chunk of await (await download).createReadStream()) chunks.push(Buffer.from(chunk));
  const buffer = Buffer.concat(chunks);
  assert.deepEqual(decode(buffer.toString()), before);
  page.once("dialog", dialog => void dialog.accept());
  await click("Project menu"); await page.locator(".menu").getByRole("button", { name: "New project" }).click();
  await page.locator(".empty").waitFor();
  assert.notEqual((await saved()).projectId, before.projectId);
  const upload = async (buffer: Buffer) => {
    page.once("dialog", dialog => void dialog.accept());
    await page.locator("input[type=file]").setInputFiles({ name: "plate.luban", mimeType: "application/json", buffer });
  };
  await upload(buffer); await click("Select output Plate"); await volume(150);
  assert.deepEqual(await saved(), before);
  assert.equal(await input("Material").inputValue(), "Copper");
  await edit(150, 125);
  const after = await saved();
  assert.deepEqual(current(after).features, current(before).features);
  await click("Undo (Ctrl+Z)"); await volume(150);
  assert.deepEqual(current(await saved()), current(before));
  await click("Redo (Ctrl+Y)"); await volume(125);
  assert.deepEqual(await saved(), after);
  const damaged = structuredClone(after);
  const feature = ownerOf(current(damaged).features, output.id)!;
  feature.profile = feature.profile.split("|")[0];
  await upload(Buffer.from(encode(damaged)));
  await page.getByRole("alert").filter({ hasText: "holes changed" }).waitFor();
  await button("Edit source sketch").waitFor(); await volume(125);
  assert.deepEqual(await saved(), after);
  console.log("Native plate: Copper, hole, edits, project switch, reopen, replay and failed import recovery passed");
  await page.close();
}

async function extrusion() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const { click, button, fill, wait, input, saved } = controls(page);
  await constrainedPlate(page);
  await click("Circle"); await fill("Center X", -40); await fill("Radius", 10); await click("Add circle");
  await wait("2 closed"); await click("Finish Sketch"); await button("Edit Sketch 1").waitFor();
  const before = await saved();
  await page.keyboard.press("e"); await wait("Choose a region to preview.");
  await click("Cancel"); await button("Extrude").waitFor();
  assert.deepEqual(await saved(), before);
  await click("Extrude");
  const profile = page.locator('.profile-map path[role=button]').filter({ hasText: "0 holes" });
  await profile.nth(1).waitFor();
  const widths = await profile.evaluateAll(paths => paths.map(p => p.getBoundingClientRect().width));
  await profile.nth(widths[0] > widths[1] ? 0 : 1).click();
  await wait("120,000 mm³");
  await input("Feature name").fill("Mount plate");
  await fill("Extrusion depth", 0);
  await page.getByRole("alert").filter({ hasText: "positive" }).waitFor();
  assert.ok(await button("Apply extrusion").isDisabled());
  for (const value of [11, 12, 17, 20]) await fill("Extrusion depth", value);
  await click("Symmetric"); await wait("120,000 mm³");
  await click("One-sided"); await click("Reverse direction"); await wait("Normal −Z");
  await click("Reverse direction"); await wait("Normal +Z"); await wait("120,000 mm³");
  assert.deepEqual(await saved(), before);
  const start = performance.now();
  await click("Apply extrusion"); await button("Edit extrusion").waitFor();
  await wait("120,000 mm³");
  console.log(`Extrusion apply to inspector (including Playwright): ${Math.round(performance.now() - start)} ms`);
  const created = await saved();
  assert.equal(created.index, before.index + 1);
  const output = current(created).parts.at(-1)!;
  const feature = ownerOf(current(created).features, output.id)!;
  assert.equal(feature.kind, "extrude");
  assert.equal(feature.parameters.depth, 20);
  assert.equal(current(created).sketches[0].visible, false);
  await click("Edit source sketch");
  const changeWidth = async (old: number, value: number) => {
    await page.locator(".dim-label").getByText(`${old} mm`, { exact: true }).dblclick();
    await page.getByRole("dialog").getByLabel("Dimension value").fill(String(value));
    await click("Update dimension"); await wait(`${value} mm`);
  };
  await changeWidth(100, 150);
  const finish = performance.now();
  await click("Finish Sketch"); await wait("180,000 mm³");
  console.log(`Driving edit finish to dependent volume (including Playwright): ${Math.round(performance.now() - finish)} ms`);
  await click("Edit extrusion"); await fill("Extrusion depth", 30); await wait("270,000 mm³");
  await click("Apply extrusion"); await button("Edit source sketch").waitFor(); await wait("270,000 mm³");
  const resized = await saved();
  assert.equal(ownerOf(current(resized).features, output.id)?.target, feature.target);
  await click("Undo (Ctrl+Z)"); await wait("180,000 mm³");
  await click("Redo (Ctrl+Y)"); await wait("270,000 mm³");
  await click("Edit source sketch");
  await click("Show entity list"); await click("1. line");
  page.once("dialog", dialog => void dialog.accept());
  await click("Remove"); await wait("1 open"); await click("Finish Sketch");
  await page.getByRole("alert").filter({ hasText: "Mount plate" }).waitFor();
  assert.deepEqual(await saved(), resized);
  await click("Undo sketch edit"); await wait("2 closed");
  await click("Finish Sketch"); await wait("270,000 mm³");
  await click("Edit source sketch");
  await click("Circle"); await fill("Center X", 50); await fill("Center Y", 30); await fill("Radius", 15);
  await click("Add circle"); await wait("3 closed"); await click("Finish Sketch");
  await click("Review profiles");
  const select = page.getByRole("dialog").locator("select");
  await select.selectOption({ value: `${feature.profile}|circle:${await page.locator(".ink.circle").last().getAttribute("data-entity")}` });
  await click("Confirm and finish"); await button("Edit source sketch").waitFor();
  const perforated = await saved();
  assert.equal(ownerOf(current(perforated).features, output.id)?.profile.split("|").length, 2);
  assert.equal(await page.locator(".canvas-error").count(), 0);
  console.log("Extrusion: region picking, preview isolation, editable width/depth, draft recovery and explicit hole rebind passed");
  await page.close();
  const legacy = await browser.newPage();
  const raw = JSON.stringify(legacyDocument(before, 3));
  await legacy.addInitScript(([key, value]) => localStorage.setItem(key, value), [constrainedKey, raw]);
  const migrated = controls(legacy);
  await legacy.goto(url);
  await migrated.wait("Saved locally");
  assert.deepEqual(await migrated.saved(), before);
  assert.equal(await legacy.evaluate(key => localStorage.getItem(key), constrainedKey), raw);
  console.log("v3: real constrained sketch migrated, earlier browser slot unchanged");
  await legacy.close();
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
  // Escape during a pending solve cancels it. Observe each accepted segment
  // before ending the drawing chain, including on slower production runs.
  for (const [x, y, count] of [[-40, 0, 6], [-30, 10, 7], [-30, -10, 8]]) {
    await sheet.click({ position: await location(x, y) });
    await wait(`${count} entities`);
  }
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

async function parametric() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const { click, fill, input, wait, saved, create } = controls(page);
  await page.goto(url);
  await page.locator(".loading").waitFor({ state: "hidden" });
  await create("XY");
  const sheet = page.locator("svg.sheet");
  const place = async (x: number, y: number) => {
    const box = await sheet.boundingBox();
    assert.ok(box);
    await sheet.click({ position: { x: box.width / 2 + x, y: box.height / 2 + y } });
  };
  await click("Rectangle"); await fill("Width", 100); await fill("Height", 60);
  await click("Add rectangle"); await wait("Under-constrained · 4 DoF");
  await click("Select"); await click("Show entity list"); await click("1. line");
  await click("Apply constraint"); await wait("Under-constrained · 2 DoF");
  await click("Dimension"); await click("Place dimension"); await place(130, 60);
  await wait("Under-constrained · 1 DoF");
  await click("3. line");
  await page.locator(".sketch-tools").getByRole("button", { name: "Move", exact: true }).click();
  await place(-180, 0);
  const rect = await sheet.boundingBox();
  assert.ok(rect);
  await page.mouse.move(rect.x + rect.width / 2 - 180, rect.y + rect.height / 2 - 40);
  await sheet.locator(".preview-ink").nth(2).waitFor();
  await page.mouse.click(rect.x + rect.width / 2 - 180, rect.y + rect.height / 2 - 40);
  await page.locator(".sheet.select").waitFor();
  await wait("1 closed"); await click("Undo sketch edit");
  await wait("Under-constrained · 1 DoF");
  await click("2. line"); await click("Dimension"); await click("Place dimension"); await place(-60, -95);
  await wait("Fully constrained · 0 DoF");
  await click("1. line"); await click("Dimension");
  await input("Relationship").selectOption({ label: "Horizontal distance" });
  await input("Reference only").check(); await click("Place dimension"); await place(130, 120);
  await wait("(100 mm)");
  const label = (text: string) => page.locator(".dim-label").getByText(text, { exact: true });
  const edit = async (from: string, n: number) => {
    await label(from).dblclick();
    await page.getByRole("dialog").getByLabel("Dimension value").fill(String(n));
    await click("Update dimension");
  };
  const start = performance.now();
  await edit("100 mm", 150); await wait("(150 mm)"); await wait("1 closed");
  console.log(`Browser dimension edit (including dialog and Playwright): ${Math.round(performance.now() - start)} ms`);
  await click("Undo sketch edit"); await wait("(100 mm)");
  await click("Redo sketch edit"); await wait("(150 mm)");
  const before = await label("150 mm").boundingBox();
  assert.ok(before);
  await page.mouse.move(before.x + 5, before.y + 6); await page.mouse.down();
  await page.mouse.move(before.x + 65, before.y + 6, { steps: 5 }); await page.mouse.up();
  await page.waitForFunction(x => Array.from(document.querySelectorAll(".dim-label text"))
    .some(item => item.textContent === "150 mm" && item.getBoundingClientRect().x > x + 50), before.x);
  await click("1. line"); await click("Dimension"); await fill("Dimension value", 120);
  await click("Place dimension"); await place(-100, 100);
  await page.getByRole("alert").filter({ hasText: "Conflict" }).waitFor();
  await wait("(150 mm)"); await page.keyboard.press("Escape");
  await click("Circle"); await fill("Radius", 15); await click("Add circle"); await wait("5 entities");
  await click("Select"); await click("5. circle"); await click("Apply constraint");
  await wait("Under-constrained · 1 DoF");
  await click("Dimension"); await click("Place dimension"); await place(-100, -90);
  await wait("R15 mm"); await edit("R15 mm", 25); await wait("R25 mm");
  await wait("Fully constrained · 0 DoF");
  await click("Fit sketch");
  await click("Finish Sketch"); await wait("Create sketch");
  const doc = await saved(), sketch = current(doc).sketches[0];
  assert.equal(sketch.constraints.length, 14);
  assert.deepEqual(sketch.entities[0], { id: sketch.entities[0].id, construction: false, kind: "line", a: [0, 0], b: [150, 0] });
  assert.deepEqual(sketch.entities[4], { id: sketch.entities[4].id, construction: false, kind: "circle", center: [0, 0], radius: 25 });
  const download = page.waitForEvent("download");
  await click("Download");
  const chunks: Buffer[] = [];
  for await (const chunk of await (await download).createReadStream()) chunks.push(Buffer.from(chunk));
  const buffer = Buffer.concat(chunks);
  assert.deepEqual(decode(buffer.toString()), doc);
  await click("Undo (Ctrl+Z)");
  page.once("dialog", dialog => void dialog.accept());
  await page.locator("input[type=file]").setInputFiles({ name: "dimensions.luban", mimeType: "application/json", buffer });
  await click("Edit Sketch 1");
  assert.deepEqual(await saved(), doc);
  await wait("Fully constrained · 0 DoF");
  await edit("150 mm", 120); await wait("(120 mm)");
  await click("Undo sketch edit"); await wait("(150 mm)");
  await click("Redo sketch edit"); await wait("(120 mm)");
  await label("120 mm").dblclick();
  await page.getByRole("dialog").getByLabel("Reference only").check();
  await click("Update dimension"); await wait("Under-constrained · 1 DoF");
  await click("Undo sketch edit"); await wait("Fully constrained · 0 DoF");
  await click("Show entity list"); await click("1. line"); await click("Remove Line length");
  await wait("Under-constrained · 1 DoF"); await click("Undo sketch edit"); await wait("Fully constrained · 0 DoF");
  await click("Cancel");
  assert.deepEqual(await saved(), doc);
  console.log("Parametric: fixed rectangle and circle, live reference, label drag, conflicts, history and native reopen passed");
  await page.close();
}

async function legacySketch() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const { click, saved, wait, fill } = controls(page);
  const starter = blank();
  const project = putSketch(current(starter), { ...fixture(10, true, false), id: "old", name: "Legacy",
    constraints: [], visible: true, archived: false, plane: "XZ" });
  const expected = commit(starter, "Original", project);
  const text = JSON.stringify(legacyDocument(expected, 2), (k, v) => k === "constraints" ? undefined : v);
  await page.addInitScript(({ key, text }) => localStorage.setItem(key, text), { key: phaseTwoKey, text });
  await page.goto(url);
  await wait("Saved locally");
  assert.deepEqual(await saved(), expected);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), phaseTwoKey), text);
  await click("Edit Legacy"); await wait("Under-constrained · 40 DoF");
  await page.getByLabel("Auto constraints").uncheck();
  await click("Rectangle");
  await fill("Width", 60); await fill("Height", 45);
  await click("Add rectangle"); await wait("Under-constrained · 56 DoF");
  await click("Undo sketch edit"); await wait("Under-constrained · 40 DoF");
  await click("Cancel");
  assert.deepEqual(await saved(), expected);
  console.log("v2: preserved autosave, unconstrained legacy edits and auto-constraint opt-out passed");
  await page.close();
}

async function responsiveness() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const { click, wait } = controls(page);
  await page.goto(url);
  for (const count of [10, 50, 100, 250, 500]) for (const connected of [false, true]) {
    const base = blank();
    const project = putSketch(current(base), { ...fixture(count, connected, false), id: "bench", name: "Benchmark",
      visible: true, archived: false, plane: "XY" });
    const text = encode(commit(base, "Benchmark", project));
    await page.evaluate(({ key, text }) => localStorage.setItem(key, text), { key: storageKey, text });
    await page.reload();
    await click("Edit Benchmark");
    await wait(connected ? "Fully constrained · 0 DoF" : `Under-constrained · ${3 * count} DoF`);
    await click("Show entity list"); await click("1. line"); await click("Edit Line length");
    await page.getByRole("dialog").getByLabel("Dimension value").fill("7");
    await page.evaluate(() => {
      const dialog = document.querySelector("dialog[open]")!;
      dialog.addEventListener("submit", () => performance.mark("submit"), { once: true });
      const observer = new MutationObserver(() => {
        if (!dialog.isConnected) {
          observer.disconnect();
          requestAnimationFrame(() => requestAnimationFrame(() => performance.mark("paint")));
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    await click("Update dimension");
    await page.waitForFunction(() => performance.getEntriesByName("paint").length > 0);
    const elapsed = await page.evaluate(() => performance.measure("edit", "submit", "paint").duration);
    assert.equal(await page.getByLabel("Length", { exact: true }).inputValue(), "7");
    console.log(`Chrome submit to second frame: ${count} ${connected ? "chain" : "simple"} ${elapsed.toFixed(1)} ms`);
    await click("Cancel");
  }
  await page.close();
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
  const { create, click, button, fill, wait, saved } = controls(page);
  await page.goto(url);
  await page.locator(".loading").waitFor({ state: "hidden" });
  await create(plane);
  await click("Center rectangle"); await fill("Width", 100); await fill("Height", 60);
  await click("Add center rectangle"); await wait("1 closed");
  await click("Select"); await click("Show entity list"); await click("1. line");
  await click("Dimension"); await fill("Dimension value", 110); await click("Place dimension");
  const rect = await page.locator(".sheet").boundingBox();
  assert.ok(rect && rect.width > 300 && rect.height > 170);
  await page.locator(".sheet").tap({ position: { x: rect.width / 2, y: rect.height * 0.2 } });
  await wait("110 mm"); await wait("Under-constrained · 1 DoF");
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
  await click("Extrude"); await wait("132,000 mm³");
  await button("Symmetric").tap(); await wait("132,000 mm³");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await button("Apply extrusion").tap(); await button("Extrude").waitFor();
  assert.equal(current(await saved()).parts.at(-1)?.shape.kind, "Extrusion");
  console.log(`${width}x${height}: ${plane} touch placement, finish, reopen and cancel passed`);
  await page.close();
}

try {
  await selection(browser, url);
  await selection(browser, url, true);
  await faceWorkflow(browser, url);
  await modifyWorkflow(browser, url);
  await modifyWorkflow(browser, url, true);
  await combineWorkflow(browser, url);
  await combineWorkflow(browser, url, true);
  await finishWorkflow(browser, url);
  await finishWorkflow(browser, url, true);
  await extrusionPersistence();
  await extrusion();
  await parametric();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await desktop(page);
  await page.close();
  await compact(820, 1024, "XZ");
  await compact(960, 640, "YZ");
  await legacySketch();
  await recovery();
  if (process.env.SOLVER_BENCH) await responsiveness();
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
