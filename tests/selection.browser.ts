import assert from "node:assert/strict";
import type { Browser } from "playwright-core";
import { addBody, box, commit, current, encode, storageKey, zero } from "../lib/model";
import { blank } from "../lib/sample";

export async function selection(browser: Browser, url: string, touch = false) {
  const page = await browser.newPage({ viewport: touch ? { width: 820, height: 1024 } : { width: 1440, height: 900 }, hasTouch: touch });
  const errors: string[] = [];
  page.on("pageerror", error => { console.error(error.message); errors.push(error.message); });
  page.setDefaultTimeout(12000);
  const doc = blank();
  const part = { id: "block", name: "Stock", group: "Bodies", position: zero, rotation: zero,
    visible: true, material: "Aluminum", shape: box(100, 60, 20) } as const;
  const text = encode(commit(doc, "Block", addBody(current(doc), part)));
  await page.addInitScript(([key, text]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, text);
  }, [storageKey, text]);
  await page.goto(url);
  await page.getByText("Saved locally", { exact: true }).waitFor({ state: "attached" });
  await page.locator(".loading").waitFor({ state: "hidden" });
  const mode = page.getByLabel("Selection mode");
  const camera = page.getByLabel("Camera view");
  const status = page.locator(".pick-status");
  const wait = (label: string) => status.filter({ hasText: label }).waitFor();
  const canvas = page.locator(".viewport canvas");
  await camera.selectOption("Top");
  await mode.selectOption("face");
  await page.waitForFunction(() => document.querySelector(".compass g:only-child")?.textContent === "TOP");
  const rect = await canvas.boundingBox();
  assert.ok(rect);
  const scale = Math.min(rect.width, rect.height) / (Math.hypot(100, 60, 20) * 1.25);
  const at = (x: number, y: number) => ({ x: rect.width / 2 + x * scale, y: rect.height / 2 - 31 - y * scale });
  const pick = async (x: number, y: number) => {
    const position = at(x, y);
    if (touch) await canvas.tap({ position });
    else await canvas.click({ position });
  };
  if (!touch) {
    const start = performance.now();
    await canvas.hover({ position: at(0, 0) });
    await wait("Hover: Stock · face");
    console.log("Face hover to feedback including Playwright ms", Math.round(performance.now() - start));
  }
  const start = performance.now();
  await pick(0, 0); await wait("1 selected · Stock");
  console.log("Face click to selection including Playwright ms", Math.round(performance.now() - start));
  if (!touch) {
    await page.getByText("6,000 mm²", { exact: true }).waitFor();
    await page.getByText("Role: Z+", { exact: true }).waitFor();
  }
  const enter = performance.now();
  if (touch) {
    await page.getByRole("button", { name: "Create Sketch", exact: true }).tap();
    await page.getByRole("dialog").getByRole("button", { name: /Create Sketch on Face/ }).tap();
  } else await page.getByRole("button", { name: "Create Sketch on Face", exact: true }).click();
  const outline = page.locator('[aria-label="Supporting face boundaries"] polyline');
  await outline.nth(3).waitFor({ state: "attached" });
  await page.waitForFunction(() => document.querySelector("svg.sheet > circle")?.getAttribute("cx") !== "0");
  console.log("Face sketch to four displayed edges including Playwright ms", Math.round(performance.now() - enter));
  assert.equal(await outline.count(), 4);
  assert.equal(await page.locator("[data-entity]").count(), 0);
  await page.getByRole("button", { name: "Circle", exact: true }).click();
  await page.getByLabel("Radius", { exact: true }).fill("10");
  await page.getByRole("button", { name: "Add circle" }).click();
  await page.locator(".ink.circle").waitFor();
  if (touch && process.env.TABLET_FACE_SCREENSHOT) await page.screenshot({ path: process.env.TABLET_FACE_SCREENSHOT });
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.waitForFunction(() => document.querySelector(".compass g:only-child")?.textContent === "TOP");
  assert.equal(await camera.inputValue(), "Top");
  await mode.selectOption("edge");
  await pick(0, 30); await wait("1 selected");
  if (!touch) await page.getByText("100 mm", { exact: true }).waitFor();
  await mode.selectOption("vertex");
  await pick(-50, 30); await wait("1 selected");
  if (!touch) await page.getByText("-50, 30, 10", { exact: true }).first().waitFor();
  if (touch) await page.getByRole("button", { name: "Multi", exact: true }).tap();
  else await page.keyboard.down("Shift");
  await pick(50, 30); await wait("2 selected");
  if (!touch) await page.getByText("World distance: 100 mm", { exact: true }).waitFor();
  await pick(50, 30); await wait("1 selected");
  if (!touch) await page.keyboard.up("Shift");
  await pick(0, 40); await wait("Pick a vertex");
  assert.equal(await page.evaluate(key => localStorage.getItem(key), storageKey), text);
  if (!touch) {
    await mode.selectOption("face"); await pick(0, 0); await wait("1 selected");
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
    await click("Create Sketch on Face"); await click("Circle");
    await page.getByLabel("Radius", { exact: true }).fill("10");
    await click("Add circle"); await page.locator(".ink.circle").waitFor();
    await click("Finish Sketch"); await click("Edit Sketch 1");
    await click("Select"); await click("Show entity list"); await click("1. circle");
    assert.equal(Number(await page.getByLabel("Radius", { exact: true }).inputValue()), 10);
    await click("Cancel");
  }
  assert.equal(await page.locator(".canvas-error").count(), 0);
  assert.deepEqual(errors, []);
  console.log(`${touch ? "Tablet" : "Desktop"}: face, edge, vertex, multi-toggle and history isolation passed`);
  await page.close();
}
