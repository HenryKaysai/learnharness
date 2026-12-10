#!/usr/bin/env bash
# Abre o LearnHarness com os dados em LH_DATA_DIR e, ao fechar, faz commit e push deles.
# Em outro PC: git clone git@github.com:HenryKaysai/learnharness-dados.git ~/learnharness-dados
# e crie um atalho .desktop com Exec=<este script> e Icon=<repo>/build/icon.png.
if [ -d "$HOME/.nvm/versions/node" ]; then
	export PATH="$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" | sort -V | tail -1)/bin:$PATH"
fi
export LH_DATA_DIR="${LH_DATA_DIR:-$HOME/learnharness-dados}"
log="$LH_DATA_DIR/../.learnharness-sync.log"

cd "$(dirname "$0")/.." && npm run desktop:dev

cd "$LH_DATA_DIR" || exit 1
{
	echo "== $(date -Iseconds)"
	git add -A
	if ! git diff --cached --quiet; then
		git commit -qm "Sessões de $(date '+%Y-%m-%d %H:%M')"
	fi
	git push -q origin main 2>&1 || notify-send "LearnHarness" "Falha ao enviar as sessões ao GitHub (veja ~/.learnharness-sync.log)"
} >> "$log" 2>&1
