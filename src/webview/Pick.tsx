// What stands under the words of a request: which chat it goes to, which model does the work and
// how hard it thinks. Each is one quiet button that opens a short list to pick from.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import * as M from '../shared/model.ts';
import type { Activity, AgentSettings, CanvasState, CodexEffort, SettingKey } from '../shared/model.ts';
import { dayLabel } from '../shared/chat.ts';
import type { ChatState } from '../shared/chat.ts';
import { post } from './vscode.ts';

/**
 * A button that opens a short list above it. The list is no wider than the bar it belongs to and
 * no taller than the room there is above that bar, so it never leaves the canvas. It closes when
 * something is picked, on Escape, and on a press anywhere else.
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
  const [room, setRoom] = useState(320);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  /** Closes the list and leaves the keyboard on the button that opened it. */
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  // Once it is open: how tall it may be, and the keyboard on the choice that stands.
  useLayoutEffect(() => {
    const el = list.current;
    if (!open || !el) return;
    const bar = (el.offsetParent as HTMLElement | null) ?? el;
    const top = document.getElementById('stage')?.getBoundingClientRect().top ?? 0;
    setRoom(Math.max(120, Math.floor(bar.getBoundingClientRect().top - top - 14)));
    (el.querySelector<HTMLElement>('button[aria-checked="true"]:not(:disabled)') ?? el.querySelector<HTMLElement>('button:not(:disabled)'))?.focus();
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
    const all = [...(list.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? (at < 0 ? -1 : at - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? -1 : null;
    if (to === null || !all.length) return;
    e.preventDefault();
    all[(to + all.length) % all.length].focus();
  };

  return (
    <span className={'pick' + (props.className ? ' ' + props.className : '')} ref={wrap} onKeyDown={onKey}>
      <button ref={button} type="button" className="quiet" aria-haspopup="menu" aria-expanded={open} aria-label={props.name} title={open ? undefined : props.title} onClick={() => setOpen(!open)}>
        {props.children}
        <svg className="chevron" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2 3.5 5 6.5 8 3.5" />
        </svg>
      </button>
      {open && (
        <div ref={list} className={'list ' + props.side} role="menu" aria-label={props.name} style={{ maxHeight: room }}>
          {props.list(close)}
        </div>
      )}
    </span>
  );
}

/** One thing to pick in such a list. The one that stands has a tick. */
function Choice(props: { label: string; hint?: string; checked: boolean; disabled?: boolean; title?: string; onPick(): void }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={props.checked} disabled={props.disabled} title={props.title} onClick={props.onPick}>
      <span className="name">{props.label}</span>
      {props.hint && <span className="hint">{props.hint}</span>}
    </button>
  );
}

/** The choice that leaves the model alone: whatever the user set in Claude Code itself holds. */
export const OWN_SETTING = 'As Claude Code is set';
const CODEX_OWN_SETTING = 'As Codex is set';

interface PickersProps {
  state: CanvasState;
  onMore(): void;
}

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
export function Pickers(props: PickersProps) {
  // Without an agent there is nobody to pick a model for.
  if (!props.state.agent) return null;
  return props.state.agent === 'codex' ? <CodexPickers {...props} /> : <ClaudePickers {...props} />;
}

function ClaudePickers({ state, onMore }: PickersProps) {
  const s = state.settings;
  const model = s.model === 'auto' ? 'Automatic' : s.model === 'default' ? OWN_SETTING : M.modelLabel(s.model);
  // A full model name typed into the VS Code settings is not one of the listed ones; it is shown as what is set.
  const listed = s.model === 'auto' || s.model === 'default' || M.MODELS.some((m) => m.id === s.model);
  return (
    <>
      <ModelMenu
        model={model}
        onMore={onMore}
        list={(close) => (
          <>
            <Choice label="Automatic" hint="a fitting model for each task" checked={s.model === 'auto'} onPick={picked(s, 'model', 'auto', close)} />
            {M.MODELS.map((m) => (
              <Choice key={m.id} label={m.label} hint={m.hint} checked={s.model === m.id} onPick={picked(s, 'model', m.id, close)} />
            ))}
            {!listed && <Choice label={s.model} checked onPick={close} />}
            <Choice label={OWN_SETTING} checked={s.model === 'default'} onPick={picked(s, 'model', 'default', close)} />
            {s.model === 'auto' && <p className="note">{M.modelPlan(s)}</p>}
          </>
        )}
      />
      <EffortMenu state={state} setting="effort" effort={s.effort} levels={M.EFFORTS} own="as Claude Code is set" kept="the effort" />
    </>
  );
}

/**
 * The same two lists for Codex. The models are the ones Codex itself says it offers, the newest of
 * each kind first and the older ones behind a line of their own. How far the effort goes depends
 * on the model, so the second list follows what is picked in the first.
 */
function CodexPickers({ state, onMore }: PickersProps) {
  const s = state.settings;
  const models = state.codexModels;
  const current = models?.find((m) => m.id === s.codexModel);
  // The one that is picked is always in sight, old or not.
  const older = models?.filter((m) => m.older && m !== current) ?? [];
  // What Codex says of an older one is, above all, that it is older: that line says so already.
  const choice = (m: M.CodexModel, close: () => void, folded = false) => (
    <Choice key={m.id} label={m.label} hint={folded ? undefined : m.hint} title={m.hint} checked={m === current} onPick={picked(s, 'codexModel', m.id, close)} />
  );
  return (
    <>
      <ModelMenu
        model={s.codexModel === 'default' ? CODEX_OWN_SETTING : (current?.label ?? s.codexModel)}
        onMore={onMore}
        list={(close) => (
          <>
            <Choice label={CODEX_OWN_SETTING} checked={s.codexModel === 'default'} onPick={picked(s, 'codexModel', 'default', close)} />
            {models?.filter((m) => !older.includes(m)).map((m) => choice(m, close))}
            {s.codexModel !== 'default' && !current && <Choice label={s.codexModel} checked onPick={close} />}
            {older.length > 0 && <Folded label="Older models">{older.map((m) => choice(m, close, true))}</Folded>}
            {models?.length === 0 && <p className="note">This Codex does not say which models it has. Update Codex to pick one here.</p>}
          </>
        )}
      />
      <EffortMenu
        state={state}
        setting="codexEffort"
        effort={M.effortFor(models, s.codexModel, s.codexEffort)}
        levels={['auto', ...M.codexEfforts(models, s.codexModel)]}
        own="as Codex is set"
        kept="the model and the effort"
      />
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

/** The button that says how hard the model thinks, and the levels there are to pick from. */
function EffortMenu(props: {
  state: CanvasState;
  setting: 'effort' | 'codexEffort';
  effort: CodexEffort;
  levels: readonly CodexEffort[];
  /** What holds while no level is picked. */
  own: string;
  /** What a terminal that is open goes on with, whatever is picked meanwhile. */
  kept: string;
}) {
  const { state, effort } = props;
  return (
    <Menu
      className="effort"
      name={`Effort: ${M.EFFORT_LABEL[effort]}`}
      title="How hard the model thinks about each task"
      side="right"
      list={(close) => (
        <>
          {props.levels.map((level) => (
            <Choice
              key={level}
              label={M.EFFORT_LABEL[level]}
              hint={level === 'auto' ? props.own : level === 'ultra' ? 'helpers share the work' : undefined}
              checked={effort === level}
              onPick={picked(state.settings, props.setting, level, close)}
            />
          ))}
          <p className="note">More effort thinks longer: slower, and it uses more of your plan.</p>
          {state.agentRunning && !state.activity?.running && <p className="note">A terminal that is already open keeps {props.kept} it started with.</p>}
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
        <svg className="chevron" viewBox="0 0 10 10" aria-hidden="true">
          <path d={open ? 'M2 6.5 5 3.5 8 6.5' : 'M2 3.5 5 6.5 8 3.5'} />
        </svg>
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
