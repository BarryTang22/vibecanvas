# Security policy

## Supported versions

Fixes go into the latest version on the
[VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=BarryTang.vibecanvas).
Please check that a problem still happens there before reporting it.

## Reporting a vulnerability

Please do not open a public issue. Report it privately on GitHub instead:
[Report a vulnerability](https://github.com/BarryTang22/vibecanvas/security/advisories/new), under
this repository's **Security** tab. Describe what could happen, how to make it happen, and which
versions of VibeCanvas, VS Code and your agent you used. The answer comes in the same private report,
and a fix is published there once it is out.

## What VibeCanvas does that matters for security

- **It starts your coding agent.** Claude Code or Codex is given a task only when you press a button
  that says so, with your own sign-in and plan. When Codex is your agent, the canvas also asks the
  program for its version, which models it has (`codex debug models`) and which tools you gave it
  (`codex mcp list`), which uses nothing of your plan. Hooks you have set up and trusted in your
  agent run in these tasks too.
- **Work in the background is shut in.** Nobody is asked there, so nothing may leave the agent's own
  sandbox: a command can write only inside the project folder (and the system's temporary folder) and
  has no internet. Claude Code gets file tools only for tasks that just draw the map, and when **May
  it try what it builds** is set to No. Codex always has commands, because it reads files with them.
  It is started with its sandbox switched on whatever your own Codex settings say, without the
  exceptions you saved, and without your own tool servers, apps and plugins, which work outside that
  sandbox. If the canvas cannot find out which tool servers those are, the task is not started;
  neither is it with a Codex older than 0.169, which would mark the project as trusted in your own
  settings. On Windows, Codex works in a terminal only, under your own Codex settings.
- **In a terminal the agent asks.** **Continue in terminal** takes a conversation out of the
  background. Claude Code then goes by your own settings; Codex works freely inside the project
  folder and asks before anything else, except commands you once allowed for good.
- **It runs your project's commands.** A run button runs the command written in the project's map,
  in a VS Code terminal, only when you press it. The agent is told never to list a command that
  deletes data, publishes, deploys, pushes or spends money, but the commands come from the project:
  read one before its first run, as you would any command a project asks you to type.
- **It does not go online.** VibeCanvas has no network code of its own and collects no usage data.
- **Its screen is locked down.** The canvas is a VS Code webview whose content security policy allows
  only its own script and styles, and pictures from the extension or from the project's
  `.vibecanvas/example/` folder. Links in an agent's answer open only web addresses, in your browser,
  or files inside the project.
- **A shared map leaves your code out:** no code, no real example and no chat goes into it.
