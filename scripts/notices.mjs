import { mkdir, readFile, writeFile } from "node:fs/promises";

const files = ["SOURCE.txt", "LICENSE-MIT", "LICENSE-APACHE", "LICENSE_LGPL_21.txt",
  "OCCT_LGPL_EXCEPTION.txt", "LICENSE_RAPIDJSON.txt"];
const texts = await Promise.all(files.map(file => readFile(`node_modules/occt-wasm/${file}`, "utf8")));
await mkdir("public", { recursive: true });
await writeFile("public/kernel-notices.txt", texts.join("\n\n"));
