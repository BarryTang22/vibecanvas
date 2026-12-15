# VibeCanvas

**For people who do not program.** See the system your coding agent is building as a picture you
can read: blocks and arrows in everyday words, with the main path in one straight row. Check the
design without opening every file, and ask for changes by pointing at the picture.

![The map of a small website: the main path in one row, the helpers below it](docs/pictures/map.png)

VibeCanvas is a VS Code panel for projects built with **Claude Code** or **Codex**. The agent draws
the map and keeps it up to date as it works. You read it, and steer.

- **Map.** One click draws a project that already has code. Open a block to see what is inside it.
- **Play.** A walk-through of how the system works, one step at a time, in plain words.
- **A real example.** One press, and the agent runs one typical case through your code. The canvas
  plays it on the map: what each block made of it, travelling on to the next.
- **Ask.** Type what you want under the map. Pick a block first and your words are about that block.
- **Run.** The few commands that run your project stand as buttons along the top of the map. Press
  one to run it, or change its words a little first. There is nothing to remember.
- **Chat.** What you asked and what the agent answered stays at the side of the map, from one day
  to the next, and the agent carries the conversation on.
- **Sketch, plan, then build.** Draw a few boxes, let the agent turn them into a plan, and have it
  built only when the plan looks right.
- **Check.** Ask the agent to try the system. Each block then shows whether it worked.
- **Found in the code.** Every block and connection points to a line in your code. The canvas
  looks each one up itself, and tells you when the map says something the code does not have.
- **Undo and Share.** Take back the agent's last task, or send the map to anyone as one web page.

**Play** tells the story one step at a time:

![Play: the current block is lit up and a caption says what it does](docs/pictures/play.png)

**You ask** in one bar under the map. Under your words, three short lists pick the chat the
request goes to, the model that does the work and how hard it thinks:

![The bar under the map with a request typed in it and the list of chats open: a new chat, and three earlier ones to go back to](docs/pictures/ask.png)

**Run buttons** along the top of the map: the agent puts the main way to run the project there,
such as **Start the website**, one press away, and keeps the ones used now and then, such as
getting what it needs or the checks, in a list behind **More**. The arrow beside a button shows
its command, to change a little before running it:

![The run button Start the website along the top of the map, running, and the list behind More open: Get what it needs with a tick, Run the checks with a cross, and Make it ready to hand over](docs/pictures/run.png)

**A real example** follows one case through your own code, and shows what came out of each block:

![A real example: the photo travels along the line into the next block, and the card shows what that block made of it](docs/pictures/example.png)

**A plan** is drawn dashed and explained before anything is built:

![A plan of three blocks, with Build it and Discard under the map](docs/pictures/plan.png)

**A check** marks each block with how it did when the agent tried it:

![Blocks marked with a tick or a cross, and one line that sums up the check](docs/pictures/check.png)

**The chat** keeps what you asked and what the agent answered, and the agent carries on from it:

![The chat at the side of the map: yesterday's request, today's question with its answer, and the agent at work on what was asked next](docs/pictures/chat.png)

**Found in the code** means every block and connection was looked up in your code. A sentence
under Code opens the very line:

![A block's details: three sentences under Code, each with its file and line, and the note Found in the code in the header](docs/pictures/code.png)

## Before you start

- **What you need.** VS Code 1.85 or later, and [Claude Code](https://claude.com/claude-code) or
  Codex installed and signed in on the same computer.
- **It works through your own agent.** VibeCanvas starts Claude Code or Codex for you, so what they
  do counts against your own plan or credit, just as if you had typed the request yourself. An
  agent is only started when you press a button that says so.
- **It sends nothing anywhere.** No account, no tracking, no usage statistics. VibeCanvas itself
  never goes online; only the agent you connect does, as it always does.
- **It adds a few files to your project,** so that the agent knows about the map. They are listed
  under [Files](#files).
- **This is a first public version,** built and tested on a Mac with Claude Code. What has not been
  tried yet is said plainly under [Limits](#limits).

VibeCanvas is an independent project. It is not made or endorsed by Anthropic or OpenAI.

## Install

In VS Code, open the **Extensions** view (the icon of four squares on the far left), search for
**VibeCanvas** and click **Install**.

Or build it from this repository (needs Node.js 24 or later):

```sh
git clone https://github.com/BarryTang22/vibecanvas.git
cd vibecanvas
npm install
npm run package
code --install-extension vibecanvas-0.2.3.vsix
```

## Use

Click the **VibeCanvas icon in the activity bar** (the strip of icons on the far left). The canvas
opens. **Canvas** in the status bar and **VibeCanvas: Open Canvas** in the Command Palette do the same.

- **A project that already has code:** click **Map this project**. The agent reads the code and
  draws the map. It does not change your code.
- **A project that has grown large:** the same button draws the main parts only. Click a part with a dashed
  edge, then **Draw what is inside**, to go one layer down. The file list on the left follows you.
- **To find where a file belongs:** click it in the file list. Its code opens beside the map and
  the map goes to its block.
- **A new project:** type what you want and click **Plan it first**. The agent shows its plan as
  blocks and builds nothing until you press **Build it**. **Build with Claude Code** (or Codex)
  skips the plan: blocks appear as planned, then turn to building and built as the agent works.
- **When it is easier to draw than to say:** click **Sketch it myself**, add the blocks you have in
  mind, name them, connect them, and click **Plan it**.
- **To read the diagram:** point at a block for its description and the names of its connections,
  or point at a line.
- **To read a block in full:** click it. A panel opens on the right with what it does, where it
  is in the code, and what it receives and produces. Click the background to close it.
- **To see the code behind a block or a line:** click it, then click a sentence under **Code**.
  The file opens beside the map with that line picked out.
- **To run the project:** press the button along the top of the map, such as **Start the
  website**. Its command runs in a window of its own at the bottom of VS Code, the terminal, and
  the button turns green while it runs; press it again to stop it. A tick or a cross says how the
  last run went. The ways to run it that are used now and then are behind **More**: press one in
  the list to run it, and it stands beside the main one until you run something else. The arrow
  beside a button, or the pencil in the list, shows its command: change it a little and press
  **Run**, and it runs your words from then on, until **Back to the original**. A map that has no
  run buttons yet offers **Add ways to run it**, and one that lists some but marks none as the
  main one offers **Pick the main way to run it**.
- **To watch one real case go through:** click **Play**, then **Make a real example**. The agent
  picks a typical case, with nothing for you to type, and the example plays when it is ready,
  usually within a minute. From then on the tab reads **A real example** and plays the one you have.
- **To change the design:** select a block and write what should change, use **Add block**, or drag
  from the dot on a block's right edge to another block. Then press send in the bar under the map.
  Blocks you add by hand are a sketch: **Plan it** turns them into a plan before anything is built.
- **When the map falls behind the code:** click **Update map**.
- **To read what the agent answered, today or last week:** open the list of chats under the box
  you type in, and pick one. It opens at the side, and the agent carries it on from there.
- **To choose who does the work:** the lists **Model** and **Effort**, under the same box.

**Try the example map** shows a sample system if you want to look around first.

## Everything it does

- **Live.** The agent keeps `.vibecanvas/graph.json` up to date as it works. Blocks appear on the
  canvas as they are planned, started and finished.
- **Just ask.** A bar at the bottom of the canvas takes what you want in your own words and sends
  it to the agent. With a block selected, your words are about that block; changes you made on the
  canvas (new connections, removals) go along with them.
- **Add by describing.** **Add block** asks one question: what should the new part do? The agent
  works out where it fits and writes a suggestion (`.vibecanvas/proposal.json`) without touching
  the code. It places the new part at whatever level it belongs, inside an existing block if one
  owns it, however deep, and starts looking from the block you have open. The canvas draws it
  dashed, in place in the flow, and walks through each suggested connection. Then you choose:
  **Build it**, say what should be different, or **Discard**.
- **Sketch first.** When a system is easier to draw than to describe, draw it. **Sketch it myself**
  gives a blank canvas (on a project with code, it is the link under **Add block**). Add blocks,
  give each a name, and drag from the dot on a block's right edge to another to connect them. A bar
  under the map counts what you drew and offers **Plan it**: the agent keeps your blocks, names and
  connections, fills in what is missing, and shows the result as a plan, dashed, with a
  walk-through. Its bar says in a few lines what the agent changed or added and why (**More** opens
  the rest when it wrote more). Nothing is built until you press **Build it**. Say what should be
  different, or **Discard** the plan to get your sketch back. A project with no code also offers
  **Plan it first**: the same plan from a description alone.
- **Does it work?** When Claude Code builds something in the background it may run it, so it can
  try its own work before calling a block built. **Check that it works**, offered above the ask
  bar, asks it to try the whole system. A block it saw working shows a tick in place of its status
  dot, a block that failed shows a cross, with one sentence on what went wrong and a **Fix this**
  button. One line in the header sums it up, for example "4 work · 1 failed · 2 not confirmed", and
  opens the full report: what failed, which parts nobody has seen work and why, and lines on the
  map it could not find in the code. A tick goes away when that block's code changes. A part that
  needs something installed or the internet is reported as not confirmed, never guessed.
- **See it working.** While the agent works, the block whose code it is reading or writing lights
  up on the map.
- **Run buttons.** When the agent maps or builds a project, it also writes down the few commands
  that run it, each named for what it does, and marks the main one: the way this project is run
  every time, such as starting the website or the robot. That one stands as a button along the
  top of the map. The others, used now and then (getting what it needs installed, the checks,
  making it ready to hand over), wait in a list behind **More**, so the map stays calm; one run
  from that list stands beside the main one while it runs, and after, until something else is
  run. Each runs as a VS Code task, in a terminal of its own, in the project folder or the folder the
  agent names, and the button follows it: green while it runs, then a tick, or a cross with the
  number the program ended with and **Ask the agent to fix it**, which hands the agent the
  command and how it ended. A program that shows web pages gets a small button that opens them
  while it runs. Pointing at a run button lights the block where the run starts, and shows its
  command. Your change to a command is kept for the project until the agent rewrites that command.
  The agent is told never to list a command that deletes your data, publishes, deploys, pushes or
  spends money, and the canvas runs only what the map lists. Still, point at a button and read its
  command before its first run, as you would any command a project asks you to type.
- **Share.** **Share** saves the map as one web page. Anyone can open it in a browser, without
  VS Code: they can open blocks, read them and press Play, but not change anything. It carries
  the map, the check results and, in words, where each part was found in the code. None of your
  code goes with it, not even the lines the map points to, no real example, because that is
  your project's own data, and nothing of your chat with the agent.
- **What next?** While the ask bar is empty it offers up to three next steps drawn from the map:
  fix a part that failed, update a map that has fallen behind, link a map to the code when it
  never was, add ways to run a project that has code or pick the main one, check what has not been
  tried, build a part that is only planned, show a real example. One click starts it.
- **Introduces itself.** The first time a project's map is on screen, Play starts by itself and
  ends with one step on what you can do from there. The card for a running task counts the time,
  and says how long it took when it is done.
- **One bar for a request.** Under the box you type in stand the three things that go with a
  request: the chat it belongs to, the **Model** that does the work, and the **Effort** it puts
  in. Each is a short list to pick from.
- **The chat at the side.** The card over the map shows the first lines of what the agent
  answered, and stays small. Press them and the chat opens at the side of the map: everything
  you asked in it and everything the agent answered, oldest first, each answer laid out to be
  read, with its headings, lists and tables, and one press from every step the agent took. The
  map makes room beside it. Pick a block and two tabs go between the block and the chat, which
  keeps its place while you look at the block.
- **It remembers.** Chats are kept for each project from one day to the next, and the agent
  carries a chat on, so "do the same for the other block" means what you think it means, also
  after VS Code was closed. The button at the left under the box names the chat your next request
  goes to and opens the list of them. **New chat** starts one with nothing remembered, for when
  you move on to something else. Any earlier chat can be picked again, to be read and carried on
  where it stopped. **Delete this chat**, at the very top of a chat, removes it. Chats are kept on
  your computer only, outside the project folder.
- **Undo.** Before the agent changes code, the canvas saves a restore point. When the task is done
  it says how many files changed and in which blocks, marks those blocks on the map, and offers
  **Undo** (then **Redo**) on the result card and in the toolbar.
- **Find.** Type a name in **Find a block** to jump to it at whatever level it sits. A map too large
  to read as a whole opens at a readable size, with an overview in the corner to move around.
- **Play.** The **Play** button walks through the main flow one step at a time: the current block
  lights up, a caption says what it does and what arrived from where, and a dot travels along the
  connection to the next block. Pause, step back and forward, or replay. When the current block has
  a flow of its own, **Details** pauses there, walks through its inside, and **Back up** carries on
  from where you left. It also works through blocks opened in place. It tells the story the map
  describes; it does not run your code.
- **A real example.** Play tells what each part does. A real example shows it happening to one
  case. Click **Play**, then **Make a real example**: that one press starts the agent, with
  nothing to type. It picks one typical thing your system is given (a sample photo, the first
  row of your data), runs your own code on it, and writes down what each block gave out. It does
  not change your code. It is told to be quick: a block it cannot run in one short try (one that
  needs a browser, a camera or a paid service) is worked out from reading the code and marked
  that way. When it has finished, usually within a minute, the example plays by itself. Each block lights up in
  turn and the card shows what came out of it: a picture, a few bars, a small table or a few
  words. Press it to see it large. Where a block gave out a picture, that picture travels along
  the line into the next block. **Details** follows the example into a block.
  The example says how far it can be trusted. Its first card says how many steps really came out
  of the running code. A step the agent only worked out by reading says so, a step where the code
  failed is lit in red with what went wrong, and a step that goes somewhere the map shows no way
  to says that too, which is often the quickest way to notice that the system does not do what
  you thought. When the code has changed since, the first card says so and offers **Make it
  again**. To see another case than the typical one, press **Follow a different case** on the
  first card and finish the sentence it puts in the bar under the map. One example is kept at a
  time; a new one replaces it.
- **Everyday words.** The agent is told to write every name and explanation for someone who has
  never programmed, with an `about` line for the whole system and a `story` for each block that
  Play reads out. If a map still reads like engineering notes, **Hard to follow? Rewrite in plain
  words** on the Play caption asks the agent to reword it without touching the structure or code.
- **Layered.** The top level shows the main parts of the system. A block that has its own structure
  looks like a stack: click it and it opens in place, as a frame around the blocks inside it, with
  its connections now reaching those inner blocks. Several can be open at once, and an inner block
  can be opened in turn. A frame's buttons close it, or fill the canvas with it; then connections
  to anything outside end in a dashed pill.
- **A project that has grown, a layer at a time.** A project with more than about 120 source files
  is not drawn in one go. **Map this project** draws only the main parts, each covering whole folders. A
  part with more inside than is drawn has a dashed edge and says how many code files it holds.
  Click it and choose **Draw what is inside**: the agent reads just that part and draws its inner
  blocks, and the part opens in place when they arrive. The same works on the inner blocks, as deep
  as you care to go. Dozens of parts built the same way (pages, screens, forms) are drawn as
  one example and one block for the rest. Nothing is read or paid for until you ask for it.
- **Keeps up as the project grows.** Each time the agent builds something it adds the new parts to
  the map at the depth they belong, and **Update map** does the same for work done outside the
  canvas. When a level would pass about eight blocks, the agent gathers the ones that belong
  together into a new block you can open, and says so; the blocks it moves keep their identity.
  Blocks with nothing drawn between them, such as a handful of pages, are set out in even rows.
- **The file list follows the map.** Click a block, open it or go into it, and VS Code's file list
  opens the folder that holds its code. Inside a block, the bar at the top names its folder and how
  many code files are in it. Switch it off under **Settings → VibeCanvas → Show In File List**.
- **The map follows the code.** Click a file in the file list and its code opens beside the map,
  not on top of it, while the map goes to the block that file belongs to, however deep it sits,
  and a short line says which block that is. A file no block covers is said to be on no block.
  With code open beside it the canvas is narrower, so a block's details move below the map.
  Switch it off under **Settings → VibeCanvas → Follow Opened File**.
- **The main path leads the eye.** The main flow of the system is one straight row, read from left
  to right, drawn bold and in colour. Everything else hangs just above or below the part of the
  row it helps, joined by thin, faint lines, so you can read the story first and the helpers
  after. A block opened in place is laid out the same way inside its frame, and the main line runs
  straight through it. Lines go around blocks, never through them.
- **Readable at a glance.** A block is an icon, a name and one mark for how far it is. The legend
  lists only what is on screen. A block's description, and what flows along its connections,
  appear when you point at it. Data that flows both ways between two blocks is one line with an
  arrow at each end.
- **Calm by default.** Picking a block, or arriving at it from a file, only outlines it. Its
  connections light up while you point at it, and a block with more than four names only the ones
  on the main flow. Inside a block, supporting links to parts outside it are left out of the
  picture until you point at the block they belong to.
- **Found in the code.** A map drawn by an agent could describe code that is not there. So the
  agent gives every block that has code, and every connection between built blocks, up to three
  places that show it: a file, a line, a few words copied from that line, and a sentence saying
  what happens there. The canvas looks each one up itself, without the agent and at no cost, and
  looks again whenever the code changes. One note in the header reads **Found in the code** when
  every one is there. Otherwise it counts the ones that are not, and lists them with the reason:
  no place given, a file that is gone, a line that is no longer there, or a place in another
  block's code. Those blocks get the same small **!** as a block whose code changed, and **Update
  map** is told exactly which ones to look at again. Click a block or a line, and under **Code**
  each sentence opens the file beside the map with that line picked out. A map drawn before this
  version is not marked as wrong: the ask bar offers **Link the map to the code** instead. This
  shows that the map was drawn from real code. Whether the code works is what **Check that it
  works** is for.
- **Checked against the files.** Each block lists its files. The canvas flags files that do not
  exist, code that changed after the map was last updated, and source files no block accounts for.
- **Two-way.** Attach a request to a block, draw a connection, ask for a block or connection to be
  removed, then send the batch to your agent. The requests clear when the agent has applied them.

It connects directly to **Claude Code** and **Codex**. Claude Code works in the background with
its progress shown on the canvas; Codex runs in a VS Code terminal. Any other agent that reads
`CLAUDE.md` or `AGENTS.md` works too, with a prompt you paste.

## How it works with the agent

### Where the agent runs

**Claude Code works in the background.** A card on the canvas shows what it is doing, step by step,
then the first lines of its answer. Press the answer, or **Show details**, to read all of it in
the chat at the side of the map. **Stop** ends it. Nothing opens in the terminal.

In the background it can read and edit files in the project without asking, because starting the
task is the permission. Tasks that only touch the map (**Map this project**, **Draw what is
inside**, **Update map**, a suggestion for **Add block**, a plan) get file reading and writing tools only.

Tasks that build, check or follow a real example may also run commands, inside Claude Code's
own sandbox: a command can write only inside the project folder (and the system's temporary
folder) and cannot reach the internet, and it cannot ask to leave the sandbox. So the agent can run the project's tests and
programs, but cannot install packages or touch anything else on the machine. For those, open the
card's details and choose **Continue in terminal**, which opens the same conversation in a VS Code
terminal where Claude Code asks for each permission as usual. The chat marks where the
conversation went; what is said in the terminal stays in the terminal. To keep the agent from running
anything, set **Agent → May it try what it builds** to No (or **Settings → VibeCanvas → Let Agent
Try**); then commands are refused and listed in the card's details. The sandbox is not available on Windows,
where the agent never runs commands in the background.

To always use a terminal instead, set **Settings → VibeCanvas → Run Agent In** to `terminal`.
Codex always runs in a terminal. The first time Claude Code runs in a terminal in a new folder it
asks whether you trust the folder; answer there.

### Which model does the work

With Claude Code, two lists stand under the box you type a request in: **Model** and **Effort**.
Nothing is typed, and what you pick holds for every task the canvas starts from then on.

![The Model list open under a request: Automatic, Fable, Opus, Sonnet, Haiku and As Claude Code is set, with More settings at its foot](docs/pictures/model.png)

**Model** starts on **Automatic**, which gives each task a fitting model:

| Task | Model on Automatic |
|---|---|
| Update map, Check, A real example | Sonnet |
| Map this project, Draw what is inside | Opus |
| Plan it, Plan it first, a suggestion for Add block | Opus, unless you pick another model for plans |
| Build, or requests sent from the canvas | Haiku reads the task and answers "simple" or "complex"; simple goes to Sonnet, complex to Opus |

On Automatic, one sentence at the foot of the list says which model does what. **More settings…**
under it opens a card where **Change** opens a list for each of those four lines. Planning decides
what gets built, so plans can be given a stronger model of their own, for example Fable; building,
mapping and checking stay as they were.

Pick **Fable**, **Opus**, **Sonnet** or **Haiku** instead and that one model does every task, with
no task sized up first. **As Claude Code is set** leaves the model to your own Claude Code setting.

**Effort** is how hard the model thinks about each task: **Low**, **Medium**, **High**, **Extra
high** or **Max**. More effort thinks longer, so a task takes longer and uses more of your plan.
The list starts on **Default**, which leaves the effort as Claude Code itself is set. The effort
you pick goes with each task the canvas starts and with nothing else: your own Claude Code setting
is not changed.

A real example is something you wait for, and the map already tells the agent where each block's
code is, so on Automatic it goes to the quicker model.

In each chat, each model keeps its own conversation with Claude Code, and later tasks for that
model in that chat carry it on, also after VS Code was closed and opened again. A task for one model is first told, in a few
lines, what you asked the others since it last took part and what they answered, so a request
can refer to what went before whichever model did it. If Claude Code no longer has a conversation
(it keeps them for some weeks), the task starts a new one and is told the latest of the chat the
same way; one of its steps says so. **Draw what is inside** is the exception: each block is drawn
in a conversation of its own, so that what was read for one part of a large project is not
carried along, and paid for again, with the next. Those tasks are shown in the chat and are not
part of what the agent remembers. The model and the effort are only set when a session starts, because changing either inside
a running Claude Code session would change your default for every session. A task in the
background takes what is set at that moment, also when it carries on an earlier conversation; a
terminal that is already open keeps the effort it started with. Codex always uses its own default
model.

### More settings

**More settings…**, at the foot of the **Model** list, opens a card for the choices that are made
once and then left alone: which agent to use, which model does which kind of task on Automatic,
whether Claude Code works in the background or a terminal, and whether it may try what it builds.
Every choice is a list. With Codex, which is set to its model by itself, one button under the box
says **Agent Codex** and opens the same card. Like the model and the effort, these choices are
saved as your VS Code user settings, so they are your defaults in every project. The same
settings are under **Settings → VibeCanvas**, along with the location of each agent's program if
it is not found automatically. A model the lists do not offer can be named
there, by its full name, for each kind of task. A family name typed there with a slip in it, such
as `fabel`, is read as the family that was meant. If Claude Code cannot use a model, because it
does not exist or your plan does not include it, the task's card says so and nothing is changed.

## Files

Starting an agent from the canvas writes three things to your project: `.vibecanvas/AGENT_GUIDE.md`
(with `EXAMPLE_GUIDE.md` beside it), a short section in `CLAUDE.md` and `AGENTS.md` that points the
agent at it, and a Claude Code hook in `.claude/settings.json`. The hook runs `.vibecanvas/check-map.sh` when Claude finishes a turn and
sends it back once if source files are newer than the map. It keeps quiet while a real example is
made in the background, because that task leaves the map alone.

Everything else lives in `.vibecanvas/` in your project:

| File | Written by | Purpose |
|---|---|---|
| `graph.json` | the agent | Blocks, their nesting, connections, status, files, where in the code each one is, and the commands of the run buttons, the main one marked. In a large project: the top level |
| `inside/<block id>.json` | the agent | In a large project: the inside of one block, written when you ask for it |
| `feedback.md` | the canvas | Your requests; the agent deletes it when done |
| `pending.json` | the canvas | Requests you have drafted or sent, and the blocks and connections of a sketch |
| `layout.json` | the canvas | The blocks you dragged, and where to |
| `proposal.json` | the agent | Its suggestion for something you asked to add, or its plan from your sketch or description, until you build or discard it |
| `checks.json` | the agent | What it found when it last tried the system: works, broken or untried per block |
| `example.json` | the agent | One real case followed through your code: what each block made of it, and whether that was seen running |
| `example/` | the agent | The pictures of that example, and the small script the agent ran to make them. The canvas shows pictures from this folder only |
| `AGENT_GUIDE.md` | the canvas | The map format and rules the agent follows |
| `EXAMPLE_GUIDE.md` | the canvas | What the agent follows when you ask for a real example |
| `check-map.sh` | the canvas | The Claude Code hook that keeps the map from falling behind |

Commit `graph.json`, the `inside` folder, `layout.json` and `AGENT_GUIDE.md` if you want the map to travel with the code.
`example.json` and the `example` folder hold one case of your own data: commit them only if that
is fine to share.

The chat with the agent is not among these files. It is kept in VS Code's own storage for the
workspace, on your computer, next to the restore points for Undo, so it never travels with the
code, with a commit or with a shared copy. So are your own changes to the commands of the run
buttons.

## Limits

What has and has not been tried:

- Built and tested on macOS with Claude Code 2.1. It has not been run on Windows or Linux yet, nor
  on a folder opened over a remote connection (SSH, a container, WSL).
- Codex is offered when it is installed, but it has not been tried with the real program yet.
- Turning a sketch into a plan has been tried with the real agent on two small sketches only: three
  blocks on an empty project, and two blocks drawn onto a map of twenty. Both plans kept every block
  drawn, under its name and where it was put. Larger sketches, and building from a plan of a whole
  new system, have not been tried with a real agent.
- The check against the code has been tried with the real agent on one small project only, a
  website of 24 code files: a first map, an older map brought up to date, and one change to a line
  the map pointed at. Every place the agent gave was found (38 on one map, 39 on the other), and
  after the change it had moved its pointer in the same turn. Larger projects, maps kept in
  layers, and Codex have not been tried with it.
- A real example has been tried with the real agent on three projects only: a photo classifier
  of 14 code files, a website of 24, and VibeCanvas itself. On the quicker model it took between
  9 and 36 seconds in six tries, and changed no code. On the classifier it ran all seven steps,
  for the typical case and for a case that was named, and its figures are the ones the program
  itself prints. On the other two it ran what it could reach by calling the code directly (three
  of six steps on the website, two to four of six on VibeCanvas) and marked the rest as worked
  out by reading: a form in a browser, an agent of its own. So for a project that lives in a
  browser or on a screen, expect an example that is quick and only partly run. An earlier
  version, on the strongest model and with no hurry, ran every step of the website but took more
  than three minutes. Projects that need something installed or a paid service, larger projects,
  maps kept in layers, examples worked out by reading alone, and Codex have not been tried with it.
- The run buttons have been tried in a real VS Code on macOS: a command that finishes, one that
  fails, one that keeps going until it is stopped or run again, one in a folder of its own, and a
  command changed by hand. That an agent writes good commands for them, and picks the right main
  one, has not been tried with a real agent yet. A command runs in the shell VS Code uses for its
  tasks.
- VibeCanvas is built for projects made with a coding agent, including ones that have grown to a
  few hundred files. It can map a far larger codebase a layer at a time, but it is not tuned for
  that, and the bigger a part is, the less of it the agent can read before drawing it.

How it behaves:

- The map is written by the agent, so it can be wrong. The canvas catches missing, changed and
  unclaimed files, and a block or connection that points to a line the code does not have. It
  cannot tell whether the sentence the agent wrote about a line is true. Click the sentence and
  the line is in front of you, for you or for someone who reads code.
- A line counts as found when the words the map quotes from it are in the file it names, spacing
  aside. Words that appear more than once are taken where they are nearest the line the map gave.
  A block may only point into its own files; a connection may point anywhere in the project,
  since two parts often meet in a third one's code. A file larger than 2 MB is not read, so a
  place in it counts as not found. Blocks that are only planned, blocks with other blocks drawn
  inside them, and blocks with no code of their own are not asked for a place.
- A real example is one case, written down by the agent. A step marked as run shows what the
  agent says it saw come out of your code; the canvas cannot check that for itself, and it does
  not run your code. What it does check: that every step is in a block of the map, whether the
  map shows a way from each step to the next, that each picture is an ordinary picture file
  (PNG, JPEG, GIF or WebP, up to 4 MB) inside `.vibecanvas/example/`, and whether code the example
  passes through has changed since. An example may skip blocks that only pass the case on, and may
  call at a block that serves one on its way (the rules a step uses), so only a step the map
  gives no way of reaching is called out; an answer that comes straight back along a connection
  is not. On Windows, and with **May it try what it builds** set to No,
  the agent runs nothing in the background: it is told to work the example out by reading the
  code and to mark every step as not run.
- While a block is open in place, everything is laid out automatically and blocks cannot be
  dragged. Positions you dragged come back when the blocks are closed.
- The row is the longest path through the connections marked as the main flow. When the agent
  marked none, or marked a web of them, the canvas still picks one path, which may not be the one
  you would have picked. To change it, tell the agent in the bar under the map which steps are the
  main flow; it re-marks them and the map redraws.
- Undo needs git on the machine, but does not need the project to be a git repository and never
  touches the project's own git history: restore points are kept in VS Code's storage for the
  workspace. Files the project's .gitignore excludes, `node_modules` and virtual environments are
  not part of a restore point, so they are neither restored nor removed. Undo covers the agent's
  last task only, and takes back your own edits made since it started.
- An answer at the side is laid out from the marks agents usually write (Markdown): headings,
  bold, lists, tables, code, quotes and links. A picture in an answer is shown as a link to it,
  and anything written as HTML is shown as typed. A link to a web address opens in your browser
  and a link to a file of the project opens that file; any other link is shown as plain words.
- A project's chats keep its last 200 requests between them; older ones drop off, the oldest
  first. They hold what Claude Code did in the background. What goes on in a terminal (Codex,
  Claude Code set to a terminal, or a task carried on there) is not part of them. A terminal left
  open from before a **New chat**, or from before another chat was picked, stays open, and the
  canvas no longer types into it. The chats belong to the folder as VS Code knows it: move or
  rename the project folder and they start empty.
- While the agent works, its chat stays the one under way: another can be picked, or a new one
  started, once it has finished. Deleting a chat removes it from the canvas. Claude Code's own
  record of that conversation is not touched; it stays for as long as Claude Code keeps it.
- The longer a chat, the more the agent carries along with every task, so tasks get slower and
  use more of your plan. Start a **New chat** when you turn to something else. What a model is
  told of requests it took no part in is short: the newest eight, each cut to its start and its
  end. It knows what was asked and how it ended, not every detail of the work.
- With an agent connected, requests are sent from the bar under the map. The panel's own request
  boxes appear only when no agent was found, for copying a prompt by hand.
- A sketch is planned as a whole and never built as drawn, so its blocks cannot be sent one by one.
  With no agent connected there is no planning step: blocks drawn by hand are listed as requests
  to copy.
- A plan cannot be changed by hand. Say what should be different in the plan's bar, or discard it
  to get your sketch back, change that, and plan again.
- In a map kept in layers, one inner block usually stands for "everything else in this folder".
  New files added there outside the canvas are counted with that block, so they are not listed as
  files missing from the map; the canvas only shows that the block's code has changed. **Update
  map** gives them a block of their own.
- One background task runs at a time; a second is refused until the first finishes or is stopped.
  So the insides of two blocks cannot be drawn at once.
- In a large project the agent cannot read everything, so a part's map is drawn from what shows its
  structure: documents, where it starts, what uses what. It is told to say only what it saw, but
  the larger the part, the more it has to leave out. Going one layer down gives a closer reading.
- The canvas counts up to 60,000 files in a project and says so when there are more. Hidden folders
  and folders of installed, built or borrowed things (`node_modules`, `dist`, `build`, `vendor` and the
  like) are not counted. Code is recognised by its file type: the common languages and web files
  (HTML, CSS) are counted; a language that is not on the list can still be mapped, but its files
  are not counted or watched for changes.
- The file list follows blocks whose code has a folder or file of its own. A block whose files are
  scattered with nothing in common shows the first of them.
- To open code beside the map, the canvas keeps its pane to itself while the map is in front (VS
  Code calls this a locked group, and shows a small lock on it). Closing the canvas gives the pane
  back. If you drag the canvas to another pane while other tabs share the first one, that first
  pane stays locked until you unlock it from its **...** menu.
- The map goes to a file's block when the file becomes the one you are looking at. Clicking the
  file that is already in front does nothing more.
- In a terminal, the canvas cannot see whether the agent is busy or waiting for permission.
- Background conversations are remembered until the VS Code window is reloaded.
- Sizing up a task is a judgement by a small model, so it can misjudge. Pick one model for every
  task in the agent settings when it matters.
- The end-of-turn map check exists for Claude Code only, and not on Windows. Codex relies on the
  instructions in `AGENTS.md`.
- Only the first folder of a multi-root workspace is used.

## Problems and ideas

Found something that does not work, or that reads wrong? Please
[open an issue](https://github.com/BarryTang22/vibecanvas/issues).

## Working on VibeCanvas

How to build it, run its tests and try it against a real agent is in [DEVELOPMENT.md](DEVELOPMENT.md).

## Licence

Copyright 2026 Barry Tang. Released under the [Apache License 2.0](LICENSE). The libraries packaged
with the extension are listed, with their licences, in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
