# Contributing to VibeCanvas

Thank you for helping. VibeCanvas is made for people who build software with an AI agent but do
not read code, so reports from people who do not program are just as welcome as code.

## Reporting a problem

[Open an issue](https://github.com/BarryTang22/vibecanvas/issues/new/choose) with the bug report
form. Say what you did, what you saw and what you expected, and which versions of VibeCanvas,
VS Code and your agent you use. A screenshot of the canvas helps a lot. Please leave out anything
private, such as your code or your project's name, unless you are happy to share it.

Security problems are the exception: please report those privately, as described in
[SECURITY.md](SECURITY.md).

## Suggesting an idea

Open an issue with the idea form. Describe what you were trying to do and where VibeCanvas got in
the way; that tells us more than a finished design.

## Working on the code

You need Node.js 24 or later, and Google Chrome for the canvas tests.

```sh
npm install
npm run watch      # rebuild on change; press F5 in VS Code to try it in a new window
npm test           # type check and unit tests
npm run test:ui    # the canvas in headless Chrome
npm run test:host  # inside a separate VS Code window (written for macOS)
```

[DEVELOPMENT.md](DEVELOPMENT.md) explains where things are, how a release is checked before it is
published, and how to try the canvas's tasks against a real agent.

## Pull requests

- Keep each pull request to one change, and add tests for new behaviour.
- `npm test` and `npm run test:ui` must pass. GitHub runs both on every pull request.
- Words on screen are for people who have never programmed: everyday words, short sentences, no
  jargon. Check new parts of the canvas at a narrow width (about 700 pixels) as well as a wide one.
- Update the README or the [user guide](docs/guide.md) when behaviour changes, and describe the
  change in the pull request so it can go into the [changelog](CHANGELOG.md).
- Never commit an agent's settings or instructions for your own folder (`.claude/`, `CLAUDE.md`,
  `AGENTS.md`), this project's own `.vibecanvas/` folder, logs or keys. `.gitignore` keeps them out,
  and `npm run check:release` looks for them.

## Licence

By contributing, you agree that your contributions are released under the
[Apache License 2.0](LICENSE), the licence of this project.
