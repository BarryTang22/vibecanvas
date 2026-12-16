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
  program which models it has (`codex debug models`), which uses nothing of your plan. Claude Code's
  background tasks that only draw the map get file tools only. Tasks that build, check or follow a
  real example may run commands inside Claude Code's own sandbox, which allows writing only inside
  the project folder (and the system's temporary folder) and no internet. The **May it try what it
  builds** setting turns commands off.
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
