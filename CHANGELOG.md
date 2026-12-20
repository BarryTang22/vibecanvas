# Changelog

## 0.2.8

- The description no longer ends with a note about Anthropic and OpenAI. Nothing else has changed.

## 0.2.7

- **Claude Code and Codex leave the map alone unless you ask on the canvas.** Up to 0.2.6 VibeCanvas
  put a note in `CLAUDE.md` and `AGENTS.md` and a check in Claude Code's settings, so the agent read
  its guide and brought the map up to date after every change, even for work you gave it in a
  terminal, and Codex was sent back to the map after its tasks. That cost time and usage you had not
  asked for. Now nothing is added outside `.vibecanvas/`. Tasks from the canvas still keep the map in
  step, and **Update map** brings it up to date after work done elsewhere. Opening a project with
  this version takes the old notes out and leaves the rest of those files as they were; an agent
  session that was already open keeps them until it is started again.
- **Update map reads less.** It is told which files changed since the map was last up to date, and
  to change only the entries that need it, with small edits instead of writing the whole map again.
  A conversation that has read the guide already is not asked to read it again.
- **A calmer map.** Code that changed since the map was drawn is the everyday state of a project, so
  its block gets a small grey mark instead of a yellow "!". The "!" now means the map points to
  something the code does not have.
- **Undo puts the map back too,** also in a project whose `.gitignore` leaves out `.vibecanvas/`.
  Until now the code went back but the map went on showing the work that was undone.
- **A tidier project folder.** The canvas's working files in `.vibecanvas/` (the guides, your drafted
  requests, checks and real examples) come with a `.gitignore` of their own, so they stay out of git;
  the map itself does not. An empty list of requests or of dragged blocks leaves no file behind.
- **Less work in the background.** Nothing of the project is looked through until the canvas is
  opened, and nothing while it is closed or out of sight. Only code counts as a change, so a folder
  full of data no longer hides the code: a project with 400,000 data files is looked through faster
  and with a third of the memory, and all its code is found.
- **Sizing up a task leaves no conversation behind** in Claude Code's own records.
- **On Linux, a stopped task leaves no stand-in files.** Claude Code's and Codex's sandboxes can leave
  empty files such as `.bashrc` or `.vscode` in the project when a task is stopped in the middle of
  a command. The canvas clears away the ones that appeared during the task it stopped.
- **With no agent installed,** the canvas copies each request for you to paste into the agent you
  use. The **Set Up Agent Instructions** command is gone.

## 0.2.6

- **It no longer fills up your disk.** So that the agent's last task can be undone, VibeCanvas keeps a
  copy of the project in VS Code's storage. Up to 0.2.5 it never deleted any: after a task, every
  save of any file added another copy for as long as the window was open, large files included, and
  all of it stayed. Now there is one restore point at a time, of at most about 200 MB. Looking for
  changes copies nothing, and closing the window deletes it.
- **What earlier versions left behind is deleted.** This happens by itself shortly after a window
  opens with this version: at once for the project in it, and for your other projects on the same
  computer when they have not been used for a day. With a project opened over SSH, that computer is
  the server.
- **Less memory.** Git no longer tidies up those copies in the background, which could take gigabytes
  of memory in a project with large files.
- **Undo leaves very large files alone.** A file over 20 MB, and data beyond the 200 MB, is not copied,
  so Undo neither restores nor removes it, and says so before it starts. Until now one very large
  file could mean a minute's wait before each task, and then no Undo at all. Keep a copy of your own
  of large files that you cannot do without.
- **Undo no longer deletes a file that git ignores.** When a task had changed the project's
  `.gitignore`, a file that was ignored until then, such as `.env`, looked new to Undo and was removed.

## 0.2.5

- **Codex works in the background, like Claude Code.** Its tasks no longer open a terminal. The card
  on the map shows what it is doing step by step, the block it is working on lights up, **Stop** ends
  it, and its answer is read at the side. When it has changed code and left the map behind, the canvas
  sends it back for that once. Whatever your own Codex settings allow, work in the background can write
  only inside the project folder (and the system's temporary folder) and has no internet; **Continue
  in terminal** carries the same conversation on where Codex can ask you. To keep Codex in a terminal,
  choose that under **More settings…**. This needs Codex 0.169 or later, and on Windows it still works
  in a terminal.
- **Chats with Codex are kept,** carried on the next day, and picked again from the list under a
  request. Both agents can take part in one chat: whichever you switch to is told what was said to the
  other, and each answer of the other one carries its name.
- **Model and Effort for Codex.** The two lists under a request offer Codex's own models and levels
  of effort. **Automatic** gives each task a fitting model, as it does with Claude Code; or pick one
  of the models your Codex says it has, with older ones behind **Older models**. How far the effort
  goes depends on the model, up to **Ultra**, where helpers share the work, and **Persistent**, where
  Codex keeps at a build for hours. Your own Codex settings are never changed. This replaces the
  **Agent Codex** button; which agent does the work is still changed under **More settings…**.
- **No list is cut off any more.** With a terminal open under the canvas there was room for only the
  first few choices, and nothing showed that there were more. A list now lies over whatever is in its
  way, and where even that is not enough room, its edge shows that there is more.
- **What to do while a terminal is open.** The canvas cannot see whether an agent in a terminal has
  finished, yet the box under the map said that it was working. It now says to close the terminal
  once the agent has finished.
- **Installing it from VS Code.** VS Code's own search currently leaves out extensions that are new to
  the Marketplace, so the README gives two ways that do work.
- With neither agent installed, the canvas offers **Get Codex** beside **Get Claude Code**.
- In a narrow canvas a model's name is no longer cut short while the name of the chat can still give
  way.

## 0.2.4

- **A clearer front page.** The README opens with a short demo of the canvas at work, then the
  features in brief, what you need, how to install it, a quick start, how it works, privacy and
  security, the settings and commands, and answers to common questions. The full description of
  every button and what happens behind it moved to a [user guide](docs/guide.md). Nothing in the
  extension itself has changed.

## 0.2.3

- **Run buttons on the map.** The agent writes down the few commands that run a project, each
  named for what it does, so nobody has to remember them, and marks the main one: the way this
  project is run every time, such as **Start the website**. That one stands as a button along the
  top of the map. The others, used now and then (getting what it needs, the checks, making it
  ready to hand over), wait in a list behind **More**, so the map stays calm. Press one to run it
  in a terminal of its own, and again to stop it; one run from the list stands beside the main one
  until something else is run. A tick or a cross says how the last run went, and a run that ended
  with a problem goes to the agent with **Ask the agent to fix it**. The arrow beside a button, or
  the pencil in the list, shows its command, to change a little before running it: the change is
  kept until the agent rewrites the command, and **Back to the original** undoes it. A program
  that shows web pages gets a button that opens them while it runs, and pointing at a run button
  lights the block where the run starts. The agent writes the list when it maps or builds a
  project, and is told never to put on it a command that deletes data, publishes, deploys, pushes
  or spends money. A map of code that has none offers **Add ways to run it**, and a list that
  marks none as the main one offers **Pick the main way to run it**: one press, on the quicker
  model.

## 0.2.2

- **Model, effort and chats where you type.** Under the box a request is typed in stand three
  short lists: the chat the request goes to, the **Model** that does the work and the **Effort**
  it puts in. The **Agent** button is gone from the toolbar, and so is its panel. The few choices
  that are made once (which agent, which model for which kind of task, background or terminal,
  whether it may try what it builds) are behind **More settings…** at the foot of the Model list.
  The same two lists stand on a plan, on a sketch and on an empty canvas, wherever a task is
  started.
- **The chat at the side.** What the agent answers is no longer squeezed into the card over the
  map. The card shows the first lines and stays small. Press them or **Show details**, and the
  chat opens at the side of the map, where there is room to read it, and the map makes room
  beside it. It holds everything you asked in it and everything the agent answered, oldest first,
  with a line for each day.
- **Laid out to be read.** Each answer is shown with its headings, bold words, lists, tables, code
  and links, where it used to show the marks the agent types for them (`##`, `**`, `|`). A web
  link opens in your browser and a link to a file of the project opens that file. Nothing else in
  an answer can be pressed, and anything written as HTML is shown as typed.
- **Chats that are kept.** A project's chats are kept from one day to the next, on your computer
  only and outside the project folder, so they are never part of a commit or of a shared copy.
- **The agent carries the conversation on.** Its memory used to end whenever the VS Code window
  was reloaded, and on Automatic a request that went to another model knew nothing of the ones
  before it. Now each model's conversation is picked up again after a restart, and a model is
  first told, in a few lines, what you asked the others and what they answered.
- **New chat** starts one with nothing remembered, for when you turn to something else. The
  chat you leave stays in the list under the box, named after what it began with: pick it there
  and it is read at the side and carried on where it stopped, by the conversation the agent had
  in it. **Delete this chat** removes one chat, after asking, and does not touch your code or
  the map.
- Each request shows the words you typed, and each answer has its own steps, the commands it
  could not run and how long it took. A task stopped by closing the window is kept as stopped.
  With a block picked on the map, two tabs go between the block and the chat, and a task started
  while the chat is open shows its progress there. Closing the chat puts the finished task's
  card away too, so nothing is left over the map.
- If Claude Code no longer has a conversation, or the conversation has grown past what the model
  takes, the task starts a new one by itself, told the latest of the chat, where it used to stop
  with an error.
- A model's family name typed with a slip in it, in the VS Code settings or in the boxes earlier
  versions had (for example `fabel` for Fable), is now read as the family that was meant. It used
  to be handed to Claude Code as typed, which stopped the task.
- When Claude Code cannot use a model, the task's card says so in plain words and where to pick
  another, in place of Claude Code's own advice to "run --model".

## 0.2.1

- **Model and effort from two lists.** The Agent panel now has a **Model** list (Automatic, Fable,
  Opus, Sonnet, Haiku, or as Claude Code is set) and an **Effort** list (Default, Low, Medium,
  High, Extra high, Max), and nothing in it is typed any more. The effort goes with each task the
  canvas starts and leaves your own Claude Code setting alone. The Agent button shows what is set.
- On Automatic, one sentence says which model does what, and **Change** opens a list for each kind
  of task. A choice of best, balanced or fast saved by an earlier version still holds, and shows
  as the model it stood for.
- A task's card names the effort it was started with, and so does a terminal the canvas opens.
- If your Claude Code is too old to have an effort setting, the card says so and what to do,
  where it used to show the program's own error.

## 0.2.0

- **Found in the code.** A map drawn by an agent could describe code that is not there. The agent
  now says, for every block that has code and every connection between built blocks, where in the
  code it is: a file, a line, a few words from that line, and a sentence about what happens
  there. The canvas looks each one up itself, without the agent and at no cost, and again whenever
  the code changes. A note in the header reads **Found in the code**, or counts what was not found
  and lists it with the reason. Those blocks get a small **!**, and **Update map** is told which
  ones to look at again.
- Click a block or a line: under **Code**, each sentence opens the file beside the map with that
  line picked out. The Code section now comes before what a block receives and produces.
- A map from an earlier version is not marked as wrong. The ask bar offers **Link the map to the
  code** instead.
- A shared copy says in words where each part was found, and carries none of the quoted code.
- **A real example.** Play has a second tab, **Make a real example**. One press, with nothing to
  type, and the agent runs one typical case through your own code, without changing it, and
  writes down what each block gave out. The canvas plays it on the map: each block lights up in
  turn, the card shows what came out of it (a picture, a few bars, a small table or a few words),
  and a picture travels along the line into the next block.
- It is made by the quicker model, which is told to take the short way, so it is usually ready
  within a minute. A block it cannot run in one short try is worked out from reading the code and
  marked that way. **Follow a different case** lets you name the case yourself.
- The example says how far it can be trusted: how many steps really came out of the running code,
  which were only worked out by reading, where the code failed, where it goes somewhere the map
  shows no way to, and whether the code has changed since it was made.
- A shared copy does not carry a real example, since it holds the project's own data.

## 0.1.1

- The description now says first who VibeCanvas is for: people who do not program. Nothing about
  how it works has changed.

## 0.1.0

First public version.

- A project drawn as a map of blocks and connections in everyday words, kept up to date by Claude
  Code or Codex as it works, with the main path in one straight row.
- Play, a step-by-step walk-through of how the system works.
- An ask bar under the map, requests attached to blocks, and Add block with a suggestion shown
  before anything is built.
- Sketch first: draw blocks and connections, have them turned into a plan, build when it looks right.
- Check that it works, with a tick or a cross on each block.
- Undo and Redo of the agent's last task.
- Share the map as one web page.
- Maps in layers for projects that have grown, with the file list and the map following each other.
