# VibeCanvas user guide

Everything VibeCanvas does, in detail. For a short introduction, installation and a quick start, see
the [README](../README.md).

- [Using the canvas](#using-the-canvas)
- [Everything it does](#everything-it-does)
- [How it works with the agent](#how-it-works-with-the-agent)
  - [Where the agent runs](#where-the-agent-runs)
  - [Which model does the work](#which-model-does-the-work)
  - [More settings](#more-settings)
- [Files](#files)
- [Limits](#limits)

## Using the canvas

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
- **When the map falls behind the code:** click **Update map**. Work you do with the agent in a
  terminal leaves the map alone; the blocks whose code changed get a small grey mark until then.
- **To read what the agent answered, today or last week:** open the list of chats under the box
  you type in, and pick one. It opens at the side, and the agent carries it on from there.
- **To choose who does the work:** the lists **Model** and **Effort**, under the same box.

**Try the example map** shows a sample system if you want to look around first.

## Everything it does

- **Live.** As it builds what you asked for on the canvas, the agent keeps `.vibecanvas/graph.json`
  up to date. Blocks appear on the canvas as they are planned, started and finished. Work you give
  the agent in a terminal leaves the map alone, so it costs nothing extra; **Update map** brings the
  map up to date afterwards, starting from the files that changed.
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
- **Does it work?** When the agent builds something in the background it may run it, so it can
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
  **Undo** (then **Redo**) on the result card and in the toolbar. The restore point lasts until the
  next task that changes code, or until you close the window.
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
  exist, code that changed after the map was last updated (a small grey mark), and source files no
  block accounts for. Data, logs and other files that are not code never count as a change.
- **Two-way.** Attach a request to a block, draw a connection, ask for a block or connection to be
  removed, then send the batch to your agent. The requests clear when the agent has applied them.

It connects directly to **Claude Code** and **Codex**. Both work in the background with their
progress shown on the canvas, and both keep the same chats. With neither installed, the canvas
copies each request for you to paste into the agent you use.

## How it works with the agent

### Where the agent runs

**The agent works in the background.** A card on the canvas shows what it is doing, step by step,
then the first lines of its answer. Press the answer, or **Show details**, to read all of it in
the chat at the side of the map. **Stop** ends it. Nothing opens in the terminal.

In the background it can read and edit files in the project without asking, because starting the
task is the permission. Whatever it runs, it runs inside the agent's own sandbox: a command can
write only inside the project folder (and the system's temporary folder), cannot reach the
internet, and cannot ask to leave the sandbox. So the agent can run the project's tests and
programs, but cannot install packages or touch anything else on the machine. For those, open the
card's details and choose **Continue in terminal**, which opens the same conversation in a VS Code
terminal, where the agent can ask you. The chat marks where the conversation went; what is said in
the terminal stays in the terminal.

The two agents differ in a few ways here:

| | Claude Code | Codex |
|---|---|---|
| Tasks that only touch the map (**Map this project**, **Draw what is inside**, **Update map**, a suggestion, a plan) | Gets file reading and writing only, and no commands | Reads files with commands, so it always has those, in its sandbox. It is told not to run your project |
| **May it try what it builds** set to No | Commands are refused, and listed in the card's details | It is told not to run your project |
| The tools you gave it yourself (tool servers, apps, plugins) | The ones you have allowed for good work here too | Left out, and so are the exceptions to its sandbox you once allowed: both would reach past the project folder |
| After **Continue in terminal** | Works the way you have it set up yourself | Works freely inside the project folder and asks before anything else, except what you once allowed for good; your own settings for this do not count |
| On Windows | Works in the background, and never runs commands there | Works in a terminal only |

To always use a terminal instead, change **Where the agent works** under **More settings…**, or
**Settings → VibeCanvas → Run Agent In**. The first time an agent runs in a terminal in a new
folder it asks whether you trust the folder; answer there. The canvas cannot see whether an agent in
a terminal has finished, so the box under the map waits until that terminal is closed. Close it when
the agent is done, then ask for the next thing.

### Which model does the work

Two lists stand under the box you type a request in: **Model** and **Effort**. Nothing is typed, and
what you pick holds for every task the canvas starts from then on. What they offer depends on the
agent, and each agent keeps its own two choices.

![The Model list open under a request: Automatic, Fable, Opus, Sonnet, Haiku and As Claude Code is set, with More settings at its foot](pictures/model.png)

#### Model

**Model** starts on **Automatic**, which gives each task a fitting model:

| Task | With Claude Code | With Codex |
|---|---|---|
| Update map, Check, A real example | Sonnet | Sol |
| Map this project, Draw what is inside | Opus | Astra |
| Plan it, Plan it first, a suggestion for Add block | Opus, unless you pick another model for plans | Astra, unless you pick another model for plans |
| Build, or requests sent from the canvas | Haiku reads the task and answers "simple" or "complex"; simple goes to Sonnet, complex to Opus | The same, with Luna, Sol and Astra |

On Automatic, one sentence at the foot of the list says which model does what. **More settings…**
under it opens a card where **Change** opens a list for each of those four lines. Planning decides
what gets built, so plans can be given a stronger model of their own; building, mapping and checking
stay as they were. A real example is something you wait for, and the map already tells the agent
where each block's code is, so it goes to the quicker model.

Pick one model instead, such as **Opus** or **GPT-6.3-Astra**, and it does every task, with no task
sized up first. **As Claude Code is set** (or **As Codex is set**) leaves the model to your own
setting.

Codex's models are the ones your Codex says it has, each with what Codex says it is good for. The
canvas asks for them when it opens, so a new one is there as soon as Codex offers it, and Automatic
always takes the newest of a kind. The newest of each kind are in sight; the rest are behind **Older
models**. This needs Codex 0.169 or later: an older one works in a terminal only, and may offer
nothing but **As Codex is set**.

#### Effort

![The Effort list open with Codex at work on GPT-6.3-Astra: Default, Low, Medium, High, Extra high, Max, Ultra and Persistent](pictures/effort.png)

**Effort** is how hard the model thinks about each task: **Low**, **Medium**, **High**, **Extra
high** or **Max**. More effort thinks longer, so a task takes longer and uses more of your plan.
The list starts on **Default**, which leaves the effort as the agent itself is set.

With Codex, how far it goes depends on the model, and some go two steps further:

- **Ultra**: Codex may split a task among several helpers that work at the same time.
- **Persistent**: Codex goes on by itself until it finds nothing left to improve, for hours and up to
  a day. This uses far more of your plan than anything else on the list. Only building goes on like
  this; maps, plans, checks and examples get **Max**. Keep VS Code open while it works: closing the
  window stops the task. **Stop** ends it at any moment, and what it has written by then stays.

A model that does not go as far as the level you picked gets the most it has, and the list shows
which that is.

The model and the effort you pick go with each task the canvas starts and with nothing else: your own
settings in Claude Code or Codex are not changed. A task in the background takes what is picked at
that moment, also when it carries on an earlier conversation. A terminal that is already open keeps
what it started with, because changing it there would change your default everywhere.

#### What the agent remembers

In each chat, each model keeps its own conversation with the agent, and later tasks for that model
in that chat carry it on, also after VS Code was closed and opened again. A task for one model is
first told, in a few lines, what you asked the others since it last took part and what they
answered, so a request can refer to what went before whichever model did it. That holds across the
two agents as well: switch from one to the other in the middle of a chat and it goes on, with a
name beside each answer that was the other one's.

If the agent no longer has a conversation (each keeps them for a while), the task starts a new one
and is told the latest of the chat the same way; one of its steps says so. **Draw what is inside**
is the exception: each block is drawn in a conversation of its own, so that what was read for one
part of a large project is not carried along, and paid for again, with the next. Those tasks are
shown in the chat and are not part of what the agent remembers.

### More settings

**More settings…**, at the foot of the **Model** list, opens a card for the choices that are made
once and then left alone: which agent to use, which model does which kind of task on Automatic,
whether the agent works in the background or a terminal, and whether it may try what it builds. Every
choice is a list, and each agent keeps its own models. Like the model and the effort, these choices
are saved as your VS Code user settings, so they are your defaults in every project. The same
settings are under **Settings → VibeCanvas**, along with the location of each agent's program if it
is not found automatically. A model the lists do not offer can be named there, by its full name, for
each kind of task. A Claude family name typed there with a slip in it, such as `fabel`, is read as
the family that was meant, and a Codex one such as `astra` is the newest of that kind. If the agent
cannot use a model, because it does not exist or your plan does not include it, the task's card says
so and nothing is changed.

## Files

VibeCanvas writes only into `.vibecanvas/` in your project. Nothing goes into `CLAUDE.md`,
`AGENTS.md` or the agent's settings, so the agent hears of the map only in a task from the canvas.
Versions up to 0.2.6 did put a short section in `CLAUDE.md` and `AGENTS.md` and a check in
`.claude/settings.json`; opening the project with a newer version takes them out again, and leaves
the rest of those files as it was. An agent session that was already open keeps the old notes until
it is started again.

The files in `.vibecanvas/`:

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
| `.gitignore` | the canvas | Keeps the working files above out of git, unless the folder already had one |

Commit `graph.json`, the `inside` folder and `layout.json` if you want the map to travel with the
code. The `.gitignore` the canvas writes keeps the rest out: the guides, your drafted requests,
checks and real examples. A real example holds one case of your own data, so commit it only if
that is fine to share.

A list that is empty leaves no file behind, and **Undo** puts the map back with the code, even in a
project that has git ignore `.vibecanvas/`.

The chat with the agent is not among these files. It is kept in VS Code's own storage for the
workspace, on your computer, next to the restore point for Undo, so it never travels with the
code, with a commit or with a shared copy. So are your own changes to the commands of the run
buttons.

## Limits

What has and has not been tried:

- Built and tested on macOS with Claude Code 2.1. It has not been run on Windows or Linux yet, nor
  on a folder opened over a remote connection (SSH, a container, WSL).
- With Codex, what has been tried is the real program, versions 0.177 and 0.178 on macOS, against a
  stand-in for its service: working in the background, staying inside the project folder, carrying a
  chat on, stopping, going back for the map, carrying on in a terminal, and every model and level of
  effort being the one that was picked. What its models then make of a map, how long they take, and
  a task that really goes on for hours have not been tried.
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
  touches the project's own git history. It covers the agent's last task only, and takes back your
  own edits made since it started. The restore point is kept in VS Code's storage for the workspace,
  one at a time, and is deleted when the window closes: after that the canvas can no longer undo
  that task.
- A restore point holds no file over 20 MB, and at most 200 MB and 20,000 files in all, the code
  first. What does not fit, such as a model or a large set of pictures, is neither restored nor
  removed by Undo: if a task deletes such a file, Undo cannot bring it back. The question you get
  before an Undo says which changes it leaves as they are. Also left out, without a word: files the
  project's `.gitignore` excludes, `node_modules`, virtual environments, what tools keep in folders
  like `.cache`, and other git repositories inside the project.
- An answer at the side is laid out from the marks agents usually write (Markdown): headings,
  bold, lists, tables, code, quotes and links. A picture in an answer is shown as a link to it,
  and anything written as HTML is shown as typed. A link to a web address opens in your browser
  and a link to a file of the project opens that file; any other link is shown as plain words.
- A project's chats keep its last 200 requests between them; older ones drop off, the oldest
  first. They hold what the agents did in the background. What goes on in a terminal (an agent set
  to work there, or a task carried on there) is not part of them. A terminal left
  open from before a **New chat**, or from before another chat was picked, stays open, and the
  canvas no longer types into it. Codex can have a conversation open in one place only, so close
  such a terminal before you go on with its chat; the canvas says so if you forget. The chats
  belong to the folder as VS Code knows it: move or rename the project folder and they start empty.
- While the agent works, its chat stays the one under way: another can be picked, or a new one
  started, once it has finished. Deleting a chat removes it from the canvas. The agent's own record
  of that conversation is not touched; it stays for as long as the agent keeps it.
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
- In a terminal, the canvas cannot see whether the agent is busy, waiting for permission or done,
  so nothing more can be asked from the map until that terminal is closed.
- A command that Codex's sandbox stopped may be missing from the steps: Codex does not always report
  those. Its answer is where it says what it could not do.
- **Continue in terminal** is there for the last task until the VS Code window is reloaded. After
  that, the next request carries the same conversation on.
- Sizing up a task is a judgement by a small model, so it can misjudge. Pick one model for every
  task in the agent settings when it matters.
- On Linux, Claude Code's and Codex's sandboxes can leave empty placeholder files (such as
  `.bashrc` or `.vscode`) in the project when a task is stopped in the middle of a command. The
  canvas clears away the ones that appeared during a task it stopped. Those left by a session in a
  terminal, or by a window that was closed mid-task, are not looked for.
- Only the first folder of a multi-root workspace is used.
