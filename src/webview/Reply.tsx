import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import * as M from '../shared/model.ts';
import type { Activity, AgentId, LastChange } from '../shared/model.ts';
import { clock, dayLabel } from '../shared/chat.ts';
import type { Turn } from '../shared/chat.ts';
import { linkTarget, parseProse, proseText } from '../shared/prose.ts';
import type { Block, Inline } from '../shared/prose.ts';
import { post, ReadOnly } from './vscode.ts';
import { NEW_CHAT_TITLE } from './Pick.tsx';

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : one + 's'}`;

// ---- what the agent wrote, laid out ----

/** A link in an answer goes where it is safe to go; anything else is shown as the words it was written with. */
function Link({ href, children }: { href: string; children: ReactNode }) {
  const frozen = useContext(ReadOnly);
  const target = linkTarget(href);
  if (target?.kind === 'web') {
    return (
      <a href={target.url} title={target.url}>
        {children}
      </a>
    );
  }
  if (target?.kind === 'file' && !frozen) {
    return (
      <button className="link" type="button" title={`Open ${target.path}`} onClick={() => post({ type: 'openFile', path: target.path, ...(target.line ? { line: target.line } : {}) })}>
        {children}
      </button>
    );
  }
  return <>{children}</>;
}

function words(nodes: Inline[]): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.type) {
      case 'text':
        return n.text;
      case 'strong':
        return <strong key={i}>{words(n.children)}</strong>;
      case 'em':
        return <em key={i}>{words(n.children)}</em>;
      case 'strike':
        return <s key={i}>{words(n.children)}</s>;
      case 'code':
        return <code key={i}>{n.text}</code>;
      case 'break':
        return <br key={i} />;
      case 'link':
        return (
          <Link key={i} href={n.href}>
            {words(n.children)}
          </Link>
        );
    }
  });
}

function blocks(list: Block[]): ReactNode[] {
  return list.map((b, i) => {
    switch (b.type) {
      case 'heading': {
        // The panel has its own title, so the answer's headings start one size down and stop at three sizes.
        const Tag = b.level <= 1 ? 'h3' : b.level === 2 ? 'h4' : 'h5';
        return <Tag key={i}>{words(b.children)}</Tag>;
      }
      case 'paragraph':
        return <p key={i}>{words(b.children)}</p>;
      case 'list': {
        const items = b.items.map((item, k) => (
          <li key={k} className={item.checked === undefined ? undefined : 'task'}>
            {item.checked !== undefined && (
              <span className="box" role="img" aria-label={item.checked ? 'Done' : 'To do'}>
                {item.checked ? '☑' : '☐'}
              </span>
            )}
            {blocks(item.blocks)}
          </li>
        ));
        return b.ordered ? (
          <ol key={i} start={b.start}>
            {items}
          </ol>
        ) : (
          <ul key={i}>{items}</ul>
        );
      }
      case 'code':
        return (
          <pre key={i}>
            <code>{b.text}</code>
          </pre>
        );
      case 'quote':
        return <blockquote key={i}>{blocks(b.blocks)}</blockquote>;
      case 'table': {
        const side = (k: number) => (b.align[k] ? { textAlign: b.align[k]! } : undefined);
        return (
          // A table wider than the panel scrolls sideways by itself, so the words around it keep their width.
          <div className="table" key={i}>
            <table>
              <thead>
                <tr>
                  {b.head.map((cell, k) => (
                    <th key={k} style={side(k)}>
                      {words(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, k) => (
                      <td key={k} style={side(k)}>
                        {words(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case 'rule':
        return <hr key={i} />;
    }
  });
}

/** An answer as the agent meant it to be read: with its headings, lists and tables, not the marks that stand for them. */
export function Prose({ text }: { text: string }) {
  const parsed = useMemo(() => parseProse(text), [text]);
  return <div className="prose">{blocks(parsed)}</div>;
}

// ---- the task the agent is doing or has just done, on the small card over the map ----

interface TaskProps {
  activity: Activity;
  change: LastChange | null;
  /** The names of the blocks whose code the task changed. */
  names: string[];
}

export const activityState = (a: Activity) => (a.running ? 'running' : a.error ? 'failed' : 'done');

const effortWords = (effort: string | undefined) => (effort ? `${(M.EFFORT_LABEL[effort as M.CodexEffort] ?? effort).toLowerCase()} effort` : '');
/** Who does a task: the agent, with the model and, when the user set one, the effort it was started with. */
function whoDoes(a: Activity): string {
  const said = [a.model, effortWords(a.effort)].filter(Boolean).join(', ');
  return M.AGENT_LABEL[a.agent] + (said ? ` (${said})` : '');
}

/** Who is working on what and for how long, with the button that stops it or puts it away. */
function Head({ activity: a }: { activity: Activity }) {
  // While it works, the time is counted so a long task does not look stuck.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!a.running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [a.running]);
  const time = a.running ? (a.startedAt ? M.duration(Math.max(0, now - a.startedAt)) : '') : a.tookMs !== undefined ? `took ${M.duration(a.tookMs)}` : '';
  return (
    <div className="head">
      <span className="dot" aria-hidden="true" />
      <span className="title">
        <strong>{a.running ? `${whoDoes(a)} is working` : a.error ? 'Stopped' : 'Done'}</strong>
        <span className="task">{a.title}</span>
      </span>
      {time && <span className="time">{time}</span>}
      {a.running ? (
        <button type="button" onClick={() => post({ type: 'stopAgent' })}>
          Stop
        </button>
      ) : (
        <button type="button" title="Hide this" aria-label="Hide agent activity" onClick={() => post({ type: 'dismissActivity' })}>
          ×
        </button>
      )}
    </div>
  );
}

/** Says where the task changed the code, with the way back. */
function Changed({ change, names }: { change: LastChange | null; names: string[] }) {
  if (!change || !(change.files > 0 || change.undone)) return null;
  const where = names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(names.length === 2 ? ' and ' : ', ');
  return (
    <p className="changed">
      {change.undone ? 'Undone. The project is back to how it was before.' : `Changed ${plural(change.files, 'file')}${where ? ` in ${where}` : ''}. The blocks are marked on the map.`}
      <button type="button" onClick={() => post({ type: 'undoChange' })}>
        {change.undone ? 'Redo' : 'Undo'}
      </button>
    </p>
  );
}

/** What is said of commands the agent was not allowed to run, with the way out while there is one: only the last task can be carried on in a terminal. */
const couldNotRun = (n: number, canContinue: boolean) =>
  `It could not run ${plural(n, 'command')} from here, so this may be unfinished or untested.${canContinue ? ' In a terminal it can ask your permission and carry on.' : ''}`;

const CONTINUE_TITLE = 'Opens this conversation in a VS Code terminal, where the agent can ask your permission to run commands';

/**
 * The small card over the map: what the agent is doing, or the first lines of what it answered.
 * It stays small. Pressing the answer opens the chat at the side, where there is room to read it.
 */
export function ActivityCard({ activity: a, change, names, onRead }: TaskProps & { onRead(): void }) {
  const last = a.steps[a.steps.length - 1];
  // The first lines, as plain words: the marks the agent writes for headings and bold are not shown as typed.
  const start = useMemo(() => (a.reply ? proseText(parseProse(a.reply)) : ''), [a.reply]);
  return (
    <section id="activity" className={activityState(a)} aria-live="polite" aria-label="Agent activity">
      <Head activity={a} />
      {a.running && <p className="now">{last ?? 'Starting…'}</p>}
      {a.error && <p className="problem">{a.error}</p>}
      {/* The answer is shown as soon as it is there, also while the agent still sees to the map. */}
      {!a.error && start && (
        <button className="reply" type="button" onClick={onRead} title="Read it at the side, where there is room for it">
          <span>{start}</span>
        </button>
      )}
      {!a.running && <Changed change={change} names={names} />}
      {a.denied.length > 0 && (
        <div className="denied">
          <p>{couldNotRun(a.denied.length, !a.running && a.canContinue)}</p>
        </div>
      )}
      <div className="foot">
        {(a.steps.length > 0 || a.reply.length > 160) && (
          <button className="link" type="button" onClick={onRead} title="Opens at the side, where there is room for the whole answer and every step">
            {a.steps.length ? `Show details (${plural(a.steps.length, 'step')})` : 'Show details'}
          </button>
        )}
        {!a.running && a.canContinue && a.denied.length > 0 && (
          <button className="primary" type="button" onClick={() => post({ type: 'continueInTerminal' })} title={CONTINUE_TITLE}>
            Continue in terminal
          </button>
        )}
      </div>
    </section>
  );
}

// ---- the chat at the side: every request and its answer, in the order they were made ----

/** One request as the chat shows it, whether it has come to its end or is still being worked on. */
interface Said {
  /** When it was sent: what tells one request from another. */
  key: number;
  at?: number;
  chat?: number;
  title: string;
  words?: string;
  kind?: string;
  agent?: AgentId;
  model: string;
  effort?: string;
  reply: string;
  error: string;
  steps: string[];
  denied: string[];
  tookMs?: number;
  running: boolean;
  moved?: boolean;
}

// (A record that lost its time is told from the others by its number.)
const saidOf = (t: Turn): Said => ({ ...t, key: t.at || -t.id, running: false });
const saidNow = (a: Activity): Said => ({
  key: a.startedAt ?? 0,
  at: a.startedAt,
  title: a.title,
  words: a.words,
  kind: a.kind,
  agent: a.agent,
  model: a.model,
  effort: a.effort,
  reply: a.reply,
  error: a.error,
  steps: a.steps,
  denied: a.denied,
  tookMs: a.tookMs,
  running: a.running,
});

/**
 * One request and what came of it: what was asked, to the right, as the user's own words; under it
 * the answer laid out to be read, the commands the agent was not allowed to run, and, one press
 * further, every step it took. `by` is the agent that did it, where that is not the one the canvas
 * works with now. `children` is what only the newest request has: the way back. `canContinue` says
 * that this is the task which can still be carried on in a terminal.
 */
const TurnView = memo(function TurnView({ said: t, by = '', canContinue = false, children }: { said: Said; by?: string; canContinue?: boolean; children?: ReactNode }) {
  const [stepsOpen, setStepsOpen] = useState(false);
  const [whole, setWhole] = useState(false);
  const asked = t.words ?? t.title;
  // Something long that was pasted in is cut to its start, so that the answer is not pushed out of sight.
  const long = asked.length > 700 || asked.split('\n').length > 12;
  const sent = t.at ? `${dayLabel(t.at, Date.now())}, ${clock(t.at)}` : '';
  const when = [by, t.at ? clock(t.at) : '', t.tookMs !== undefined ? `took ${M.duration(t.tookMs)}` : ''].filter(Boolean).join(' · ');
  const steps = (
    <ol className="steps">
      {t.steps.map((s, i) => (
        <li key={i}>{s}</li>
      ))}
    </ol>
  );
  return (
    <div className={'turn' + (t.running ? ' running' : t.error ? ' failed' : '')}>
      <div className={'ask' + (long && !whole ? ' cut' : '')} title={[sent, t.model, effortWords(t.effort)].filter(Boolean).join(' · ') || undefined}>
        {t.words && t.kind && <span className="kind">{t.kind}</span>}
        <span className="words">{asked}</span>
        {long && (
          <button className="link" type="button" onClick={() => setWhole(!whole)}>
            {whole ? 'Show less' : 'Show all of it'}
          </button>
        )}
      </div>
      <div className="answer">
        {t.running && !t.reply && (t.steps.length ? steps : <p className="now">Starting…</p>)}
        {t.error && <p className="problem">{t.error}</p>}
        {!t.error && t.reply && <Prose text={t.reply} />}
        {/* With its answer given, all it still does is see to the map. */}
        {t.running && t.reply && <p className="now">{t.steps.at(-1)}</p>}
        {children}
        {t.denied.length > 0 && (
          <div className="denied">
            <p>{couldNotRun(t.denied.length, canContinue)}</p>
            <ul>
              {t.denied.map((d, i) => (
                <li key={i}>
                  <code>{d}</code>
                </li>
              ))}
            </ul>
          </div>
        )}
        {t.moved && <p className="moved">Carried on in a terminal from here.</p>}
        {!t.running && (t.steps.length > 0 || when) && (
          <div className="did">
            {t.steps.length > 0 && (
              <button className="link" type="button" aria-expanded={stepsOpen} onClick={() => setStepsOpen(!stepsOpen)}>
                {stepsOpen ? 'Hide the steps' : `What it did (${plural(t.steps.length, 'step')})`}
              </button>
            )}
            {when && <span className="when">{when}</span>}
            {stepsOpen && steps}
          </div>
        )}
      </div>
    </div>
  );
});

/**
 * The chat at the side of the map, where there is room for it: everything that was asked and
 * answered in the chat under way, oldest first, with the task the agent is on at the end. It is
 * kept from one day to the next, and the agent carries it on. Another chat is picked, or a new one
 * started, in the bar below the map.
 */
export function ChatPanel(props: {
  /** The chat under way. */
  chat: number;
  /** Its requests, oldest first. */
  turns: Turn[];
  /** True when nothing has been asked in it yet. */
  fresh: boolean;
  /** The task the agent is on or has just finished: the one the card over the map is about. */
  activity: Activity | null;
  agentName: string;
  change: LastChange | null;
  names: string[];
  /** True while a block's tab is in front of the chat: it keeps its place and is not shown. */
  hidden?: boolean;
  onClose(): void;
}) {
  const { turns, fresh, activity: a, agentName, change, names, hidden = false } = props;
  const body = useRef<HTMLDivElement>(null);
  /** True while the end of the chat is in sight: it is then kept in sight as more arrives. */
  const atEnd = useRef(true);
  const kept = useMemo(() => turns.map(saidOf), [turns]);
  // A task is in the chat from the moment it starts, before it has come to its end and been kept.
  const live = a && !turns.some((t) => t.at === a.startedAt) ? saidNow(a) : null;
  const list = live ? [...kept, live] : kept;
  const latest = a ? (a.startedAt ?? 0) : null;
  const running = !!a?.running;
  const newest = list.length ? list[list.length - 1].key : null;

  // While it works, the time is counted so a long task does not look stuck.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  /** Brings the newest request to the top of what is in sight, so that its answer is read from its start. */
  const toNewest = () => {
    const el = body.current;
    if (!el) return;
    const all = el.querySelectorAll<HTMLElement>('.turn');
    const last = all[all.length - 1];
    el.scrollTop = last ? Math.max(0, last.offsetTop - 10) : el.scrollHeight;
  };
  // Behind a block's tab nothing can be scrolled: what arrives meanwhile is noted, and shown when the chat is back in sight.
  const missed = useRef(false);
  useLayoutEffect(() => {
    if (hidden) missed.current = true;
    else toNewest();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The button that opened the panel may be gone with the card it was on: the keyboard carries on in the chat, where the arrow keys scroll it.
  useEffect(() => {
    if (document.activeElement === document.body) body.current?.focus({ preventScroll: true });
  }, []);
  // A request that has just been sent is what the reader came for.
  useEffect(() => {
    if (!running) return;
    atEnd.current = true;
    if (hidden) missed.current = true;
    else toNewest();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newest, running]);
  // While the agent works the newest step stays in sight, for a reader who is at the end.
  const stepCount = running ? a!.steps.length : 0;
  const working = running && !a!.reply;
  useEffect(() => {
    const el = body.current;
    if (!el || !working || !atEnd.current) return;
    if (hidden) missed.current = true;
    else el.scrollTop = el.scrollHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepCount, working]);
  // An answer that arrives is read from its top. A reader who went back to something earlier is left there.
  const answered = a && !working ? a.reply + a.error : '';
  useEffect(() => {
    if (!answered || !atEnd.current) return;
    if (hidden) missed.current = true;
    else toNewest();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answered]);
  // Back in sight: the reader is where they were, unless something arrived meanwhile; that is shown from its start, or from its latest step.
  useLayoutEffect(() => {
    const el = body.current;
    if (hidden || !el || !missed.current) return;
    missed.current = false;
    if (working) el.scrollTop = el.scrollHeight;
    else toNewest();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden]);

  const time = running && a!.startedAt ? M.duration(Math.max(0, now - a!.startedAt)) : '';

  const rows: ReactNode[] = [];
  let lastDay = '';
  for (const t of list) {
    const day = t.at ? dayLabel(t.at, now) : '';
    if (day && day !== lastDay) {
      rows.push(
        <div key={`before-${t.key}`} className="sep" role="separator">
          <span>{day}</span>
        </div>
      );
    }
    rows.push(
      <TurnView key={t.key} said={t} by={M.AGENT_LABEL[t.agent ?? 'claude'] === agentName ? '' : M.AGENT_LABEL[t.agent ?? 'claude']} canContinue={t.key === latest && !running && !!a?.canContinue}>
        {t.key === latest && !t.running ? <Changed change={change} names={names} /> : null}
      </TurnView>
    );
    lastDay = day;
  }

  return (
    <section id="chat" hidden={hidden} className={a ? activityState(a) : 'idle'} aria-label={`Chat with ${agentName}`}>
      <div className="head">
        <span className="dot" aria-hidden="true" />
        <span className="title">
          <strong>{running ? `${whoDoes(a!)} is working` : `Chat with ${agentName}`}</strong>
        </span>
        {time && <span className="time">{time}</span>}
        {running && (
          <button type="button" onClick={() => post({ type: 'stopAgent' })}>
            Stop
          </button>
        )}
        <button type="button" title="Close the chat" aria-label="Close the chat" onClick={props.onClose}>
          ×
        </button>
      </div>
      <div
        className="body"
        ref={body}
        tabIndex={0}
        aria-live="polite"
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {turns.length > 0 && (
          <p className="kept">
            Kept on this computer only.{' '}
            <button
              className="link"
              type="button"
              disabled={running}
              onClick={() => post({ type: 'deleteChat', chat: props.chat })}
              title="Removes this chat from the canvas: what you asked in it, what was answered, and what the agent remembers of it. Your code and the map are not touched."
            >
              Delete this chat
            </button>
          </p>
        )}
        <div className="thread">
          {rows}
          {fresh && !live && <p className="hint new">A new chat. The agent starts it with nothing remembered, and what you ask next begins it.</p>}
        </div>
      </div>
      <div className="foot">
        <button type="button" disabled={running || (fresh && !live)} onClick={() => post({ type: 'newChat' })} title={fresh && !live ? 'This chat is new: what you ask next begins it' : NEW_CHAT_TITLE}>
          New chat
        </button>
        {a && !running && a.canContinue && (
          <button className={a.denied.length ? 'primary' : undefined} type="button" onClick={() => post({ type: 'continueInTerminal' })} title={CONTINUE_TITLE}>
            Continue in terminal
          </button>
        )}
      </div>
    </section>
  );
}
