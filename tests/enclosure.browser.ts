import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { current, decode, encode } from "../lib/model";
import { centers, product } from "./enclosure.fixture";

const url = `http://127.0.0.1:${Number(process.argv[2] ?? 3000)}`;
const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
const errors: string[] = [];
const desktop = { width: 1600, height: 1000 };
const time = () => performance.now();
const report = (label: string, start: number) => console.log(label, Math.round(time() - start), "ms");

async function workspace(touch = false) {
  const page = await browser.newPage({ viewport: touch ? { width: 820, height: 1024 } : desktop, hasTouch: touch });
  page.setDefaultTimeout(12000);
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", d => void d.accept());
  const start = time();
  await page.goto(url);
  await page.locator(".loading").waitFor({ state: "hidden" });
  await page.locator(".viewport canvas").waitFor();
  report("Startup to workspace", start);
  return page;
}

function controls(page: Page) {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const click = (name: string) => button(name).click();
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const fill = (name: string, value: number | string) => field(name).fill(String(value));
  const wait = (text: string) => page.getByText(text, { exact: true }).first().waitFor();
  const canvas = page.locator(".viewport canvas");
  const view = async (name: string) => {
    await field("Camera view").selectOption(name);
    if (["Top", "Front"].includes(name))
      await page.waitForFunction(v => document.querySelector(".compass g:only-child")?.textContent === v, name.toUpperCase());
    await page.waitForFunction(() => {
      const c = document.querySelector(".viewport canvas"), parent = document.querySelector(".viewport");
      return c && parent && c.clientWidth === parent.clientWidth && c.clientHeight === parent.clientHeight && c.clientHeight > 300;
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const location = async (x: number, y: number, h = 32) => {
    const rect = (await canvas.boundingBox())!;
    const scale = Math.min(rect.width, rect.height) / (Math.hypot(120, 80, h) * 1.25);
    return { x: rect.width / 2 + x * scale, y: rect.height / 2 - 31 - y * scale };
  };
  const select = async (x: number, y: number, front = false, h = 32, mode = "face") => {
    await view(front ? "Front" : "Top");
    await field("Selection mode").selectOption(mode);
    await canvas.click({ position: await location(x, y, h) });
    await page.locator(".pick-status").filter({ hasText: "1 selected" }).waitFor();
  };
  const download = async () => {
    const waiting = page.waitForEvent("download");
    await click("Download");
    const chunks: Buffer[] = [];
    for await (const chunk of await (await waiting).createReadStream()) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
  };
  const fresh = async () => {
    await click("Project menu");
    await page.locator(".menu").getByRole("button", { name: "New project" }).click();
    await page.locator(".empty").waitFor();
  };
  return { button, click, field, fill, wait, canvas, view, location, select, download, fresh };
}

async function construct(page: Page) {
  const { button, click, field, fill, wait, select, download, fresh, canvas, location } = controls(page);
  await fresh();
  await fill("project", product); await field("project").press("Enter");
  await click("Create Sketch");
  await page.getByRole("button", { name: /^XY/ }).click();
  const sketch = async (name: string, w: number, h: number, x = 0, y = 0, first = false) => {
    const sheet = page.locator("svg.sheet");
    await sheet.waitFor();
    await fill("sketch", `${name} profile`); await field("sketch").press("Enter");
    const circle = h === 0;
    await click(circle ? "Circle" : "Center rectangle");
    await fill(first ? "Center X" : "Center U", x);
    await fill(first ? "Center Y" : "Center V", y);
    if (circle) await fill("Radius", w / 2);
    else { await fill("Width", w); await fill("Height", h); }
    await click(circle ? "Add circle" : "Add center rectangle"); await wait("1 closed");
    await click("Select"); await click("Show entity list");
    const box = (await sheet.boundingBox())!;
    for (let i = 0; i < (circle ? 1 : 2); i++) {
      await click(circle ? "1. circle" : `${i + 1}. line`);
      if (circle) { await click("Apply constraint"); await wait("Under-constrained · 1 DoF"); }
      await click("Dimension");
      if (circle) await field("Relationship").selectOption({ label: "Diameter" });
      await click("Place dimension");
      await sheet.click({ position: { x: box.width * (i ? 0.81 : 0.5), y: box.height * (i ? 0.5 : 0.8) } });
      await wait(!circle && !i ? "Under-constrained · 1 DoF" : "Fully constrained · 0 DoF");
    }
    await click("Finish Sketch"); await button("Extrude").waitFor();
  };
  const onFace = async (x: number, y: number, front = false, h = 32) => {
    const start = time();
    await select(x, y, front, h);
    await click("Create Sketch on Face"); await page.locator("svg.sheet").waitFor();
    report(`Face to sketch ${x},${y}`, start);
  };
  const extrude = async (name: string, operation: "New Body" | "Join" | "Cut", depth?: number) => {
    await click("Extrude"); await click(operation);
    await fill("Feature name", name);
    if (depth) await fill("Extrusion depth", depth); else await click("Through All");
    const start = time();
    await click("Apply extrusion"); await button("Extrude").waitFor();
    report(`Preview + apply ${name}`, start);
  };
  const finish = async (name: string, value: number, match?: RegExp) => {
    const tool = match ? "Fillet" : "Chamfer";
    if (!match) {
      // Top and bottom rims have the same length. Pick the exposed rims in Top.
      const pick = time();
      await select(-44.5, -26, false, 32, "edge");
      for (const [x, y] of centers.slice(1))
        await canvas.click({ position: await location(x + 1.5, y), modifiers: ["Shift"] });
      await page.locator(".pick-status").filter({ hasText: "4 selected" }).waitFor();
      report("Four bore rim picks including view change", pick);
    }
    await click(tool);
    await fill("Feature name", name);
    await fill(match ? "Radius" : "Distance", value);
    if (match) {
      await page.locator("summary").click();
      const items = page.locator("details button").filter({ hasText: match });
      assert.equal(await items.count(), 4, name);
      const pick = time();
      for (const row of await items.all()) await row.click();
      await page.locator("summary").click();
      report(`Select four ${name}`, pick);
    }
    const start = time();
    await click(`Apply ${tool}`); await button("Extrude").waitFor();
    report(`Preview + apply ${name}`, start);
  };
  await sketch("Enclosure base", 120, 80, 0, 0, true);
  await extrude("Enclosure base", "New Body", 32);
  await field("Material").selectOption("ABS");
  await onFace(0, 0); await sketch("Cavity", 114, 74); await extrude("Cavity", "Cut", 29);
  for (const [i, [x, y]] of centers.entries()) {
    await onFace(0, 0); await sketch(`Boss ${i + 1}`, 8, 0, x, y);
    await extrude(`Boss ${i + 1}`, "Join", 8);
  }
  for (const [i, [x, y]] of centers.entries()) {
    await onFace(x, y); await sketch(`Hole ${i + 1}`, 3, 0, x, y);
    await extrude(`Hole ${i + 1}`, "Cut", 6);
  }
  await onFace(0, 0, true); await sketch("Port", 10, 4, 0, 16); await extrude("Port", "Cut", 4);
  await finish("Outer rounds", 5, /^line · 32 mm/);
  await finish("Inner rounds", 2, /^line · 29 mm/);
  await finish("Hole entries", 0.5);
  await onFace(0, 38.5); await sketch("Lid", 120, 80); await extrude("Enclosure lid", "New Body", 3);
  await field("Material").selectOption("Graphite");
  await finish("Lid rounds", 5, /^line · 3 mm/);
  for (let i = 0; i < 6; i++) {
    await onFace(35, 0, false, 35); await sketch(`Vent ${i + 1}`, 30, 2, 0, 6 * i - 15);
    await extrude(`Vent ${i + 1}`, "Cut");
  }
  const raw = await download(), doc = decode(raw.toString()), project = current(doc);
  assert.equal(project.name, product);
  assert.equal(project.sketches.length, 18); assert.equal(project.features.length, 43);
  assert.equal(project.sketches.flatMap(s => s.constraints).length, 126);
  assert.deepEqual(project.parts.map(p => p.material), ["ABS", "Graphite"]);
  console.log("From blank via controls:", doc.revisions.length, "snapshots", raw.length, "bytes");
  return raw;
}

async function open(page: Page, buffer: Buffer) {
  const start = time();
  await page.locator("input[type=file]").setInputFiles({ name: "enclosure.luban", mimeType: "application/json", buffer });
  await page.waitForFunction(title => document.querySelector<HTMLInputElement>('[aria-label="project"]')?.value === title, product);
  await controls(page).button("Download").waitFor();
  report("File input to loaded design", start);
}

async function lifecycle(page: Page, raw: Buffer) {
  const { click, field, button, wait, download, fresh } = controls(page);
  const doc = decode(raw.toString()), p = current(doc);
  const volume = (n: number) => wait(`${n.toLocaleString("en", { maximumSignificantDigits: 8 })} mm³`);
  const base = 62556 + 458 * Math.PI - 120 - (4 - Math.PI) * 684 - 4 * Math.PI * (0.375 + 0.125 / 3);
  const wider = base + 51200;
  const lid = (9600 - (4 - Math.PI) * 25 - 360) * 3;
  await fresh();
  await open(page, raw);
  assert.deepEqual(decode((await download()).toString()), doc);
  await click("Select output Enclosure lid"); await volume(lid);
  const visible = page.locator(".left .panel-foot span");
  await click("Isolate body");
  assert.equal(await visible.innerText(), "1 visible");
  await click("Exit isolation");
  assert.equal(await visible.innerText(), "2 visible");
  await click("Select output Enclosure base"); await volume(base);
  // The extrusion itself is feasible, but would destroy the downstream cavity floor.
  await click("Edit extrusion Enclosure base");
  await field("Extrusion depth").fill("28");
  await click("Apply extrusion");
  const alert = page.getByRole("alert").filter({ hasText: /Supporting face/i });
  await alert.waitFor();
  console.log("Rejected base edit:", await alert.innerText());
  await click("Cancel");
  await volume(base);
  assert.deepEqual(decode((await download()).toString()), doc);
  await page.reload();
  await button("Select output Enclosure base").waitFor();
  assert.deepEqual(decode((await download()).toString()), doc);
  await click("Select output Enclosure base");
  await click("Edit source sketch");
  await page.locator(".dim-label").getByText("120 mm", { exact: true }).dblclick();
  await page.getByRole("dialog").getByLabel("Dimension value").fill("140");
  await click("Update dimension");
  await page.locator(".dim-label").getByText("140 mm", { exact: true }).waitFor();
  const edit = time();
  await click("Finish Sketch");
  await volume(wider);
  report("Width edit to volume", edit);
  const undo = time();
  await click("Undo (Ctrl+Z)"); await volume(base);
  report("Undo", undo);
  assert.deepEqual(current(decode((await download()).toString())), p);
  const redo = time();
  await click("Redo (Ctrl+Y)"); await volume(wider);
  report("Redo", redo);
  const save = time();
  await page.getByTitle("Save to this browser (Ctrl+S)").click();
  report("Save locally", save);
  const start = time();
  const modified = await download();
  report("Download through final byte", start);
  const changed = decode(modified.toString()), next = current(changed);
  assert.deepEqual(next.parts, p.parts); assert.deepEqual(next.features, p.features);
  assert.deepEqual(next.sketches.slice(1), p.sketches.slice(1));
  assert.ok(next.sketches[0].constraints.some(c => c.type === "length" && c.value === 140));
  const other = await workspace();
  await open(other, modified);
  const controls2 = controls(other);
  await controls2.click("Select output Enclosure base");
  await controls2.wait(`${wider.toLocaleString("en", { maximumSignificantDigits: 8 })} mm³`);
  assert.deepEqual(decode((await controls2.download()).toString()), changed);
  // Submit a broken copy into the isolated context, never the user's profile.
  await other.locator("input[type=file]").setInputFiles({ name: "truncated.luban", mimeType: "application/json",
    buffer: modified.subarray(0, modified.length - 20) });
  await other.getByRole("alert").filter({ hasText: /Cannot open project/i }).waitFor();
  assert.equal((await controls2.download()).toString(), encode(changed));
  await other.close();
  console.log("Fresh-context reopen, undo/redo, invalid-edit autosave and rejected import passed.");
}

async function inspect(page: Page, raw: Buffer) {
  const root = "Archive/phase25e-validation";
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(`${root}/views-`);
  console.log("Captures", dir);
  const { click, field, select, canvas, view, location } = controls(page);
  const capture = async (name: string, p = page) => {
    await p.mouse.move(5, 5);
    await p.waitForTimeout(450); // Let the demand-rendered canvas finish after camera motion.
    assert.equal(await p.locator(".canvas-error").count(), 0);
    await p.screenshot({ path: join(dir, `${name}.png`) });
  };
  async function detail(x: number, y: number, ticks: number) {
    const box = (await canvas.boundingBox())!;
    const at = await location(x, y), mid = await location(0, 0);
    await page.mouse.move(box.x + at.x, box.y + at.y);
    if (x || y) {
      await page.mouse.down({ button: "right" });
      await page.mouse.move(box.x + mid.x, box.y + mid.y, { steps: 5 });
      await page.mouse.up({ button: "right" });
    }
    for (let i = 0; i < ticks; i++) await page.mouse.wheel(0, -100);
  }
  await open(page, raw);
  await click("Toggle 10 mm grid (G)");
  await view("Isometric");
  await canvas.click({ position: { x: 82, y: 130 } });
  await capture("01-assembled");
  await click("Hide Enclosure lid");
  await view("Perspective");
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 270);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 375, { steps: 8 });
  await page.mouse.up();
  await capture("02-base");
  await select(-43, -26);
  await page.locator(".inspection").getByText(/op:boss1:end/).waitFor();
  await detail(-46, -26, 38);
  await capture("03-mount");
  await field("Selection mode").selectOption("body");
  await select(12, 0, true);
  await page.locator(".inspection").getByText(/outer:line:p0/).waitFor();
  await detail(0, 0, 34);
  await capture("04-port");
  await field("Selection mode").selectOption("body");
  await click("Show Enclosure lid");
  await click("Select output Enclosure lid"); await click("Isolate body");
  await view("Isometric");
  await capture("05-vents");
  await click("Isolate body");
  await click("Hide Enclosure lid");
  await select(0, 38.5);
  await detail(55, 35, 29);
  await capture("06-corner");
  await field("Selection mode").selectOption("body");
  await view("Front");
  await select(-46, -26);
  await page.locator(".inspection").getByText(/op:bore1:end/).waitFor();
  await detail(-46, -26, 48);
  const mid = await location(0, 0);
  const scale = Math.min(box.width, box.height) / (Math.hypot(120, 80, 32) * 1.25);
  await canvas.click({ position: { x: mid.x + 1.75 * scale / 0.95 ** 48, y: mid.y } });
  await page.locator(".inspection").getByText(/cone · face/i).waitFor();
  await capture("07-chamfer");
  await field("Selection mode").selectOption("body");
  await click("Show Enclosure lid");
  await click("Select output Enclosure base");
  await view("Isometric");
  await page.locator(".extrusion-tree").evaluate(el => el.scrollIntoView({ block: "start" }));
  await capture("08-history");
  await click("Hide Enclosure lid");
  await select(0, 0);
  await page.locator(".inspection").getByText(/op:cavity:end/).waitFor();
  await capture("09-floor");
  const tablet = await workspace(true);
  await open(tablet, raw);
  await controls(tablet).view("Isometric");
  await controls(tablet).button("Toggle 10 mm grid (G)").tap();
  await capture("10-tablet", tablet);
  await tablet.close();
}

try {
  const page = await workspace();
  const raw = process.argv[3] ? await readFile(process.argv[3]) : await construct(page);
  if (process.env.ENCLOSURE_VIEWS === "1") {
    if (!process.argv[3]) await controls(page).fresh();
    await inspect(page, raw);
  }
  await lifecycle(page, raw);
  assert.deepEqual(errors, []);
} catch (e) {
  const page = browser.contexts().at(-1)?.pages().at(-1);
  if (page) console.error((await page.locator("body").innerText()).slice(-850));
  throw e;
} finally { await browser.close(); }
