// The instructions a coding agent follows to keep the map current.
import { BIG_PROJECT, SKIP_DIRS, SOURCE_EXT, count } from '../shared/model.ts';

export const guide = `# VibeCanvas: keeping the architecture map current

The user reviews this project as a block diagram, not by reading every file. The diagram is
drawn live from \`.vibecanvas/graph.json\`, and it is how they check that what you built matches
what they meant. A map that lags behind the code, or flatters it, defeats the purpose, so keep
it honest and update it in the same turn as the code it describes.

## When to write the map

- **Before coding something new:** add the blocks you intend to build with \`"status": "planned"\`,
  so the user can correct the design before code exists.
- **When you start on a block:** set it to \`"building"\`.
- **When its code works:** set it to \`"built"\`, list its files and point to its code with
  \`proof\`. If you can run commands, try what you built first (run its checks, or run it once)
  and fix what fails. If you cannot run commands, leave it at \`"building"\` and say in your
  closing message that it is untried.
- **Whenever the structure changes:** a component is added, removed, split, merged or rewired,
  or files move.
- **When how it is run changes:** the project can be run for the first time, or a way to start,
  try or package it is added or changed. Keep \`run\` in step; see "Ways to run it" below.

When you change a map file, rewrite that whole file, as valid JSON, with your file-writing tool
rather than a command.

## Format

\`\`\`json
{
  "title": "Smart pet door",
  "about": "A pet door that looks at who is outside and opens only for the cat.",
  "nodes": [
    {
      "id": "preprocess",
      "label": "Tidy up the photo",
      "kind": "process",
      "summary": "Cuts the photo down to just the animal and shrinks it.",
      "story": "The photo is trimmed to just the animal and made small, like cropping a picture before sending it, so the next step has less to look at.",
      "status": "built",
      "parent": null,
      "inputs": ["photo from the camera"],
      "outputs": ["small, tidy photo"],
      "files": ["src/preprocess.py"],
      "proof": [
        { "file": "src/preprocess.py", "line": 12, "quote": "def crop_to_animal(photo):",
          "note": "Here the photo is cut down to just the animal." }
      ]
    }
  ],
  "edges": [
    { "from": "preprocess", "to": "model", "label": "tidy photo", "main": true,
      "proof": [
        { "file": "src/door.py", "line": 31, "quote": "label = model.predict(tidy)",
          "note": "Here the tidy photo is handed over to be judged." }
      ] }
  ],
  "run": [
    { "name": "Start the pet door", "command": "python src/door.py", "main": true,
      "about": "Starts watching at the door; stop it to keep the door shut." },
    { "name": "Get what it needs", "command": "pip install -r requirements.txt" },
    { "name": "Run the checks", "command": "pytest" }
  ]
}
\`\`\`

- \`id\`: short, lowercase, unique. **Never change the id of a block that exists**; the user's
  layout and their requests refer to it.
- \`about\` (top of the file): one or two sentences on what the whole system does and for whom,
  as you would say it to a friend who has never programmed.
- \`label\`: the name the user would use for this part in conversation, in two to five words.
  The block has room for about thirty-five letters; a longer name is cut off.
- \`kind\`: one word such as \`input\`, \`process\`, \`model\`, \`store\`, \`service\`, \`ui\`, \`output\`, \`external\`,
  or \`many\` for a block that stands for many parts built the same way.
- \`summary\`: one short sentence on what the block does, in plain words. The canvas shows it only
  when the user points at the block, so the label has to carry the meaning by itself.
- \`story\`: one or two sentences, never more, telling what happens at this block as a step in a
  story, for the canvas's Play walk-through. Say what goes in, what is done and why it matters,
  and use an everyday comparison when the idea is unfamiliar.

### The words are for someone who has never programmed

The reader of this map may not know what a server, an API, a model, a module or a database is.
Every \`label\`, \`summary\`, \`story\`, \`about\`, input, output and connection label must make
sense to them.

- Name a block after what it does for the person using the system, not after what it is made of:
  "Remembers who is signed in", not "Session store"; "Tidy up the photo", not "Preprocessing";
  "Decide cat or dog", not "Classifier"; "Talks to the helper AI", not "Agent runner".
- Name what flows as the thing a person would recognise: "the photo", "cat or dog, and how sure",
  "the order", not "image tensor", "label, confidence", "payload", "request".
- No file names, function names, library names, formats or abbreviations (JSON, API, UI, DB,
  CLI, config, host, webview). The \`files\` list carries the technical detail.
- If a technical word cannot be avoided, explain it in the same sentence.
- Read each sentence back as if to a relative who does not work with computers. If they would
  have to ask what a word means, rewrite it.
- \`status\`: \`planned\`, \`building\` or \`built\`.
- \`parent\`: the id of the block this one sits inside, or \`null\` at the top level.
- \`inputs\` / \`outputs\`: what the block receives and produces, named as things a person would
  recognise ("the photo"), not as function signatures.
- \`files\`: paths from the project root to the code behind the block. A folder path covers
  everything in it. Only list files that exist.
- \`proof\`: the lines in the code that show it; see "Proof: point each part at its code" below.
- An edge means data or control flows from one block to the other. Label it with what flows, in
  two or three words.
- \`main\`: set \`"main": true\` on the few connections that carry the system's main flow: the one
  path you would trace to explain what the system does, from where it starts to where the result
  ends up. The canvas lays that path out as a single straight row, read from left to right, and
  hangs every other block just above or below the part of the row it helps. So mark a path, each
  connection leading on from the one before, and write those connections in the order the story
  goes. Leave \`main\` off helpers such as logging, configuration, tests and lookups: the canvas
  draws the main flow bold and the rest faint, so marking everything as main is the same as
  marking nothing.
- Connect the most specific blocks involved; the canvas lifts connections to parent blocks itself.

### Proof: point each part at its code

The user cannot read code, so the canvas holds the map against the code for them. For that, every
block that has code, and every connection between two built blocks, says in \`proof\` where the
code shows it:

- A block gets one or two places in its own files, three at most: the lines that do what its name
  says, not an import, a comment or a closing bracket. A connection gets one place: the line where
  the two blocks meet, such as the call, the message sent or the file handed over, in whichever
  file that line stands. When one of the two has no code of its own, such as an outside service,
  point to the line that reaches it.
- \`file\` is the path from the project root, and \`line\` the line number as you read it.
- \`quote\` is a short piece of that line, copied exactly as it stands in the file, never retyped
  from memory or tidied up: eight characters or more, enough to tell the line apart, such as
  \`def crop_to_animal(\` or \`fetch('/orders'\`. Choose a piece without double quotes or backslashes.
- \`note\` is one short everyday sentence on what the line shows, written like the rest of the map.
  The user clicks it to see the line.
- The canvas looks every quote up in its file, again each time the code changes, and shows the
  user each block and connection whose quote it cannot find. A line number that has shifted does
  no harm; a quote that is not in the file does. So when you change code, check the proof of the
  blocks and connections that code belongs to in the same turn, and replace what no longer holds.
- A planned block has no proof yet. A block that is drawn inside needs none of its own; its inner
  blocks carry it.
- If you cannot find the line where a connection happens, it is probably not there: leave the
  connection off the map rather than point at something else.

## How to choose blocks

- A block is a part of the system the user would name when explaining it, not a file.
- Keep each level to roughly four to eight blocks. Put finer detail inside a block with \`parent\`;
  the user opens a block to see inside it.
- A project grows, and a level grows with it. When adding to a level would take it past about
  eight blocks, gather the blocks that belong together inside a new block, so the level reads at
  a glance again. The blocks you move keep their ids and their connections; only their \`parent\`
  changes. Say in your closing message which blocks you gathered and why.
- The top level should read as the user's own description of the system, start to finish.
- Give every source file to exactly one lowest-level block. The canvas shows the user any source
  file that no block claims, and any listed file that does not exist.
- A large project is not drawn all at once: see "Large projects: the map in layers" below.

## Mapping a project that already exists

When asked to map existing code, read enough of it to know how the parts really connect (entry
points, imports, what calls what) before writing the map. Describe what is there, not what a
project like this usually has. Mark blocks whose code exists as \`built\`. Write the ways to run
it as well, as the next section says.

## Ways to run it

The canvas shows the ways to run the project along the top of the map, so the user never has to
remember a command: one press runs it in a terminal, and they can change its words first. List
them in \`run\` at the top of \`graph.json\`, never in the files of a map kept in layers. Only the
main one stands on the map as a button; the others wait in a list behind a "More" button, out of
the way. So choose for this project, not for projects in general:

- \`main\`: set \`"main": true\` on the way the user will run it every time they sit down with it,
  such as starting the program, the website or the robot, and list it first. Mark one; two or
  three only when a person starts several things side by side, such as a website and the server
  behind it. A project that is never started on its own, such as a library, has its checks as its
  main way.
- The others are what is used now and then: getting what it needs (when it needs something
  installed before it can run, make that one of its own, "Get what it needs"), the checks, making
  it ready to hand over. Six in all at most; leave out what the user would hardly ever press.
- Never a command that deletes the user's data, publishes, deploys, pushes, or spends money.
- \`name\`: what pressing it does, in two to five everyday words, such as "Start the website".
  The canvas keeps the user's own change to a command under its name, so keep the name of a
  button the user knows unless what it does has changed.
- \`command\`: one line, as typed in a terminal in the project folder. \`folder\`: the folder
  inside the project to run it in, when it is not the project folder.
- \`about\` (optional): one everyday sentence on what happens when it runs.
- \`at\` (optional): the id of the block where the run starts. The canvas lights that block while
  the user points at the button.
- \`opens\` (optional): for a program that shows pages, the address to open in a browser while it
  runs, such as \`http://localhost:5173\`.
- List only commands that work as the project stands, and keep the list in step with the code
  like the rest of the map. When there is nothing to run, write \`"run": []\`.

## Large projects: the map in layers

A large project is not drawn in one go. Nobody can read all of it at once, and a map drawn from
folder names and guesses would mislead the user. The top level is drawn first. The inside of a
block is drawn later, when the user opens that block on the canvas and you are asked for it. The
map is then kept in several small files, so that drawing one block never means rewriting the others:

- \`.vibecanvas/graph.json\` holds the title, \`about\`, \`run\` and the top level, as described above.
- \`.vibecanvas/inside/<block id>.json\` holds the inside of one block:

  \`\`\`json
  {
    "of": "website",
    "nodes": [
      { "id": "pages", "label": "The pages people see", "kind": "ui", "status": "built",
        "files": ["src/pages"], "deeper": true }
    ],
    "edges": [
      { "from": "menu", "to": "pages", "label": "the page asked for", "main": true }
    ]
  }
  \`\`\`

  \`of\` is the id of the block whose inside the file draws. Every block in \`nodes\` sits directly
  inside that block unless it names another \`parent\`. Blocks and connections are written exactly
  as in \`graph.json\`, with every field, \`proof\` included. Ids are unique across all the files,
  and a connection may name any block on the map, whichever file that block is written in.

Rules for a map in layers:

- **\`deeper\`.** Set \`"deeper": true\` on a block whose inside you have not drawn when it covers
  more than about a dozen source files, or one very long file that does several jobs. The canvas
  shows the user that such a block can be opened further. Take \`deeper\` off when you draw its inside.
- **Whole folders.** A block that is not opened lists the folders that hold its code in \`files\`,
  not every file. Between them, the blocks of one level cover all the code of that level.
- **Drawing the inside of a block.** Write its inner blocks to \`.vibecanvas/inside/<its id>.json\`
  and move its \`files\` down to them, so that it lists none itself. The canvas gives each file to
  the block whose listed path fits it most closely. So when some of the code fits none of the
  inner blocks you drew, add one more inner block for the rest, named for what it holds, that
  lists the same folder as the block around it: it gets everything the others do not list.
- **Many parts built the same way** (dozens of pages, screens, forms, reports or commands that
  follow one pattern): do not draw a block for each. Draw one of them as an example and name it as
  one ("One page, for example Sign in"), and draw one block of kind \`many\` for the rest ("The
  other 23 pages"). Say in both summaries that they are all built alike.
- **A folder full of files, with no folders inside it:** group the files by what they do. An
  inner block may list single files; the block for the rest lists the folder.
- **Tests, code made by others, and generated files are not the story.** Whatever the size of the
  project, the map is about what the system does. Give the project's own tests at most one block,
  give code brought in from elsewhere at most one block ("Building blocks made by others"), and
  leave generated files with the block that produces them. Connect such blocks with supporting
  connections only, never on the main flow.
- **Read what shows the structure, and say only what you saw.** You cannot read everything in a
  large part. Read its documents, where it starts and what uses what, and open more files where
  the picture is unclear. Never fill a gap with what a project like this usually has.
- **Change only the file that holds what you are changing,** and rewrite that file whole. To find
  the file a block is written in, search the map files for its id. A new block goes in the file
  that holds the other blocks of its level.

A small project, up to about a hundred source files, stays in \`graph.json\` alone, drawn as deep
as it reads well.

## Requests from the canvas

When \`.vibecanvas/feedback.md\` exists, the user has asked for changes by editing the diagram.
Read it, apply each change to the code, update the map to match, then delete
\`feedback.md\`. Deleting it tells the canvas you have dealt with the requests, so delete it even
when there is one you could not do or need to ask about, and say which and why in your closing
message. Check for this file at the start of each task.

Do not edit \`.vibecanvas/layout.json\` or \`.vibecanvas/pending.json\`; the canvas owns them.

## A real example

When the user asks for a real example, a running example, a demo, or to see what happens to one
input as it goes through the system, words alone are not the answer. Read
\`.vibecanvas/EXAMPLE_GUIDE.md\` and follow it, so that the canvas can play the example on the
map, block by block.

## Your closing message

The canvas shows the user your last message on a small card, and they may never have programmed.
Keep it to a few short lines in everyday words: what now exists or changed, how to use it, and
anything that does not work yet or that you could not try. Leave out file names, commands and
how you went about it, unless the user has to type or open something themselves. To tell them how
to run it, name its button above the map ("press Start the website"), not its command.
`;

/** What the agent follows when the user wants to watch one real case go through the system. Kept apart from the guide, so only that task reads it. */
export const exampleGuide = `# VibeCanvas: showing a real example

The user wants to watch one real case travel through their system: what goes in, what each
block makes of it, and what comes out at the end. The canvas plays your answer back on the
map, block by block, with a picture or a few figures at each step. The user may never have
programmed. This is how they come to see what happens inside, and how they notice when the
system does something other than the map says.

Do not change the project's code and do not change the map. If the example shows that the map
is wrong, say so in your closing message.

The user pressed one button and is watching the clock. Aim to be done in about a minute: the
short way below, not a study of the project.

## 1. Pick one case

Take the case the user named. If they named none, take the most typical thing the system is
given: a sample the project already holds (a test picture, a fixture, the first row of its
data) or, when it holds none, a small one you make up. One case only.

Leave out passwords, keys and the personal details of real people. Where the real data holds
them, use a made-up stand-in and say so in the title.

## 2. Follow it through the real code

Start from the map, not from the project: \`.vibecanvas/graph.json\` names each block's
files, and its \`proof\` points at the very lines. Read the blocks along the main flow that
your case passes through, and nothing else.

If you can run commands, write one small script of your own that calls the project's
functions one after another on that case and saves what each gives back. Run it once and go
on to step 3. Keep the script and everything it writes in \`.vibecanvas/example/\`. When a
script from an earlier example is there, change it for the new case, and clear out the
pictures and results it left. Do not install anything and do not use the internet. Remove
whatever your trying leaves behind elsewhere in the project.

Call each block's code directly, handing it what it would normally be given: a direct call in
place of a connection, the request itself in place of a running server, a made-up page in
place of a browser. Do not start the whole program, a server or a browser to get at it. A
block's own code with a few lines of stand-in around it counts as run; say in your closing
message what you stood in for.

Try every block on the way like this, in that one script. Where one cannot be run that way (it
needs a camera, a paid service, a screen, a file that is not there), or your stand-in for it
does not work at the first try, do not keep trying: work out from reading the code what it
would give out, and mark that step as not run. An example with some steps worked out,
delivered now, is worth more than a complete one the user gave up waiting for. If you cannot
run commands at all, every step is marked that way.

If the code fails on the way, that is a finding. Write the steps that did run, then one last
step at the block where it failed, with what went wrong.

## 3. Write \`.vibecanvas/example.json\`

\`\`\`json
{
  "title": "A photo of a tabby cat at the door",
  "steps": [
    { "at": "camera", "says": "The camera takes this photo.", "shows": { "image": ".vibecanvas/example/1-photo.png" }, "ran": true },
    { "at": "crop", "says": "Everything but the cat is cut away.", "shows": { "image": ".vibecanvas/example/2-cropped.png" }, "ran": true },
    { "at": "backbone", "says": "The photo becomes 512 numbers that describe its shapes and fur.", "shows": { "text": "512 numbers. The first few: 0.12, 1.83, 0, 0.47" }, "ran": true },
    { "at": "head", "says": "It is 93% sure this is the cat.", "shows": { "bars": [["cat", 0.93, "93%"], ["dog", 0.07, "7%"]] }, "ran": true },
    { "at": "door", "says": "The door would unlock.", "shows": { "text": "unlock" }, "ran": false }
  ]
}
\`\`\`

- \`title\`: what the case is, in a few everyday words.
- \`steps\`: in the order things happen. One for where the case comes in, one for each block
  that changes it, one for the final outcome: usually between four and eight. A block that only
  passes the case on needs no step.
- \`at\`: the id of the lowest-level block where the step happens. Follow the path the case
  really takes. When it goes somewhere the map shows no way to, keep the step as it is. The
  canvas decides by its own rule which steps to point out to the user (an answer that comes
  straight back along a connection is not one of them).
- \`says\`: one everyday sentence on what happens to this case here, for someone who has never
  programmed: "Everything but the cat is cut away", not "crop() returns a 224x224 array".
- \`shows\`: what came out of the block, in the one form that reads best:
  - \`image\`: a picture saved in \`.vibecanvas/example/\` as PNG, JPEG, GIF or WebP, at most
    about 800 dots across and under 4 MB. Use it whenever what comes out is a picture or can
    honestly be drawn as one: the photo after cropping, a grid of what one layer picked out, a
    chart of a signal. Draw it with what the project already has installed.
  - \`bars\`: up to eight pairs of a name and a number, largest first, such as how sure the
    system is of each answer. A third entry says how the number should read: "93%".
  - \`rows\`: a small table, at most eight rows of four cells of a few words each, and beside
    it \`head\` with the names of its columns:
    \`"shows": { "head": ["Plant", "Sown"], "rows": [["Carrot", "12 March"]] }\`.
  - \`text\`: a few words, or a short piece of the real output.
  A large result does not fit. Of 512 numbers, say how many there are and show the first few,
  or draw them as a picture.
- \`ran\`: true only when what the step shows really came out of the code while you ran it.
  Anything you worked out by reading is false. Never make up a value and mark it as run: the
  user will take it for the truth.
- \`problem\`: only on a step where the running code failed: one everyday sentence on what went
  wrong.

## 4. Your closing message

A few everyday lines. If the case took a path the map does not show, or the code failed on
the way, say that first: the user sees the start of your message before the rest. Then what
the example was, what came out at the end, and which steps you could not run and why. Say
what you saw. Do not say what the canvas will or will not mark.

If a reminder sends you back at the end because the map is older than the code, leave the map
alone for this task. Give the same closing message about the example again, with one more
line: the map is behind the code, and "Update map" brings it up to date.
`;

const START = '<!-- vibecanvas:start -->';
const END = '<!-- vibecanvas:end -->';

export const pointer = `${START}
## Architecture canvas

This project uses VibeCanvas: the user reviews the system as a block diagram drawn from
\`.vibecanvas/graph.json\`. Read \`.vibecanvas/AGENT_GUIDE.md\` before your first change, then:

- Keep \`.vibecanvas/graph.json\` in step with the code, in the same turn as each change.
- When \`.vibecanvas/feedback.md\` exists, apply it, update the map, then delete the file.
${END}`;

/** Adds the pointer section to an instructions file, or refreshes it if it is already there. */
export function upsertPointer(text: string): string {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start !== -1 && end > start) {
    return text.slice(0, start) + pointer + text.slice(end + END.length);
  }
  if (!text.trim()) return pointer + '\n';
  return text.replace(/\s*$/, '') + '\n\n' + pointer + '\n';
}

// ---- tasks the canvas hands to an agent ------------------------------------

const READ_GUIDE = 'This project uses VibeCanvas. Read .vibecanvas/AGENT_GUIDE.md first.';
/** The file the instructions for a real example are written to, beside the guide. */
export const EXAMPLE_GUIDE = 'EXAMPLE_GUIDE.md';
/** How long the account of a suggestion or plan may be: the canvas shows it in a small bar under the map. */
const BRIEF = 'at most three short everyday sentences, 45 words in all';
const BAR_NOTE = '"summary" is shown in a small bar under the map, so hold it to that length: say there what matters most, and the rest in your closing message.';

export const prompts = {
  /** The first map of a project. A large one gets its top level only; `project` says how large it is and where its code sits. */
  map: (project?: { files: number; overview: string }) =>
    !project || project.files <= BIG_PROJECT
      ? `${READ_GUIDE} Then map this existing project: explore the code and write .vibecanvas/graph.json so it describes the system as it is built today, with the ways to run it. Do not change any code; only write the map.`
      : `${READ_GUIDE} Then map this existing project, in layers. Do not change any code; only write the map.

This project is large: the canvas counted ${count(project.files)} source files, far more than can be read in one go. So follow the guide's section "Large projects: the map in layers", and for now draw the top level only:

- Write .vibecanvas/graph.json with the four to eight main parts of the whole system and the connections between them. Draw nothing inside them yet.
- Give each part the folders that hold its code, so that between them the parts cover the whole project.
- Write the ways to run it, as the guide's section "Ways to run it" says.
- Set "deeper": true on every part that covers more than about a dozen source files. The user opens such a part on the canvas to see inside it, and you are then asked to draw just that part.
- Do not try to read everything. Read what shows how the main parts really fit together: the README and other documents, where the system starts, the top of each main folder, and what uses what. Say only what you saw in the code or its documents.

Where the code is: folders with the number of source files in each, as the canvas counted them.
${project.overview}`,
  /** Draws the inside of one block the user opened, and leaves the rest of the map alone. */
  inside: (block: { id: string; label: string; file: string; layer: string; files: string[]; count: number; overview: string }) =>
    `${READ_GUIDE} Then draw the inside of one block of the map, and nothing else. Do not change any code.

The block is "${block.label}" (id "${block.id}"), written in .vibecanvas/${block.file}. ${block.files.length ? `Its code is in: ${block.files.join(', ')}.` : 'It lists no code of its own; find its code from what the block says it does.'}${block.count ? ` The canvas counted ${count(block.count)} source files there.` : ''}

1. Read enough of that code to know its real parts and how they connect: where it starts, and what uses what. It may be far more than can be read in full, so read what shows the structure and say only what you saw. The rest of the project is not your task; the map files say what the other blocks are.
2. Write .vibecanvas/${block.layer} as the guide's section "Large projects: the map in layers" describes: the four to eight blocks inside "${block.label}", the connections among them, and their connections to blocks elsewhere on the map. Between them they must cover all of this block's code. Set "deeper": true on any of them that still covers more than about a dozen source files.
3. In .vibecanvas/${block.file}, change this block's own entry only: take off "deeper", and empty its "files" now that the inner blocks list them. Where a connection that touches this block clearly belongs to one of the inner blocks, re-point it to that block, in the map file it is written in. Leave every other block, id and word as it is.${block.overview ? `\n\nWhere the code is: folders with the number of source files in each, as the canvas counted them.\n${block.overview}` : ''}`,
  propose: (ask: string, inside?: { id: string; label: string } | null) =>
    `${READ_GUIDE} The user wants to add something to this system, and wants to see where it would fit BEFORE anything is built. Do not write or change any code, and do not change the map files.\n\nRead the map and as much code as you need, then write .vibecanvas/proposal.json:\n\n{\n  "ask": "what the user asked for, in their words",\n  "summary": "${BRIEF}: where it fits, what it connects to, and why there",\n  "nodes": [{ "id": "...", "label": "...", "kind": "...", "summary": "...", "story": "...", "parent": null }],\n  "edges": [{ "from": "...", "to": "...", "label": "..." }]\n}\n\n"nodes" lists only NEW blocks (new ids; "parent" is the id of the block they sit inside, or null at the top level). Blocks nest to any depth, and a new block may sit inside any existing block or inside another new one. Place each new block at the most specific level where it belongs: walk down from the top of the map, and while one block at the current level clearly owns the new part, step inside it and look again. Use the top level only for a new major part of the system that no existing block owns. "edges" lists only NEW connections, using the ids of existing blocks and of the new ones; connect the most specific blocks. Suggest as few blocks as the request needs, usually one. Write every word for someone who has never programmed, as the guide asks. ${BAR_NOTE} If the request is better met by changing an existing block than by adding one, propose no nodes and say so in "summary".${inside ? `\n\nThe user was looking inside the block "${inside.label}" (id "${inside.id}") when they asked, so they probably mean somewhere in there. Start from that block, and place the new part elsewhere only if it clearly belongs elsewhere; if you do, say why in "summary".` : ''}\n\nWhat the user wants to add:\n${ask}`,
  /**
   * Turns what the user sketched on the canvas, what they typed, or both into a plan, before
   * anything is built. `fresh` is set when there is no map yet: the plan is then the whole system.
   */
  plan: (wish: { ask: string; sketch: string; fresh: boolean }) => {
    const { ask, sketch, fresh } = wish;
    const opening = fresh
      ? `The user is starting a new system here and wants to SEE A PLAN of it before anything is built.${sketch ? ' They sketched it on the canvas as rough blocks and connections.' : ''} Do not write any code, and do not write the map files.`
      : `The user wants to add to this system and sketched the addition on the canvas as rough blocks and connections. They want to SEE A PLAN before anything is built. Do not write or change any code, and do not change the map files.`;
    const format = `{\n${fresh ? '  "title": "a short name for the system",\n  "about": "one or two everyday sentences: what it does and for whom",\n' : ''}  "ask": "what the user asked for, in their words, or a short line saying what they sketched",\n  "summary": "${BRIEF}${sketch ? ': what you added, moved, renamed or changed in the sketch and why, or that you kept it as drawn' : fresh ? ': the idea of the plan, and anything you had to assume' : ''}",\n  "nodes": [{ "id": "...", "label": "...", "kind": "...", "summary": "...", "story": "...", "parent": null }],\n  "edges": [{ "from": "...", "to": "...", "label": "...", "main": true }, { "from": "...", "to": "...", "label": "..." }]\n}`;
    const blocks = fresh
      ? `"nodes" lists every block of the plan, chosen as the guide's section "How to choose blocks" says: a handful at the top level, with blocks inside a block ("parent" is its id) where a part clearly has parts of its own. Give each a short id of your own (lowercase words joined by hyphens). "edges" lists the connections between them, each with a few words saying what passes along it. Mark the one main path with "main": true, as the guide says, and write those connections in the order the story goes.`
      : `"nodes" lists only NEW blocks (new ids of your own, lowercase words joined by hyphens; "parent" is the id of the block they sit inside, or null at the top level). "edges" lists only NEW connections, using the ids of existing blocks and of the new ones; set "main": true only on a new connection that belongs on the main path. Read the map and as much code as you need to see how the addition meets what is already there.`;
    const drawn = sketch
      ? `\n\nThe sketch is how the user thinks of it, so it leads:\n- Keep every block they drew, under the name they gave it. Tidy a name only when it is unclear or they gave none, and say so in "summary".\n- Keep each block where they put it and keep the connections they drew, unless one cannot work; if you change one, say why in "summary".\n- Fill in what they left out: what each block does, what passes along each connection, which way the main path runs.\n- Add a block or a connection only where the thing could not work without it, and name each addition in "summary". Do not add extras to be safe.\n- Where the sketch can be read two ways, choose the simpler reading and say which you chose.`
      : `\n\nPlan only what was asked for, as small as it can be and still work. Where the request can be read two ways, choose the simpler reading and say which you chose in "summary".`;
    return `${READ_GUIDE} ${opening}\n\nWrite .vibecanvas/proposal.json:\n\n${format}\n\n${blocks} Write every word for someone who has never programmed, as the guide asks, and keep each "story" to one or two sentences. ${BAR_NOTE}${drawn}${sketch ? `\n\nThe sketch:\n${sketch}` : ''}${ask ? `\n\nWhat the user wrote${sketch ? ' with it' : ''}:\n${ask}` : ''}`;
  },
  revise: (change: string) =>
    `The user looked at your suggestion in .vibecanvas/proposal.json and wants it different. Rewrite .vibecanvas/proposal.json in the same format to take this into account. Do not write or change any code, and do not change the map files.\n\nWhat they said:\n${change}`,
  buildProposal: `${READ_GUIDE} The user has approved the plan in .vibecanvas/proposal.json. Build it: first add its blocks and connections to the map with status "planned" (keep its ids and wording, its main path, and its title and about when it has them; in .vibecanvas/graph.json, or in the file under .vibecanvas/inside/ that holds that level when the map is kept in layers), then write the code, updating the map as each part is built. When it is built, delete .vibecanvas/proposal.json.`,
  /** Added to the build of a plan when the user also marked other changes on the canvas. */
  alongside: ' The user also marked other changes on the canvas, written in .vibecanvas/feedback.md: make them as part of the same work, following the steps at the top of that file.',
  plain: `${READ_GUIDE} Then rewrite the words in .vibecanvas/graph.json (and in the files in .vibecanvas/inside/, when the map is kept in layers) for someone who has never programmed, following the section "The words are for someone who has never programmed": every label, summary, input, output, connection label and proof note, and add "about" and a "story" for every block. Keep every id, parent, status, file list and connection exactly as it is, and in every proof its file, line and quote. Do not change any code; only reword the map.`,
  check: `${READ_GUIDE} Then check this system for the user, who cannot read code. Do not change any code. Do two things.

1. Try it. If you can run commands, run the project's own checks if it has any (the map's "run" list says how the project is started and tried, when it has one), and try each lowest-level block of the map in the simplest honest way (run it, call it, start it). Do not install anything and do not use the internet; a part that needs either counts as "untried". Remove any files your trying leaves behind. If you cannot run commands at all, every block is "untried".

2. Compare the map with the code. For every connection in the map, look for it in the code (an import, a call, a file or message passed along). List the ones you cannot find.

Then write .vibecanvas/checks.json:

{
  "summary": "one or two everyday sentences: does it work, and what does not",
  "blocks": [{ "id": "...", "result": "works", "note": "one everyday sentence" }],
  "connections": [{ "from": "...", "to": "...", "note": "one everyday sentence on why it is in doubt" }]
}

"blocks" has one entry for every lowest-level block (a block with no blocks inside it). "result" is "works" only if you ran it and saw it work, "broken" if you ran it and it failed, and "untried" if you could not run it; never guess. "note" says what you tried and saw, what went wrong, or why it could not be tried. "connections" lists only connections you could NOT find in the code, with the ids the map uses; leave it empty when all were found. Write every word for someone who has never programmed, as the guide asks.

In the map files change one thing only: the "status" of a lowest-level block you saw work becomes "built", and of one you saw fail becomes "building". Leave everything else in the map exactly as it is.`,
  /** Follows one real case through the system. `which` is the case the user named, when they named one. */
  trace: (which = '') =>
    `${READ_GUIDE} Then show the user one real example passing through this system, following .vibecanvas/${EXAMPLE_GUIDE} from start to finish. Do not change any code and do not change the map.\n\n${
      which ? `The example the user asked for:\n${which}` : 'The user named no particular example: pick the most typical one.'
    }`,
  /** Brings a lagging map up to date. `noticed` is what the canvas already knows is out of step. */
  sync: (noticed = '') =>
    `${READ_GUIDE} Then bring .vibecanvas/graph.json (and the files in .vibecanvas/inside/, when the map is kept in layers) back in step with the code: account for files that changed, were added or were deleted since the map was written, and see that every block and connection that has code points to it with proof the canvas can find, as the guide's section "Proof: point each part at its code" says, and that the ways to run it in "run" still fit the project, with the main one marked (when the map has none, write them, as the guide's section "Ways to run it" says). Do not change any code; only update the map.${noticed ? `\n\nWhat the canvas noticed, so you know where to look:\n${noticed}` : ''}`,
  /** Has the map say how the project is run, for the buttons above it. */
  run: `${READ_GUIDE} Then write the ways to run this project into "run" in .vibecanvas/graph.json, as the guide's section "Ways to run it" says, with the main one marked: only that one stands on the map, so choose it for this project. When "run" already lists some, keep the names of those that still fit. Find them in what the project says about itself: its read-me, its package or project files and the scripts in them, and where the program starts. Do not change any code, and leave everything else in the map as it is.`,
  /** Sends an agent back to the map it left behind: `files` changed after the map was last written. */
  behind: (files: string[]) =>
    `VibeCanvas: these source files changed after the map in .vibecanvas/ was last updated:\n${files.slice(0, 8).map((f) => '  ' + f).join('\n')}${files.length > 8 ? `\n  and ${files.length - 8} more` : ''}\nUpdate the map so it matches the code (see .vibecanvas/AGENT_GUIDE.md), and change nothing else. If the map is already accurate, save .vibecanvas/graph.json again unchanged.`,
  feedback: 'Apply the canvas feedback in .vibecanvas/feedback.md, then follow the steps at the top of that file.',
  build: (task: string) =>
    `${READ_GUIDE} Before writing code, add the blocks you plan to build to the map with status "planned" (in .vibecanvas/graph.json, or in the file under .vibecanvas/inside/ that holds that level when the map is kept in layers), then update the map as each part is built.\n\nThe task:\n${task}`,
};

// ---- Claude Code hook -------------------------------------------------------

export const HOOK_FILE = 'check-map.sh';
export const HOOK_COMMAND = `sh "$CLAUDE_PROJECT_DIR/.vibecanvas/${HOOK_FILE}"`;

/**
 * Runs when Claude Code is about to end a turn. If source files are newer than the map it sends
 * Claude back once to update the map, so the canvas does not depend on the agent remembering.
 */
export const hookScript = `#!/bin/sh
# Installed by VibeCanvas. Claude Code runs this when it is about to finish a turn.
# If source files changed after the map was last written, it asks Claude to update the map.
input=$(cat)
case "$input" in
  *'"stop_hook_active":true'*|*'"stop_hook_active": true'*) exit 0 ;;  # already asked once this turn
esac
# A task that was told to leave the map alone, such as showing a real example, is not sent back to it.
[ -n "$VIBECANVAS_LEAVE_MAP" ] && exit 0
cd "\${CLAUDE_PROJECT_DIR:-.}" || exit 0
map=.vibecanvas/graph.json
[ -f "$map" ] || exit 0
# A map kept in layers was last written when its newest file was.
for layer in .vibecanvas/inside/*.json; do
  [ -f "$layer" ] && [ "$layer" -nt "$map" ] && map=$layer
done

changed=$(find . \\
  \\( ${[...SKIP_DIRS].map((d) => `-name ${d}`).join(' -o ')} -o \\( -name '.*' ! -name . \\) \\) -prune -o \\
  -type f -newer "$map" ! -name '*.min.*' \\
  \\( ${[...SOURCE_EXT].map((e) => `-name '*.${e}'`).join(' -o ')} \\) -print 2>/dev/null | head -8)
[ -z "$changed" ] && exit 0

{
  echo "VibeCanvas: these source files changed after the map in .vibecanvas/ was last updated:"
  echo "$changed" | sed 's|^\\./|  |'
  echo "Update the map so it matches the code (see .vibecanvas/AGENT_GUIDE.md)."
  echo "If the map is already accurate, save .vibecanvas/graph.json again unchanged."
} >&2
exit 2
`;

/** Adds the hook to the text of a Claude Code settings file. Returns null if the text is not usable JSON. */
export function withHook(settingsText: string): string | null {
  let settings: Record<string, unknown> = {};
  if (settingsText.trim()) {
    try {
      const parsed: unknown = JSON.parse(settingsText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      settings = parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  if (JSON.stringify(settings.hooks ?? {}).includes(HOOK_FILE)) return settingsText;
  const hooks = settings.hooks && typeof settings.hooks === 'object' && !Array.isArray(settings.hooks)
    ? (settings.hooks as Record<string, unknown>)
    : {};
  const stop = Array.isArray(hooks.Stop) ? hooks.Stop : [];
  const next = {
    ...settings,
    hooks: { ...hooks, Stop: [...stop, { hooks: [{ type: 'command', command: HOOK_COMMAND }] }] },
  };
  return JSON.stringify(next, null, 2) + '\n';
}
