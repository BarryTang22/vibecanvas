// Builds the page behind Share: the map as one file that opens in any browser, to look at but not to change.
import type { AgentSettings, CanvasState, ProofPlace } from './model.ts';

/** The colours VS Code's light theme hands to a panel, for people whose browser is set to light. */
export const LIGHT_COLOURS =
  '--vscode-editor-background:#ffffff;--vscode-editor-foreground:#3b3b3b;--vscode-descriptionForeground:#616161;--vscode-editorWidget-background:#f8f8f8;--vscode-editorWidget-border:#c8c8c8;--vscode-sideBar-background:#f8f8f8;--vscode-focusBorder:#005fb8;--vscode-textLink-foreground:#005fb8;--vscode-testing-iconPassed:#388a34;--vscode-editorWarning-foreground:#bf8803;--vscode-editorError-foreground:#e51400;--vscode-button-background:#005fb8;--vscode-button-foreground:#ffffff;--vscode-button-secondaryBackground:#e5e5e5;--vscode-button-secondaryForeground:#3b3b3b;--vscode-input-background:#ffffff;--vscode-input-foreground:#3b3b3b;--vscode-input-border:#cecece;--vscode-editorLineNumber-foreground:#6e7681';

/** A place the map points to, without the piece of code it quotes: a copy shows the map, not the code. */
const unquoted = <T extends { proof?: ProofPlace[] }>(part: T): T => (part.proof ? { ...part, proof: part.proof.map((p) => ({ ...p, quote: '' })) } : part);

/**
 * The canvas state a shared copy carries: the map, where its blocks sit, how they did when tried
 * and whether they were found in the code. Nothing of the user's work in progress, no code, and
 * none of the project's data.
 */
export function sharedState(state: CanvasState, when: string): CanvasState {
  const graph = { ...state.graph, nodes: state.graph.nodes.map(unquoted), edges: state.graph.edges.map(unquoted) };
  // The run buttons are for working on the project in VS Code: a copy has nothing to run them in.
  delete graph.run;
  return {
    ...state,
    graph,
    shared: when,
    problems: [],
    error: null,
    items: [],
    drift: {},
    unmapped: [],
    unmappedCount: 0,
    drawing: null,
    watchLimit: 0,
    awaitingAgent: false,
    agents: [],
    agent: null,
    agentRunning: false,
    background: false,
    activity: null,
    // Which agent and which models the one who shares it works with is not part of the map.
    settings: Object.fromEntries(Object.keys(state.settings).map((key) => [key, ''])) as unknown as AgentSettings,
    codexModels: null,
    lastChange: null,
    proposal: null,
    // A real example holds the project's own data (a photo, a customer's record), so a copy does not carry it.
    trace: null,
    runs: [],
  };
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** One self-contained page: the canvas's own style and program with the map written into it. */
export function sharePage(state: CanvasState, css: string, js: string): string {
  // Inside a script element only "</script" and "<!--" can end or confuse it.
  const data = JSON.stringify(state).replace(/</g, '\\u003c');
  const program = js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--').replace(/\n\/\/# sourceMappingURL=.*$/m, '');
  const style = css.replace(/<\/style/gi, '<\\/style').replace(/\n\/\*# sourceMappingURL=.*?\*\/\s*$/m, '');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(state.graph.title)}</title>
<style>@media (prefers-color-scheme: light) { :root { ${LIGHT_COLOURS} } }</style>
<style>${style}</style>
</head>
<body>
<div id="root"></div>
<script>document.body.className = matchMedia('(prefers-color-scheme: light)').matches ? 'vscode-light' : 'vscode-dark'; window.__VIBECANVAS_SHARED__ = ${data};</script>
<script>${program}</script>
</body>
</html>
`;
}
