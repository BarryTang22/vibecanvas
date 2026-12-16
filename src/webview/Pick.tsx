// What stands under the words of a request: which chat it goes to, which model does the work and
// how hard it thinks. Each is one quiet button that opens a short list to pick from.
import { useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import * as M from '../shared/model.ts';
import type { Activity, AgentId, AgentSettings, CanvasState, CodexEffort, SettingKey } from '../shared/model.ts';
import { dayLabel } from '../shared/chat.ts';
import type { ChatState } from '../shared/chat.ts';
import { post } from './vscode.ts';

/** How far a list stays from the edge of the canvas, and from the bar it belongs to. */
const EDGE = 8;
const GAP = 6;
/** This much above the bar is enough to choose in: a list longer than that, such as many chats, is scrolled there and covers nothing else. */
const ENOUGH = 320;

/**
 * A button that opens a short list. The list lies over everything else on the canvas, so nothing
 * cuts it off: above the bar the button stands in where there is room for it, else below that
 * bar, else over the bar. What does not fit is scrolled to, and a mark at the edge says on which
 * side there is more. The list closes when something is picked, on Escape, and on a press
 * anywhere else.
 */
function Menu(props: {
  /** What the button shows. */
  children: ReactNode;
  /** What the button is called, for someone who cannot see it. */
  name: string;
  title: string;
  className?: string;
  /** The edge of the bar the list starts from. */
  side: 'left' | 'right';
  /** What is in the list. It is handed the way to close it. */
  list(close: () => void): ReactNode;
}) {
  const [open, setOpen] = useState(false);
  /** Where there is more of the list than is in sight. */
  const [beyond, setBeyond] = useState({ above: false, below: false });
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** The list itself, the part of it that scrolls, and everything that is in it. */
  const list = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const openedAt = useRef(0);

  /** Closes the list and leaves the keyboard on the button that opened it. */
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  const look = () => {
    const el = view.current;
    if (!el) return;
    const above = el.scrollTop > 1;
    const below = el.scrollHeight - el.clientHeight - el.scrollTop > 1;
    setBeyond((was) => (was.above === above && was.below === below ? was : { above, below }));
  };

  /** Puts the list where there is room for it, whatever its length and the size of the canvas are now. */
  const place = () => {
    const el = list.current;
    if (!el || !button.current || !rows.current) return;
    const { clientWidth: wide, clientHeight: high } = document.documentElement;
    const bar = (button.current.offsetParent ?? button.current).getBoundingClientRect();
    // It is no wider than its bar. How tall it is follows from that.
    el.style.maxWidth = `${bar.width}px`;
    const tall = rows.current.offsetHeight + el.offsetHeight - el.clientHeight;
    let low = bar.top - GAP;
    let top = EDGE;
    if (tall > low - top) {
      const toolbar = document.getElementById('bar')?.getBoundingClientRect().bottom ?? 0;
      if (low - toolbar - EDGE >= ENOUGH) top += toolbar;
      else if (tall <= high - bar.bottom - GAP - EDGE) low = bar.bottom + GAP + tall;
      else low = Math.min(high - EDGE, Math.max(button.current.getBoundingClientRect().top - 3, EDGE + tall));
    }
    el.style.bottom = `${high - low}px`;
    el.style.maxHeight = `${low - top}px`;
    if (props.side === 'left') el.style.left = `${bar.left}px`;
    else el.style.right = `${wide - bar.right}px`;
    look();
  };

  const choices = () => [...(list.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
  /** Brings the keyboard to a choice, and the choice into sight; with the last of them, what is said under it too. */
  const goTo = (choice: HTMLElement | undefined) => {
    choice?.focus({ preventScroll: true });
    if (choice && choice === choices().at(-1)) view.current!.scrollTop = view.current!.scrollHeight;
    else choice?.scrollIntoView({ block: 'nearest' });
    look();
  };

  useLayoutEffect(() => {
    if (!open) return;
    list.current!.showPopover();
    place();
    goTo(choices().find((c) => c.getAttribute('aria-checked') === 'true') ?? choices()[0]);
    const away = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const moved = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) place();
    };
    // Its length changes when the older models are unfolded.
    const size = new ResizeObserver(place);
    size.observe(rows.current!);
    document.addEventListener('mousedown', away);
    window.addEventListener('resize', place);
    document.addEventListener('scroll', moved, true);
    return () => {
      size.disconnect();
      document.removeEventListener('mousedown', away);
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', moved, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'Escape') {
      // Escape closes the list and nothing else: not what is picked on the map behind it.
      e.stopPropagation();
      e.preventDefault();
      return close();
    }
    if (e.key === 'Tab') return setOpen(false);
    const all = choices();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? (at < 0 ? -1 : at - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? -1 : null;
    if (to === null || !all.length) return;
    e.preventDefault();
    goTo(all[(to + all.length) % all.length]);
  };

  return (
    <span
      className={'pick' + (props.className ? ' ' + props.className : '')}
      ref={wrap}
      onKeyDown={onKey}
      // The second press of a double click lands on whatever the list has brought under the pointer. It is not a choice.
      onClickCapture={(e) => open && e.detail > 1 && e.timeStamp - openedAt.current < 500 && e.stopPropagation()}
    >
      <button
        ref={button}
        type="button"
        className="quiet"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={props.name}
        title={open ? undefined : props.title}
        onClick={(e) => {
          openedAt.current = e.timeStamp;
          setOpen(!open);
        }}
      >
        {props.children}
        <Chevron />
      </button>
      {open && (
        <div ref={list} className="list" popover="manual">
          <div ref={view} className="view" role="menu" aria-label={props.name} onScroll={look}>
            <div ref={rows} className="rows">
              {props.list(close)}
            </div>
          </div>
          {beyond.above && (
            <span className="beyond above" aria-hidden="true">
              <Chevron up />
            </span>
          )}
          {beyond.below && (
            <span className="beyond below" aria-hidden="true">
              <Chevron />
            </span>
          )}
        </div>
      )}
    </span>
  );
}

const Chevron = ({ up = false }: { up?: boolean }) => (
  <svg className="chevron" viewBox="0 0 10 10" aria-hidden="true">
    <path d={up ? 'M2 6.5 5 3.5 8 6.5' : 'M2 3.5 5 6.5 8 3.5'} />
  </svg>
);

/** One thing to pick in such a list. The one that stands has a tick. */
function Choice(props: { label: string; hint?: string; checked: boolean; disabled?: boolean; title?: string; onPick(): void }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={props.checked} disabled={props.disabled} title={props.title} onClick={props.onPick}>
      <span className="name">{props.label}</span>
      {props.hint && <span className="hint">{props.hint}</span>}
    </button>
  );
}

/** The choice that leaves the model alone: whatever the user set in the agent itself holds. */
export const ownSetting = (agent: AgentId) => `As ${M.AGENT_LABEL[agent]} is set`;

/** A model as it can be picked: by its family for Claude Code, by its full name for Codex. */
export interface Offered {
  id: string;
  label: string;
  hint: string;
  older?: boolean;
}
/** The models there are to pick from. Codex says itself which it has; until it has said, there are none. */
export const offeredBy = (state: CanvasState): readonly Offered[] => (state.agent === 'codex' ? (state.codexModels ?? []) : M.MODELS);

/** Saves what was picked, when it is not what stands already, and closes the list. */
const picked = (s: AgentSettings, key: SettingKey, value: string, close: () => void) => () => {
  if (s[key] !== value) post({ type: 'setSetting', key, value });
  close();
};

/**
 * Who does the work: the model, and how hard it thinks. Two short lists, right where a request is
 * typed, and what is picked holds for everything the canvas starts from then on. `onMore` opens
 * the few settings that are made once and then left alone.
 */
export function Pickers({ state, onMore }: { state: CanvasState; onMore(): void }) {
  const id = state.agent;
  // Without an agent there is nobody to pick a model for.
  if (!id) return null;
  const s = state.settings;
  const key = M.AGENT_SETTINGS[id];
  const chosen = s[key.model];
  const offered = offeredBy(state);
  const current = offered.find((m) => m.id === chosen);
  // The older ones stand behind a line of their own; the one that is picked is always in sight, old or not.
  const older = offered.filter((m) => m.older && m !== current);
  // What Codex says of an older one is, above all, that it is older: that line says so already.
  const choice = (m: Offered, close: () => void, folded = false) => (
    <Choice key={m.id} label={m.label} hint={folded ? undefined : m.hint} title={m.hint} checked={m === current} onPick={picked(s, key.model, m.id, close)} />
  );
  const silent = id === 'codex' && state.codexModels?.length === 0;
  const models = id === 'codex' ? state.codexModels : null;
  // How far the effort goes depends on the model, so the second list follows what is picked in the first.
  const atWork = M.codexAtWork(models, s);
  const effort = id === 'codex' ? M.effortFor(models, atWork, s.codexEffort) : s.effort;
  return (
    <>
      <ModelMenu
        model={chosen === 'auto' ? 'Automatic' : chosen === 'default' ? ownSetting(id) : M.modelCalled(id, chosen, models)}
        onMore={onMore}
        list={(close) => (
          <>
            <Choice label="Automatic" hint="a fitting model for each task" checked={chosen === 'auto'} onPick={picked(s, key.model, 'auto', close)} />
            {offered.filter((m) => !older.includes(m)).map((m) => choice(m, close))}
            {/* A full model name typed into the VS Code settings is not one of the listed ones; it is shown as what is set. */}
            {chosen !== 'auto' && chosen !== 'default' && !current && <Choice label={chosen} checked onPick={close} />}
            <Choice label={ownSetting(id)} checked={chosen === 'default'} onPick={picked(s, key.model, 'default', close)} />
            {older.length > 0 && <Folded label="Older models">{older.map((m) => choice(m, close, true))}</Folded>}
            {chosen === 'auto' && offered.length > 0 && <p className="note">{M.modelPlan(id, s, models)}</p>}
            {silent && <p className="note">This Codex does not say which models it has. Update Codex to pick one here.</p>}
          </>
        )}
      />
      <EffortMenu state={state} agent={id} effort={effort} levels={id === 'codex' ? ['auto', ...M.codexEfforts(models, atWork)] : M.EFFORTS} />
    </>
  );
}

/** The button that names the model, and the list it is picked from. At its foot is the way to the settings that are made once. */
function ModelMenu({ model, list, onMore }: { model: string; list(close: () => void): ReactNode; onMore(): void }) {
  return (
    <Menu
      className="model"
      name={`Model: ${model}`}
      title="Which model does the work"
      side="right"
      list={(close) => (
        <>
          {list(close)}
          <hr />
          <button
            type="button"
            role="menuitem"
            className="more"
            onClick={() => {
              close();
              onMore();
            }}
          >
            More settings…
          </button>
        </>
      )}
    >
      <span className="cap">Model</span>
      <b>{model}</b>
    </Menu>
  );
}

/** What the two levels do that are more than thinking longer: in a few words beside their name, and in full when the pointer rests there. */
const LEVELS: Partial<Record<CodexEffort, { hint: string; title: string }>> = {
  ultra: { hint: 'helpers share the work', title: 'Codex may split the task among several helpers that work at the same time. This uses much more of your plan.' },
  persistent: {
    hint: 'keeps at it for hours',
    title: 'Codex goes on by itself until it finds nothing left to improve: for hours, up to a day, using far more of your plan. Only building goes on like this; everything else gets Max.',
  },
};

/** The button that says how hard the model thinks, and the levels there are to pick from. */
function EffortMenu({ state, agent, effort, levels }: { state: CanvasState; agent: AgentId; effort: CodexEffort; levels: readonly CodexEffort[] }) {
  return (
    <Menu
      className="effort"
      name={`Effort: ${M.EFFORT_LABEL[effort]}`}
      title="How hard the model thinks about each task"
      side="right"
      list={(close) => (
        <>
          {levels.map((level) => (
            <Choice
              key={level}
              label={M.EFFORT_LABEL[level]}
              hint={level === 'auto' ? `as ${M.AGENT_LABEL[agent]} is set` : LEVELS[level]?.hint}
              title={LEVELS[level]?.title}
              checked={effort === level}
              onPick={picked(state.settings, M.AGENT_SETTINGS[agent].effort, level, close)}
            />
          ))}
          <p className="note">More effort thinks longer: slower, and it uses more of your plan.</p>
          {state.agentRunning && !state.activity?.running && <p className="note">A terminal that is already open keeps the effort it started with.</p>}
        </>
      )}
    >
      <span className="cap">Effort</span>
      <b>{M.EFFORT_LABEL[effort]}</b>
    </Menu>
  );
}

/** Choices that are seldom wanted, behind a line of their own in the same list. Opening it brings the keyboard, and with it the list, to the first of them. */
function Folded({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const inside = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) inside.current?.querySelector('button')?.focus();
  }, [open]);
  return (
    <>
      <button type="button" role="menuitem" className="more fold" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
        <Chevron up={open} />
      </button>
      {open && (
        <div ref={inside} role="group" aria-label={label}>
          {children}
        </div>
      )}
    </>
  );
}

const NEW_CHAT = 'New chat';
export const NEW_CHAT_TITLE = 'Starts again with nothing remembered: the agent will not know what was said so far. This chat stays in the list, to be read or carried on.';

/**
 * Which chat the next request goes to: a new one, or one of those that are kept. The button names
 * the chat under way. Picking a chat from the list goes back to it, and the agent carries it on
 * where it stopped; `onRead` then shows it at the side.
 */
export function ChatsMenu({ chat, activity, onRead }: { chat: ChatState; activity: Activity | null; onRead(): void }) {
  const running = !!activity?.running;
  const current = chat.chats.find((c) => c.id === chat.chat);
  // A chat is named after its first request, from the moment that request is sent: before it has come to its end and been kept.
  const begun = current ? '' : activity ? (activity.words ?? activity.title).trim().split('\n')[0].trim() : '';
  const name = current?.title || begun || NEW_CHAT;
  /** True when nothing has been asked in the chat under way. */
  const fresh = !current && !activity;
  const now = Date.now();
  const read = (close: () => void) => () => {
    close();
    onRead();
  };
  return (
    <Menu
      className="chats"
      name={`Chat: ${name}`}
      title="The chat your next request goes to. Open the list to read it, start a new one, or go back to an earlier one."
      side="left"
      list={(close) => (
        <>
          <Choice
            label={NEW_CHAT}
            hint={fresh ? '' : 'nothing remembered'}
            checked={fresh}
            disabled={running}
            title={fresh ? 'This chat is new: what you ask next begins it' : NEW_CHAT_TITLE}
            onPick={() => {
              if (!fresh) post({ type: 'newChat' });
              close();
            }}
          />
          <hr />
          {!current && activity && <Choice label={begun || 'A chat'} hint="Today" checked title="Read this chat at the side" onPick={read(close)} />}
          {chat.chats.map((c) => {
            const here = c.id === chat.chat;
            return (
              <Choice
                key={c.id}
                label={c.title || 'A chat'}
                hint={c.at ? dayLabel(c.at, now) : ''}
                checked={here}
                disabled={running && !here}
                title={here ? 'Read this chat at the side' : 'Go back to this chat: the agent carries on where it stopped'}
                onPick={() => {
                  if (!here) post({ type: 'openChat', chat: c.id });
                  read(close)();
                }}
              />
            );
          })}
          {running && chat.chats.some((c) => c.id !== chat.chat) && <p className="note">The chat can be changed once the agent has finished.</p>}
        </>
      )}
    >
      <svg className="icon" viewBox="0 0 14 14" aria-hidden="true">
        <path d="M2.2 4.4A5.3 5.3 0 1 1 1.7 7M2 1.8v2.8h2.8M7 4.2V7l1.9 1.3" />
      </svg>
      <span className="name">{name}</span>
    </Menu>
  );
}
