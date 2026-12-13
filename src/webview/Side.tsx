import { useContext, useState } from 'react';
import type { CheckMark, Checks, Drift, EdgeMember, Graph, GraphNode, Item, LevelView, Place, PlaceCheck, ProofGap, ProofPlace, ProofReport, Stub, ViewEdge, ViewNode } from '../shared/model.ts';
import * as R from '../shared/requests.ts';
import { count, edgeKey, fixRequest, fromPlan, undrawn } from '../shared/model.ts';
import { proofReason } from '../shared/proof.ts';
import { post, ReadOnly } from './vscode.ts';
import { kindText, statusText } from './Canvas.tsx';
import type { Selection } from './App.tsx';

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : one + 's'}`;

export function FileLink({ path }: { path: string }) {
  // A copy or an earlier map has no file behind it to open.
  const frozen = useContext(ReadOnly);
  if (frozen) return <span>{path}</span>;
  return (
    <button className="link" type="button" onClick={() => post({ type: 'openFile', path })}>
      {path}
    </button>
  );
}

interface DetailsProps {
  graph: Graph;
  view: LevelView;
  sel: Selection;
  items: Item[];
  drift: Drift;
  labelOf(id: string): string;
  targetOf(id: string): GraphNode | undefined;
  setItems(items: Item[]): void;
  /** The agent the ask bar sends to, or null when requests are copied by hand. */
  agentName: string | null;
  goTo(level: string | null, select?: Selection): void;
  /** What the agent found when it last tried the system. */
  checks: Checks | null;
  marks: Record<string, CheckMark>;
  /** True while the agent is working, so no new task can start. */
  busy: boolean;
  /** Asks the agent to repair a block that did not work when tried. */
  onFix(text: string): void;
  /** Where each block's code lives and how much of it there is. */
  places: Record<string, Place>;
  /**
   * How the map stood when the canvas held it against the code: what it found at each place the
   * map points to, and what it could not find. Null for a map that does not point to the code.
   */
  proof: { report: ProofReport; gaps: ProofGap[] } | null;
  /** The block whose inside the agent is drawing right now, or null. */
  drawing: string | null;
  /** Asks the agent to draw the inside of a block that has not been opened yet. */
  onInside(id: string): void;
  /** Called when the user has finished naming a block they drew, so the panel can step aside. */
  onDone?(): void;
}

export function Details(props: DetailsProps) {
  const { view, sel } = props;
  if (sel?.type === 'node') {
    const node = view.nodes.find((n) => n.id === sel.id);
    if (node) return node.requested ? <RequestedBlock node={node} {...props} /> : <Block node={node} {...props} />;
  }
  if (sel?.type === 'stub') {
    const stub = view.stubs.find((s) => s.id === sel.id);
    if (stub) return <Outside stub={stub} {...props} />;
  }
  if (sel?.type === 'edge') {
    const edge = view.edges.find((e) => e.id === sel.id);
    if (edge) return <Connection edge={edge} {...props} />;
  }
  return <Level {...props} />;
}

function Level({ graph, view }: DetailsProps) {
  const here = view.crumbs[view.crumbs.length - 1];
  const real = view.nodes.filter((n) => !n.requested);
  const count = (status: string) => real.filter((n) => n.status === status).length;
  return (
    <>
      <h2>{here ? here.label : graph.title}</h2>
      {here?.summary && <p>{here.summary}</p>}
      <p className="meta">
        {plural(real.length, 'block')} here: {count('built')} built, {count('building')} building, {count('planned')} planned.
      </p>
    </>
  );
}

function List({ title, values }: { title: string; values: string[] }) {
  if (!values.length) return null;
  return (
    <>
      <h3>{title}</h3>
      <ul>
        {values.map((v) => (
          <li key={v}>{v}</li>
        ))}
      </ul>
    </>
  );
}

/**
 * The lines in the code that show a block or a connection, each as the everyday sentence the map
 * gives it. A click opens the file beside the map with that line picked out. `seen` is what the
 * canvas found when it looked each one up, and `unsaid` is set when the map should name a place
 * and names none.
 */
function InCode({ places, seen, unsaid }: { places: ProofPlace[]; seen?: PlaceCheck[]; unsaid: boolean }) {
  const frozen = useContext(ReadOnly);
  if (!places.length && !unsaid) return null;
  return (
    <ul className="in-code">
      {places.map((p, i) => {
        const found = seen?.[i];
        const line = found?.line || p.line;
        const where = p.file.slice(p.file.lastIndexOf('/') + 1) + (line ? `, line ${line}` : '');
        const says = p.note || 'See it in the code';
        // A file that is gone cannot be opened, and a copy has no project behind it.
        const opens = !frozen && found?.why !== 'file';
        return (
          <li key={p.file + ':' + i} className={found?.why ? 'lost' : undefined}>
            {opens ? (
              <button className="link" type="button" title={`Show this in ${p.file}`} onClick={() => post({ type: 'openFile', path: p.file, ...(line ? { line } : {}) })}>
                {says}
              </button>
            ) : (
              <span>{says}</span>
            )}
            <span className={found?.why ? 'file-note' : 'file-count'}>{found?.why ? proofReason(found.why) : where}</span>
          </li>
        );
      })}
      {unsaid && (
        <li className="lost">
          <span className="file-note">{proofReason('none')}</span>
        </li>
      )}
    </ul>
  );
}

/** What happened when the agent last tried this block, in one or two plain sentences. */
function Tried(props: { node: ViewNode; checks: Checks | null; mark: CheckMark | undefined; labelOf(id: string): string; canFix: boolean; onFix(text: string): void }) {
  const { node: n, mark } = props;
  const own = props.checks?.blocks.find((b) => b.id === n.id);
  if (!mark && !own) return null;
  const inner = mark ? mark.broken.filter((id) => id !== n.id) : [];
  let verdict = '';
  let tone = 'untried';
  if (mark?.result === 'works') [verdict, tone] = ['Tried, and it works.', 'works'];
  else if (mark?.broken.includes(n.id)) [verdict, tone] = ['Tried, and it did not work.', 'broken'];
  else if (mark) [verdict, tone] = [`Did not work inside: ${inner.map(props.labelOf).join(', ')}.`, 'broken'];
  else if (own?.stale) verdict = 'Changed since it was last tried.';
  else verdict = 'Could not be tried.';
  const note = own && !own.stale ? own.note : '';
  const fix = fixRequest(n.label, note, mark?.broken.includes(n.id) ? [] : inner.map(props.labelOf));
  return (
    <>
      <h3>Does it work?</h3>
      <p className={'tried ' + tone}>{verdict}</p>
      {note && <p className="tried-note">{note}</p>}
      {mark?.result === 'broken' && (
        <div className="actions">
          <button className="primary" type="button" disabled={!props.canFix} onClick={() => props.onFix(fix)}>
            Fix this
          </button>
        </div>
      )}
    </>
  );
}

function Block({ node: n, items, drift, labelOf, setItems, goTo, agentName, checks, marks, busy, onFix, places, proof, drawing, onInside }: DetailsProps & { node: ViewNode }) {
  const [text, setText] = useState('');
  const frozen = useContext(ReadOnly);
  const held = places[n.id]?.files ?? 0;
  // The lines that show this block in the code come first under Code, in everyday words; the files follow.
  const shows = n.proof ?? [];
  const unsaid = !!proof?.gaps.some((g) => g.block === n.id && g.why === 'none');
  const inCode = <InCode places={shows} seen={proof?.report.blocks[n.id]} unsaid={unsaid} />;
  const ownFolder = !n.files.length && n.childCount > 0 && !!places[n.id]?.folder && !!places[n.id].path;
  const noFiles = !n.files.length && !n.childCount && n.status === 'built';
  // A big part with nothing drawn inside it yet.
  const more = undrawn(n, n.childCount, held);
  const own = drift[n.id] || { changed: [], missing: [] };
  const inside = (list: string[]) => list.some((f) => !own.changed.includes(f) && !own.missing.includes(f));
  const asks = items.filter((i) => i.type === 'prompt' && i.node === n.id);
  const removal = items.find((i) => i.type === 'removeNode' && i.node === n.id);
  const add = () => {
    if (!text.trim()) return;
    setItems(R.addPrompt(items, n.id, text.trim()));
    setText('');
  };
  return (
    <>
      <h2>{n.label}</h2>
      <p className="meta">
        {kindText(n)} · {statusText(n)}
      </p>
      {n.summary && <p>{n.summary}</p>}
      {n.story && <p className="story">{n.story}</p>}
      {n.childCount > 0 && (
        <div className="actions">
          <button type="button" onClick={() => goTo(n.id)}>
            Open ({plural(n.childCount, 'block')} inside)
          </button>
        </div>
      )}
      {more && (
        <>
          <h3>What is inside</h3>
          <p className="meta">Not drawn yet.{held ? ` This part holds ${count(held)} code ${held === 1 ? 'file' : 'files'}.` : ''}</p>
          {!frozen && agentName && (
            <>
              <div className="actions">
                <button className="primary" type="button" disabled={busy} onClick={() => onInside(n.id)}>
                  {drawing === n.id ? 'Drawing it now…' : 'Draw what is inside'}
                </button>
              </div>
              <p className="hint">{agentName} reads this part and draws the blocks inside it. Your code is not changed.</p>
            </>
          )}
        </>
      )}
      <Tried node={n} checks={checks} mark={marks[n.id]} labelOf={labelOf} canFix={!!agentName && !busy} onFix={onFix} />
      {/* Where it is in the code comes before what goes in and out: it is what says the block is real. */}
      {n.files.length > 0 && (
        <>
          <h3>Code</h3>
          {inCode}
          <ul>
            {n.files.map((f) => (
              <li key={f}>
                <FileLink path={f} />
                {own.missing.includes(f) ? (
                  <span className="file-note">not found</span>
                ) : (
                  own.changed.includes(f) && <span className="file-note">changed since the map was updated</span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {/* A block that is drawn inside lists no code itself; its blocks do, and together they have one home. */}
      {ownFolder && (
        <>
          <h3>Code</h3>
          {inCode}
          <ul>
            <li>
              <FileLink path={places[n.id].path} />
              {held > 0 && <span className="file-count">{count(held)} code {held === 1 ? 'file' : 'files'}</span>}
            </li>
          </ul>
        </>
      )}
      {noFiles && (
        <>
          <h3>Code</h3>
          {inCode}
          <p className="file-note">Marked as built, but the map lists no files for it.</p>
        </>
      )}
      {!n.files.length && !ownFolder && !noFiles && shows.length > 0 && (
        <>
          <h3>Code</h3>
          {inCode}
        </>
      )}
      {(inside(n.changed) || inside(n.missing)) && (
        <p className="file-note">Blocks inside this one have code that changed or is missing. Open it to see which.</p>
      )}
      <List title="Receives" values={n.inputs} />
      <List title="Produces" values={n.outputs} />

      {/* A copy or an earlier map is for looking, so nothing here asks for changes. */}
      {!frozen && (
        <>
      {agentName ? (
        <p className="hint">To change this block, type what you want in the bar below the map.</p>
      ) : (
        <>
          <h3>Ask the agent to change this block</h3>
          <textarea
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="What should change in this block"
            placeholder="For example: use a smaller model here, or: this should also handle video."
          />
          <div className="actions">
            <button type="button" disabled={!text.trim()} onClick={add}>
              Add request
            </button>
          </div>
        </>
      )}
      {asks.map((item) => (
        <RequestRow key={item.id} item={item} labelOf={labelOf} onDrop={() => setItems(R.dropItem(items, item.id))} />
      ))}

      <div className="actions">
        {removal ? (
          <button type="button" onClick={() => setItems(R.dropItem(items, removal.id))}>
            Keep this block
          </button>
        ) : (
          <button className="danger" type="button" onClick={() => setItems(R.requestRemoveNode(items, n.id))}>
            Ask to remove this block
          </button>
        )}
      </div>
        </>
      )}
    </>
  );
}

function RequestedBlock({ node: n, items, setItems, goTo, onDone }: DetailsProps & { node: ViewNode }) {
  const item = items.find((i) => i.id === n.requestId);
  const [name, setName] = useState(n.label);
  const [what, setWhat] = useState(n.summary);
  // A block the agent suggested: it is not the user's to edit here, only to accept, change or drop below the map.
  if (!item || fromPlan(n.requestId)) {
    return (
      <>
        <h2>{n.label}</h2>
        <p className="meta">Suggested, not built yet.</p>
        {n.summary && <p>{n.summary}</p>}
        {n.childCount > 0 && (
          <div className="actions">
            <button type="button" onClick={() => goTo(n.id)}>
              Open ({plural(n.childCount, 'block')} inside)
            </button>
          </div>
        )}
        <p className="hint">Use the bar below the map to build the suggestion, ask for it to be different, or discard it.</p>
      </>
    );
  }
  const sent = item.state === 'sent';
  return (
    <>
      <h2>{n.label}</h2>
      <p className="meta">
        {sent ? 'You asked for this block. Waiting for the agent to build it.' : 'A block you drew. A name is enough; say more if you like.'}
      </p>
      <label htmlFor="vc-name">Name</label>
      <input
        id="vc-name"
        type="text"
        autoFocus={!sent && n.label === 'New block'}
        onFocus={(e) => e.target.select()}
        disabled={sent}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => setItems(R.updateItem(items, item.id, { label: name.trim() || 'New block' }))}
        onKeyDown={(e) => {
          // Enter finishes the block, so the next one can be drawn straight away.
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          setItems(R.updateItem(items, item.id, { label: name.trim() || 'New block' }));
          onDone?.();
        }}
      />
      <label htmlFor="vc-what">What it should do (optional)</label>
      <textarea
        id="vc-what"
        rows={4}
        disabled={sent}
        value={what}
        onChange={(e) => setWhat(e.target.value)}
        onBlur={() => setItems(R.updateItem(items, item.id, { summary: what.trim() }))}
        placeholder="A few words are enough. Leave it empty if the name says it."
      />
      {!sent && (
        <div className="actions">
          <button className="danger" type="button" onClick={() => setItems(R.dropItem(items, item.id))}>
            Discard this block
          </button>
        </div>
      )}
    </>
  );
}

function Outside({ stub, targetOf, goTo }: DetailsProps & { stub: Stub }) {
  const target = targetOf(stub.target);
  return (
    <>
      <h2>{stub.label}</h2>
      <p className="meta">
        {stub.side === 'in'
          ? 'Outside this level. It sends data into the blocks here.'
          : 'Outside this level. It receives data from the blocks here.'}
      </p>
      {target?.summary && <p>{target.summary}</p>}
      {target && (
        <div className="actions">
          <button type="button" onClick={() => goTo(target.parent, { type: 'node', id: target.id })}>
            Go to {stub.label}
          </button>
        </div>
      )}
    </>
  );
}

function Connection({ edge, view, graph, items, labelOf, setItems, proof }: DetailsProps & { edge: ViewEdge }) {
  const end = (id: string) => view.stubs.find((s) => s.id === id)?.label ?? labelOf(id);
  /** Where in the code the two blocks of one connection meet, as the map says and as the canvas found it. */
  const inCode = (m: EdgeMember) => ({
    shows: graph.edges.find((e) => e.from === m.from && e.to === m.to)?.proof ?? [],
    seen: proof?.report.edges[edgeKey(m.from, m.to)],
    unsaid: !!proof?.gaps.some((g) => g.from === m.from && g.to === m.to && g.why === 'none'),
  });
  return (
    <>
      <h2>
        {end(edge.from)} → {end(edge.to)}
      </h2>
      <p className="meta">{edge.main ? 'Part of the main flow.' : 'A supporting connection, outside the main flow.'}</p>
      {edge.members.length > 1 && (
        <p className="meta">{edge.members.length} connections between the blocks inside run along this line.</p>
      )}
      {edge.members.map((m) => (
        <Member key={m.from + '>' + m.to} member={m} items={items} labelOf={labelOf} setItems={setItems} {...inCode(m)} />
      ))}
    </>
  );
}

function Member({ member: m, items, labelOf, setItems, shows, seen, unsaid }: { member: EdgeMember; items: Item[]; labelOf(id: string): string; setItems(items: Item[]): void; shows: ProofPlace[]; seen?: PlaceCheck[]; unsaid: boolean }) {
  const frozen = useContext(ReadOnly);
  const request = m.requested ? items.find((i) => i.id === m.requestId) : undefined;
  const [flowText, setFlowText] = useState(m.label);
  const title = (
    <h3>
      {labelOf(m.from)} → {labelOf(m.to)}
    </h3>
  );
  if (request) {
    const sent = request.state === 'sent';
    return (
      <>
        {title}
        <p className="meta">
          {sent ? 'You asked for this connection. Waiting for the agent.' : 'A connection you are asking the agent to add.'}
        </p>
        <input
          type="text"
          disabled={sent}
          value={flowText}
          aria-label="What should flow along this connection"
          placeholder="What should flow along it?"
          onChange={(e) => setFlowText(e.target.value)}
          onBlur={() => setItems(R.updateItem(items, request.id, { label: flowText.trim() }))}
        />
        {!sent && (
          <div className="actions">
            <button className="danger" type="button" onClick={() => setItems(R.dropItem(items, request.id))}>
              Discard
            </button>
          </div>
        )}
      </>
    );
  }
  const removal = items.find((i) => i.type === 'removeEdge' && i.from === m.from && i.to === m.to);
  return (
    <>
      {title}
      <p>{m.label ? `Carries: ${m.label}` : 'The map does not say what flows here.'}</p>
      <InCode places={shows} seen={seen} unsaid={unsaid} />
      <div className="actions" hidden={frozen}>
        {removal ? (
          <button type="button" onClick={() => setItems(R.dropItem(items, removal.id))}>
            Keep this connection
          </button>
        ) : (
          <button className="danger" type="button" onClick={() => setItems(R.requestRemoveEdge(items, m.from, m.to))}>
            Ask to remove this connection
          </button>
        )}
      </div>
    </>
  );
}

function RequestRow({ item, labelOf, onDrop }: { item: Item; labelOf(id: string): string; onDrop(): void }) {
  const [title, detail] = R.describeItem(item, labelOf);
  const sent = item.state === 'sent';
  return (
    <div className={'request' + (sent ? ' sent' : '')}>
      <div className="what">
        <span>{title + (sent ? ' (sent)' : '')}</span>
        {detail && <span className="quote">{detail}</span>}
      </div>
      {!sent && (
        <button type="button" title="Discard this request" aria-label={`Discard: ${title}`} onClick={onDrop}>
          ×
        </button>
      )}
    </div>
  );
}

interface RequestsProps {
  items: Item[];
  /** Requests that are not listed here: a sketch is on the canvas, with its own bar below it. */
  unlisted?: ReadonlySet<string>;
  /** True while a sketch or a plan is on the canvas: the other changes are then made together with the plan. */
  withPlan?: boolean;
  awaitingAgent: boolean;
  agentName: string | null;
  labelOf(id: string): string;
  setItems(items: Item[]): void;
}

export function Requests({ items, unlisted, withPlan, awaitingAgent, agentName, labelOf, setItems }: RequestsProps) {
  const [note, setNote] = useState('');
  const drafts = items.filter((i) => i.state !== 'sent' && !unlisted?.has(i.id));
  const sent = items.filter((i) => i.state === 'sent');
  const nothing = !drafts.length && !note.trim();
  const send = (via: 'clipboard' | 'agent') => () => {
    if (note.trim()) {
      setItems(R.addNote(items, note.trim()));
      setNote('');
    }
    post({ type: 'send', via });
  };
  const waiting = (sent.length > 0 || awaitingAgent) && (
    <>
      <h3>Waiting for the agent ({sent.length})</h3>
      {sent.map((item) => (
        <RequestRow key={item.id} item={item} labelOf={labelOf} onDrop={() => {}} />
      ))}
      <p className="hint">These clear when the agent has done them.</p>
      <div className="actions">
        <button type="button" onClick={() => post({ type: 'clearSent' })}>
          Withdraw these requests
        </button>
      </div>
    </>
  );
  // With an agent connected, the ask bar sends. This only lists what will go with the next message.
  if (agentName) {
    return (
      <>
        {drafts.length > 0 && (
          <>
            <h3>Your changes, not sent yet ({drafts.length})</h3>
            {drafts.map((item) => (
              <RequestRow key={item.id} item={item} labelOf={labelOf} onDrop={() => setItems(R.dropItem(items, item.id))} />
            ))}
            {withPlan ? (
              <p className="hint">These are made together with the plan, when you press Build it.</p>
            ) : (
              <p className="hint">
                Press send in the bar below the map, with or without more words.{' '}
                <button className="link" type="button" onClick={send('clipboard')} title="Copies a prompt you can paste into another agent">
                  Copy as a prompt instead
                </button>
              </p>
            )}
          </>
        )}
        {waiting}
      </>
    );
  }
  return (
    <>
      <h3>Requests for the agent ({drafts.length})</h3>
      {drafts.length ? (
        drafts.map((item) => (
          <RequestRow key={item.id} item={item} labelOf={labelOf} onDrop={() => setItems(R.dropItem(items, item.id))} />
        ))
      ) : (
        <p className="hint">Nothing yet. Select a block to ask for a change, or add and connect blocks on the canvas.</p>
      )}
      <textarea
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        aria-label="Anything else to tell the agent"
        placeholder="Anything else to tell the agent, such as a new feature to build (optional)"
      />
      <div className="actions">
        {agentName && (
          <button
            className="primary"
            type="button"
            disabled={nothing}
            onClick={send('agent')}
            title={`Writes the requests to .vibecanvas/feedback.md and gives them to ${agentName} in the VS Code terminal`}
          >
            Send to {agentName}
          </button>
        )}
        <button
          className={agentName ? undefined : 'primary'}
          type="button"
          disabled={nothing}
          onClick={send('clipboard')}
          title="Writes the requests to .vibecanvas/feedback.md and copies a prompt that points your agent at it"
        >
          {agentName ? 'Copy prompt' : 'Copy prompt for agent'}
        </button>
      </div>

      {waiting}
    </>
  );
}
