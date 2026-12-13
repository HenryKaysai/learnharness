<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/lh_banner_dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/lh_banner_light.png">
    <img src="docs/assets/lh_banner_light.png" alt="LearnHarness" width="640">
  </picture>
</p>

<p align="center"><strong>An agent harness for learning.</strong></p>

---

# Este fork (HenryKaysai/learnharness)

Fork pessoal do [LearnHarness](https://github.com/amosblomqvist/learnharness) para estudar em dois computadores (casa e trabalho). As mudanças abaixo estão na branch `grafo-por-area`. O restante deste README é o original do projeto.

- [O que há de novo](#o-que-há-de-novo)
- [Como iniciar o app](#como-iniciar-o-app)
- [Configurar um computador novo](#configurar-um-computador-novo)
- [Adicionar fontes (PDFs, slides, provas)](#adicionar-fontes-pdfs-slides-provas)
- [Ditado: modelo local e Deepgram](#ditado-modelo-local-e-deepgram)

## O que há de novo

| Novidade | Em uma frase |
|---|---|
| [Grafo por área de conhecimento](#1-grafo-por-área-de-conhecimento) | Cada nó tem uma área; o grafo vira ilhas coloridas, uma por área. |
| [Dados em um repositório separado](#2-dados-em-um-repositório-separado-e-sincronização-automática) | Sessões, grafo e fontes ficam num repo à parte e sincronizam sozinhos ao abrir e fechar o app. |
| [Plugin Fontes](#3-plugin-fontes) | Lista os PDFs, Markdown e TXT da sua pasta de estudo, agrupados por matéria, para colar na conversa. |
| [Ditado local](#4-ditado-local-faster-whisper) | O ditado usa o modelo faster-whisper no seu computador, sem enviar áudio a ninguém. |
| [Ditado em tempo real](#5-ditado-em-tempo-real) | O texto aparece no campo enquanto você fala, com o modelo local e com o Deepgram. |
| [Token do Deepgram mais robusto](#6-token-do-deepgram-mais-robusto) | Limite de tempo e nova tentativa quando a rede engasga. |
| [Prompts de estudo e gabaritos](#7-prompts-de-estudo-e-gabaritos) | Convenção para guardar um prompt de estudo dirigido e o gabarito de cada prova. |
| CI removido | O workflow `ci.yml` foi retirado do fork. |

### 1. Grafo por área de conhecimento

**O que faz.** Antes, o grafo agrupava os nós pela sessão em que nasceram. Agora cada nó tem um campo `area` (texto livre) e o grafo se separa em **ilhas**, uma por área, cada uma com sua **cor** e com o nome da área escrito sobre ela. Nós antigos sem área aparecem na ilha **"Sem área"**.

**Como funciona.**
- Ao extrair conhecimento de uma conversa, o agente escolhe a área de cada proposição (por exemplo "Teoria dos grafos" ou "Genética e evolução"). Ele recebe a lista das áreas que já existem no grafo e é instruído a **reaproveitar esses nomes** em vez de inventar variações.
- A área é gravada na primeira linha do nó em `graph/nodes.jsonl` e nunca muda depois.
- A partição por área vale tanto para a imagem do grafo quanto para o cálculo de posições (cada ilha é puxada para o seu centro).
- Para dar área a nós já existentes, edite a primeira linha de cada nó em `graph/nodes.jsonl` e acrescente `"area": "Nome da área"`. Depois recalcule as posições, apagando `graph/positions.json` com o app fechado.

Código: `src/core/session-clusters.ts` (partição por área), `src/core/graph.ts` e `src/agent/subagents/extraction.ts` (campo `area` e instrução ao agente).

### 2. Dados em um repositório separado e sincronização automática

**O que faz.** Tudo o que é seu (conversas, grafo, configurações, fontes) fica num repositório próprio, `learnharness-dados`, separado do código. Assim os dois computadores enxergam os mesmos dados.

**Como funciona.**
- A variável de ambiente `LH_DATA_DIR` aponta para a pasta dos dados. O app lê e grava tudo ali.
- O script [`scripts/launch-desktop.sh`](scripts/launch-desktop.sh) faz o ciclo completo:
  1. `git pull --rebase --autostash` na pasta de dados (traz o que o outro computador fez);
  2. abre o app (`npm run desktop:dev`);
  3. quando você **fecha o app**, faz `git add -A`, commit ("Sessões de AAAA-MM-DD HH:MM") e `git push`.
- Se o pull ou o push falhar, aparece uma notificação (`notify-send`). O log do envio fica em `~/.learnharness-sync.log`.
- Por padrão a pasta de dados é `learnharness-dados`, **ao lado** da pasta do código. Para usar outro lugar, defina `LH_DATA_DIR` antes de abrir.

Atenção: não abra o app nos dois computadores ao mesmo tempo, porque os dois escreveriam nos mesmos arquivos e o git pode gerar conflito.

### 3. Plugin Fontes

**O que faz.** Mostra, num painel do app, todos os arquivos **PDF, Markdown e TXT** da pasta `<LH_DATA_DIR>/fontes`, agrupados por subpasta (uma subpasta por matéria). Dá para ver as páginas dos PDFs, marcar arquivos e **copiar os caminhos** marcados para colar na conversa, para o agente ler.

**Detalhes.**
- Qualquer arquivo cujo caminho contenha `gabarito` **não é listado**, para você não ver a resposta sem querer (o agente ainda consegue ler se você mandar o caminho).
- Sem `LH_DATA_DIR`, a pasta padrão é `~/Desktop/PAA1`.
- Requer `pdfinfo` e `pdftoppm` (pacote `poppler-utils`) e `xdg-open`, no Linux.
- Instalação e ativação: veja [Adicionar fontes](#adicionar-fontes-pdfs-slides-provas).

Código: [`plugins/fontes/`](plugins/fontes/).

### 4. Ditado local (faster-whisper)

**O que faz.** O botão **Dictate** transcreve a sua voz com o modelo **faster-whisper `small`** (o mesmo do Clips AI), rodando no seu computador, na GPU quando existe. Nenhum áudio sai da máquina e funciona sem internet depois do primeiro uso.

**Como funciona.**
- Ao apertar Dictate, o app pergunta ao servidor se o modelo local está disponível (`/api/stt/local`). Se estiver, usa ele; se não, **cai sozinho no Deepgram** (veja a [seção de ditado](#ditado-modelo-local-e-deepgram)).
- O servidor mantém um processo Python carregado (`scripts/stt-worker.py`) e fala com ele por stdin/stdout. O modelo carrega **no primeiro Dictate** (uns 2 s) e fica na memória até você fechar o app.
- Usa o idioma configurado no app (em Settings, na linha **Language** do ditado, por exemplo `pt-BR`). Se faltar memória de vídeo, recarrega o modelo na CPU.

Código: `scripts/stt-worker.py`, `src/server/local-stt.ts`, `app/api/stt/local/` e `app/api/stt/transcribe/`.

### 5. Ditado em tempo real

**O que faz.** Enquanto você fala, o texto vai aparecendo **direto no campo de mensagem** (na home e no chat), e não só ao parar. Funciona com o modelo local e com o Deepgram. Ao parar, a versão final **substitui** a provisória, sem duplicar.

**Como funciona.**
- **Modelo local:** a cada 1,5 s o trecho que ainda está aberto é transcrito de novo, então o texto já mostrado pode ser reescrito de leve enquanto você fala. Uma pausa de cerca de 1 s (ou 25 s de fala contínua) fecha o trecho, e ele não muda mais.
- **Deepgram:** o app liga `interim_results` e mostra o texto provisório do próprio serviço, palavra por palavra.
- O campo mostra "o que estava escrito antes + o que você está falando". **Se você digitar no campo durante o ditado, o que digitou nesse intervalo é sobrescrito.**
- O tempo real vale só para o campo principal da home e do chat. O ditado dentro das perguntas do agente, do Practice, da conversa lateral e dos plugins continua entregando o texto ao parar.

### 6. Token do Deepgram mais robusto

O app pede ao Deepgram um token de curta duração antes de gravar. Quando a rede engasgava, o botão ficava travado por dezenas de segundos. Agora cada tentativa desiste após **5 s** e o app tenta **uma vez mais** antes de mostrar o erro. Erros de resposta do Deepgram (chave inválida, sem permissão) não são repetidos. Código: `app/api/stt/token/route.ts`.

### 7. Prompts de estudo e gabaritos

Convenção usada em `fontes/<Matéria>/`:
- `Prompt de estudo - <assunto>.md`: um prompt para colar numa **sessão de ensino**; ele manda o agente ensinar as ideias necessárias para você mesmo responder as questões do estudo dirigido, uma de cada vez.
- `gabarito/Gabarito - <assunto>.md`: as respostas esperadas, no estilo da prova. O prompt de estudo referencia o gabarito pelo caminho. Como o caminho contém `gabarito`, o plugin Fontes não o lista.

## Como iniciar o app

**Pré-requisitos:** Node.js (a versão usada aqui é a 26), Git e, para o ditado local, o ambiente Python descrito [abaixo](#ditado-modelo-local-e-deepgram).

**Primeira vez, na pasta do código:**

```bash
npm ci
npm run plugins:setup
```

**Abrir o app com sincronização dos dados** (recomendado; faz pull ao abrir e commit/push ao fechar):

```bash
./scripts/launch-desktop.sh
```

**Abrir só o app, sem sincronizar:**

```bash
LH_DATA_DIR=/caminho/para/learnharness-dados npm run desktop:dev
```

**Só o servidor no navegador** (sem janela Electron), em `http://localhost:3000`:

```bash
LH_DATA_DIR=/caminho/para/learnharness-dados npm run dev
```

Na primeira abertura, o servidor de desenvolvimento compila a página inicial e a janela pode levar de 20 a 30 segundos para aparecer. Se a janela do Electron não abrir, rode primeiro `npm run dev`, abra `http://localhost:3000` uma vez e tente de novo.

**Atalho no menu (Linux).** Crie `~/.local/share/applications/learnharness-fork.desktop`:

```ini
[Desktop Entry]
Type=Application
Name=LearnHarness
Exec=/caminho/para/learnharness/scripts/launch-desktop.sh
Icon=/caminho/para/learnharness/build/icon.png
Terminal=false
```

**Chaves e modelos.** Em Settings, escolha os modelos e cadastre as chaves dos provedores que for usar (veja [Getting started](docs/getting-started.md)). A chave do Deepgram é opcional se o ditado local estiver funcionando.

## Configurar um computador novo

1. Clone o código e os dados **lado a lado**:

   ```bash
   git clone git@github.com:HenryKaysai/learnharness.git
   git clone git@github.com:HenryKaysai/learnharness-dados.git
   cd learnharness
   git checkout grafo-por-area
   npm ci && npm run plugins:setup
   ```

2. Garanta que o `git push` funciona sem pedir senha (chave SSH cadastrada no GitHub) e que o Git conhece seu nome e e-mail.
3. Instale o plugin Fontes e ative-o: veja a próxima seção.
4. (Opcional) Monte o ambiente do [ditado local](#ditado-modelo-local-e-deepgram).
5. Abra com `./scripts/launch-desktop.sh` (ou pelo atalho).

## Adicionar fontes (PDFs, slides, provas)

**Instalar o plugin uma vez em cada computador:**

```bash
cd learnharness
plugins/fontes/install.sh ../learnharness-dados
sudo apt install poppler-utils      # pdfinfo e pdftoppm, se ainda não tiver
```

Depois abra o app e ative o plugin em **Settings → Community plugins**.

**Adicionar material:** copie os arquivos para `learnharness-dados/fontes/<Matéria>/`, por exemplo:

```
fontes/
  Bioinformática Geral/
    Aulas/Aula 1.pdf
    Tarefas/Tarefa 1.pdf
    Prompt de estudo - Estudo dirigido Prova 2.md
    gabarito/Gabarito - Estudo dirigido Prova 2.md
  Algoritmos e Programação/
    Slides/...
```

- Só PDF, Markdown e TXT aparecem na lista, e as subpastas viram grupos.
- Arquivos muito grandes (mais de uns 50 MB) pesam no repositório de dados; prefira deixá-los de fora.
- O que estiver em `gabarito/` (ou com `gabarito` no caminho) fica escondido do painel.
- Os arquivos novos seguem para o outro computador no próximo fechamento do app (commit e push automáticos).

**Usar numa sessão:** no painel Fontes, marque os arquivos, copie os caminhos e cole na conversa de ensino.

## Ditado: modelo local e Deepgram

O ditado usa, nesta ordem: **1)** o modelo local, se o ambiente Python existir; **2)** o Deepgram, caso contrário.

### Modelo local

Precisa de um ambiente Python com `faster-whisper` e `numpy`. Por padrão o app procura o interpretador em `~/clipsai-env/bin/python`.

```bash
python3 -m venv ~/clipsai-env
~/clipsai-env/bin/pip install faster-whisper numpy
```

- **GPU NVIDIA (opcional):** instale também as bibliotecas CUDA 12 em pip (`nvidia-cublas-cu12` e `nvidia-cudnn-cu12`). O app descobre sozinho as pastas `nvidia/*/lib` desse ambiente. Sem GPU, roda na CPU.
- **Outro ambiente ou modelo:** `LH_STT_PYTHON=/caminho/do/python` escolhe o interpretador e `LH_STT_MODEL=small` (padrão) escolhe o tamanho do modelo (`base`, `medium`, `large-v2`...).
- **Primeira vez:** o modelo é baixado do Hugging Face uma única vez (~480 MB para o `small`) e fica em cache.
- **Idioma:** em Settings, na linha **Language** do ditado, escolha o idioma (por exemplo Português do Brasil). O valor é gravado em `settings.json` como `"dictation": {"language": "pt-BR"}`; como esse arquivo vive no repositório de dados, vale nos dois computadores.

### Deepgram (reserva)

Usado quando não há ambiente local. Crie uma chave em [console.deepgram.com](https://console.deepgram.com/) com papel **Member ou superior** e cadastre em **Settings → Keys → Deepgram**. O áudio vai direto do app ao Deepgram com um token de curta duração.

### Problemas comuns

- **Nada é transcrito:** confira o idioma (Language) do ditado em Settings e se o microfone tem permissão. O texto de erro aparece no lugar do botão.
- **"Local transcription stopped":** o processo Python caiu; veja se `~/clipsai-env/bin/python -c "import faster_whisper"` funciona.
- **Erro de memória de vídeo:** o app já recarrega o modelo na CPU sozinho; feche outros programas que usam a GPU para voltar à GPU.

---


<p align="center">
  <a href="https://learnharness.ai">Download</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="https://github.com/amosblomqvist/learnharness/issues">Issues</a> ·
  <a href="https://discord.gg/5tCHHQEB2e">Discord</a>
</p>

LearnHarness uses AI agents to plan and teach lessons from your current understanding to your goal. It builds a detailed picture of what you understand and how you reason. That picture is updated as you learn.

Instead of just giving you an explanation, it uses your answers and thinking to decide what you need next. Teaching builds understanding one reasoning step at a time. Practice makes it usable. A persistent knowledge graph carries it across sessions.

![LearnHarness teaching session](docs/assets/teaching-session.png)

## How it works

1. **Measure.** Before teaching, the agent finds where your understanding ends on each part the lesson depends on. Your answers, confidence, and thinking show it where to start.
2. **Plan.** It works out a dependency map from that starting point to your goal. You can see the plan, and the lesson adapts when your understanding turns out different.
3. **Teach.** Each step builds on something you already understand. You predict, get an explanation, and check your understanding. Confusions are repaired before anything is built on them. The aim is for the goal to feel obviously true, not merely familiar.
4. **Practice.** Separate sessions pose varied problems that require the right knowledge to come to mind without being named first. Problems and hints adapt to your reasoning.

**Think out loud.** The thinking fields let you explain your reasoning, uncertainties, and reactions in your own words. This is how the agent gets a detailed picture rather than just a record of right and wrong answers. You can type or use dictation.

**Bring your files.** In the desktop app, attach PDFs, photos, or any other file with the paperclip, or drag them in. The file stays where it is: the message carries its path, and the agent reads it from there.

The agent can also research questions in the background, create visual explanations, show your own images in the lesson and mark them up with arrows and labels (including figures it crops straight out of your PDFs, such as lecture slides), and build interactive demonstrations.

## Knowledge that carries forward

What you are taught accumulates as propositions and reasoning chains: individual claims and the premises that lead to them. The graph shows this structure, with links back to the source sessions. You can also import notes.

Future teaching sessions can read the graph instead of starting from scratch. Practice sessions can draw their material from it. It stores the ideas and their connections, not ratings of your ability.

![LearnHarness knowledge graph](docs/assets/knowledge-graph.png)

## Download and get started

**[Download from learnharness.ai](https://learnharness.ai)** · [GitHub Releases](https://github.com/amosblomqvist/learnharness/releases)

- **macOS (Apple Silicon):** signed and notarized DMG. Drag the app to Applications.
- **Windows (x64):** run the installer. It is currently unsigned; Windows may show an “unknown publisher” or SmartScreen warning.
- **Linux (x64):** make the AppImage executable and open it, or install the Debian/Ubuntu `.deb`.

Choose your models, then start a session with what you want to understand. You can use provider API keys, supported subscription connections in the desktop app, an installed [Claude Code CLI](docs/claude-code.md), or a [custom OpenAI-compatible endpoint](docs/custom-providers.md), including a local model server. Optional dictation and web search use separate service keys. Web research can use a Tavily, Brave, Exa, Firecrawl, or Ollama key in Settings → Providers → Search. Ollama search uses its hosted service, not a local model server.

See [Getting started](docs/getting-started.md) for model setup, dictation, files, and notes imports, and [context, caching, and costs](docs/compaction-accounting.md) for advanced cache preferences.

All three platforms support in-app updates.

## Your keys, your data

- **Your keys and models.** No LearnHarness subscription or markup. Billing depends on your provider, CLI configuration, subscription, or local setup. The live cost meter estimates known API costs, not subscription, CLI, or custom-endpoint charges.
- **Local storage.** Your chats, graph, settings, and API keys live on your machine. Learning records are plain files you can inspect.
- **External services.** Models run through your configured providers. Model requests send the context needed for the task; web research and dictation also contact external services. Local storage does not mean offline processing.
- **Inspectable behavior.** System prompts are visible and editable. The app is open source under the AGPL-3.0 license.

## Development and support

```bash
npm ci
npm run plugins:setup
npm run dev        # http://localhost:3000
npm test           # fixtures and fake providers
```

See the [documentation index](docs/README.md) for all guides, [development](docs/development.md) for setup and checks, [architecture](docs/architecture.md) for the runtime, [keyboard shortcuts](docs/keyboard.md), [themes](docs/themes.md) for the theme file format, and [desktop builds and releases](docs/desktop-release.md).

For trusted local plugins, start with the [authoring guide and capability map](docs/plugin-authoring.md). It links the question, practice-problem, submission, view-context and UI contracts. Use [`examples/plugins/`](examples/plugins/) for small runnable templates, [`plugins/`](plugins/) for feature source projects, and the [host architecture](docs/plugin-architecture.md) for internals.

Questions, bug reports, and feature requests: [GitHub Issues](https://github.com/amosblomqvist/learnharness/issues).

Security vulnerabilities: report privately as described in [SECURITY.md](SECURITY.md), not in public issues.

## License

[AGPL-3.0](LICENSE)

The app is free and open forever. If we ever charge for anything, it will be for convenience — managed keys, hosting — never for features you can run locally.
