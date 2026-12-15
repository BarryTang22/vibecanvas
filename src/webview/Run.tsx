// The ways to run the project, along the top of the map. The main one stands there as a button: one
// press runs its command in a terminal of its own, and the arrow beside it shows the command, to change
// its words before running it. The ways used now and then wait in a list behind More, out of the way.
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
const Pencil = () => (
  <svg className="pencil" viewBox="0 0 10 10" aria-hidden="true">
    <path d="M6.7 1.5 8.5 3.3 3.5 8.3 1.3 8.7 1.7 6.5z" />
  </svg>
);

/** How the last run went: a tick, a cross, or nothing. */
const Mark = ({ b }: { b: RunButton }) =>
  b.state === 'done' ? (
    <svg className="mark done" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M2 5.4 4.1 7.4 8 2.8" />
    </svg>
  ) : b.state === 'failed' ? (
    <svg className="mark failed" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M2.6 2.6 7.4 7.4M7.4 2.6 2.6 7.4" />
    </svg>
  ) : null;

/** What the button says about its last run, for someone who cannot see the mark on it. */
const said = (b: RunButton) =>
  b.state === 'running' ? ', running now' : b.state === 'done' ? ', ran without a problem last time' : b.state === 'failed' ? ', stopped with a problem last time' : '';

/** What pointing at a way to run it says: what happens, and the command it runs. */
const tipOf = (b: RunButton) => (b.state === 'running' ? `Stop it. Running: ${b.command}` : `${b.about ? b.about + '\n' : ''}Runs: ${b.command}`);

/** Runs a command: the words typed in its card, when they are not its command as it stands. */
const start = (b: RunButton, typed?: string | null) => {
  const words = typed?.trim();
  post(words && words !== b.command ? { type: 'run', name: b.name, command: words } : { type: 'run', name: b.name });
};

/** Keyboard focus that the user can see: put there by the keyboard, not by a press of the pointer. */
const keyed = (el: HTMLElement) => el.matches(':focus-visible');

/**
 * Places what opens under the bar (a command's card, the list behind More): under all the buttons, so it
 * hides none of them, and inside the map, as wide as there is room for and moved left when its button
 * is near the right edge.
 */
function usePlace(box: RefObject<HTMLElement | null>, wrap: RefObject<HTMLElement | null>, widest: number) {
  useLayoutEffect(() => {
    const el = box.current;
    const bar = el?.offsetParent as HTMLElement | null;
    const button = wrap.current;
    if (!el || !bar || !button) return;
    const width = Math.min(widest, bar.clientWidth);
    el.style.width = `${width}px`;
    el.style.left = `${Math.max(0, Math.min(button.offsetLeft, bar.clientWidth - width))}px`;
    el.style.top = `${bar.clientHeight + 6}px`;
  });
}

/** What is open under the bar: the card of a button on the map, the list behind More, or the card of one in that list. */
type Open = { at: 'map'; name: string } | { at: 'list'; name: string | null } | null;

/**
 * The run buttons. The ones the map marks main stand along the top of it; the others are behind More.
 * One run from that list stands beside the main ones while it runs, and after, until something else
 * is run, so it can be run again or stopped in one press. The bar tells the map how tall it is, so
 * that what else lies along the top of the map stands below it. `onFix` is null when the agent
 * cannot be asked right now.
 */
export function RunBar(props: {
  runs: RunButton[];
  onFix: ((b: RunButton) => void) | null;
  onPoint(at: string | null): void;
  /** Told how tall the bar stands, so the map can be fitted again below it when it takes another row. */
  onTall(px: number): void;
}) {
  const [open, setOpen] = useState<Open>(null);
  /** The last one run, in this session. */
  const [last, setLast] = useState<string | null>(null);
  /** One just run from the list: the keyboard goes to its button once that stands on the map. */
  const [focus, setFocus] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = bar.current;
    const stage = el?.parentElement;
    if (!el || !stage) return;
    const set = () => {
      const tall = Math.ceil(el.getBoundingClientRect().height);
      stage.style.setProperty('--runs', `${tall + 8}px`);
      props.onTall(tall);
    };
    set();
    const watch = new ResizeObserver(set);
    watch.observe(el);
    return () => {
      watch.disconnect();
      stage.style.removeProperty('--runs');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const carded = open?.at === 'map' ? open.name : null;
  // On the map: the main ones, and one from the list while it runs, while it is the last one run, or while its card is open.
  const onMap = (b: RunButton) => !!b.main || b.state === 'running' || b.name === last || b.name === carded;
  const shown = [...props.runs.filter((b) => b.main), ...props.runs.filter((b) => !b.main && onMap(b))];
  const rest = props.runs.filter((b) => !onMap(b));

  // A button the map no longer has takes its open card with it, and so does the list once it is empty.
  useEffect(() => {
    if (open?.at === 'map' && !props.runs.some((b) => b.name === open.name)) setOpen(null);
    if (open?.at === 'list' && (!rest.length || (open.name !== null && !rest.some((b) => b.name === open.name)))) setOpen(null);
  });

  return (
    <div id="runs" ref={bar} role="toolbar" aria-label="Ways to run it">
      {shown.map((b) => (
        <Run
          key={b.name}
          b={b}
          open={carded === b.name}
          onOpen={(yes) => setOpen(yes ? { at: 'map', name: b.name } : null)}
          onRan={() => setLast(b.name)}
          focus={focus === b.name}
          onFocused={() => setFocus(null)}
          onFix={props.onFix}
          onPoint={props.onPoint}
        />
      ))}
      {rest.length > 0 && (
        <Rest
          runs={rest}
          label={shown.length ? 'More' : 'Ways to run it'}
          open={open?.at === 'list' ? { name: open.name } : null}
          onOpen={(next) => setOpen(next && { at: 'list', name: next.name })}
          onRan={(b) => {
            setLast(b.name);
            setFocus(b.name);
          }}
          onFix={props.onFix}
          onPoint={props.onPoint}
        />
      )}
    </div>
  );
}

function Run(props: {
  b: RunButton;
  open: boolean;
  onOpen(yes: boolean): void;
  /** Told when this one is run, from the button or from its card. */
  onRan(): void;
  /** Set when the keyboard is to come to this button: it was just run from the list. */
  focus: boolean;
  onFocused(): void;
  onFix: ((b: RunButton) => void) | null;
  onPoint(at: string | null): void;
}) {
  const { b } = props;
  const running = b.state === 'running';
  const wrap = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const go = useRef<HTMLButtonElement>(null);
  /** The words in the open card: the button runs those, also when it is pressed with the card still open. */
  const draft = useRef<string | null>(null);
  /** Closes the open card the way a press elsewhere does, keeping words that were changed and not run. */
  const shut = useRef<(() => void) | null>(null);
  /** Set while the keyboard is brought here from the list, so the block is not lit for that. */
  const quiet = useRef(false);
  /** Set while this button lights its block, so that a button that leaves the map puts the light out. */
  const pointing = useRef(false);
  const point = () => {
    pointing.current = true;
    props.onPoint(b.at ?? null);
  };
  const away = () => {
    pointing.current = false;
    props.onPoint(null);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => void (pointing.current && props.onPoint(null)), []);

  useEffect(() => {
    if (!props.focus) return;
    quiet.current = true;
    go.current?.focus();
    quiet.current = false;
    props.onFocused();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.focus]);

  return (
    <div ref={wrap} className={`run ${b.state}${props.open ? ' open' : ''}`} onMouseEnter={point} onMouseLeave={away}>
      <button
        ref={go}
        type="button"
        className="go"
        // Pointing at a button names its command; the arrow beside it shows the command in full.
        title={props.open ? undefined : tipOf(b)}
        aria-label={`${running ? 'Stop' : 'Run'} “${b.name}”${said(b)}`}
        onFocus={() => quiet.current || point()}
        onBlur={away}
        onClick={() => {
          if (running) return post({ type: 'stopRun', name: b.name });
          start(b, draft.current);
          props.onRan();
          if (props.open) props.onOpen(false);
        }}
      >
        {running ? <Stop /> : <Play />}
        <span className="name">{b.name}</span>
        <Mark b={b} />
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
          onRan={props.onRan}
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
 * The ways to run it that are used now and then, behind one button: More beside the main ones, or
 * "Ways to run it" when the map marks none as main. A press on one in the list runs it; the pencil
 * beside it shows its command in a card, in the list's place, to read or change it first.
 */
function Rest(props: {
  runs: RunButton[];
  label: string;
  /** Open: the list (`name` null), or the card of the one named. */
  open: { name: string | null } | null;
  onOpen(next: { name: string | null } | null): void;
  onRan(b: RunButton): void;
  onFix: ((b: RunButton) => void) | null;
  onPoint(at: string | null): void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const draft = useRef<string | null>(null);
  const shut = useRef<(() => void) | null>(null);
  const carded = props.open?.name ? props.runs.find((b) => b.name === props.open?.name) : undefined;
  const what = props.label === 'More' ? 'More ways to run it' : 'Ways to run it';
  return (
    <div ref={wrap} className={`run rest${props.open ? ' open' : ''}`}>
      <button
        ref={button}
        type="button"
        className="list"
        aria-haspopup="dialog"
        aria-expanded={!!props.open}
        aria-label={`${what} (${props.runs.length})`}
        // Pointing at it names what is in it.
        title={props.open ? undefined : props.runs.map((b) => b.name).join('\n')}
        onClick={() => (carded ? (shut.current ?? (() => props.onOpen(null)))() : props.onOpen(props.open ? null : { name: null }))}
      >
        <span className="name">{props.label}</span>
        <Chevron />
      </button>
      {props.open && props.open.name === null && (
        <List
          runs={props.runs}
          label={what}
          wrap={wrap}
          onRun={(b) => {
            start(b);
            props.onRan(b);
            props.onOpen(null);
          }}
          onCard={(b) => props.onOpen({ name: b.name })}
          onClose={(back) => {
            props.onOpen(null);
            if (back) button.current?.focus();
          }}
          onPoint={props.onPoint}
        />
      )}
      {carded && (
        <Card
          key={carded.name}
          b={carded}
          wrap={wrap}
          draft={draft}
          shut={shut}
          onFix={props.onFix}
          onRan={() => props.onRan(carded)}
          onClose={(back) => {
            props.onOpen(null);
            // After a run the keyboard goes to its button, which now stands on the map.
            if (back === 'more') button.current?.focus();
          }}
        />
      )}
    </div>
  );
}

/** The list behind More. It closes on Escape, on a press elsewhere, and when the keyboard moves on past it. */
function List(props: {
  runs: RunButton[];
  label: string;
  wrap: RefObject<HTMLDivElement | null>;
  onRun(b: RunButton): void;
  onCard(b: RunButton): void;
  /** Closes the list; `back` sends the keyboard back to More. */
  onClose(back: boolean): void;
  onPoint(at: string | null): void;
}) {
  const list = useRef<HTMLDivElement>(null);
  /** Set while one in the list lights its block: the list puts the light out when it closes under the pointer. */
  const pointing = useRef(false);
  const point = (b: RunButton | null) => {
    pointing.current = !!b;
    props.onPoint(b?.at ?? null);
  };
  usePlace(list, props.wrap, 300);

  useEffect(() => {
    list.current?.querySelector<HTMLButtonElement>('button.go')?.focus();
    const outside = (e: MouseEvent) => {
      if (!props.wrap.current?.contains(e.target as Node)) props.onClose(false);
    };
    document.addEventListener('mousedown', outside);
    return () => {
      document.removeEventListener('mousedown', outside);
      if (pointing.current) props.onPoint(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      // Escape closes the list and nothing else: not what is picked on the map behind it.
      e.preventDefault();
      e.stopPropagation();
      props.onClose(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const rows = [...(list.current?.querySelectorAll<HTMLElement>('.row') ?? [])];
      const at = rows.findIndex((r) => r.contains(document.activeElement));
      const next = rows[(at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length];
      next?.querySelector<HTMLButtonElement>('button.go')?.focus();
    }
  };

  return (
    <div
      ref={list}
      className="run-list"
      role="dialog"
      aria-label={props.label}
      onKeyDown={onKey}
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        if (to && !props.wrap.current?.contains(to)) props.onClose(false);
      }}
    >
      {props.runs.map((b) => (
        <div key={b.name} className={`row ${b.state}`} onMouseEnter={() => point(b)} onMouseLeave={() => point(null)}>
          <button
            type="button"
            className="go"
            title={tipOf(b)}
            aria-label={`Run “${b.name}”${said(b)}`}
            // The keyboard lights the block where it starts, as pointing does.
            onFocus={(e) => keyed(e.currentTarget) && point(b)}
            onBlur={() => point(null)}
            onClick={() => props.onRun(b)}
          >
            <Play />
            <span className="name">{b.name}</span>
            <Mark b={b} />
          </button>
          <button type="button" className="edit" aria-label={`See or change the command of “${b.name}”`} title="See or change the command" onClick={() => props.onCard(b)}>
            <Pencil />
          </button>
        </div>
      ))}
    </div>
  );
}

/**
 * The command of one way to run it, to read and change before running it. Words changed and not run
 * are kept when the card closes, so the button runs them from then on; Back to the original undoes that.
 */
function Card(props: {
  b: RunButton;
  wrap: RefObject<HTMLDivElement | null>;
  draft: { current: string | null };
  shut: { current: (() => void) | null };
  onFix: ((b: RunButton) => void) | null;
  /** Told when the card runs it. */
  onRan(): void;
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
  usePlace(card, props.wrap, 400);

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

  /** Runs the words in the card, and closes it: the button shows how the run goes, and the terminal what it says. */
  const run = () => {
    start(b, text);
    props.onRan();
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
