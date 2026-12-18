# Requirements

Bublex runs on your own computer. Before you install it, check that you have the few tools it needs. Everything on this page is free.

Not sure how to install it (Homebrew, from source, Docker, Windows, the Mac app)? [Which way to install](choose-install.md) compares them.

## What you need

| Tool | Version | What it is for |
|---|---|---|
| **Python** | 3.11 | Runs the Bublex backend. The setup script looks for exactly Python 3.11. |
| **Node.js** (with npm) | 18 or newer | Runs the web interface. |
| **Git** | any recent version | Downloads Bublex and its updates. |
| **Ollama** | latest | Runs the AI models on your computer. |

Where to get them:

| | macOS | Windows |
|---|---|---|
| Python 3.11 | `brew install python@3.11` or [python.org](https://www.python.org/downloads/) | [python.org](https://www.python.org/downloads/) or `winget` |
| Node.js | `brew install node` or [nodejs.org](https://nodejs.org/) | [nodejs.org](https://nodejs.org/) or `winget` |
| Git | `brew install git` or the Xcode Command Line Tools | [git-scm.com](https://git-scm.com/) or `winget` |
| Ollama | [ollama.com](https://ollama.com) or `brew install ollama` | [ollama.com](https://ollama.com) |

Check that everything is installed:

```bash
python3 --version   # 3.11.x  (on Windows: python --version)
node --version      # v18 or newer
npm --version
git --version
ollama --version
```

## The two AI models

Bublex uses two models from Ollama: one that writes text (summaries, rewrites, answers) and one that turns text into numbers for search by meaning. Download them once:

```bash
ollama pull llama3.2            # writes text
ollama pull mxbai-embed-large   # search by meaning
ollama list                     # both should be listed
```

!!! tip "Choosing a writing model"
    `llama3.2` is small and quick. For mixed German and English notes a newer model gives much better results:
    `gemma4:26b` (about 17 GB) on a Mac with 32 GB or more, `gemma4:12b` (about 8 GB) or `qwen3.5:9b` (about 7 GB)
    with 16 GB, `qwen3.5:4b` (about 4 GB) with 8 GB. All of them can call tools, which My AI Bubbler needs. Pull any
    model you like and pick it later in **Settings → AI & prompts**; the card **Download models** there lists them
    with sizes. Keep `mxbai-embed-large` as the search model unless you know why you want another one: if you change
    it, all notes have to be indexed again.

You can also use Claude or an OpenAI-compatible service with your own API key instead of the local model, for some or all AI features. That is optional and off by default; see [AI in your notes](../features/ai-services.md).

## Memory and disk

| | Recommendation |
|---|---|
| **Memory** | 16 GB recommended, 32 GB for the best local models. 8 GB runs the app with a small model. |
| **Disk** | A few GB plus the models: `llama3.2` about 2 GB, `mxbai-embed-large` about 670 MB, the recommended writing models 4 to 20 GB each. Plus the Python and Node packages. |
| **Graphics** | Optional. On Apple Silicon Ollama uses the graphics chip automatically, which makes answers much faster. |

!!! warning "Keep Ollama running"
    Bublex talks to Ollama at `http://localhost:11434`. If Ollama is not running, the AI buttons show an error. Your notes are still saved and the rest of the app works. On macOS the Ollama menu bar app keeps it running; on Windows it runs in the background after install.

## Next step

- [Which way to install](choose-install.md): pick the way that fits you
- [Install on macOS](install-macos.md)
- [Install on Windows](install-windows.md)
