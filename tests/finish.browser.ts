import assert from "node:assert/strict";
import { OcctKernel } from "occt-wasm";
import type { Browser, Page } from "playwright-core";
import { commit, current, decode, encode, storageKey } from "../lib/model";
import { blank } from "../lib/sample";
import { assembly, plate } from "./combine.fixture";
import { evaluator, finish, mixed, mixedVolume } from "./finish.fixture";

async function roundTrip(page: Page) {
  const kernel = await OcctKernel.init();
  const engine = evaluator(kernel);
  const doc = await mixed(engine);
  engine.dispose();
  assert.equal(kernel.shapeCount, 0);
  kernel[Symbol.dispose]();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const verify = async (w: number, r = 5) => {
    await button("Select output A").click();
    await page.locator(".right").getByText(`${mixedVolume(w, r).toLocaleString("en", { maximumSignificantDigits: 8 })} mm³`,
      { exact: true }).first().waitFor();
  };
  const open = async (buffer: Buffer) => {
    page.once("dialog", d => void d.accept());
    await page.locator("input[type=file]").setInputFiles({ name: "finished.luban", mimeType: "application/json", buffer });
    await button("Edit finish fillet").waitFor();
    assert.deepEqual(decode(await page.evaluate(k => localStorage.getItem(k)!, storageKey)), doc);
  };
  await open(Buffer.from(encode(doc))); await verify(100);
  const waiting = page.waitForEvent("download");
  await button("Download").click();
  const chunks: Buffer[] = [];
  for await (const chunk of await (await waiting).createReadStream()) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks);
  assert.deepEqual(decode(raw.toString()), doc);
  page.once("dialog", d => void d.accept());
  await button("Project menu").click();
  await page.locator(".menu").getByRole("button", { name: "New project" }).click();
  await page.locator(".empty").waitFor();
  const start = performance.now();
  await open(raw);
  console.log("Finished native reopen to verified history ms", Math.round(performance.now() - start), "bytes", raw.length);
  await verify(100);
  await button("Edit source sketch").click();
  await page.locator(".dim-label").getByText("100 mm", { exact: true }).dblclick();
  await page.getByRole("dialog").getByLabel("Dimension value").fill("150");
  await button("Update dimension").click();
  await page.locator(".dim-label").getByText("150 mm", { exact: true }).waitFor();
  await button("Finish Sketch").click();
  await verify(150);
  await button("Edit finish fillet").click();
  await page.getByLabel("Radius", { exact: true }).fill("4");
  await button("Apply Fillet").click();
  await verify(150, 4);
}

export async function finishWorkflow(browser: Browser, url: string, touch = false) {
  const viewport = touch ? { width: 820, height: 1024 } : { width: 1440, height: 900 };
  const page = await browser.newPage({ viewport, hasTouch: touch });
  const errors: string[] = [];
  page.on("pageerror", err => { errors.push(err.message); console.error(err.message); });
  page.setDefaultTimeout(18000);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const click = (name: string) => touch ? button(name).tap() : button(name).click();
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const saved = () => page.evaluate(key => localStorage.getItem(key)!, storageKey);
  const original = encode(commit(blank(), "Plate", assembly({ ...plate, name: "Plate" })));
  await page.addInitScript(([k, text]) => localStorage.setItem(k, text), [storageKey, original]);
  await page.goto(url);
  await page.locator(".loading").waitFor({ state: "hidden" });
  const preview = (value: number) => page.locator(".finish-options .combine-volumes")
    .getByText(`${value.toLocaleString("en", { maximumSignificantDigits: 10 })} mm³`, { exact: true }).waitFor();
  const round = (r: number) => 120000 - 100 * r ** 2 * (1 - Math.PI / 4);
  await field("Camera view").selectOption("Top");
  await field("Selection mode").selectOption("edge");
  await page.waitForFunction(() => document.querySelector(".compass g:only-child")?.textContent === "TOP");
  const canvas = page.locator(".viewport canvas"), bounds = (await canvas.boundingBox())!;
  const scale = Math.min(bounds.width, bounds.height) / (Math.hypot(100, 60, 20) * 1.25);
  const position = { x: bounds.width / 2, y: bounds.height / 2 - 31 + 30 * scale };
  if (touch) await canvas.tap({ position }); else await canvas.click({ position });
  await page.locator(".pick-status").filter({ hasText: "1 selected" }).waitFor();
  await click(touch ? "Fillet" : "Fillet selection");
  await preview(round(2));
  const radius = field("Radius");
  await radius.fill("50");
  await page.getByRole("alert").filter({ hasText: /radius/i }).waitFor();
  assert.equal(await radius.inputValue(), "50");
  assert.ok(await button("Apply Fillet").isDisabled());
  assert.equal(await saved(), original);
  await radius.fill("1"); await radius.fill("7");
  const start = performance.now();
  await radius.fill("5"); await preview(round(5));
  console.log(touch ? "Touch" : "Desktop", "radius to matching preview ms", Math.round(performance.now() - start));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);
  const path = touch ? process.env.TABLET_FINISH_SCREENSHOT : process.env.FINISH_SCREENSHOT;
  if (path) await page.screenshot({ path });
  await click("Cancel");
  await button("Fillet").waitFor();
  assert.equal(await saved(), original);
  await click("Fillet"); await radius.fill("5"); await preview(round(5));
  if (!touch) {
    await click("Clear");
    const model = page.locator(".finish-views canvas").first();
    await page.waitForTimeout(850); // Camera fit animation before a world-edge pick.
    const size = (await model.boundingBox())!;
    const center = { x: size.width * 0.39, y: size.height * 0.537 };
    await model.hover({ position: center });
    await model.click({ position: center });
    await preview(round(5));
  }
  await click("Apply Fillet"); await button("Chamfer").waitFor();
  const first = decode(await saved());
  assert.equal(first.index, 2);
  const f = current(first).features.at(-1)!;
  assert.ok(f.kind === "finish" && f.size === 5);
  assert.deepEqual(f.edges[0].roles, ["Y-", "Z+"]);
  const browse = async (name: string) => {
    await page.locator("summary").click();
    await page.locator("details button").filter({ hasText: name }).click();
    await page.locator("summary").click();
  };
  await click("Chamfer");
  await browse("Y+ / Z-");
  await field("Distance").fill("40");
  await page.getByRole("alert").waitFor();
  assert.ok(await button("Apply Chamfer").isDisabled());
  assert.deepEqual(decode(await saved()), first);
  await field("Distance").fill("2"); await preview(round(5) - 200);
  await click("Apply Chamfer"); await button("Fillet").waitFor();
  const both = decode(await saved());
  assert.equal(both.index, 3);
  if (!touch) {
    await click("Edit finish Fillet 1");
    await preview(round(5));
    await browse("Y+ / Z+");
    await preview(2 * round(5) - 120000);
    await click("Remove Y+ / Z+");
    await radius.fill("8"); await preview(round(8));
    await field("Feature name").fill("Grip");
    await click("Apply Fillet"); await button("Edit finish Grip").waitFor();
    const edited = decode(await saved());
    assert.equal(finish(current(edited), f.target).size, 8);
    await click("Undo (Ctrl+Z)"); await button("Edit finish Fillet 1").waitFor();
    assert.deepEqual(current(decode(await saved())), current(both));
    await click("Redo (Ctrl+Y)"); await button("Edit finish Grip").waitFor();
    await click("Edit finish Chamfer 1");
    await field("Distance").fill("3"); await preview(round(8) - 450);
    await click("Apply Chamfer"); await button("Fillet").waitFor();
    await roundTrip(page);
  }
  assert.deepEqual(errors, []);
  assert.equal(await page.locator(".canvas-error").count(), 0);
  console.log(touch ? "Tablet" : "Desktop", "selective Fillet and Chamfer passed");
  await page.close();
}
