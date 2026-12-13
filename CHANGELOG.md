# Changelog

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
