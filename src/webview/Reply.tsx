import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import * as M from '../shared/model.ts';
import type { Activity, LastChange } from '../shared/model.ts';
import { linkTarget, parseProse, proseText } from '../shared/prose.ts';
import type { Block, Inline } from '../shared/prose.ts';
import { post, ReadOnly } from './vscode.ts';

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

// ---- a task the agent is doing or has done ----

interface TaskProps {
  activity: Activity;
  agentName: string;
  change: LastChange | null;
  /** The names of the blocks whose code the task changed. */
  names: string[];
}

export const activityState = (a: Activity) => (a.running ? 'running' : a.error ? 'failed' : 'done');

/** Who is working on what and for how long, with the button that stops it or puts it away. */
function Head({ activity: a, agentName }: { activity: Activity; agentName: string }) {
  // The model and, when the user set one, the effort this task was started with.
  const said = [a.model, a.effort ? `${(M.EFFORT_LABEL[a.effort as M.Effort] ?? a.effort).toLowerCase()} effort` : ''].filter(Boolean).join(', ');
  const who = agentName + (said ? ` (${said})` : '');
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
        <strong>{a.running ? `${who} is working` : a.error ? 'Stopped' : 'Done'}</strong>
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

const couldNotRun = (n: number) =>
  `It could not run ${plural(n, 'command')} from here, so this may be unfinished or untested. In a terminal it can ask your permission and carry on.`;

const CONTINUE_TITLE = 'Opens this conversation in a VS Code terminal, where the agent can ask your permission to run commands';

/**
 * The small card over the map: what the agent is doing, or the first lines of what it answered.
 * It stays small. Pressing the answer moves it to the side, where there is room to read it.
 */
export function ActivityCard({ activity: a, agentName, change, names, onRead }: TaskProps & { onRead(): void }) {
  const last = a.steps[a.steps.length - 1];
  // The first lines, as plain words: the marks the agent writes for headings and bold are not shown as typed.
  const start = useMemo(() => (a.reply ? proseText(parseProse(a.reply)) : ''), [a.reply]);
  return (
    <section id="activity" className={activityState(a)} aria-live="polite" aria-label="Agent activity">
      <Head activity={a} agentName={agentName} />
      {a.running && <p className="now">{last ?? 'Starting…'}</p>}
      {a.error && <p className="problem">{a.error}</p>}
      {!a.running && !a.error && start && (
        <button className="reply" type="button" onClick={onRead} title="Read it at the side, where there is room for it">
          <span>{start}</span>
        </button>
      )}
      {!a.running && <Changed change={change} names={names} />}
      {a.denied.length > 0 && (
        <div className="denied">
          <p>{couldNotRun(a.denied.length)}</p>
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

/**
 * The same task at the side of the map, where there is room: the answer laid out to be read,
 * every step the agent took, and the commands it was not allowed to run.
 */
export function ReplyPanel({ activity: a, agentName, change, names, onLess }: TaskProps & { onLess(): void }) {
  const [stepsOpen, setStepsOpen] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  // The button that opened the panel is gone with the card it was on: the keyboard carries on in the answer, where the arrow keys scroll it.
  useEffect(() => {
    if (document.activeElement === document.body) body.current?.focus({ preventScroll: true });
  }, []);
  // While the agent works the newest step stays in sight; an answer that arrives is read from its top.
  useEffect(() => {
    const el = body.current;
    if (el) el.scrollTop = a.running ? el.scrollHeight : 0;
  }, [a.running, a.steps.length, a.reply]);
  const steps = (
    <ol className="steps">
      {a.steps.map((s, i) => (
        <li key={i}>{s}</li>
      ))}
    </ol>
  );
  return (
    <section id="reply" className={activityState(a)} aria-live="polite" aria-label="Agent activity">
      <Head activity={a} agentName={agentName} />
      <div className="body" ref={body} tabIndex={0}>
        {a.running && (a.steps.length ? steps : <p className="now">Starting…</p>)}
        {a.error && <p className="problem">{a.error}</p>}
        {!a.running && !a.error && a.reply && <Prose text={a.reply} />}
        {!a.running && <Changed change={change} names={names} />}
        {a.denied.length > 0 && (
          <div className="denied">
            <p>{couldNotRun(a.denied.length)}</p>
            <ul>
              {a.denied.map((d, i) => (
                <li key={i}>
                  <code>{d}</code>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!a.running && a.steps.length > 0 && (
          <div className="did">
            <button className="link" type="button" aria-expanded={stepsOpen} onClick={() => setStepsOpen(!stepsOpen)}>
              {stepsOpen ? 'Hide the steps' : `What it did (${plural(a.steps.length, 'step')})`}
            </button>
            {stepsOpen && steps}
          </div>
        )}
      </div>
      <div className="foot">
        <button className="link" type="button" onClick={onLess} title="Puts this back in the small card over the map">
          Show less
        </button>
        {!a.running && a.canContinue && (
          <button className={a.denied.length ? 'primary' : undefined} type="button" onClick={() => post({ type: 'continueInTerminal' })} title={CONTINUE_TITLE}>
            Continue in terminal
          </button>
        )}
      </div>
    </section>
  );
}
