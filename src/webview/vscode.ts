import { createContext } from 'react';
import type { CanvasState, WebviewMessage } from '../shared/model.ts';

interface VsCodeApi {
  postMessage(msg: WebviewMessage): void;
  getState(): { level?: string | null } | undefined;
  setState(state: { level: string | null }): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

/** The map this page was saved with, when it is a copy made with Share and opened in a browser. */
const copy = (window as unknown as { __VIBECANVAS_SHARED__?: CanvasState }).__VIBECANVAS_SHARED__;
/** True in a shared copy: there is no VS Code and no agent behind it, so it can be looked at but not changed. */
export const shared = !!copy;

// A shared copy answers itself: it hands over the map it carries and lets everything else go.
const standIn = (): VsCodeApi => {
  let kept: { level: string | null } | undefined;
  return {
    postMessage(msg) {
      if (msg.type === 'ready') window.postMessage(copy, '*');
    },
    getState: () => kept,
    setState: (state) => void (kept = state),
  };
};

export const vscode = copy ? standIn() : acquireVsCodeApi();
export const post = (msg: WebviewMessage) => vscode.postMessage(msg);

/** True wherever the map can only be looked at: in a shared copy, and while looking back at an earlier map. */
export const ReadOnly = createContext(shared);
