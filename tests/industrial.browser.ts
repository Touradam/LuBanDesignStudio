// node --import tsx tests/industrial.browser.ts 3298 (against a running production server)
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, type Locator } from "playwright-core";
import { current, decode, storageKey } from "../lib/model";

const url = `http://127.0.0.1:${Number(process.argv[2] ?? 3000)}`;
const folder = resolve("Archive/phase26f", `ui-${Date.now()}-${process.pid}`);
const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1800, height: 1080 } });
page.setDefaultTimeout(18000);
const errors: string[] = [];
page.on("pageerror", err => { errors.push(err.message); console.error(err.message); });
const actions = { clicks: 0, fills: 0, selects: 0 };
const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
const field = (name: string) => page.getByLabel(name, { exact: true });
const wait = (text: string) => page.getByText(text, { exact: true }).first().waitFor();
const saved = async () => decode(await page.evaluate(key => localStorage.getItem(key)!, storageKey));
async function click(name: string | RegExp | Locator) {
  await (typeof name === "string" || name instanceof RegExp ? button(name) : name).click();
  actions.clicks++;
}
async function fill(name: string, value: string | number) {
  await field(name).fill(String(value));
  actions.fills++;
}
async function choose(name: string, label: string | RegExp) {
  const option = typeof label === "string" ? label :
    await field(name).locator("option").filter({ hasText: label }).innerText();
  await field(name).selectOption({ label: option });
  actions.selects++;
}
async function capture(name: string) {
  // Let the Three.js fit animation and WebGL frame finish before saving evidence.
  await page.waitForTimeout(600);
  await page.screenshot({ path: resolve(folder, `${name}.png`) });
  console.log(name, actions);
}
async function newProject() {
  await click("Project menu");
  page.once("dialog", d => void d.accept());
  await click(page.locator(".menu").getByRole("button", { name: "New project" }));
  await page.locator(".empty").waitFor();
  const initial = current(await saved());
  assert.equal(initial.parts.length + initial.sketches.length + initial.parameters.length, 0);
}
async function finishSketch(name: string) {
  await fill("sketch", name);
  await field("sketch").press("Enter");
  await click("Finish Sketch");
  await button(`Edit ${name}`).waitFor();
}
async function inlet() {
  await click("Create Sketch");
  await click(/^XZ/);
  await click("Rectangle");
  await fill("X", 17); await fill("Z", -10);
  await fill("Width", 33); await fill("Height", 10);
  await click("Add rectangle"); await wait("Under-constrained · 4 DoF");
  await click("Select"); await click("Show entity list"); await click("1. line");
  await click("Apply constraint"); await wait("Under-constrained · 2 DoF");
  const sheet = page.locator("svg.sheet");
  const box = await sheet.boundingBox();
  assert.ok(box);
  for (const [i, offset] of [90, -100].entries()) {
    if (i) await click("2. line");
    await click("Dimension"); await click("Place dimension");
    await sheet.click({ position: { x: box.width / 2 + 160, y: box.height / 2 + offset } });
    actions.clicks++;
    await wait(i ? "Fully constrained · 0 DoF" : "Under-constrained · 1 DoF");
  }
  await click("Fit sketch");
  await capture("01-inlet-sketch");
  await finishSketch("Inlet section");
  await click("Revolve Inlet section");
  await fill("Feature name", "Inlet");
  assert.equal(await field("Revolve axis").inputValue(), "vertical");
  assert.equal(await field("Revolve angle").inputValue(), "360");
  await click("Apply revolve");
  await button("Edit revolve Inlet").waitFor();
  await boltCircle("Inlet", 35, 8);
  await click("Chamfer");
  await fill("Distance", 1);
  await fill("Feature name", "Outside rim");
  await click(page.locator("summary").filter({ hasText: "Browse edges" }));
  // A closed OD 100 edge has circumference 314.1593 mm. Either outside rim is valid.
  const rims = page.locator("details button").filter({ hasText: /Circle · 314\.1593 mm/ });
  assert.equal(await rims.count(), 2);
  await click(rims.first());
  await click("Apply Chamfer");
  await button("Edit finish Outside rim").waitFor();
  await capture("02-inlet");
}
async function boltCircle(body: "Inlet" | "Outlet", radius: number, count: number) {
  await click("Hole");
  await choose("Target body", body);
  await fill("Feature name", `${body} bore`);
  await choose("Hole type", "Counterbore");
  await choose("Hole extent", "Through All");
  await fill("Position U", radius); await fill("Position V", 0);
  await fill("Hole diameter", 6); await fill("Opening diameter", 10); await fill("Counterbore depth", 4);
  await choose("Planar face", body === "Inlet" ? /^Bottom ·/ : /^Top ·/);
  await click("Apply hole");
  await button(`Edit hole ${body} bore`).waitFor();
  await click("Patterns");
  await choose("Pattern tool", "Circular Pattern");
  await choose("Pattern source", `${body} bore · cut on ${body}`);
  await choose("Rotation axis", "Z axis");
  await fill("Feature name", `${body} bolts`);
  await fill("Instance count", count);
  await fill("Total angle", 360);
  await wait(`Validated preview · ${count} instances including seed`);
  await click("Apply pattern");
  await button(`Edit pattern ${body} bolts`).waitFor();
}
const stations = ["Inlet plane", "Midplane", "Outlet plane"];
async function planes() {
  await click("Parameters");
  await fill("Parameter name", "ReducerLength"); await fill("Value", 120);
  await click(page.getByRole("dialog").getByRole("button", { name: "Apply", exact: true }));
  for (const i of [0, 2, 1]) {
    await click("Construct"); await click("Plane");
    await fill("Feature name", stations[i]);
    if (i === 1) {
      await choose("Construction method", "Midplane");
      await choose("First plane", stations[0]); await choose("Second plane", stations[2]);
    } else {
      await choose("Plane or planar face", "XY plane");
      if (i === 0) await fill("Distance", 0);
      else await choose("Distance parameter", "Linked · ReducerLength");
    }
    await wait(`Origin (mm): 0, 0, ${60 * i}`); await wait("Normal: 0, 0, 1");
    await click("Apply plane");
    await button(`Sketch on ${stations[i]}`).waitFor();
  }
  await capture("03-planes");
  await click("Hide construction geometry");
}
async function circles(plane: string, name: string, ...radii: number[]) {
  await click(`Sketch on ${plane}`);
  await click("Circle");
  for (const [index, radius] of radii.entries()) {
    await fill("Center U", 0); await fill("Center V", 0); await fill("Radius", radius);
    await click("Add circle"); await wait(`${index + 1} closed`);
  }
  await finishSketch(name);
}
async function loft(cut: boolean) {
  const radii = cut ? [17, 12, 7] : [20, 15, 10];
  const names = radii.map(r => `${cut ? "Inner" : "Outer"} D${2 * r}`);
  for (const [i, name] of names.entries()) await circles(stations[i], name, radii[i]);
  await click("Loft");
  await fill("Feature name", cut ? "Reducer passage" : "Reducer");
  if (cut) {
    await choose("Operation", "Cut");
    await choose("Target body", "Reducer");
  }
  // The automatic second section can occupy the desired first section.
  await choose("Section 2", names[1]); await choose("Section 1", names[0]);
  await click("Add section"); await choose("Section 3", names[2]);
  await choose("Transition", "Ruled");
  await wait("Validated result");
  await capture(cut ? "05-inner-cut" : "04-outer-loft");
  await click("Apply loft");
  await button(cut ? "Edit loft Reducer passage" : "Edit loft Reducer").waitFor();
}
async function outlet() {
  await circles(stations[2], "Outlet section", 38, 7);
  await click("Extrude Outlet section");
  await fill("Feature name", "Outlet");
  await choose("Material region", /1 hole ·/);
  await fill("Extrusion depth", 9);
  await click("Apply extrusion");
  await click("Edit extrusion Outlet"); await fill("Extrusion depth", 8);
  await click("Apply extrusion"); await wait("Depth: 8 mm");
  await click("Undo (Ctrl+Z)"); await wait("Depth: 9 mm");
  await click("Redo (Ctrl+Y)"); await wait("Depth: 8 mm");
  await boltCircle("Outlet", 25, 6);
}
async function verifyVolumes() {
  // Equal setback chamfer: triangular section area 1/2 at mean radius 50 - 1/3.
  const volumes = {
    Inlet: Math.PI * ((50 ** 2 - 17 ** 2) * 10 - 8 * (9 * 6 + 25 * 4) - (50 - 1 / 3)),
    Reducer: Math.PI * 120 / 3 * ((400 + 200 + 100) - (289 + 119 + 49)),
    Outlet: Math.PI * ((38 ** 2 - 7 ** 2) * 8 - 6 * (9 * 4 + 25 * 4)),
  };
  for (const [name, expected] of Object.entries(volumes)) {
    await click(`Select output ${name}`);
    const value = page.locator(".right strong").filter({ hasText: /mm³$/ }).last();
    const actual = Number((await value.innerText()).replaceAll(",", "").split(" ")[0]);
    assert.ok(Math.abs(actual - expected) < 0.01, `${name}: ${actual} vs ${expected} mm³`);
    console.log(name, actual, "mm³");
  }
}
async function roundTrip() {
  const before = await saved(), project = current(before);
  assert.deepEqual(project.parts.map(p => p.name), ["Inlet", "Reducer", "Outlet"]);
  assert.equal(project.sketches.length, 8);
  assert.equal(project.bindings.length, 1);
  const path = resolve(folder, "ui-reducer.luban");
  const download = page.waitForEvent("download");
  await click("Download");
  await (await download).saveAs(path);
  assert.deepEqual(decode(await readFile(path, "utf8")), before);
  await newProject();
  assert.notEqual((await saved()).projectId, before.projectId);
  page.once("dialog", d => void d.accept());
  await page.locator("input[type=file]").setInputFiles(path);
  await button("Edit pattern Outlet bolts").waitFor({ timeout: 60000 });
  assert.deepEqual(await saved(), before);
  await verifyVolumes();
  await click("Home view");
  await capture("08-reopened");
}

try {
  console.log(`Chrome ${browser.version()} · ${url} · ${folder}`);
  await page.goto(url);
  await page.locator(".loading").waitFor({ state: "hidden" });
  await newProject();
  await fill("project", "Flanged reducer UI"); await field("project").press("Enter");
  await capture("00-blank");
  await inlet();
  await planes();
  await loft(false); await loft(true);
  await outlet();
  await verifyVolumes();
  await click("Hide Outlet"); await wait("2 visible");
  await click("Show Outlet"); await wait("3 visible");
  await click("Select output Reducer"); await click("Isolate body"); await wait("1 visible");
  await click("Fit assembly (F)"); await capture("06-isolated");
  await click("Exit isolation"); await wait("3 visible");
  await click("Home view"); await capture("07-assembly");
  await roundTrip();
  assert.equal(await page.locator(".canvas-error").count(), 0);
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(await page.locator("body").innerText());
  await capture("failure");
  throw error;
} finally {
  await browser.close();
}
