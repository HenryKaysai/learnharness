const el = (tag, props = {}, ...children) => {
	const node = Object.assign(document.createElement(tag), props);
	node.append(...children);
	return node;
};

// Devolve true se copiou; se não, deixa o texto selecionado numa caixa para Ctrl+C.
async function copy(text, box) {
	box.replaceChildren();
	try { await navigator.clipboard.writeText(text); return true; } catch {}
	const area = el("textarea", { value: text, readOnly: true, rows: 6, ariaLabel: "Texto para copiar" });
	box.append(area);
	area.focus();
	area.select();
	if (document.execCommand("copy")) { box.replaceChildren(); return true; }
	return false;
}

function mountLibrary(ctx, container, signal) {
	const selected = new Set();
	let files = [];
	const status = el("p", { className: "fontes-status", role: "status" });
	const toolbar = el("div", { className: "fontes-toolbar" });
	const manual = el("div", { className: "fontes-manual" });
	const list = el("div", { className: "fontes-list" });
	const reader = el("div", { className: "fontes-reader" });
	const root = el("div", { className: "fontes" }, toolbar, status, manual, el("div", { className: "fontes-columns" }, list, reader));
	container.append(root);

	const copyOr = async (text, done) => {
		status.textContent = await copy(text, manual) ? done : "Cópia automática bloqueada: o texto está selecionado abaixo, aperte Ctrl+C.";
	};
	const guard = async (work) => {
		try { await work(); } catch (error) { if (!signal.aborted) status.textContent = `Erro: ${error.message}`; }
	};
	const button = (parent, label, onClick) => {
		const holder = el("span");
		parent.append(holder);
		ctx.ui.mountButton(holder, { label, onClick: () => guard(onClick) }, { signal });
	};

	button(toolbar, "Copiar caminhos marcados", async () => {
		const chosen = files.filter((file) => selected.has(file.id));
		if (!chosen.length) { status.textContent = "Marque ao menos um arquivo."; return; }
		await copyOr(chosen.map((file) => file.path).join("\n") + "\n", `${chosen.length} caminho(s) copiado(s). Cole na conversa com Ctrl+V.`);
	});
	button(toolbar, "Limpar marcas", () => { selected.clear(); render(); status.textContent = ""; });
	button(toolbar, "Atualizar", load);

	async function show(file, page = 1) {
		status.textContent = "Carregando…";
		const result = await ctx.call("read", { id: file.id, page });
		if (signal.aborted) return;
		status.textContent = "";
		reader.replaceChildren(el("h3", { textContent: file.name }));
		const actions = el("div", { className: "fontes-toolbar" });
		reader.append(actions);
		if (result.kind === "pdf") {
			button(actions, "← Anterior", () => show(file, result.page - 1));
			const input = el("input", { type: "number", min: 1, max: result.pages, value: result.page, ariaLabel: "Página" });
			input.addEventListener("change", () => guard(() => show(file, Number(input.value))), { signal });
			actions.append(input, el("span", { textContent: `de ${result.pages}` }));
			button(actions, "Próxima →", () => show(file, result.page + 1));
			button(actions, "Abrir no leitor do sistema", () => ctx.call("open", { id: file.id }));
			reader.append(el("img", { src: result.image, alt: `${file.name}, página ${result.page}` }));
		} else {
			button(actions, "Copiar texto", async () => {
				await copyOr(result.text, "Texto copiado.");
			});
			reader.append(el("pre", { textContent: result.text }));
		}
	}

	function render() {
		list.replaceChildren();
		for (const group of ["Slides", "Provas e listas", "Guias", "Prompts"]) {
			const items = files.filter((file) => file.group === group);
			if (!items.length) continue;
			list.append(el("h3", { textContent: group }));
			for (const file of items) {
				const box = el("input", { type: "checkbox", checked: selected.has(file.id), ariaLabel: `Marcar ${file.name}` });
				box.addEventListener("change", () => box.checked ? selected.add(file.id) : selected.delete(file.id), { signal });
				const open = el("button", { type: "button", className: "fontes-name", textContent: file.name });
				open.addEventListener("click", () => guard(() => show(file)), { signal });
				list.append(el("div", { className: "fontes-row" }, box, open));
			}
		}
	}

	async function load() {
		const result = await ctx.call("list");
		if (signal.aborted) return;
		files = result.files;
		render();
		status.textContent = files.length ? "" : `Nenhuma fonte encontrada em ${result.root}. Ajuste a pasta nas configurações do plugin.`;
	}

	guard(load);
	return () => root.remove();
}

export function activate(ctx) {
	ctx.registerView({ id: "fontes", name: "Fontes", mount: (container, signal) => mountLibrary(ctx, container, signal) });
	ctx.registerAction({ id: "abrir", name: "Fontes", run: () => ctx.app.openView("fontes") });
	ctx.placeAction({ id: "sidebar", actionId: "abrir", location: "sidebar" });

	// Dentro da sessão o painel cobre a conversa, sem sair dela.
	ctx.registerAction({
		id: "na-sessao",
		name: "Fontes",
		run(context) {
			const props = { title: "Fontes", background: "opaque", content: (content, signal) => mountLibrary(ctx, content, signal) };
			if (context.surfaceTarget) ctx.ui.openSurface(context.surfaceTarget, props, { signal: ctx.signal });
			else ctx.ui.openSurface(props, { signal: ctx.signal });
		},
	});
	ctx.placeAction({ id: "topo", actionId: "na-sessao", location: "top-bar", sessions: ["teaching", "practice"] });

	ctx.registerSettings((container, signal) => {
		const input = el("input", { type: "text", ariaLabel: "Pasta de estudo", style: "width:100%" });
		const status = el("p", { role: "status" });
		const save = el("button", { type: "button", textContent: "Salvar pasta" });
		save.addEventListener("click", async () => {
			try { const result = await ctx.call("setRoot", { root: input.value }); status.textContent = `${result.files.length} fontes encontradas.`; }
			catch (error) { status.textContent = `Erro: ${error.message}`; }
		}, { signal });
		container.append(el("label", { textContent: "Pasta de estudo" }), input, save, status);
		ctx.call("list").then((result) => { input.value = result.root; });
		return () => container.replaceChildren();
	});
}
