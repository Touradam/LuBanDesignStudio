import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { OcctKernel } from "occt-wasm";
import { decode, encode } from "../lib/model";
import { Enclosure } from "./enclosure.fixture";
import { evaluator } from "./finish.fixture";

const kernel = await OcctKernel.init(), engine = evaluator(kernel);
try {
  const { doc, project } = await Enclosure.build(engine);
  const text = encode(doc);
  assert.deepEqual(decode(text), doc);
  await engine.verifyHistory(doc);
  const scene = await engine.build(project);
  assert.equal(kernel.shapeCount, 0);
  const dir = resolve("Archive", "phase25e-validation");
  await mkdir(dir, { recursive: true });
  for (let i = 1; ; i++) {
    const path = resolve(dir, `LuBan-Electronic-Enclosure-V1${i === 1 ? "" : `-${i}`}.luban`);
    try {
      await writeFile(path, text, { flag: "wx" });
      console.log(path);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
  console.log("Bytes", Buffer.byteLength(text), "single snapshot bytes",
    Buffer.byteLength(encode({ ...doc, revisions: [doc.revisions[doc.index]], index: 0 })),
    "revisions", doc.revisions.length, "features", project.features.length, "sketches", project.sketches.length,
    "constraints", project.sketches.flatMap(s => s.constraints).length);
  for (const [id, { volume, topology: t }] of scene)
    console.log(id, "mm³", volume, "faces/edges/vertices", t.face.length, t.edge.length, t.vertex.length);
} finally { engine.dispose(); kernel[Symbol.dispose](); }
