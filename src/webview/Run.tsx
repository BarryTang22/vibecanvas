// The ways to run the project, as buttons along the top of the map. One press runs a command in a
// terminal of its own; the arrow beside it shows the command, to change its words before running it.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, RefObject } from 'react';
import * as M from '../shared/model.ts';
import type { RunButton } from '../shared/model.ts';
import { post } from './vscode.ts';

const Play = () => (
  <svg className="icon play" viewBox="0 0 10 10" aria-hidden="true">
    <path d="M2.5 1.2v7.6L8.8 5z" />
  </svg>
);
const Stop = () => (
  <svg className="icon stop" viewBox="0 0 10 10" aria-hidden="true">
    <rect x="1.8" y="1.8" width="6.4" height="6.4" rx="1.2" />
  </svg>
);
const Chevron = () => (
  <svg className="chevron" viewBox="0 0 10 10" aria-hidden="true">
    <path d="M2 3.5 5 6.5 8 3.5" />
  </svg>
);

/** What the button says about its last run, for someone who cannot see the mark on it. */
const said = (b: RunButton) =>
  b.state === 'running' ? ', running now' : b.state === 'done' ? ', ran without a problem last time' : b.state === 'failed' ? ', stopped with a problem last time' : '';

/**
 * The run buttons. The bar tells the map how tall it is, so that what else lies along the top of
 * the map stands below it. `onFix` is null when the agent cannot be asked right now.
 */
export function RunBar(props: { runs: RunButton[]; onFix: ((b: RunButton) => void) | null; onPoint(at: string | null): void }) {
  const [open, setOpen] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = bar.current;
    const stage = el?.parentElement;
    if (!el || !stage) return;
    const set = () => stage.style.setProperty('--runs', `${Math.ceil(el.getBoundingClientRect().height) + 8}px`);
    set();
    const watch = new ResizeObserver(set);
    watch.observe(el);
    return () => {
      watch.disconnect();
      stage.style.removeProperty('--runs');
    };
  }, []);

  // A button the map no longer has takes its open card with it.
  useEffect(() => {
    if (open && !props.runs.some((b) => b.name === open)) setOpen(null);
  }, [props.runs, open]);

  return (
    <div id="runs" ref={bar} role="toolbar" aria-label="Ways to run it">
      {props.runs.map((b) => (
        <Run key={b.name} b={b} open={open === b.name} onOpen={(yes) => setOpen(yes ? b.name : null)} onFix={props.onFix} onPoint={props.onPoint} />
      ))}
    </div>
  );
}

function Run(props: { b: RunButton; open: boolean; onOpen(yes: boolean): void; onFix: ((b: RunButton) => void) | null; onPoint(at: string | null): void }) {
  const { b } = props;
  const running = b.state === 'running';
  const wrap = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const go = useRef<HTMLButtonElement>(null);
  /** The words in the open card: the button runs those, also when it is pressed with the card still open. */
  const draft = useRef<string | null>(null);
  /** Closes the open card the way a press elsewhere does, keeping words that were changed and not run. */
  const shut = useRef<(() => void) | null>(null);
  const point = () => props.onPoint(b.at ?? null);
  const away = () => props.onPoint(null);
  // Pointing at a button names its command; the arrow beside it shows the command in full.
  const tip = running ? `Stop it. Running: ${b.command}` : `${b.about ? b.about + '\n' : ''}Runs: ${b.command}`;
  return (
    <div ref={wrap} className={`run ${b.state}${props.open ? ' open' : ''}`} onMouseEnter={point} onMouseLeave={away}>
      <button
        ref={go}
        type="button"
        className="go"
        title={props.open ? undefined : tip}
        aria-label={`${running ? 'Stop' : 'Run'} “${b.name}”${said(b)}`}
        onFocus={point}
        onBlur={away}
        onClick={() => {
          if (running) return post({ type: 'stopRun', name: b.name });
          const typed = draft.current?.trim();
          post(typed && typed !== b.command ? { type: 'run', name: b.name, command: typed } : { type: 'run', name: b.name });
          if (props.open) props.onOpen(false);
        }}
      >
        {running ? <Stop /> : <Play />}
        <span className="name">{b.name}</span>
        {b.state === 'done' && (
          <svg className="mark done" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2 5.4 4.1 7.4 8 2.8" />
          </svg>
        )}
        {b.state === 'failed' && (
          <svg className="mark failed" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2.6 2.6 7.4 7.4M7.4 2.6 2.6 7.4" />
          </svg>
        )}
      </button>
      {running && b.opens && (
        <button type="button" className="open" title={`Open ${b.opens}`} aria-label={`Open what “${b.name}” shows`} onClick={() => post({ type: 'openRun', name: b.name })}>
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <path d="M4 2H2v6h6V6M5.5 1.5h3v3M8.5 1.5 4.5 5.5" />
          </svg>
        </button>
      )}
      <button
        ref={more}
        type="button"
        className="more"
        aria-haspopup="dialog"
        aria-expanded={props.open}
        aria-label={`See or change the command of “${b.name}”`}
        title={props.open ? undefined : 'See or change the command'}
        onClick={() => (props.open ? (shut.current ?? (() => props.onOpen(false)))() : props.onOpen(true))}
      >
        <Chevron />
      </button>
      {props.open && (
        <Card
          b={b}
          wrap={wrap}
          draft={draft}
          shut={shut}
          onFix={props.onFix}
          onClose={(back) => {
            props.onOpen(false);
            if (back === 'more') more.current?.focus();
            if (back === 'go') go.current?.focus();
          }}
        />
      )}
    </div>
  );
}

/**
 * The command of one button, to read and change before running it. Words changed and not run are
 * kept when the card closes, so the button runs them from then on; Back to the original undoes that.
 */
function Card(props: {
  b: RunButton;
  wrap: RefObject<HTMLDivElement | null>;
  draft: { current: string | null };
  shut: { current: (() => void) | null };
  onFix: ((b: RunButton) => void) | null;
  /** Closes the card, and says which button the keyboard goes back to, if any. */
  onClose(back: 'more' | 'go' | null): void;
}) {
  const { b, draft, shut } = props;
  const running = b.state === 'running';
  const [text, setText] = useState(b.command);
  const card = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  draft.current = text;
  const command = useRef(b.command);
  command.current = b.command;
  /** Set once the card is closing, so that what closes it is done once. */
  const done = useRef(false);

  /**
   * Closes the card. With `keep`, words that were changed and not run are kept, so the button runs
   * them from then on: on Escape, on a press or the keyboard going elsewhere, and on its own arrow.
   */
  const finish = (back: 'more' | 'go' | null, keep: boolean) => {
    if (done.current) return;
    done.current = true;
    const typed = draft.current?.trim();
    if (keep && typed && typed !== command.current) post({ type: 'editRun', name: b.name, command: typed });
    props.onClose(back);
  };
  shut.current = () => finish(null, true);
  useEffect(
    () => () => {
      draft.current = null;
      shut.current = null;
    },
    [draft, shut]
  );

  // The command as it now stands, when it changes while the card is open: put back, or rewritten by the agent.
  useEffect(() => setText(b.command), [b.command]);

  useEffect(() => {
    const el = input.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
    const outside = (e: MouseEvent) => {
      if (!props.wrap.current?.contains(e.target as Node)) finish(null, true);
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The card opens under all the buttons, so it never hides one of them, and stays inside the map: as wide
  // as there is room for, and moved left when its button is near the right edge.
  useLayoutEffect(() => {
    const el = card.current;
    const bar = el?.offsetParent as HTMLElement | null;
    const button = props.wrap.current;
    if (!el || !bar || !button) return;
    const width = Math.min(400, bar.clientWidth);
    el.style.width = `${width}px`;
    el.style.left = `${Math.max(0, Math.min(button.offsetLeft, bar.clientWidth - width))}px`;
    el.style.top = `${bar.clientHeight + 6}px`;
  });

  /** Runs the words in the card, and closes it: the button shows how the run goes, and the terminal what it says. */
  const run = () => {
    const typed = text.trim();
    post(typed && typed !== b.command ? { type: 'run', name: b.name, command: typed } : { type: 'run', name: b.name });
    finish('go', false);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      // Escape closes the card and nothing else: not what is picked on the map behind it.
      e.preventDefault();
      e.stopPropagation();
      finish('more', true);
    } else if (e.key === 'Enter' && e.target === input.current) {
      e.preventDefault();
      run();
    }
  };
  const changed = text.trim() !== b.original || b.command !== b.original;

  return (
    <div
      ref={card}
      className="run-card"
      role="dialog"
      aria-label={b.name}
      onKeyDown={onKey}
      // The keyboard moving on to something else closes the card, as a press elsewhere does. Focus
      // that goes nowhere is left alone: a press on the card's own words, or on another window.
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        if (to && !props.wrap.current?.contains(to)) finish(null, true);
      }}
    >
      {b.about && <p className="about">{b.about}</p>}
      <input
        ref={input}
        className="command"
        value={text}
        maxLength={M.RUN_LENGTH}
        spellCheck={false}
        autoComplete="off"
        aria-label="The command it runs"
        onChange={(e) => setText(e.target.value)}
      />
      {b.folder && <p className="where">Runs in the folder {b.folder}</p>}
      {b.state === 'failed' && (
        <p className="problem">
          The last run stopped with a problem{b.code !== undefined ? ` (exit code ${b.code})` : ''}. The terminal below the map shows what it said.
        </p>
      )}
      <div className="actions">
        {running ? (
          <>
            <button
              type="button"
              className="primary"
              onClick={() => {
                post({ type: 'stopRun', name: b.name });
                finish('more', true);
              }}
            >
              <Stop />
              Stop
            </button>
            <button type="button" onClick={run}>
              Run again
            </button>
          </>
        ) : (
          <button type="button" className="primary" onClick={run}>
            <Play />
            Run
          </button>
        )}
        {b.state === 'failed' && props.onFix && (
          <button
            type="button"
            onClick={() => {
              props.onFix?.(b);
              finish(null, true);
            }}
          >
            Ask the agent to fix it
          </button>
        )}
        {changed && (
          <button
            type="button"
            className="link"
            onClick={() => {
              setText(b.original);
              if (b.command !== b.original) post({ type: 'resetRun', name: b.name });
              input.current?.focus();
            }}
          >
            Back to the original
          </button>
        )}
      </div>
    </div>
  );
}
