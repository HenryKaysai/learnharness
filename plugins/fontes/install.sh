#!/bin/sh
# Copia o plugin para a pasta de plugins da comunidade. Uso: ./install.sh [pasta-de-dados]
set -e
here=$(cd "$(dirname "$0")" && pwd)
data=${1:-"$here/../../data"}
dest="$data/plugins/fontes/dist"
mkdir -p "$dest"
cp "$here/manifest.json" "$here/src/main.js" "$here/src/backend.cjs" "$here/src/styles.css" "$dest/"
echo "Instalado em $dest"
