<div align="center">

<img src="media/icon.png" width="104" alt="VibeCanvas">

# VibeCanvas

**See what your AI coding agent is building, as a live map in plain words.**<br>
A VS Code extension for Claude Code and Codex, made for people who build software with AI but do not read code.

[![VS Marketplace](https://vsmarketplacebadges.dev/version-short/BarryTang.vibecanvas.svg)](https://marketplace.visualstudio.com/items?itemName=BarryTang.vibecanvas)
[![Tests](https://github.com/BarryTang22/vibecanvas/actions/workflows/ci.yml/badge.svg)](https://github.com/BarryTang22/vibecanvas/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)
[![VS Code 1.85 or later](https://img.shields.io/badge/VS%20Code-1.85%2B-007ACC)](https://code.visualstudio.com/)

[Install](#install) · [Quick start](#quick-start) · [Features](#features) · [How it works](#how-it-works) · [Privacy](#privacy-and-security) · [User guide](docs/guide.md) · [Changelog](CHANGELOG.md)

</div>

![A garden website's map in VibeCanvas: pointing at a block shows what it does, a click opens its details and where it is in the code, Play walks through the main path, a request typed with a block picked goes to Claude Code, the new part appears on the map, and one press starts the website](docs/pictures/demo.gif)

Coding agents can build a whole app from a few sentences. If you do not read code, it is hard to see
what they built, or to steer them. VibeCanvas has the agent draw a block diagram of your project
and keep it up to date as it builds what you ask for: the main path in one straight row, every part
named and explained in everyday words. It checks the map against the real code, and lets you ask
for changes by pointing at it.

Free and open source. It works through the Claude Code or Codex you already use.

> **Status:** an early, actively developed version, built and tested on macOS.
> What has not been tried yet is listed under [Limitations](#limitations).

## Features

- **A map of any project.** One click draws a project that already has code. A large one is drawn a layer at a time.
- **Plain words.** Every part has a name and a short story anyone can follow, and **Play** walks through them.
- **A real example.** One press runs one typical case through your own code and plays it on the map.
- **Ask by pointing.** Pick a part, say what you want, and watch the map follow as the agent works.
- **Plan before building.** Sketch a few boxes or describe an idea. Nothing is built until you approve the plan.
- **Check that it works.** The agent tries the system, and each part shows a tick or a cross.
- **Found in the code.** Every part points to real lines of code, and VibeCanvas looks each one up itself.
- **Run buttons.** The main way to run the project is one press along the top of the map; the rest wait behind **More**.
- **Chats that carry on.** What you asked and what the agent answered stays, from one day to the next.
- **Undo and Share.** Take back the agent's last task, or share the map as one web page without your code.

### The map

The main path reads left to right; the parts that help it hang above and below. A part with more
inside it opens in place.

![The map of a small website: the main path in one row, the helpers below it](docs/pictures/map.png)

### Play

A walk-through of how the system works, one step at a time: the current part lights up and a caption
says what it does.

![Play: the current block is lit up and a caption says what it does](docs/pictures/play.png)

### A real example

The agent follows one real case through your own code, and the map shows what came out of each part.

![A real example: the photo travels along the line into the next block, and the card shows what that block made of it](docs/pictures/example.png)

### Ask

Type what you want under the map. Pick a part first and your words are about that part. Three short
lists choose the chat, the model and how hard it thinks.

![The bar under the map with a request typed in it and the list of chats open: a new chat, and three earlier ones to go back to](docs/pictures/ask.png)

### Plan before building

A plan is drawn dashed and explained before anything is built. **Build it** when it looks right.

![A plan of three blocks, with Build it and Discard under the map](docs/pictures/plan.png)

### Check that it works

Each part is marked with how it did when the agent tried it, and one line sums it up.

![Blocks marked with a tick or a cross, and one line that sums up the check](docs/pictures/check.png)

### Found in the code

Every part and connection points to a line in your code. A sentence under **Code** opens that line.

![A block's details: three sentences under Code, each with its file and line, and the note Found in the code in the header](docs/pictures/code.png)

### Run buttons

The main way to run the project stands along the top of the map. The ones used now and then wait
behind **More**. Each shows its command, to change a little before running it.

![The run button Start the website along the top of the map, running, and the list behind More open: Get what it needs with a tick, Run the checks with a cross, and Make it ready to hand over](docs/pictures/run.png)

### The chat

What you asked and what the agent answered stays at the side of the map, and the agent carries the
conversation on.

![The chat at the side of the map: yesterday's request, today's question with its answer, and the agent at work on what was asked next](docs/pictures/chat.png)

## Requirements

- **VS Code 1.85 or later.** Tested on macOS; Windows and Linux have not been tried yet.
- **Claude Code** or **Codex** (0.169 or later), installed and signed in on the same computer. With
  either one, tasks run in the background with their progress on the map, and chats carry on.
- **git**, for **Undo**. The project itself does not have to be a git repository.

## Install

**From the VS Code Marketplace.** Open the [Marketplace page](https://marketplace.visualstudio.com/items?itemName=BarryTang.vibecanvas)
and click **Install**. Or stay in VS Code: open the Extensions view (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>X</kbd>,
or <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>X</kbd> on a Mac), type `@id:BarryTang.vibecanvas` and click **Install**.

> Typing only the name in VS Code may find nothing for now. Its search currently leaves out extensions
> first published since 4 December 2026, a fault [reported to Microsoft](https://github.com/microsoft/vsmarketplace/issues/2393).

**From a release file.** Download the `.vsix` from [Releases](https://github.com/BarryTang22/vibecanvas/releases),
then run `code --install-extension vibecanvas-<version>.vsix`, or use **Install from VSIX…** in the
Extensions view's **…** menu.

**From source.** Needs Node.js 24 or later:

```sh
git clone https://github.com/BarryTang22/vibecanvas.git
cd vibecanvas
npm install
npm run package
code --install-extension vibecanvas-0.2.7.vsix
```

## Quick start

1. Open your project's folder in VS Code.
2. Click the **VibeCanvas** icon in the activity bar, the strip of icons on the far left. **VibeCanvas:
   Open Canvas** in the Command Palette does the same.
3. Press **Map this project**. The agent reads the code and draws the map; your code is not changed.
   Starting from nothing? Type what you want and press **Plan it first**.
4. Point at a part to read it, press **Play** for the walk-through, or pick a part and type what
   should change.

Want to look around first? **Try the example map** shows a sample system.

The [user guide](docs/guide.md) describes every button and what happens behind it.

## How it works

1. **The agent gets a guide.** A task from the canvas has the agent read a short guide that VibeCanvas
   keeps in `.vibecanvas/AGENT_GUIDE.md`. Nothing is added to `CLAUDE.md`, `AGENTS.md` or the
   agent's settings, so when you use the agent in a terminal it leaves the map alone.
2. **The agent keeps the map.** As it maps, or builds what you asked for on the canvas, the agent
   writes `.vibecanvas/graph.json`: the parts, how they connect, how far each one is, and where in
   the code each one lives.
3. **VibeCanvas draws and checks it.** The canvas lays the map out, looks up every place in the code
   the map points to, and notices files that changed, went missing or belong to no part. **Update
   map** brings the map back in step whenever you want it.
4. **You steer from the picture.** Your request goes to the agent along with the part you picked and
   anything you drew. The agent works in the background with its progress on the map, or in a
   terminal if you prefer to watch it there.

More about where the agent runs, which model does what, and every file VibeCanvas writes:
[How it works with the agent](docs/guide.md#how-it-works-with-the-agent) and [Files](docs/guide.md#files).

## Privacy and security

- **No account and no tracking.** VibeCanvas never goes online itself and collects no usage data.
  Only the agent you connect does, as it always does.
- **Your own agent, your own plan.** Tasks run through your Claude Code or Codex and count against
  your own plan, just as if you had typed the request yourself. No task starts without a press.
- **A sandbox for background work.** Whatever the agent runs in the background runs inside its own
  sandbox: a command can write only inside the project (and the system's temporary folder) and
  cannot reach the internet. Claude Code gets no commands at all for tasks that only draw the map, or
  when you set **May it try what it builds** to **No**. Codex reads files with commands, so it is
  told instead not to run your project.
- **A restore point before every change,** so **Undo** can take the agent's last task back. There is
  one at a time, of at most about 200 MB, and it is deleted when you close the window.
- **Your chats stay on your computer,** in VS Code's own storage, outside the project folder, so they
  never travel with a commit or a shared copy.
- **Share leaves your code out.** A shared map carries no code, no real example and no chat.

Found a security problem? Please report it privately, as described in [SECURITY.md](SECURITY.md).

## Settings

The model and the effort are also picked under the box a request is typed in; the rest are under
**More settings…** there, or under **Settings → VibeCanvas**.

| Setting | Default | What it does |
|---|---|---|
| `vibecanvas.agent` | `auto` | Which agent gets the tasks: `auto`, `claude` or `codex`. |
| `vibecanvas.runAgentIn` | `background` | Where the agent works: `background`, with its progress on the map, or `terminal`. |
| `vibecanvas.letAgentTry` | `yes` | Whether the agent may run what it builds, inside its sandbox, when it works in the background. |
| `vibecanvas.model` | `auto` | Which Claude Code model does the tasks: `auto` picks one per task; or `fable`, `opus`, `sonnet`, `haiku`, or `default` for your own Claude Code setting. |
| `vibecanvas.effort` | `auto` | How hard Claude Code thinks: `low`, `medium`, `high`, `xhigh` or `max`. `auto` leaves your own setting. |
| `vibecanvas.claude.bestModel` | `opus` | On `auto`: the model for complex tasks, first maps and the inside of a block. |
| `vibecanvas.claude.planModel` | *(empty)* | On `auto`: the model for plans. Empty means the model for complex tasks. |
| `vibecanvas.claude.balancedModel` | `sonnet` | On `auto`: the model for simple tasks, map updates and real examples. |
| `vibecanvas.claude.fastModel` | `haiku` | On `auto`: the model that judges how hard a task is. |
| `vibecanvas.codex.model` | `auto` | Which Codex model does the tasks: `auto` picks one per task; or a model's name, such as `gpt-6.2-sol`, or `default` for your own Codex setting. |
| `vibecanvas.codex.effort` | `auto` | How hard Codex thinks: `low`, `medium`, `high`, `xhigh`, `max`, `ultra` or `persistent`, as far as the model goes. `auto` leaves your own setting. |
| `vibecanvas.codex.bestModel`, `codex.planModel`, `codex.balancedModel`, `codex.fastModel` | `astra`, *(empty)*, `sol`, `luna` | The same four for Codex. A name such as `astra` is the newest model of that kind. |
| `vibecanvas.claudePath`, `vibecanvas.codexPath` | *(empty)* | Where the agent's program is, when it is not found by itself. |
| `vibecanvas.showInFileList` | `true` | Open the folder of the part you pick in VS Code's file list. |
| `vibecanvas.followOpenedFile` | `true` | Take the map to the part a file you open belongs to, and open the code beside the map. |

## Commands

| Command | What it does |
|---|---|
| **VibeCanvas: Open Canvas** | Opens the map. |
| **VibeCanvas: Map This Project with an Agent** | Has the agent read the project and draw its map. |
| **VibeCanvas: Create Example Map** | Writes the sample map into a project that has none, to look around. |
| **VibeCanvas: Share the Map as a Web Page** | Saves the map as one web page anyone can open. |
| **VibeCanvas: Agent Settings** | Opens VibeCanvas's settings in VS Code's Settings editor. |

## FAQ

**Does VibeCanvas change my code?**
Drawing or updating the map, planning and a real example do not. Building and fixing do, through
your agent, and **Undo** takes the last task back.

**What does it cost?**
VibeCanvas is free. The agent's work counts against your own Claude Code or Codex plan.

**Does the agent spend time on the map when I use it in a terminal?**
No. Claude Code and Codex touch the map only when a task from the canvas asks them to. When you
have worked in a terminal, the blocks whose code changed get a small grey mark, and **Update map**
brings the map up to date when you want it.

**Do I need to know how to program?**
No. You need Claude Code or Codex installed and signed in, and VS Code.

**Which agents does it work with?**
Claude Code and Codex. With no other agent installed, the canvas copies each request for you to
paste into the agent you use.

**Can the map be wrong?**
Yes: an agent writes it. VibeCanvas looks up every place in the code the map points to and flags
missing, changed or unclaimed files. It cannot tell whether a sentence about a line is true, so
each one opens that line for you, or for someone who reads code.

**Should I commit the `.vibecanvas` folder?**
Commit `graph.json`, the `inside` folder, `layout.json` and `AGENT_GUIDE.md` if you want the map to
travel with the code. `example.json` and the `example` folder hold one case of your own data.

**Does it work in Cursor, Windsurf or other editors built on VS Code?**
It is on the VS Code Marketplace only, and has not been tried in other editors yet.

## Limitations

- Built and tested on macOS with Claude Code 2.1 and Codex 0.177 and 0.178. Not yet run on Windows
  or Linux, nor on a folder opened over a remote connection (SSH, a container, WSL). On Windows,
  Codex works in a terminal only.
- Codex has been tried with the real program against a stand-in for its service. How well its models
  keep the map has not been tried yet.
- Made for projects built with a coding agent, up to a few hundred files. Larger codebases can be
  mapped a layer at a time, but it is not tuned for them.
- The map is written by the agent, so it can be wrong. See the FAQ above.
- Only the first folder of a multi-root workspace is used.

The full list, including what has been tried with a real agent and how each part behaves, is under
[Limits](docs/guide.md#limits) in the user guide.

## Contributing

Bug reports and ideas are welcome: please [open an issue](https://github.com/BarryTang22/vibecanvas/issues/new/choose).
To build VibeCanvas, run its tests or try it against a real agent, see [CONTRIBUTING.md](CONTRIBUTING.md)
and [DEVELOPMENT.md](DEVELOPMENT.md).

## License

Copyright 2026 Barry Tang. Released under the [Apache License 2.0](LICENSE). The libraries packaged
with the extension are listed, with their licences, in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

VibeCanvas is an independent project. It is not made or endorsed by Anthropic or OpenAI.
