import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium, type Page } from "playwright-core";
import { current, decode, storageKey } from "../lib/model";

const url = `http://127.0.0.1:${Number(process.argv[2] ?? 3000)}`;
const archive = resolve("Archive", "phase26a");
await mkdir(archive, { recursive: true });
const dir = await mkdtemp(join(archive, "views-"));
console.log(dir);
const errors: string[] = [];
async function workflow(page: Page, touch: boolean) {
  page.setDefaultTimeout(18000);
  page.on("dialog", d => void d.accept());
  page.on("pageerror", e => errors.push(e.message));
  const button = (name: string) => page.getByRole("button", { name, exact: true }).and(page.locator("button:not(footer button)"));
  const click = (name: string) => touch ? button(name).tap() : button(name).click();
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const fill = (name: string, value: string | number) => field(name).fill(String(value));
  const raw = () => page.evaluate(key => localStorage.getItem(key)!, storageKey);
  const saved = async () => current(decode(await raw()));
  const ready = () => button("Revolve").and(page.locator(":enabled")).waitFor();
  const capture = async (id: string) => {
    await page.mouse.move(2, 2);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await page.locator(".canvas-error").count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: join(dir, `${touch ? "tablet" : "desktop"}-${id}.png`), animations: "disabled" });
  };
  const fresh = async () => {
    await click("Project menu");
    await page.locator(".menu").getByRole("button", { name: "New project" }).click();
    await page.locator(".empty").waitFor();
  };
  const draw = async (r: number, R: number, y: number, h: number) => {
    await click("Create Sketch");
    await page.getByRole("button", { name: /^XY/ }).click();
    await page.locator("svg.sheet").waitFor();
    await click("Center rectangle");
    await fill("Center X", (r + R) / 2); await fill("Center Y", y + h / 2);
    await fill("Width", R - r); await fill("Height", h);
    await click("Add center rectangle");
    await page.getByText("1 closed", { exact: true }).waitFor();
    await click("Finish Sketch");
    await ready();
  };
  const volume = async (v: number) => {
    if (touch) return;
    await page.locator(".right").getByText(`${v.toLocaleString("en", { maximumSignificantDigits: 8 })} mm³`,
      { exact: true }).first().waitFor();
  };
  const begin = async (operation = "New Body") => {
    await click("Revolve");
    await field("Revolve axis").selectOption("vertical");
    await click(operation);
  };
  const apply = async () => {
    const before = decode(await raw());
    await click("Apply revolve");
    await ready();
    assert.equal(decode(await raw()).index, before.index + 1);
  };
  const angle = (value: number) => fill("Revolve angle", value);
  const direction = page.getByRole("combobox", { name: "Direction", exact: true });
  await page.goto(url);
  await page.locator(".loading").waitFor({ state: "hidden" });
  await fresh();
  await draw(0, 20, 0, 50);
  await begin();
  await field("Revolve axis").selectOption("horizontal");
  await direction.selectOption("symmetric");
  await angle(120);
  await button("Apply revolve").and(page.locator(":enabled")).waitFor();
  await direction.selectOption("forward");
  await field("Revolve axis").selectOption("vertical");
  await angle(360);
  await button("Apply revolve").and(page.locator(":enabled")).waitFor();
  await capture("cylinder");
  await apply();
  await volume(20000 * Math.PI);
  assert.equal((await saved()).parts[0].shape.kind, "Revolution");
  if (!touch) {
    await draw(18, 25, 5, 5);
    await begin("Join");
    await apply();
    await volume(21125 * Math.PI);
    await draw(18, 22, 20, 3);
    await begin("Cut");
    await apply();
    await volume(20897 * Math.PI);
    await capture("groove");
    const cut = (await saved()).features.at(-1)!;
    assert.equal(cut.kind, "turn");
    await click(`Edit feature ${cut.name}`);
    await click("Join"); await apply();
    await volume((21125 + (22 ** 2 - 20 ** 2) * 3) * Math.PI);
    const changed = (await saved()).features.at(-1)!;
    assert.equal(changed.target, cut.target);
    await click("Undo (Ctrl+Z)"); await ready(); await volume(20897 * Math.PI);
    await draw(28, 30, 12, 2);
    const before = await raw();
    await begin("Cut");
    await page.getByText(/misses the target/).first().waitFor();
    assert.ok(await button("Apply revolve").isDisabled());
    await capture("invalid");
    await click("Cancel");
    await ready();
    assert.equal(await raw(), before);
  }
  await fresh();
  await draw(10, 20, 0, 40);
  await begin();
  await apply();
  await volume(12000 * Math.PI);
  const full = await raw();
  const name = (await saved()).parts[0].name;
  const edit = async () => {
    if (touch && await button("Open explorer").isVisible()) await click("Open explorer");
    await click(`Edit revolve ${name}`);
  };
  await edit();
  await angle(20); await angle(175); await angle(0);
  assert.ok(await button("Apply revolve").isDisabled());
  await angle(90);
  await button("Apply revolve").and(page.locator(":enabled")).waitFor();
  await capture("quarter");
  assert.equal(await raw(), full);
  await click("Cancel"); await ready();
  assert.equal(await raw(), full);
  await edit(); await angle(90); await apply();
  await volume(3000 * Math.PI);
  await click("Parameters"); await click("New parameter");
  await fill("Parameter name", "Sector");
  await field("Quantity").selectOption("angle");
  await field("Parameter type").selectOption("expression");
  await field("Display unit").selectOption("rad");
  await fill("Expression", "360 deg / 2");
  await click("Apply"); await ready();
  const sector = (await saved()).parameters[0];
  await edit();
  await field("Angle parameter").selectOption(sector.id);
  assert.ok(Math.abs(Number(await field("Revolve angle").inputValue()) - Math.PI) < 1e-10);
  assert.ok(await field("Revolve angle").isDisabled());
  await button("Apply revolve").and(page.locator(":enabled")).waitFor();
  await capture("linked");
  await apply();
  await volume(6000 * Math.PI);
  assert.equal((await saved()).bindings[0].parameter, sector.id);
  await click("Undo (Ctrl+Z)"); await ready(); await volume(3000 * Math.PI);
  await click("Redo (Ctrl+Y)"); await ready(); await volume(6000 * Math.PI);
  await edit();
  await field("Angle parameter").selectOption("");
  assert.equal(Number(await field("Revolve angle").inputValue()), 180);
  await direction.selectOption("reverse");
  await apply();
  assert.equal((await saved()).bindings.length, 0);
  await volume(6000 * Math.PI);
  const shaft = "LuBan-Drive-Shaft-V1.luban";
  const open = async (buffer: Buffer) => {
    await page.locator("input[type=file]").setInputFiles({ name: shaft, mimeType: "application/json", buffer });
    await page.waitForFunction(([key, id]) => JSON.parse(localStorage.getItem(key) ?? "{}").projectId === id,
      [storageKey, decode(buffer.toString()).projectId]);
    await ready();
    assert.deepEqual(decode(await raw()), decode(buffer.toString()));
  };
  await open(await readFile(join(archive, shaft)));
  const download = page.waitForEvent("download");
  await page.getByTitle("Download native .luban project").click();
  const chunks: Buffer[] = [];
  for await (const chunk of await (await download).createReadStream()) chunks.push(Buffer.from(chunk));
  await fresh();
  await open(Buffer.concat(chunks));
  await field("Camera view").selectOption("Isometric");
  await click("Toggle 10 mm grid (G)");
  if (!touch) await click(`Select output ${(await saved()).parts[0].name}`);
  await capture("shaft");
  console.log(touch ? "Tablet" : "Desktop", "Revolve workflow and native shaft round trip passed");
}

const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
try {
  for (const touch of [false, true]) {
    const viewport = touch ? { width: 820, height: 1024 } : { width: 1600, height: 1000 };
    const page = await browser.newPage({ viewport, hasTouch: touch });
    try { await workflow(page, touch); }
    catch (error) { console.error((await page.locator("body").innerText()).slice(-1100)); throw error; }
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
