const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createLibrary } = require("./src/backend.cjs");
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fontes-root-"));
  fs.mkdirSync(path.join(root, "slides"));
  fs.mkdirSync(path.join(root, ".oculta"));
  fs.writeFileSync(path.join(root, "guia.md"), "# Guia");
  fs.writeFileSync(path.join(root, "slides", "notas.txt"), "notas");
  fs.writeFileSync(path.join(root, "slides", "gabarito.md"), "x");
  fs.writeFileSync(path.join(root, ".oculta", "x.md"), "x");
  fs.writeFileSync(path.join(root, "imagem.png"), "x");
  const pdf = path.join(root, "slides", "aula1.pdf");
  execFileSync("sh", ["-c", `printf 'teste' | groff -Tps 2>/dev/null | ps2pdf - "${pdf}" 2>/dev/null || true`]);

  const lib = createLibrary(fs.mkdtempSync(path.join(os.tmpdir(), "fontes-data-")));
  const { files } = lib.setRoot({ root });
  const ids = files.map((f) => f.id);
  assert(ids.includes("guia.md") && ids.includes("slides/notas.txt"));
  assert(!ids.some((id) => id.includes("gabarito") || id.includes(".oculta") || id.endsWith(".png")));
  assert.equal(files.find((f) => f.id === "guia.md").group, path.basename(root));
  assert.equal(files.find((f) => f.id === "slides/notas.txt").group, "slides");
  assert.equal((await lib.read({ id: "guia.md" })).kind, "text");
  if (fs.existsSync(pdf) && fs.statSync(pdf).size) {
    const page = await lib.read({ id: "slides/aula1.pdf", page: 999 });
    assert.equal(page.page, page.pages);
    assert(page.image.startsWith("data:image/png;base64,"));
  }
  await assert.rejects(() => lib.read({ id: "../../.ssh/id_rsa" }));
  console.log("ok", files.length, "fontes");
})().catch((e) => { console.error(e); process.exit(1); });
