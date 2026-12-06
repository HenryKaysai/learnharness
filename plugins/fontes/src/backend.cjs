"use strict";
// Fontes: lista e renderiza os materiais de uma pasta de estudo (somente leitura).
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFile, spawn } = require("node:child_process");

const DEFAULT_ROOT = path.join(os.homedir(), "Desktop", "PAA1");
const SOURCES = ["material/PAA1-slides/pdf", "material/PAA1-slides/prova1", "material/PAA1-slides/prova2",
	"material/PAA1-slides/lista1-frederico.pdf", "guia-exame/modulos", "guia-exame/prompts", "guia-exame/00-PLANO-reta-final.md", "guia-exame/00-PLANO.md", "guia-exame/lista-do-professor.md"];
const EXTENSIONS = new Set([".pdf", ".md", ".txt"]);
const MAX_TEXT = 512 * 1024;

const run = (command, args) => new Promise((resolve, reject) => {
	execFile(command, args, { encoding: "buffer", maxBuffer: 20 * 1024 * 1024, timeout: 30000 },
		(error, stdout) => error ? reject(new Error(`${command} falhou: ${error.message}`)) : resolve(stdout));
});

function groupOf(relative) {
	if (relative.includes("/prova") || relative.includes("lista1") || relative.includes("lista-do-professor")) return "Provas e listas";
	if (relative.includes("/pdf/")) return "Slides";
	if (relative.includes("/prompts/")) return "Prompts";
	return "Guias";
}

function createLibrary(dataDirectory) {
	const configFile = path.join(dataDirectory, "config.json");
	const root = () => {
		try { return JSON.parse(fs.readFileSync(configFile, "utf8")).root || DEFAULT_ROOT; }
		catch (error) { if (error.code === "ENOENT") return DEFAULT_ROOT; throw error; }
	};

	function list() {
		const base = root();
		const files = [];
		const add = (relative) => {
			const full = path.join(base, relative);
			let stat;
			try { stat = fs.lstatSync(full); } catch { return; }
			if (stat.isDirectory()) {
				for (const name of fs.readdirSync(full)) if (!name.startsWith(".")) add(`${relative}/${name}`);
			} else if (stat.isFile() && EXTENSIONS.has(path.extname(full).toLowerCase())) {
				files.push({ id: relative, name: path.basename(relative), group: groupOf(relative), path: full });
			}
		};
		SOURCES.forEach(add);
		files.sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name, "pt", { numeric: true }));
		return { root: base, files };
	}

	// Só abre o que a listagem oferece: nenhum caminho vindo da interface é usado direto.
	function find(id) {
		const file = list().files.find((item) => item.id === id);
		if (!file) throw new Error("Fonte desconhecida");
		return file;
	}

	return {
		list,
		setRoot(input) {
			const next = path.resolve(String(input?.root ?? "").trim());
			if (!fs.statSync(next).isDirectory()) throw new Error("Não é uma pasta");
			fs.mkdirSync(dataDirectory, { recursive: true });
			fs.writeFileSync(configFile, JSON.stringify({ root: next }));
			return list();
		},
		async read(input) {
			const file = find(input?.id);
			if (!file.name.toLowerCase().endsWith(".pdf")) {
				if (fs.statSync(file.path).size > MAX_TEXT) throw new Error("Arquivo de texto grande demais");
				return { kind: "text", text: fs.readFileSync(file.path, "utf8") };
			}
			const info = (await run("pdfinfo", [file.path])).toString("utf8");
			const pages = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1]);
			if (!pages) throw new Error("PDF sem páginas legíveis");
			const page = Math.min(pages, Math.max(1, Math.trunc(Number(input.page)) || 1));
			const png = await run("pdftoppm", ["-f", String(page), "-l", String(page), "-r", "110", "-png", "-singlefile", file.path]);
			return { kind: "pdf", page, pages, image: `data:image/png;base64,${png.toString("base64")}` };
		},
		open(input) {
			const child = spawn("xdg-open", [find(input?.id).path], { detached: true, stdio: "ignore" });
			child.on("error", () => {});
			child.unref();
			return { ok: true };
		},
	};
}

module.exports.createLibrary = createLibrary;
module.exports.activate = (ctx) => {
	const library = createLibrary(ctx.dataDirectory);
	ctx.handle("list", () => library.list());
	ctx.handle("setRoot", (input) => library.setRoot(input));
	ctx.handle("read", (input) => library.read(input));
	ctx.handle("open", (input) => library.open(input));
};
