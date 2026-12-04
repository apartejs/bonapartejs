# Changelog

All notable changes to bonaparte are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[semantic versioning](https://semver.org/). Every `@aparte/bonaparte*` package
ships at one version.

## [0.1.2] - 2026-12-04

The first version that an installed bonaparte offers by itself.

### Fixed

- **The first launch with many models has one scroll, the page's**: the list
  no longer scrolls in a box of its own inside it. « Démarrer » is held at
  the very bottom of the window, on the card's background with a shade above
  it; no row passes under it, and at the end of the page the last one is
  above it.
- **The search finds what a model is**: its name and its architecture, and
  its family only when it is one — « qwen » no longer finds a model that
  only speaks Qwen's chat format (LFM2.5, Granite).

## [0.1.1] - 2026-12-04

What the first install on a real machine showed, with many models on the disk.

### Fixed

- **The first launch with many models**: the list scrolls in a box of its own,
  with a search by name or family; « Démarrer » stays at the bottom of the
  screen; « Trouvés dans » names the places searched and how many models each
  holds, never every folder.
- **A model split in parts** (`-00001-of-00002.gguf`…) is one model: its first
  part, with the size of all of them. Its second part no longer shows as a
  file whose header cannot be read; a split model with a part missing is not
  offered.
- **What a model is**: a model that speaks Qwen's chat format without being a
  Qwen (LFM2.5, Granite) is said so, with its architecture; two models of one
  name show their publisher; a recommended model shows its quantisation.
- **The title bar**: the scrollbar of the first launch, the settings and
  « À traiter » starts under the title bar, never under Windows' buttons.

### Changed

- **A new version of the app is offered at start**: « Mises à jour » opens by
  itself, once per version, as a confirmation — nothing is installed without
  a click; closed, its entry stays. The first launch offers it too, before
  any model is loaded.

## [0.1.0] - 2026-11-21

The first version, restarted from zero on apartéJS 1.7 and built on 1.16:
Windows, installed from the repository's releases.

### Added

- **The built-in engine**: the official llama.cpp, found on the machine or
  downloaded and verified by the app (its Vulkan build, with the Visual C++
  runtime it needs carried by the installer), launched hidden on the loopback
  with a key of its own; the GGUF models found on the disk, each with what
  loading it costs (time, video memory) before anything is loaded, the
  context chosen to fit the card; a short list of recommended models (Gemma 4,
  Qwen 3), downloaded on a click and verified. Gemma 4 and Qwen 3 are rendered
  as their own templates render them.
- **A memory per conversation**: its KV state saved and restored under a disk
  budget, a shared seed for a fresh conversation, a journal per conversation
  that stays the truth when a memory is let go; every restore and re-read
  announced with its cost.
- **The agent**: one tool registry and one approval policy — read, list,
  search, edit, write, run a program, fetch a page, plan, ask; four modes
  (Lecture, Répétition, Plume, Impro); files that run later always asked; a
  pause for approval that survives a restart.
- **The work on the code**: projects, the files, the changes with their diff
  and comments on the lines, a terminal per tab, a conversation on a git branch
  of its own with its pull request and CI; a conversation moved to another
  project.
- **Going back, branches and compaction**: back before a message (the code,
  the conversation, or both), every branch kept, a compaction that is a rebase
  of the prompt — asked, or made by the engine itself before the context runs
  out — and a change of model said before it is paid.
- **Sub-agents**, in turn on the conversation's slot, in parallel on two, or
  on a service; « À traiter », the notifications and the notification area.
- **Services**: Ollama, LM Studio, a llama-server already running, or an
  OpenAI-compatible API, with the same tools and approvals; discussions without
  a project; a first launch that offers the built-in engine or a service.
- **The browser, the web search and MCP servers**, each judged like every tool.
- **Plugins**: added from a folder, npm or git, each in a process of its own
  and its view in a sandboxed frame; a plugin written by the agent in a
  conversation, tried there, then installed.
- **The finishing**: shortcuts, the mascot, the window's own title bar, a card
  for each failure, a conversation's own settings, the resource monitor.
- **Distribution**: a per-user Windows installer, built and published as a
  draft release by a tag; « Mises à jour » for llama.cpp and the models, each
  saying its cost first, none installed while a conversation is working;
  `bonaparte doctor`.

### Known limits

- **Not signed.** SmartScreen warns at the first install (« More info », then
  « Run anyway »); Smart App Control, when it is on, blocks the app outright.
- **The app does not update itself while the repository is private**: its
  releases cannot be read without a token, and the app carries none.
  « Mises à jour » says so; a new version is installed from the releases by
  hand.
- **`npx @aparte/bonaparte` is not published** on npm yet.
- **macOS and Linux** are built only on request, not signed and not tested.
- Llama, Mistral and gpt-oss models are not rendered by the built-in engine
  yet (Gemma 4 and Qwen 3 are); a service runs them.

### Changed

- **Restart from zero.** The first implementation (v0, built between
  2026-08-18 and 2026-09-26, never published) is archived on the `archive/v0`
  branch. The new one starts from a design made first.
