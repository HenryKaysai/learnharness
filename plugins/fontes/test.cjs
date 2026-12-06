const assert = require("node:assert");
const os = require("node:os");
const path = require("node:path");
const { createLibrary } = require("./src/backend.cjs");
(async () => {
  const lib = createLibrary(path.join(os.tmpdir(), "fontes-test-sem-config"));
  const { files } = lib.list();
  const groups = {};
  for (const f of files) groups[f.group] = (groups[f.group] || 0) + 1;
  console.log(groups);
  assert(!files.some((f) => f.id.includes("gabarito")));
  const pdf = files.find((f) => f.name === "aula1-intro.pdf");
  const page = await lib.read({ id: pdf.id, page: 999 });
  assert.equal(page.page, page.pages);
  assert(page.image.startsWith("data:image/png;base64,"));
  assert.equal((await lib.read({ id: files.find((f) => f.group === "Guias").id })).kind, "text");
  await assert.rejects(() => lib.read({ id: "../../.ssh/id_rsa" }));
  console.log("ok", files.length, "fontes");
})().catch((e) => { console.error(e); process.exit(1); });
