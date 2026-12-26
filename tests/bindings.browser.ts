import assert from "node:assert/strict";
import { OcctKernel } from "occt-wasm";
import { chromium, type Page } from "playwright-core";
import { consumers, linkedName } from "../lib/bindings";
import { current, decode, encode, storageKey } from "../lib/model";
import { evaluate } from "../lib/parameters/graph";
import { evaluator, mixed, mixedVolume } from "./finish.fixture";

const url = `http://127.0.0.1:${Number(process.argv[2] ?? 3000)}`;
const k = await OcctKernel.init();
const engine = evaluator(k);
const base = await mixed(engine);
engine.dispose();
assert.equal(k.shapeCount, 0);
k[Symbol.dispose]();

async function workflow(page: Page, touch: boolean) {
  const errors: string[] = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", d => void d.accept());
  const button = (name: string) => page.getByRole("button", { name, exact: true }).and(page.locator("button:not(footer button)"));
  const click = (name: string) => touch ? button(name).tap() : button(name).click();
  const panel = page.getByRole("dialog", { name: "Parameters" });
  const field = (name: string) => panel.getByLabel(name, { exact: true });
  const fill = (name: string, value: string) => field(name).fill(value);
  const raw = () => page.evaluate(key => localStorage.getItem(key)!, storageKey);
  const saved = async () => current(decode(await raw()));
  const ready = () => button("Parameters").and(page.locator(":enabled")).waitFor();
  const edit = async (name: string) => { await click("Parameters"); await click(`Edit ${name}`); };
  const apply = async () => {
    await click("Apply");
    await panel.waitFor({ state: "hidden" });
    await ready();
  };
  const volume = async (width: number) => {
    if (touch) return;
    await click("Select output A");
    const text = mixedVolume(width).toLocaleString("en", { maximumSignificantDigits: 8 });
    await page.locator(".right").getByText(`${text} mm³`, { exact: true }).first().waitFor();
  };
  await page.goto(url);
  await ready();
  await page.locator("input[type=file]").setInputFiles({
    name: "Mixed.luban", mimeType: "application/json", buffer: Buffer.from(encode(base)),
  });
  await page.waitForFunction(key => !!localStorage.getItem(key), storageKey);
  await ready();
  await volume(100);
  await click("Parameters");
  await click("New parameter");
  await fill("Parameter name", "Span");
  await fill("Value", "90");
  await fill("Description", "Plate span");
  assert.ok(await panel.evaluate(d => d.scrollWidth <= d.clientWidth + 1 && d.getBoundingClientRect().bottom <= innerHeight + 1));
  await apply();
  const span = (await saved()).parameters[0];
  assert.equal(span.description, "Plate span");
  await click("Parameters");
  await click("New parameter");
  await fill("Parameter name", "Width");
  await field("Parameter type").selectOption("expression");
  await fill("Expression", "Span + 10 mm");
  const target = "sketch:outline:width";
  const toggle = () => field("Link Outline · length 1").click();
  await toggle();
  await apply();
  assert.equal(linkedName(await saved(), target), "Width");
  const before = await raw();
  await edit("Span");
  await fill("Value", "110");
  await click("Preview");
  await button("Back to edit").waitFor();
  assert.equal(await raw(), before);
  await click("Cancel");
  await ready();
  assert.equal(await raw(), before);
  await volume(100);
  await edit("Span");
  await fill("Value", "110");
  await click("Preview");
  await button("Back to edit").waitFor();
  await apply();
  await volume(120);
  assert.equal(consumers(await saved()).find(c => c.target === target)?.value, 120);
  assert.equal(decode(await raw()).index, decode(before).index + 1);
  await click("Undo (Ctrl+Z)"); await ready(); await volume(100);
  assert.equal(consumers(await saved()).find(c => c.target === target)?.value, 100);
  await click("Redo (Ctrl+Y)"); await ready(); await volume(120);
  await edit("Span");
  await fill("Parameter name", "Envelope");
  await apply();
  const project = await saved();
  assert.equal(project.parameters[0].id, span.id);
  assert.equal(evaluate(project.parameters).formula(project.bindings[0].parameter), "Envelope + 10 mm");
  const good = await raw();
  await edit("Width");
  await fill("Expression", "Envelope + 2 deg");
  await panel.getByRole("alert").first().waitFor();
  assert.ok(await button("Apply").isDisabled());
  await click("Cancel");
  await click("Parameters");
  await click("New parameter");
  await fill("Parameter name", "Corner");
  await fill("Value", "100");
  await field("Link fillet · fillet radius").click();
  await click("Apply");
  await panel.getByRole("alert").first().waitFor();
  assert.equal(await raw(), good);
  await click("Cancel");
  await volume(120);
  await page.reload();
  await ready();
  assert.deepEqual(await saved(), project);
  await volume(120);
  await edit("Width");
  await toggle();
  await apply();
  assert.equal((await saved()).bindings.length, 0);
  await edit("Envelope");
  await fill("Value", "140");
  await apply();
  assert.equal(consumers(await saved()).find(c => c.target === target)?.value, 120);
  await volume(120);
  assert.deepEqual(errors, []);
  console.log(touch ? "Tablet" : "Desktop", "creation, links, preview, regeneration, history, rename, errors, rollback, reopen and unlink passed");
}

const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
try {
  for (const touch of [false, true]) {
    const viewport = touch ? { width: 820, height: 1024 } : { width: 1440, height: 900 };
    const page = await browser.newPage({ viewport, hasTouch: touch });
    try { await workflow(page, touch); }
    catch (e) { console.error((await page.locator("body").innerText()).slice(-1200)); throw e; }
    await page.close();
  }
} finally { await browser.close(); }
