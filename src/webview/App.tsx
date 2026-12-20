import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useReactFlow } from '@xyflow/react';
import * as M from '../shared/model.ts';
import * as P from '../shared/proof.ts';
import * as T from '../shared/trace.ts';
import type { AgentId, CanvasState, FileOpened, Item, Layout, SettingKey } from '../shared/model.ts';
import type { ChatState } from '../shared/chat.ts';
import * as R from '../shared/requests.ts';
import { post, ReadOnly, shared, vscode } from './vscode.ts';
import { Canvas, inSight } from './Canvas.tsx';
import { Details, FileLink, Requests } from './Side.tsx';
import { ActivityCard, ChatPanel, activityState } from './Reply.tsx';
import { ChatsMenu, offeredBy, ownSetting, Pickers } from './Pick.tsx';
import type { Offered } from './Pick.tsx';
import { RunBar } from './Run.tsx';

export type Selection = { type: 'node' | 'edge' | 'stub'; id: string } | null;

const NOTHING: Item[] = [];
const NO_DRIFT: M.Drift = {};
const NO_PLACES: Record<string, M.Place> = {};
const NO_ALERTS: Record<string, string> = {};
const NO_CHAT: ChatState = { type: 'chat', turns: [], fresh: true, chat: 0, chats: [] };
const NO_RUNS: M.RunButton[] = [];
/** How many of the blocks and connections that were not found in the code are listed by name. */
const GAPS_SHOWN = 30;
/** The start of the sentence put ready in the bar under the map for naming the case of a real example. */
const CASE_SEED = M.TRACE_STEP + ' with ';
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : one + 's'}`;

/** Has the file list show where this block's code lives, so the map and the folders move together. */
const follow = (id: string | null | undefined) => {
  if (id && !shared) post({ type: 'follow', node: id });
};

export function App() {
  const [remote, setRemote] = useState<CanvasState | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [level, setLevel] = useState<string | null>(vscode.getState()?.level ?? null);
  const [sel, setSel] = useState<Selection>(null);
  const [popover, setPopover] = useState<'problems' | 'unmapped' | 'tried' | 'proof' | 'settings' | 'add' | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [fitKey, setFitKey] = useState(0);
  const [sideOpen, setSideOpen] = useState(false);
  /** The chat with the agent that is under way, and the list of the others, as the extension keeps them. */
  const [chat, setChat] = useState<ChatState>(NO_CHAT);
  /** True while the chat with the agent is read at the side, where there is room to lay it out, in place of the small card over the map. */
  const [reading, setReading] = useState(false);
  /** What was picked on the map when the user chose to see the chat in its place. Picking something else shows that. */
  const [answerOver, setAnswerOver] = useState<Selection>(null);
  /** Blocks opened in place on the current level. */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [fitTo, setFitTo] = useState<string | null>(null);
  /** The walk-through of the flow, while it is showing: which step, and whether it moves on by itself. */
  const [tour, setTour] = useState<{ i: number; playing: boolean; proposal?: boolean; intro?: boolean; trace?: boolean } | null>(null);
  /** The card that says a real example is being made, while it is open. */
  const [askTrace, setAskTrace] = useState(false);
  // Whether this canvas has asked for an example, and when the one there at that moment was written.
  const [asked, setAsked] = useState<{ state: 'no' | 'sent' | 'failed'; before: number; had?: boolean }>({ state: 'no', before: 0 });
  // Words put ready in the bar under the map, for the user to finish.
  const [seed, setSeed] = useState<{ text: string; n: number } | null>(null);
  /** What one block gave out for the example, while it is shown large. */
  const [large, setLarge] = useState<{ exhibit: M.Exhibit; label: string; says: string } | null>(null);
  /** Walk-throughs left waiting while the inside of one of their blocks is told: where each one was. */
  const [tourStack, setTourStack] = useState<{ level: string | null; i: number }[]>([]);
  const seen = useRef<Map<string, string> | null>(null);
  const flow = useReactFlow();
  /** The file last opened in VS Code and the block it belongs to; `n` tells one opening from the next. */
  const [opened, setOpened] = useState<{ file: string; node: string | null; n: number } | null>(null);
  /** The short line that says where the opened file sits on the map. */
  const [openedNote, setOpenedNote] = useState<{ file: string; block: string | null } | null>(null);
  /** The block where a run starts, while its button above the map is pointed at. */
  const [runAt, setRunAt] = useState<string | null>(null);
  /** How tall the run buttons along the top of the map stand: more than one row in a narrow window. */
  const [runsTall, setRunsTall] = useState(0);

  /** Lights a block up for a few seconds, to draw the eye to it. */
  const flash = useCallback((ids: string[]) => {
    setFresh((old) => new Set([...old, ...ids]));
    setTimeout(() => setFresh((old) => new Set([...old].filter((id) => !ids.includes(id)))), 5000);
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as CanvasState | FileOpened | ChatState;
      if (msg?.type === 'opened') return setOpened((old) => ({ file: msg.file, node: msg.node, n: (old?.n ?? 0) + 1 }));
      if (msg?.type === 'chat') {
        return setChat({ type: 'chat', turns: Array.isArray(msg.turns) ? msg.turns : [], fresh: !!msg.fresh, chat: Number(msg.chat) || 0, chats: Array.isArray(msg.chats) ? msg.chats : [] });
      }
      if (!msg || msg.type !== 'state') return;

      // Blocks that appeared or changed status since the last update get a short highlight.
      const now = new Map(msg.graph.nodes.map((n) => [n.id, n.status]));
      if (seen.current) {
        const arrived = [...now.keys()].filter((id) => seen.current!.get(id) !== now.get(id));
        if (arrived.length) flash(arrived);
      }
      seen.current = now;
      setRemote(msg);
      setLayout((old) => old ?? msg.layout ?? {});
    };
    window.addEventListener('message', onMessage);
    post({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // A shared copy is for looking at: nothing in it can be changed or asked for.
  const frozen = shared;
  const graph = remote?.graph;
  const items = remote?.items ?? NOTHING;
  const drift = remote?.drift ?? NO_DRIFT;
  // The agent's suggestion is drawn the same way as blocks and connections the user asks for.
  const proposal = remote?.proposal ?? null;
  // While the agent's plan is on show it stands in for the sketch it was made from.
  const shown = useMemo(() => M.shownItems(items, proposal), [items, proposal]);
  // Blocks the user drew by hand and has not had built: a sketch, to be turned into a plan first.
  const sketch = useMemo(() => (proposal ? null : M.sketchOf(items)), [items, proposal]);
  const index = useMemo(() => (graph ? M.indexGraph(M.withRequests(graph, shown)) : null), [graph, shown]);
  const view = useMemo(
    () => (graph ? M.levelView(graph, level, shown, drift, expanded) : null),
    [graph, level, shown, drift, expanded]
  );
  const marks = useMemo(() => (graph ? M.checkMarks(graph, remote?.checks ?? null) : {}), [graph, remote?.checks]);
  const places = remote?.places ?? NO_PLACES;
  // How the map stands when held against the code. Null when nobody has looked: a copy saved by an earlier version.
  const proof = useMemo(() => (graph && remote?.proof ? P.proofSummary(graph, remote.proof, remote.places) : null), [graph, remote?.proof, remote?.places]);
  const alerts = useMemo(() => (graph && proof ? P.proofAlerts(graph, proof) : NO_ALERTS), [graph, proof]);
  // Connection names show when a block or a line is pointed at, never all at once.
  const labels = false;
  // While a suggestion is on show everything is laid out afresh, so the new parts sit in the flow where they belong.
  const arranged = useMemo(() => (view && layout ? (proposal ? M.autoLayout(view) : M.arrange(view, layout)) : ({ pos: {}, frames: {}, routes: {}, row: [] } as M.Arrangement)), [view, layout, proposal]);
  const pos = arranged.pos;

  // With a plan on show, Play tells the plan wherever blocks of it are in view.
  const planHere = !!proposal && !!view && view.nodes.some((n) => M.fromPlan(n.requestId));
  const showingProposal = !!proposal && (tour ? !!tour.proposal : planHere);
  // One real case followed through the system, and its walk across the level on screen.
  const written = remote?.trace ?? null;
  // Its pictures are fetched ahead, so each is there the moment its step is told. One that will not
  // load is treated as missing, so no step ever shows a broken frame.
  const [unloadable, setUnloadable] = useState<ReadonlySet<string>>(new Set());
  const pictureKey = written ? written.steps.map((s) => s.shows?.src ?? '').join('\n') : '';
  useEffect(() => {
    const fetching = [...new Set(pictureKey.split('\n').filter(Boolean))].map((src) => {
      const picture = new Image();
      picture.onerror = () => setUnloadable((old) => new Set([...old, src]));
      picture.src = src;
      return picture;
    });
    return () => fetching.forEach((picture) => (picture.onerror = null));
  }, [pictureKey]);
  const trace = useMemo(() => {
    if (!written || !written.steps.some((s) => s.shows?.src && unloadable.has(s.shows.src))) return written;
    return { ...written, steps: written.steps.map((s) => (s.shows?.src && unloadable.has(s.shows.src) ? { ...s, shows: { ...s.shows, src: undefined } } : s)) };
  }, [written, unloadable]);
  const traceWalk = useMemo(() => (view && graph && trace ? T.traceTour(view, graph, trace) : []), [view, graph, trace]);
  const story = useMemo(() => {
    if (!view || !graph) return [];
    if (showingProposal) {
      // Inside a block of the plan, the story opens with that block rather than with the whole plan.
      const planned = view.level ? proposal!.nodes.find((n) => n.id === view.level) : undefined;
      return M.proposalTour(view, proposal!, planned ? { label: `Inside “${planned.label}”`, text: planned.story || planned.summary } : undefined, (id) => graph.nodes.find((n) => n.id === id)?.label ?? id);
    }
    // The story opens with what the whole thing, or the block being looked into, is for.
    const here = view.level ? graph.nodes.find((n) => n.id === view.level) : null;
    const intro = here ? { label: `Inside “${here.label}”`, text: here.story || here.summary } : { label: graph.title, text: graph.about };
    const told = M.tour(view, intro);
    // The first walk-through of a project ends by saying what can be done from here.
    return tour?.intro && told.length ? [...told, M.INTRO_STEP] : told;
  }, [view, graph, showingProposal, proposal, tour?.intro]);
  const steps = tour?.trace ? traceWalk : story;

  // A suggestion that has just arrived is shown at once: the canvas goes to where it sits and walks through it.
  const proposalKey = proposal ? JSON.stringify(proposal) : '';
  const shownProposal = useRef('');
  const showProposal = () => {
    if (!proposal) return;
    setTourStack([]);
    // The telling starts on the level where most of the plan can be seen.
    goTo(proposal.nodes.length && graph ? M.proposalLevel(graph, proposal) : level, null, { i: 0, playing: true, proposal: true });
  };
  useEffect(() => {
    if (proposalKey === shownProposal.current) return;
    shownProposal.current = proposalKey;
    if (proposalKey) showProposal();
    else setTour((t) => (t?.proposal ? null : t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposalKey]);
  // The first time a project's map is seen, it explains itself: the walk-through starts without being asked.
  const introduced = useRef(false);
  useEffect(() => {
    if (introduced.current || !remote?.introduce || shared || proposal || remote.agentRunning || !view || M.tour(view).length < 2) return;
    introduced.current = true;
    post({ type: 'introduced' });
    setSel(null);
    setTour({ i: 0, playing: true, intro: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remote?.introduce, remote?.agentRunning, view, proposal]);
  const tourStep = tour && steps[tour.i] ? tour : null;
  useEffect(() => {
    if (!tourStep?.playing) return;
    const timer = setTimeout(
      () => setTour((t) => (t ? (t.i + 1 < steps.length ? { ...t, i: t.i + 1 } : { ...t, playing: false }) : t)),
      // A step of a real example has something to look at as well as something to read.
      tourStep.trace ? 4200 : 2600
    );
    return () => clearTimeout(timer);
  }, [tourStep, steps.length]);
  // Plays the example from the start: where the user is when it can be seen from there, otherwise from the top.
  const showTrace = () => {
    if (!trace) return;
    setAskTrace(false);
    setAsked((a) => (a.state === 'no' ? a : { state: 'no', before: 0 }));
    setSel(null);
    setPopover(null);
    setLarge(null);
    setTourStack([]);
    if (traceWalk.length > 1) setTour({ i: 0, playing: true, trace: true });
    else goTo(null, null, { i: 0, playing: true, trace: true });
  };
  // An example that has just been made is played at once, as soon as the agent has finished writing it.
  const traceKey = trace ? JSON.stringify([trace.title, trace.steps.map((s) => [s.at, s.says, s.ran, s.problem, s.shows && { ...s.shows, src: '' }])]) : '';
  const shownTrace = useRef<string | null>(null);
  const working = !!remote?.activity?.running;
  useEffect(() => {
    if (!remote) return;
    // What was already there when the canvas opened is not news.
    if (shownTrace.current === null) shownTrace.current = traceKey;
    if (traceKey === shownTrace.current || working) return;
    shownTrace.current = traceKey;
    // Someone reading the story is left alone. Someone watching the example it replaces sees the new one from its start.
    if (traceKey && (!tour || tour.trace) && !proposal && !shared) showTrace();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [traceKey, working, !remote]);
  // The example this canvas asked for plays when the agent has written it, also when it reads the same as the
  // one before. When the agent finished without writing one, the card says so.
  const exampleRunning = working && remote?.activity?.title === M.TRACE_STEP;
  const sawRunning = useRef(false);
  useEffect(() => {
    if (asked.state === 'no') {
      sawRunning.current = false;
      return;
    }
    if (trace && (trace.made ?? 0) !== asked.before && !working) {
      if (!proposal && !shared) showTrace();
      else setAsked({ state: 'no', before: 0 });
      return;
    }
    if (asked.state !== 'sent') return;
    if (exampleRunning) sawRunning.current = true;
    else if (sawRunning.current) {
      sawRunning.current = false;
      setAsked({ ...asked, state: 'failed' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, trace?.made, working, exampleRunning]);
  // An agent that works in the background shows itself within moments of being asked. When it never does,
  // the canvas cannot tell what became of the task, so the card stops saying that an example is being made.
  const followed = !!remote?.background;
  useEffect(() => {
    if (asked.state !== 'sent' || !followed) return;
    const timer = setTimeout(() => !sawRunning.current && setAsked((a) => (a.state === 'sent' ? { state: 'no', before: 0 } : a)), 45000);
    return () => clearTimeout(timer);
  }, [asked, followed]);
  // The block being told has a story of its own when its inside has a flow to walk.
  const current = tourStep ? steps[tourStep.i] : null;
  const hasDetails = useMemo(() => {
    if (!graph || !current || !index?.children.get(current.node)?.length) return false;
    // A block of the plan can be looked into when the plan says what is inside it.
    if (showingProposal) return proposal!.nodes.some((n) => n.parent === current.node);
    // A step of the example can be looked into when it happens in a block inside the one that is lit.
    if (tour?.trace) return !!trace && !!current.shown?.inside && T.traceTour(M.levelView(graph, current.node, items, drift), graph, trace).length > 1;
    return M.tour(M.levelView(graph, current.node, items, drift)).length > 1;
  }, [graph, current, index, items, drift, showingProposal, proposal, tour?.trace, trace]);
  const waiting = tourStack[tourStack.length - 1];
  const tourDetails = () => {
    if (!tourStep || !current) return;
    setTourStack([...tourStack, { level, i: tourStep.i }]);
    goTo(current.node, null, { i: 0, playing: true, proposal: showingProposal || undefined, trace: tourStep.trace });
  };
  const tourUp = () => {
    if (!waiting) return;
    setTourStack(tourStack.slice(0, -1));
    goTo(waiting.level, null, { i: waiting.i, playing: true, proposal: showingProposal || undefined, trace: tour?.trace });
  };
  const closeTour = () => {
    setTour(null);
    setTourStack([]);
    setLarge(null);
  };
  const play = useMemo(
    () =>
      tourStep && steps[tourStep.i].node
        ? {
            node: steps[tourStep.i].node,
            edge: steps[tourStep.i].edge,
            seen: new Set([...steps.slice(0, tourStep.i).map((s) => s.node), steps[tourStep.i].fromId ?? '']),
            seenEdges: new Set(steps.slice(0, tourStep.i).flatMap((s) => (s.edge ? [s.edge] : []))),
            step: tourStep.i,
            carried: steps[tourStep.i].shown?.carried || undefined,
            back: steps[tourStep.i].shown?.back,
            failed: !!steps[tourStep.i].shown?.problem,
          }
        : null,
    [tourStep, steps]
  );
  const change = remote?.lastChange ?? null;
  // A block highlights when it, or anything inside it, is new; it stays marked when the agent's last task changed it.
  const lift = (ids: Iterable<string>) => {
    const out = new Set<string>();
    if (!index || !view) return out;
    const visible = new Set(view.nodes.map((n) => n.id));
    for (const id of ids) {
      let cur = index.byId.get(id);
      while (cur) {
        if (visible.has(cur.id)) out.add(cur.id);
        cur = cur.parent ? index.byId.get(cur.parent) : undefined;
      }
    }
    return out;
  };
  const freshHere = useMemo(() => lift(fresh), [fresh, index, view]);
  const touchedHere = useMemo(() => lift(change && !change.undone ? change.blocks : []), [change, index, view]);
  const workingHere = useMemo(() => lift(remote?.workingOn ? [remote.workingOn] : []), [remote?.workingOn, index, view]);
  const litHere = useMemo(() => lift(runAt ? [runAt] : []), [runAt, index, view]);

  const setItems = useCallback((next: Item[]) => {
    setRemote((old) => (old ? { ...old, items: next } : old));
    post({ type: 'setItems', items: next });
  }, []);

  const expand = useCallback((id: string, open: boolean) => {
    setExpanded((old) => {
      if (old.has(id) === open) return old;
      const next = new Set(old);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
    setFitTo(open ? id : null);
    setFitKey((k) => k + 1);
    if (open) follow(id);
  }, []);

  // A block whose inside the agent was asked to draw opens by itself when the inner blocks arrive,
  // if it is still on screen: the user asked to look inside it.
  const awaited = useRef<string | null>(null);
  if (remote?.drawing) awaited.current = remote.drawing;
  useEffect(() => {
    const id = awaited.current;
    if (!id || !index || !view) return;
    if ((index.children.get(id) || []).length) {
      awaited.current = null;
      if (view.nodes.some((n) => n.id === id && !n.expanded)) expand(id, true);
    } else if (!remote?.drawing && !remote?.agentRunning) {
      awaited.current = null;
    }
  }, [index, view, remote?.drawing, remote?.agentRunning, expand]);

  // What the ask bar's words are about: the selected block, when it is one that exists.
  const askAbout = sel?.type === 'node' ? (view?.nodes.find((n) => n.id === sel.id && !n.requested) ?? null) : null;
  const sketched = useMemo(() => new Set(sketch ? [...sketch.blocks, ...sketch.links].map((i) => i.id) : []), [sketch]);
  const drafts = items.filter((i) => i.state === 'draft' && !sketched.has(i.id)).length;
  const ask = (text: string) => {
    // Words about a block, or alongside changes made on the canvas, travel with those requests.
    if (askAbout || drafts) {
      if (text) setItems(askAbout ? R.addPrompt(items, askAbout.id, text) : R.addNote(items, text));
      post({ type: 'send', via: 'agent' });
    } else if (text) {
      // The sentence the canvas itself put ready names a case for a real example. It goes the same quick way as
      // the button, not through the sizing-up of a build task.
      const named = canAskTrace && text.toLowerCase().startsWith(CASE_SEED.toLowerCase()) ? text.slice(CASE_SEED.length).trim() : '';
      if (named) startTrace(named);
      else post({ type: 'runAgent', task: 'build', text });
    }
  };

  const saveLayout = useCallback((next: Layout) => {
    setLayout(next);
    post({ type: 'saveLayout', layout: next });
  }, []);

  const goTo = useCallback((next: string | null, select: Selection = null, tourAt: { i: number; playing: boolean; proposal?: boolean; trace?: boolean } | null = null, lead = true) => {
    setLevel(next);
    setExpanded(new Set());
    setFitTo(null);
    // Going somewhere by hand ends the walk-through; only its own Details and Up keep it going.
    setTour(tourAt);
    if (!tourAt) setTourStack([]);
    setSel(select);
    setPopover(null);
    setFitKey((k) => k + 1);
    vscode.setState({ level: next });
    // Going somewhere by hand takes the file list along; the walk-through leaves it alone, and so does
    // arriving because a file was opened: the file list is where that came from.
    if (!tourAt && lead) follow(select?.type === 'node' ? select.id : next);
  }, []);

  // A file opened in VS Code takes the map to the block it belongs to: the map follows the code,
  // as the file list follows the map. A walk-through that is showing is left alone.
  useEffect(() => {
    if (!opened || !index || !view || tourStep) return;
    const node = opened.node ? index.byId.get(opened.node) : undefined;
    setOpenedNote({ file: opened.file, block: node?.label ?? null });
    const timer = setTimeout(() => setOpenedNote(null), 6000);
    if (node) {
      if (!view.nodes.some((n) => n.id === node.id)) {
        goTo(node.parent ?? null, { type: 'node', id: node.id }, null, false);
        // On a level too big to read whole, the view goes to the block itself.
        setFitTo(node.id);
      } else {
        // Already on this level: the view only moves when the block is out of sight.
        setSel({ type: 'node', id: node.id });
        setPopover(null);
        if (!inSight(flow, node.id)) {
          setFitTo(node.id);
          setFitKey((k) => k + 1);
        }
      }
      flash([node.id]);
    }
    return () => clearTimeout(timer);
    // Only a new opening moves the map; whatever else changes meanwhile does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  // The level or selection can disappear when the agent rewrites the map.
  useEffect(() => {
    if (!view) return;
    if (view.level !== level) goTo(view.level);
    else if (
      sel &&
      !(sel.type === 'node'
        ? view.nodes.some((n) => n.id === sel.id)
        : sel.type === 'stub'
          ? view.stubs.some((s) => s.id === sel.id)
          : view.edges.some((e) => e.id === sel.id))
    ) {
      setSel(null);
    }
  }, [view, level, sel, goTo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const target = e.target as HTMLElement;
      if (target.closest?.('textarea, input')) return target.blur();
      if (popover) return setPopover(null);
      // While a walk-through is showing, Escape only closes it; the canvas stays where it is.
      if (tourStep) return;
      if (sel) return setSel(null);
      const here = view?.crumbs[view.crumbs.length - 1];
      if (here) goTo(here.parent, { type: 'node', id: here.id });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [popover, sel, view, goTo, tourStep]);

  // With nothing said and nothing being done there is no chat to read at the side, and none to choose.
  const hasChat = !!remote?.activity || chat.chats.length > 0;
  useEffect(() => {
    if (!hasChat) setReading(false);
  }, [hasChat]);
  // A task that starts is what the side shows from then on, where the chat is being read there.
  const taskStarted = remote?.activity?.running ? remote.activity.startedAt ?? 0 : null;
  useEffect(() => {
    if (taskStarted !== null) setAnswerOver(sel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskStarted]);

  if (!remote || !graph || !view || !index || !layout) return null;

  const labelOf = (id: string) => index.byId.get(id)?.label ?? id;

  const addBlock = () => {
    // A sketch grows to the right: the next block goes beside the one drawn last. The first one goes
    // in the middle of what is in view.
    const mine = view.nodes.filter((n) => n.requested && !M.fromPlan(n.requestId) && pos[n.id]);
    const last = mine.length ? pos[mine[mine.length - 1].id] : null;
    const pane = document.querySelector('.react-flow')?.getBoundingClientRect();
    const centre = pane ? flow.screenToFlowPosition({ x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 }) : { x: M.NODE_W / 2, y: M.NODE_H / 2 };
    const spot = last
      ? { x: last.x + M.NODE_W + 70, y: last.y }
      : { x: Math.round(centre.x - M.NODE_W / 2), y: Math.round(centre.y - M.NODE_H / 2) };
    // Step down until the new block does not sit on top of another one.
    const taken = view.nodes.map((n) => pos[n.id]).filter(Boolean);
    while (taken.some((p) => Math.abs(p.x - spot.x) < M.NODE_W + 20 && Math.abs(p.y - spot.y) < M.NODE_H + 20)) {
      spot.y += M.NODE_H + 30;
    }
    const { items: next, tempId } = R.requestBlock(items, view.level);
    saveLayout({ ...layout, [tempId]: spot });
    setItems(next);
    setSel({ type: 'node', id: tempId });
    setPopover(null);
    // The new block may lie outside what is in view: bring the whole sketch back into it.
    if (last) setFitKey((k) => k + 1);
  };

  const tidy = () => {
    const next = { ...layout };
    for (const n of view.nodes) delete next[n.id];
    saveLayout(next);
    setFitKey((k) => k + 1);
  };

  const connect = (from: string, to: string) => {
    if (frozen) return;
    setItems(R.requestEdge(graph, items, from, to));
    setSel({ type: 'edge', id: M.edgeKey(from, to) });
  };

  // Nothing to draw: no map, no sketch and no plan. A sketch or a plan is drawn even before there is a map.
  const empty = graph.nodes.length + view.nodes.length === 0;
  const rootLabel = graph.nodes.length ? graph.title : proposal?.title || (sketch ? 'Your sketch' : graph.title);
  const chain = [{ id: null as string | null, label: rootLabel }, ...view.crumbs];
  const toggle = (name: 'problems' | 'unmapped' | 'tried' | 'proof' | 'settings' | 'add') => () => setPopover(popover === name ? null : name);
  /** The few settings that are made once and then left alone, reached from the list of models. */
  const moreSettings = () => setPopover('settings');
  const agentName = remote.agents.find((a) => a.id === remote.agent)?.label ?? null;
  // The ways to run the project, along the top of the map. A shared copy has nothing to run them in.
  const runs = !empty && !frozen ? remote.runs ?? NO_RUNS : NO_RUNS;
  // The side panel stays out of the way until there is something to show in it.
  // With an agent connected a sketch is not a list of requests: it is on the canvas, and its bar is below it.
  const unlisted = new Set(agentName ? items.filter((i) => sketched.has(i.id) || i.state === 'planned').map((i) => i.id) : []);
  // The chat, once the user has opened it there, has the side to itself until something on the map is picked.
  const readingNow = reading && hasChat && !frozen;
  const openChat = () => {
    setPopover(null);
    setAnswerOver(sel);
    setReading(true);
  };
  // Closing the chat puts the last task away with it, so nothing is left over the map. A task still running keeps its card, with its Stop.
  const closeChat = () => {
    setReading(false);
    if (remote.activity && !remote.activity.running) post({ type: 'dismissActivity' });
  };
  const showAnswer = readingNow && (!sel || (sel.type === answerOver?.type && sel.id === answerOver.id));
  const showSide = readingNow || (!empty && (!!sel || items.length > unlisted.size || remote.awaitingAgent || (sideOpen && !agentName && !frozen)));
  const selName = !sel ? '' : sel.type === 'edge' ? 'Connection' : view.stubs.find((s) => s.id === sel.id)?.label || index.byId.get(sel.id)?.label || view.nodes.find((n) => n.id === sel.id)?.label || 'Block';
  // A map that points to the code is judged by it: what was not found is listed. One that never did is only offered the check.
  const proven = !!proof && !proof.bare && proof.need > 0;
  const gaps = proven ? proof.gaps : [];
  const stale = remote.unmapped.length > 0 || Object.keys(remote.drift).length > 0 || gaps.length > 0;
  const unmappedCount = remote.unmappedCount ?? remote.unmapped.length;
  // The block being looked into, and where it lives in the project.
  const here = view.crumbs[view.crumbs.length - 1];
  const herePlace = here ? places[here.id] : undefined;
  const doubts = remote.checks?.doubts ?? [];
  // After a check, one line says where every part stands, including the ones nobody has seen work.
  const tried = M.checkSummary(graph, remote.checks);
  const triedText = tried
    ? [
        tried.works.length ? `${tried.works.length} ${tried.works.length === 1 ? 'works' : 'work'}` : '',
        tried.broken.length ? `${tried.broken.length} failed` : '',
        tried.unconfirmed.length ? `${tried.unconfirmed.length} not confirmed` : '',
        doubts.length ? `${plural(doubts.length, 'connection')} in doubt` : '',
      ].filter(Boolean).join(' · ')
    : '';
  const goToBlock = (id: string) => {
    const node = index.byId.get(id);
    goTo(node?.parent ?? null, node ? { type: 'node', id: node.id } : null);
  };
  // A real example can be made wherever there is an agent to make one; a shared copy has none.
  const canAskTrace = !!agentName && !frozen;
  const startTrace = (named?: string) => {
    setAsked({ state: 'sent', before: trace?.made ?? 0, had: !!trace });
    post(named ? { type: 'runAgent', task: 'trace', text: named } : { type: 'runAgent', task: 'trace' });
  };
  // One press has the agent follow a typical case. Nothing is typed, and a card says where it will play.
  const makeTrace = () => {
    closeTour();
    setSel(null);
    setPopover(null);
    setAskTrace(true);
    // Asked once is enough: coming back to the card does not ask again.
    if (asked.state === 'sent' || exampleRunning) return;
    // While the agent is on another task the card says so, and offers the button for afterwards.
    if (remote.agentRunning) setAsked({ state: 'no', before: 0 });
    else startTrace();
  };
  // The two things Play can show. The tabs are left out where there is nothing to choose between,
  // and while a plan or the first walk-through of a project is being told.
  const exampleTabs =
    (trace || canAskTrace) && !showingProposal && !tour?.intro
      ? {
          trace: !!tourStep?.trace || askTrace,
          // With no example yet, pressing the tab has the agent make one, and the tab says so.
          make: !trace && !askTrace && !remote.agentRunning && asked.state !== 'sent',
          onStory:
            story.length > 1
              ? () => {
                  setAskTrace(false);
                  setTourStack([]);
                  setLarge(null);
                  setTour({ i: 0, playing: true });
                }
              : null,
          onTrace: trace ? showTrace : makeTrace,
        }
      : null;

  return (
    <ReadOnly.Provider value={frozen}>
    <div id="app" className={[showSide ? '' : 'no-side', readingNow ? 'reading' : '', frozen ? 'shared' : ''].filter(Boolean).join(' ') || undefined}>
      <header id="bar">
        <nav id="crumbs" aria-label="Where you are in the system">
          {chain.map((c, i) => (
            <span key={c.id ?? ''} className="crumb">
              {i > 0 && <span className="sep">›</span>}
              {i === chain.length - 1 ? (
                <span className="here">{c.label}</span>
              ) : (
                <button className="link" type="button" onClick={() => goTo(c.id)}>
                  {c.label}
                </button>
              )}
            </span>
          ))}
          {here && herePlace?.path && <Where place={herePlace} onShow={frozen ? null : () => follow(here.id)} />}
        </nav>
        <div id="flags">
          {remote.problems.length > 0 && (
            <button className="flag" type="button" onClick={toggle('problems')}>
              {plural(remote.problems.length, 'map problem')}
            </button>
          )}
          {remote.unmapped.length > 0 && (
            <button className="flag quiet" type="button" onClick={toggle('unmapped')}>
              {M.count(unmappedCount)} {unmappedCount === 1 ? 'file' : 'files'} not on the map
            </button>
          )}
          {!!remote.watchLimit && (
            <span className="flag note" title="This project has more files than the canvas looks through, so its counts stop there.">
              Only the first {M.count(remote.watchLimit)} files are counted
            </span>
          )}
          {tried && (
            <button className={'flag tried' + (tried.broken.length || doubts.length ? ' bad' : '')} type="button" aria-expanded={popover === 'tried'} onClick={toggle('tried')} title="How each part did when the system was last tried">
              {triedText}
            </button>
          )}
          {proven && (
            <button className={'flag proof' + (gaps.length ? ' bad' : '')} type="button" aria-expanded={popover === 'proof'} onClick={toggle('proof')} title="Whether each block and connection of the map can be found in your code">
              {gaps.length ? `${M.count(gaps.length)} not found in the code` : 'Found in the code'}
            </button>
          )}
          {/* With an agent, who does the work is picked where the request is typed. Without one there is no such place, so the header says what is missing. */}
          {!agentName && !frozen && (
            <button className="flag" type="button" aria-expanded={popover === 'settings'} onClick={toggle('settings')} title="The canvas works with Claude Code or Codex, and found neither on this computer">
              No coding agent found
            </button>
          )}
        </div>
        <div id="tools">
          {shared && <span className="copy-note">A copy to look at, saved {remote.shared}</span>}
          {remote.hasGraph && !frozen && (
            <button
              type="button"
              className={stale ? 'primary' : undefined}
              onClick={() => post({ type: 'runAgent', task: 'sync' })}
              title={
                agentName
                  ? `Ask ${agentName} to bring the map back in step with the code. It does not change your code.`
                  : 'Copy a request that has your coding agent bring the map back in step with the code'
              }
            >
              Update map
            </button>
          )}
          {remote.hasGraph && graph.nodes.length > 0 && (
            <Find nodes={graph.nodes} onPick={(n) => goTo(n.parent ?? null, { type: 'node', id: n.id })} />
          )}
          {change && (change.files > 0 || change.undone) && !remote.agentRunning && (
            <button
              type="button"
              onClick={() => post({ type: 'undoChange' })}
              title={change.undone ? `Put “${change.title}” back` : `Put the project back to how it was before “${change.title}”`}
            >
              {change.undone ? 'Redo' : 'Undo'}
            </button>
          )}
          {remote.hasGraph && !agentName && !frozen && (
            <button
              type="button"
              aria-pressed={showSide}
              disabled={!!sel || items.length > 0 || remote.awaitingAgent}
              onClick={() => setSideOpen(!sideOpen)}
              title="Show or hide the panel for writing requests to the agent"
            >
              Requests{items.length ? ` (${items.length})` : ''}
            </button>
          )}
          <button
            type="button"
            disabled={steps.length < 2 && traceWalk.length < 2}
            aria-pressed={!!tourStep}
            onClick={() => {
              if (tourStep) return closeTour();
              setSel(null);
              setPopover(null);
              setAskTrace(false);
              // Where the map has no flow to tell, an example that passes through is what there is to play.
              if (story.length < 2) return showTrace();
              setTour({ i: 0, playing: true, proposal: planHere || undefined });
            }}
            title="Watch how this works, one step at a time, along the main flow"
          >
            ▶ Play
          </button>
          {!frozen && <button
            type="button"
            disabled={empty || !!proposal}
            aria-expanded={popover === 'add'}
            // While a sketch is being drawn, the button adds the next block to it.
            onClick={agentName && !sketch && graph.nodes.length ? toggle('add') : addBlock}
            title={sketch ? 'Add another block to your sketch' : 'Add a new part: say what it should do, or draw it, and see the plan before anything is built'}
          >
            Add block
          </button>}
          {!frozen && <button
            type="button"
            disabled={!remote.hasGraph || graph.nodes.length === 0}
            onClick={() => post({ type: 'share' })}
            title="Save this map as one file that anyone can open in a web browser, with Play working. It shows the map, not your code."
          >
            Share
          </button>}
          <button type="button" disabled={!view.nodes.length} onClick={tidy} title="Arrange the blocks at this level automatically">
            Tidy
          </button>
        </div>
      </header>

      {remote.error && (
        <div id="banner" role="alert">
          {remote.error}
        </div>
      )}

      {popover === 'add' && (
        <AddPanel
          agentName={agentName!}
          busy={remote.agentRunning}
          onSuggest={(text) => {
            setPopover(null);
            post({ type: 'propose', text, inside: level });
          }}
          onManual={() => {
            setPopover(null);
            addBlock();
          }}
        />
      )}
      {popover === 'problems' && remote.problems.length > 0 && (
        <div id="popover">
          <h3>Problems in the map</h3>
          <p>The agent wrote something the canvas could not use. Ask it to fix these.</p>
          <ul>
            {remote.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {popover === 'tried' && tried && (
        <div id="popover" className="tried" role="dialog" aria-label="How it did when tried">
          <h3>When the system was last tried</h3>
          {remote.checks?.summary && <p>{remote.checks.summary}</p>}
          {tried.broken.length > 0 && (
            <>
              <h4 className="broken">Did not work</h4>
              <ul>
                {tried.broken.map((id) => (
                  <li key={id}>
                    <button className="link" type="button" onClick={() => goToBlock(id)}>{labelOf(id)}</button>
                    <div>{marks[id]?.note}</div>
                  </li>
                ))}
              </ul>
            </>
          )}
          {tried.unconfirmed.length > 0 && (
            <>
              <h4>Not confirmed: nobody has seen these work</h4>
              <ul>
                {tried.unconfirmed.map((u) => (
                  <li key={u.id}>
                    <button className="link" type="button" onClick={() => goToBlock(u.id)}>{labelOf(u.id)}</button>
                    <div>{u.why}</div>
                  </li>
                ))}
              </ul>
            </>
          )}
          {doubts.length > 0 && (
            <>
              <h4>Connections in doubt: on the map, but not found in the code</h4>
              <ul>
                {doubts.map((d) => (
                  <li key={d.from + '>' + d.to}>
                    <button className="link" type="button" onClick={() => goToBlock(d.from)}>{labelOf(d.from)} → {labelOf(d.to)}</button>
                    {d.note && <div>{d.note}</div>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {tried.works.length > 0 && <p className="works">Works: {tried.works.map(labelOf).join(', ')}.</p>}
        </div>
      )}
      {popover === 'proof' && proven && (
        <div id="popover" className="tried proof" role="dialog" aria-label="The map held against the code">
          <h3>The map, held against the code</h3>
          <p>
            {frozen
              ? 'Every block and connection points to a line in the code. VibeCanvas looked each one up when this copy was saved.'
              : 'Every block and connection points to a line in your code. VibeCanvas looks each one up itself, again whenever the code changes.'}
          </p>
          {gaps.length > 0 ? (
            <>
              <h4 className="lost">Not found in the code</h4>
              <ul>
                {gaps.slice(0, GAPS_SHOWN).map((g) => (
                  <li key={g.block ?? g.from + '>' + g.to}>
                    <button className="link" type="button" onClick={() => goToBlock(g.block ?? g.from!)}>
                      {g.block ? labelOf(g.block) : `${labelOf(g.from!)} → ${labelOf(g.to!)}`}
                    </button>
                    <div>{P.proofReason(g.why)}</div>
                  </li>
                ))}
              </ul>
              {gaps.length > GAPS_SHOWN && <p className="rest">…and {M.count(gaps.length - GAPS_SHOWN)} more.</p>}
              <p className="works">
                {proof.found > 1 ? `The other ${M.count(proof.found)} were found. ` : proof.found === 1 ? 'The other one was found. ' : ''}
                {frozen ? '' : agentName ? `Press Update map and ${agentName} looks again.` : 'Press Update map and paste the request into your coding agent.'}
              </p>
            </>
          ) : (
            <p className="works found">{proof.need > 1 ? `All ${M.count(proof.need)} were found.` : 'It was found.'}</p>
          )}
          <p className="rest">This shows the map was drawn from real code. Whether the code works is a separate question.</p>
        </div>
      )}
      {popover === 'unmapped' && remote.unmapped.length > 0 && (
        <div id="popover">
          <h3>Source files not on the map</h3>
          <p>No block lists these files, so the diagram does not account for them.</p>
          <ul>
            {remote.unmapped.map((f) => (
              <li key={f}>
                <FileLink path={f} />
              </li>
            ))}
          </ul>
          {unmappedCount > remote.unmapped.length && <p className="rest">…and {M.count(unmappedCount - remote.unmapped.length)} more.</p>}
        </div>
      )}

      <main id="stage">
        {runs.length > 0 && (
          <RunBar
            runs={runs}
            onPoint={setRunAt}
            onTall={setRunsTall}
            onFix={agentName && !remote.agentRunning ? (b) => post({ type: 'runAgent', task: 'build', text: M.runFixRequest(b) }) : null}
          />
        )}
        {remote.activity && !readingNow && (
          <ActivityCard
            activity={remote.activity}
            change={remote.lastChange}
            names={(remote.lastChange?.blocks ?? []).map(labelOf)}
            onRead={openChat}
          />
        )}
        {!empty && openedNote && !tourStep && !remote.activity && (
          <p id="opened" role="status">
            <span className="file" title={openedNote.file}>{openedNote.file.split('/').pop()}</span>
            {openedNote.block ? (
              <>
                {' is part of '}
                <b>{openedNote.block}</b>
              </>
            ) : (
              ' is not part of any block on the map'
            )}
          </p>
        )}
        {empty ? (
          <Empty state={remote} agentName={agentName} onSketch={addBlock} onMore={moreSettings} />
        ) : (
          <Canvas
            view={view}
            pos={pos}
            routes={arranged.routes}
            frames={arranged.frames}
            row={arranged.row}
            fitTo={fitTo}
            onExpand={expand}
            sel={sel}
            fresh={freshHere}
            touched={touchedHere}
            marks={marks}
            places={places}
            alerts={alerts}
            working={workingHere}
            lit={litHere}
            play={play}
            locked={!!proposal}
            drawnAs={proposal ? 'Suggested, not built yet' : sketch ? 'Your sketch, not built yet' : 'Requested by you'}
            fitKey={fitKey}
            // The bars under the map differ in height, so the map is fitted again when one takes another's place,
            // and when the run buttons along its top come, go or take another row.
            softFitKey={(showSide ? 1 : 0) + (readingNow ? 8 : 0) + (tourStep ? 0 : proposal ? 2 : sketch ? 4 : 0) + (runs.length ? 16 * runsTall : 0)}
            labels={labels}
            onSelect={(next) => {
              setSel(next);
              // Something picked on the map is what the side shows, also when it was picked before.
              setAnswerOver(null);
              setPopover(null);
              if (next?.type === 'node') follow(next.id);
            }}
            onOpen={(id) => goTo(id)}
            onMove={(id, p) => saveLayout({ ...layout, [id]: p })}
            onConnect={connect}
          />
        )}
        {!empty && tourStep && (
          <TourBar
            step={steps[tourStep.i]}
            at={tourStep.i}
            of={steps.length}
            playing={tourStep.playing}
            onGo={(i, playing) => setTour((t) => ({ ...t, i, playing }))}
            onClose={() => (large ? setLarge(null) : closeTour())}
            onDetails={hasDetails ? tourDetails : null}
            tabs={exampleTabs}
            example={
              tourStep.trace && trace
                ? {
                    trust: T.traceTrust(trace),
                    old: !!trace.stale,
                    gaps: T.walkGaps(steps),
                    onAgain: canAskTrace ? makeTrace : null,
                    // Another case is asked for in the user's own words, in the bar under the map: offered where
                    // that bar is free for it, with no sketch, plan or unsent canvas changes in the way.
                    onOther:
                      canAskTrace && !proposal && !sketch && !drafts
                        ? () => {
                            closeTour();
                            setSeed((old) => ({ text: CASE_SEED, n: (old?.n ?? 0) + 1 }));
                          }
                        : null,
                    onLarge: (exhibit, label, says) => {
                      setTour((t) => (t ? { ...t, playing: false } : t));
                      setLarge({ exhibit, label, says });
                    },
                  }
                : null
            }
            onPlain={
              agentName && !remote.agentRunning && !showingProposal && !frozen && !tourStep.trace
                ? () => {
                    closeTour();
                    post({ type: 'runAgent', task: 'plain' });
                  }
                : null
            }
            up={waiting ? { label: waiting.level ? labelOf(waiting.level) : graph.title || 'the top level', go: tourUp } : null}
          />
        )}
        {!empty && tourStep && large && <Large {...large} onClose={() => setLarge(null)} />}
        {!empty && !tourStep && askTrace && agentName && (
          <TraceAsk
            agentName={agentName}
            state={exampleRunning ? 'making' : working ? 'busy' : asked.state === 'sent' ? 'making' : remote.agentRunning ? 'busy' : asked.state === 'failed' ? 'failed' : 'idle'}
            terminal={!followed}
            readOnly={followed && remote.settings.letAgentTry === 'no'}
            again={asked.state === 'sent' ? !!asked.had : !!trace}
            tabs={exampleTabs}
            onMake={() => startTrace()}
            onClose={() => setAskTrace(false)}
          />
        )}
        {!empty && !tourStep && !askTrace && proposal && (
          <ProposalBar proposal={proposal} whole={graph.nodes.length === 0} busy={remote.agentRunning} canBuild={!!agentName} waiting={drafts} onShow={showProposal} state={remote} onMore={moreSettings} />
        )}
        {!empty && !tourStep && !askTrace && !proposal && agentName && sketch && (
          <SketchBar
            agentName={agentName}
            busy={remote.agentRunning}
            blocks={sketch.blocks.length}
            links={sketch.links.length}
            state={remote}
            onMore={moreSettings}
            onPlan={(text) => post({ type: 'plan', text, inside: level })}
            onDiscard={() => {
              setSel(null);
              setItems(R.dropSketch(items));
            }}
          />
        )}
        {!empty && !tourStep && !askTrace && !proposal && agentName && !sketch && (
          <AskBar
            agentName={agentName}
            busy={remote.agentRunning}
            about={askAbout ? askAbout.label : null}
            waiting={drafts}
            onSend={ask}
            next={askAbout || drafts || remote.agentRunning || remote.activity ? [] : M.nextSteps(graph, remote.checks, marks, stale, places, view.level, !!proof && proof.bare && proof.need > 0, !!trace)}
            onExample={makeTrace}
            seed={seed}
            onSeeded={() => setSeed(null)}
            state={remote}
            chat={hasChat ? chat : null}
            onRead={openChat}
            onMore={moreSettings}
          />
        )}
        {popover === 'settings' && !frozen && <SettingsPanel state={remote} onClose={() => setPopover(null)} />}
      </main>

      {showSide && (
        <aside id="side">
          {readingNow && sel && (
            // With something picked on the map as well, the side shows one of the two, and says which.
            <div className="tabs" role="tablist" aria-label="What the side shows">
              <button type="button" role="tab" aria-selected={showAnswer} className={remote.activity ? activityState(remote.activity) : 'idle'} onClick={() => setAnswerOver(sel)}>
                <span className="dot" aria-hidden="true" />
                <span className="name">Chat</span>
              </button>
              <button type="button" role="tab" aria-selected={!showAnswer} onClick={() => setAnswerOver(null)}>
                <span className="name">{selName}</span>
              </button>
            </div>
          )}
          {readingNow && (
            // It stays in place behind a block's tab, so that coming back finds the reader where they were.
            <ChatPanel
              // Another chat is another thing to read: it starts at its newest request, with nothing opened.
              key={chat.chat}
              hidden={!showAnswer}
              chat={chat.chat}
              turns={chat.turns}
              fresh={chat.fresh}
              activity={remote.activity}
              agentName={agentName ?? 'The agent'}
              change={remote.lastChange}
              names={(remote.lastChange?.blocks ?? []).map(labelOf)}
              onClose={closeChat}
            />
          )}
          <section id="details" hidden={showAnswer}>
            <Details
              key={sel ? sel.type + ':' + sel.id : 'level:' + (view.level ?? '')}
              graph={graph}
              view={view}
              sel={sel}
              items={items}
              drift={drift}
              labelOf={labelOf}
              targetOf={(id) => index.byId.get(id)}
              setItems={setItems}
              agentName={agentName}
              goTo={goTo}
              checks={remote.checks}
              marks={marks}
              busy={remote.agentRunning}
              onFix={(text) => post({ type: 'runAgent', task: 'build', text })}
              places={places}
              proof={proven && remote.proof ? { report: remote.proof, gaps } : null}
              drawing={remote.drawing ?? null}
              onInside={(id) => post({ type: 'mapInside', node: id })}
              onDone={() => setSel(null)}
            />
          </section>
          <section id="changes" hidden={frozen}>
            <Requests items={items} unlisted={unlisted} withPlan={!!sketch || !!proposal} awaitingAgent={remote.awaitingAgent} agentName={agentName} labelOf={labelOf} setItems={setItems} />
          </section>
        </aside>
      )}
    </div>
    </ReadOnly.Provider>
  );
}

/**
 * The settings that are made once and then left alone: which coding agent, which model does what
 * while the model is picked automatically, where the agent works and whether it may try what it
 * builds. The model and the effort themselves are picked where a request is typed.
 */
function SettingsPanel({ state, onClose }: { state: CanvasState; onClose(): void }) {
  const s = state.settings;
  const id = state.agent;
  const installed = (agent: AgentId) => state.agents.some((a) => a.id === agent);
  const first = state.agents[0]?.label;
  const set = (key: SettingKey) => (e: { target: { value: string } }) => post({ type: 'setSetting', key, value: e.target.value });
  // Which model does which kind of task is one sentence until the user asks to change it.
  const [each, setEach] = useState(false);
  const name = id && M.AGENT_LABEL[id];
  const keys = id && M.AGENT_SETTINGS[id];
  const kinds = kindsOffered(state);
  return (
    <div id="popover" className="settings" role="dialog" aria-label="More settings">
      <h3>More settings</h3>
      <p>Saved as your defaults for every project.</p>

      <label htmlFor="vc-set-agent">Coding agent</label>
      <select id="vc-set-agent" value={s.agent} onChange={set('agent')}>
        <option value="auto">Automatic{first ? ` (${first})` : ''}</option>
        {(['claude', 'codex'] as const).map((agent) => (
          <option key={agent} value={agent} disabled={!installed(agent)}>
            {M.AGENT_LABEL[agent]}
            {installed(agent) ? '' : ' (not installed)'}
          </option>
        ))}
      </select>

      {name && keys && (
        <>
          {s[keys.model] === 'auto' && (
            <>
              <p className="label">While the model is Automatic</p>
              <p className="hint">
                {M.modelPlan(id, s, state.codexModels)}{' '}
                <button className="link" type="button" aria-expanded={each} onClick={() => setEach(!each)}>
                  {each ? 'Done' : 'Change'}
                </button>
              </p>
            </>
          )}
          {s[keys.model] === 'auto' && each && (
            <div className="each">
              <ModelSelect id="vc-set-plan" label="Plans" value={s[keys.plan]} models={kinds} before={{ value: '', label: 'The same as for hard tasks' }} onChange={set(keys.plan)} />
              <ModelSelect id="vc-set-best" label="Hard tasks and drawing the map" value={s[keys.best]} models={kinds} after={{ value: '', label: ownSetting(id) }} onChange={set(keys.best)} />
              <ModelSelect id="vc-set-balanced" label="Simple tasks, map updates, examples" value={s[keys.balanced]} models={kinds} onChange={set(keys.balanced)} />
              <ModelSelect id="vc-set-fast" label="Judging how hard a task is" value={s[keys.fast]} models={kinds} onChange={set(keys.fast)} />
            </div>
          )}

          {/* Where it can only work in a terminal there is nothing to choose, and it asks there before it tries anything. */}
          {s.runAgentIn === 'background' && !state.background ? (
            <p className="note">On Windows, {name} works in a VS Code terminal.</p>
          ) : (
            <>
              <label htmlFor="vc-set-run">Where {name} works</label>
              <select id="vc-set-run" value={s.runAgentIn} onChange={set('runAgentIn')}>
                <option value="background">In the background, progress on the canvas</option>
                <option value="terminal">{id === 'codex' ? 'In a terminal, with your own Codex settings' : 'In a terminal, asking each permission'}</option>
              </select>

              <label htmlFor="vc-set-try">May it try what it builds</label>
              <select id="vc-set-try" value={s.letAgentTry} onChange={set('letAgentTry')}>
                <option value="yes">Yes: only inside this folder, no internet</option>
                <option value="no">{id === 'codex' ? 'No: it is told not to run your project' : 'No: it only reads and writes files'}</option>
              </select>
            </>
          )}
        </>
      )}
      {!id && <p className="note">Neither Claude Code nor Codex was found. Install one, or set its location in the VS Code settings.</p>}

      <div className="actions">
        <button className="link" type="button" onClick={() => post({ type: 'openSettings' })}>
          Open in VS Code settings
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

/**
 * The models a kind of task can be given to. Codex's go by their family where it has one, as Claude
 * Code's do: what is picked is then always the newest model of that kind. Older ones are left out.
 */
function kindsOffered(state: CanvasState): Offered[] {
  return offeredBy(state)
    .filter((m) => !m.older)
    .map((m) => {
      const family = state.codexModels?.find((c) => c === m)?.family;
      return family && M.codexModelNamed(state.codexModels, family) === m.id ? { ...m, id: family } : m;
    });
}

interface Choice {
  value: string;
  label: string;
}

/**
 * One model, chosen from a list: the models offered by name, the other choice there is before or
 * after them, and whatever else is set at the moment (a full model name typed into the VS Code
 * settings).
 */
function ModelSelect(props: { id: string; label: string; value: string; models: Offered[]; before?: Choice; after?: Choice; onChange(e: { target: { value: string } }): void }) {
  const { value, models, before, after } = props;
  const listed = models.some((m) => m.id === value) || before?.value === value || after?.value === value;
  const option = (o: Choice | undefined) => o && <option value={o.value}>{o.label}</option>;
  return (
    <>
      <label htmlFor={props.id}>{props.label}</label>
      <select id={props.id} value={value} onChange={props.onChange}>
        {option(before)}
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label} ({m.hint})
          </option>
        ))}
        {!listed && <option value={value}>{value || 'Not set'}</option>}
        {option(after)}
      </select>
    </>
  );
}

/**
 * What a box says while nothing can be typed in it. Whether an agent has finished cannot be seen
 * from here when it works in a terminal: the user sees that, and says so by closing it.
 */
function occupied(state: CanvasState): string {
  if (state.activity?.running) return `${M.AGENT_LABEL[state.activity.agent]} is working…`;
  return `When ${state.agent ? M.AGENT_LABEL[state.agent] : 'the agent'} has finished, close its terminal to go on here`;
}

/**
 * The one place to say what you want: about the selected block, or about the whole project. Under
 * the words stand the chat they go to, and who does the work: the model and how hard it thinks.
 */
function AskBar(props: {
  agentName: string;
  busy: boolean;
  about: string | null;
  waiting: number;
  onSend(text: string): void;
  next: M.NextStep[];
  onExample(): void;
  /** The start of a request, put ready from elsewhere on the canvas for the user to finish. */
  seed: { text: string; n: number } | null;
  onSeeded(): void;
  state: CanvasState;
  /** The chats to choose from, once there is one. */
  chat: ChatState | null;
  /** Shows the chat under way at the side. */
  onRead(): void;
  onMore(): void;
}) {
  const { agentName, busy, about, waiting, seed, onSeeded } = props;
  const [text, setText] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!seed) return;
    setText(seed.text);
    onSeeded();
    const field = box.current;
    if (!field) return;
    field.focus();
    // The cursor goes after the words, once they are in the field.
    requestAnimationFrame(() => field.setSelectionRange(field.value.length, field.value.length));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed?.n]);
  const ready = !busy && (text.trim() !== '' || waiting > 0);
  const send = () => {
    if (!ready) return;
    props.onSend(text.trim());
    setText('');
  };
  return (
    <form
      id="ask"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      {/* With nothing typed, the bar offers what would move the project on. */}
      {!text && props.next.length > 0 && (
        <div id="next" aria-label="Suggested next steps">
          {props.next.map((step) => (
            <button
              key={step.label}
              type="button"
              onClick={() =>
                // A real example starts at once too; a card says where it will play.
                step.task === 'trace' ? props.onExample()
                : post(
                  step.inside ? { type: 'mapInside', node: step.inside }
                  : step.text ? { type: 'runAgent', task: step.task, text: step.text }
                  : { type: 'runAgent', task: step.task }
                )
              }
            >
              {step.label}
            </button>
          ))}
        </div>
      )}
      <div className="words">
        {about && <span className="about">{about}</span>}
        <textarea
          ref={box}
          rows={1}
          value={text}
          disabled={busy}
          aria-label={about ? `Ask ${agentName} to change ${about}` : `Ask ${agentName} to build or change something`}
          placeholder={busy ? occupied(props.state) : about ? 'What should change here?' : `Ask ${agentName} to build or change something`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        {waiting > 0 && <span className="waiting">+ {plural(waiting, 'canvas change')}</span>}
      </div>
      <div className="foot">
        {props.chat && <ChatsMenu chat={props.chat} activity={props.state.activity} onRead={props.onRead} />}
        <span className="gap" />
        <Pickers state={props.state} onMore={props.onMore} />
        <button className="primary send" type="submit" disabled={!ready} aria-label="Send">
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M6 10V2M2.5 5.5 6 2l3.5 3.5" />
          </svg>
        </button>
      </div>
    </form>
  );
}

/** Adding something new starts with saying what it should do; the agent works out where it fits. */
function AddPanel(props: { agentName: string; busy: boolean; onSuggest(text: string): void; onManual(): void }) {
  const [text, setText] = useState('');
  return (
    <div id="popover" className="add" role="dialog" aria-label="Add something new">
      <h3>Add something new</h3>
      <p>
        Say what the new part should do. {props.agentName} will suggest where it fits and what it connects to, and show you on the map.
        Nothing is built until you agree.
      </p>
      <textarea
        rows={3}
        autoFocus
        value={text}
        aria-label="What should the new part do"
        placeholder="For example: keep a diary of every time the door opened, so I can look back at it."
        onChange={(e) => setText(e.target.value)}
      />
      <div className="row">
        <button className="primary" type="button" disabled={!text.trim() || props.busy} onClick={() => props.onSuggest(text.trim())}>
          Suggest where it fits
        </button>
        <button className="link" type="button" onClick={props.onManual} title="Draw the new part as blocks and connections; the plan still comes before anything is built">
          Or sketch it myself
        </button>
      </div>
    </div>
  );
}

/**
 * What stands under a sketch: say a few words about it and have it turned into a plan, or throw it
 * away. A sketch is never built as drawn: the agent first shows how it understood it. Blocks are
 * added with the toolbar's Add block, the one place for that.
 */
function SketchBar(props: { agentName: string; busy: boolean; blocks: number; links: number; onPlan(text: string): void; onDiscard(): void; state: CanvasState; onMore(): void }) {
  const { agentName, busy } = props;
  const [text, setText] = useState('');
  // Discarding throws away what the user drew, so it asks once more.
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!sure) return;
    const timer = setTimeout(() => setSure(false), 4000);
    return () => clearTimeout(timer);
  }, [sure]);
  const plan = () => {
    if (busy) return;
    props.onPlan(text.trim());
    setText('');
  };
  const parts = [plural(props.blocks, 'block'), props.links ? plural(props.links, 'connection') : ''].filter(Boolean);
  return (
    <section id="sketch" aria-label="Your sketch">
      <div className="words">
        <div className="top">
          <strong>Your sketch: {parts.join(' and ')}</strong>
          {/* Who turns it into a plan is picked here, as it is under a request. */}
          <div className="who">
            <Pickers state={props.state} onMore={props.onMore} />
          </div>
        </div>
        <span>Add more with Add block; a name on each is enough. To connect two, drag from the dot on a block’s right edge to the other.</span>
      </div>
      <div className="row">
        <input
          type="text"
          value={text}
          disabled={busy}
          aria-label="Anything to add about your sketch"
          placeholder={busy ? occupied(props.state) : 'Anything to add? A few words help (optional)'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && plan()}
        />
        <button
          className="primary"
          type="button"
          disabled={busy}
          onClick={plan}
          title={`${agentName} turns your sketch into a plan and shows it here. Nothing is built until you agree.`}
        >
          Plan it
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => (sure ? props.onDiscard() : setSure(true))}
          title="Throw away the blocks and connections you drew"
        >
          {sure ? 'Really discard?' : 'Discard'}
        </button>
      </div>
    </section>
  );
}

/** The agent's suggestion, waiting for the user's answer: build it, change it or drop it. */
function ProposalBar(props: { proposal: M.Proposal; whole: boolean; busy: boolean; canBuild: boolean; waiting: number; onShow(): void; state: CanvasState; onMore(): void }) {
  const { proposal: p, busy, whole } = props;
  const [text, setText] = useState('');
  // The agent's account of the plan keeps to three lines, however much it wrote, so the bar never
  // covers the map. "More" opens the rest; it is offered only when something is cut off.
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const words = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const el = words.current;
    if (!el) return;
    const measure = () => !open && setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [p.summary, open]);
  useEffect(() => setOpen(false), [p.summary]);
  const revise = () => {
    if (!text.trim() || busy) return;
    post({ type: 'proposalRevise', text: text.trim() });
    setText('');
  };
  // On a project with nothing built everything in the plan is new, so the word is left out.
  const parts = [p.nodes.length ? plural(p.nodes.length, whole ? 'block' : 'new block') : '', p.edges.length ? plural(p.edges.length, whole ? 'connection' : 'new connection') : ''].filter(Boolean);
  return (
    <section id="proposal" aria-label={whole ? 'The plan' : 'Suggestion'}>
      <div className="words">
        <div className="top">
          <strong>
            {whole ? 'The plan' : 'Suggested'}: {parts.join(' and ') || 'no new blocks'}
          </strong>
          {/* Who builds it, or changes it, is picked here, as it is under a request. */}
          {props.canBuild && (
            <div className="who">
              <Pickers state={props.state} onMore={props.onMore} />
            </div>
          )}
        </div>
        {p.summary && (
          <p ref={words} className={open ? undefined : 'brief'}>
            {p.summary}
          </p>
        )}
        {p.summary && (cut || open) && (
          <button className="link" type="button" onClick={() => setOpen(!open)}>
            {open ? 'Less' : 'More'}
          </button>
        )}
        <span>Shown dashed on the map. Nothing is built yet.</span>
      </div>
      <div className="row">
        <button type="button" onClick={props.onShow}>
          ▶ Show me
        </button>
        {props.canBuild && (
          <button className="primary" type="button" disabled={busy} onClick={() => post({ type: 'proposalAccept' })}>
            Build it
          </button>
        )}
        {props.canBuild && props.waiting > 0 && (
          <span className="waiting" title="The other changes you marked on the canvas are made together with it">
            + {plural(props.waiting, 'canvas change')}
          </span>
        )}
        <input
          type="text"
          value={text}
          disabled={busy || !props.canBuild}
          aria-label="What should be different about the suggestion"
          placeholder={busy ? occupied(props.state) : 'Want it different? Say how, then press Enter'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && revise()}
        />
        <button type="button" disabled={busy} onClick={() => post({ type: 'proposalDiscard' })}>
          Discard
        </button>
      </div>
    </section>
  );
}

/** The two things Play can show: the story the map tells, or one real case going through it. */
interface PlayTabs {
  /** True while the example, or the card that stands in for one, is on show. */
  trace: boolean;
  /** True when pressing the example's tab starts the agent on one, since there is none yet. */
  make: boolean;
  onStory: (() => void) | null;
  onTrace(): void;
}
function Tabs({ tabs }: { tabs: PlayTabs }) {
  return (
    <div className="tabs" role="tablist" aria-label="What Play shows">
      <button type="button" role="tab" aria-selected={!tabs.trace} disabled={!tabs.onStory} onClick={() => tabs.trace && tabs.onStory?.()} title="What each part does, in the order things happen">
        The story
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={tabs.trace}
        onClick={() => !tabs.trace && tabs.onTrace()}
        title={tabs.make ? 'Starts the agent on one typical case, followed through your code from start to finish. Your code is not changed.' : 'One real case, followed through your code from start to finish'}
      >
        {tabs.make ? 'Make a real example' : 'A real example'}
      </button>
    </div>
  );
}

/** True when there is something of an exhibit to put on screen. A picture that could not be loaded is not. */
const hasSomething = (exhibit: M.Exhibit) => !!((exhibit.image && exhibit.src) || exhibit.bars?.length || exhibit.rows?.length || exhibit.text);

/** What one block gave out for the example. Small on the caption card; pressing it shows it large. */
/** How wide a cell's words are on the card, measured as the heading row is written (the widest). */
let ruler: CanvasRenderingContext2D | null | undefined;
function textWidth(text: string): number {
  if (ruler === undefined) ruler = document.createElement('canvas').getContext('2d');
  if (!ruler) return text.length * 7;
  ruler.font = `600 11.5px ${getComputedStyle(document.body).fontFamily}`;
  return ruler.measureText(text).width;
}

function ExhibitView({ exhibit, label, onPress, whole = false }: { exhibit: M.Exhibit; label: string; onPress(): void; whole?: boolean }) {
  // On the card only the first few bars and rows fit; the large view has them all.
  const bars = exhibit.bars ?? [];
  const rows = exhibit.rows ?? [];
  const someBars = whole ? bars : bars.slice(0, 4);
  const someRows = whole ? rows : rows.slice(0, 3);
  const top = Math.max(0, ...bars.map((b) => Math.abs(b.value)));
  const picture = exhibit.image && exhibit.src;
  const more = (bars.length - someBars.length) + (rows.length - someRows.length);
  // On the card a table has 340 dots at most. Its columns share them by need, so a long cell is
  // shortened with dots and no column is ever pushed out of sight.
  const lines = [...(exhibit.head ? [exhibit.head] : []), ...someRows];
  const columns = Math.max(0, ...lines.map((line) => line.length));
  // (A cell's width is counted with the 12 dots of space around its words.)
  const widths = whole || !columns ? null : T.shareRoom(Array.from({ length: columns }, (_, i) => Math.ceil(Math.max(...lines.map((line) => textWidth(line[i] ?? '')))) + 13), 326);
  if (!hasSomething(exhibit)) return null;
  const kind = picture ? 'picture' : bars.length ? 'amounts' : rows.length ? 'table' : 'said';
  return (
    <button type="button" className={'exhibit ' + kind} onClick={onPress} aria-label={whole ? 'Close the large view' : `Show larger what came out of “${label}”`}>
      {picture ? (
        <img src={exhibit.src} alt={`What came out of “${label}”`} draggable={false} />
      ) : bars.length ? (
        <span className="grid">
          {someBars.map((b, i) => (
            <Fragment key={i}>
              <span className="name" title={b.label}>{b.label}</span>
              <span className="bar"><i className={b.value < 0 ? 'below' : undefined} style={{ width: `${top ? Math.round((Math.abs(b.value) / top) * 100) : 0}%` }} /></span>
              <span className="value">{b.shown}</span>
            </Fragment>
          ))}
        </span>
      ) : rows.length ? (
        <table>
          {exhibit.head && (
            <thead>
              <tr>{exhibit.head.map((c, i) => <th key={i} title={c} style={widths ? { maxWidth: widths[i] } : undefined}>{c}</th>)}</tr>
            </thead>
          )}
          <tbody>
            {someRows.map((r, i) => (
              <tr key={i}>{r.map((c, j) => <td key={j} title={c} style={widths ? { maxWidth: widths[j] } : undefined}>{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
      ) : (
        <span className="text">{exhibit.text}</span>
      )}
      {/* A picture or a table can come with a few words of its own. */}
      {whole && exhibit.text && (picture || bars.length > 0 || rows.length > 0) && <span className="text">{exhibit.text}</span>}
      {more > 0 && <span className="more">and {more} more</span>}
    </button>
  );
}

/** What one block gave out, large, over the map. Anywhere pressed closes it. */
function Large({ exhibit, label, says, onClose }: { exhibit: M.Exhibit; label: string; says: string; onClose(): void }) {
  return (
    <figure id="large" role="dialog" aria-label={`What came out of “${label}”`} onClick={onClose}>
      <ExhibitView exhibit={exhibit} label={label} onPress={onClose} whole />
      <figcaption>
        <strong>{label}</strong>
        <span>{says}</span>
      </figcaption>
    </figure>
  );
}

/** The card behind the example's tab while there is no example to play: one is being made, or can be. */
function TraceAsk(props: {
  agentName: string;
  /** making: the agent is at it. busy: it is on another task. failed: it finished without one. idle: nothing asked yet. */
  state: 'making' | 'busy' | 'failed' | 'idle';
  /** True when the agent works in a terminal of its own, where the canvas cannot follow it. */
  terminal: boolean;
  /** True when the agent is not to try things out, so nothing of the project will be run. */
  readOnly: boolean;
  /** True when there is an example already, which a new one replaces. */
  again: boolean;
  tabs: PlayTabs | null;
  onMake(): void;
  onClose(): void;
}) {
  const { agentName, state, terminal, readOnly, again, tabs, onMake, onClose } = props;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <section id="tour" className={'ask ' + state} aria-label="A real example" aria-live="polite">
      {tabs && <Tabs tabs={tabs} />}
      <div className="words">
        <strong>
          {state === 'making' && <i className="busy" aria-hidden="true" />}
          {state === 'making' ? (again ? 'Making a new example' : 'Making a real example') : 'A real example'}
        </strong>
        <p>
          {state === 'making'
            ? terminal
              ? `${agentName} has been asked in its terminal to follow one typical case through your code. It plays here when it is ready.`
              : `${agentName} is following one typical case through your code. It plays here when it is ready, usually within a minute. Your code is not changed.`
            : state === 'busy'
              ? terminal
                ? `${agentName} has a terminal open and may still be working there. An example can be made once that terminal is closed.`
                : `${agentName} is still working on another task. An example can be made when it has finished.`
              : state === 'failed'
                ? `No example came out of it. ${agentName}'s message at the top says why.`
                : `${agentName} follows one typical case through your code and plays it here. Your code is not changed.`}
          {state === 'making' && again ? ' It replaces the example there is now.' : ''}
        </p>
        {readOnly && state !== 'busy' && <span className="guess">{agentName} is set not to try things out, so it works the example out by reading your code.</span>}
      </div>
      <div className="buttons">
        {/* Where the agent works in a terminal the canvas cannot tell how it went, so asking again stays possible. */}
        {(state !== 'making' || terminal) && (
          <button
            className={state === 'making' ? undefined : 'primary'}
            type="button"
            disabled={state === 'busy'}
            onClick={onMake}
            title={state === 'busy' ? (terminal ? `${agentName} still has a terminal open` : `${agentName} is still working on the last task`) : `Starts ${agentName} on it. This uses your ${agentName} plan like any other task.`}
          >
            {state === 'making' ? 'Ask again' : state === 'failed' ? 'Try again' : 'Make the example'}
          </button>
        )}
        <button type="button" aria-label="Close" title="Close (Esc)" onClick={onClose}>
          ×
        </button>
      </div>
    </section>
  );
}

/** The caption and controls of the walk-through. */
function TourBar(props: {
  step: M.TourStep;
  at: number;
  of: number;
  playing: boolean;
  onGo(i: number, playing: boolean): void;
  onClose(): void;
  /** Tells the inside of the current block, when it has a flow of its own. */
  onDetails: (() => void) | null;
  /** The walk-through this one was opened from, to go back to. */
  up: { label: string; go(): void } | null;
  /** Asks the agent to reword the map in everyday language. */
  onPlain: (() => void) | null;
  tabs: PlayTabs | null;
  /** Set while a real example is being played: how far it can be trusted, and what can be done with it. */
  example: {
    trust: string;
    /** True when code the example passes through has changed since it was made. */
    old: boolean;
    /** How many of its steps go where the map shows no way. */
    gaps: number;
    /** Starts the agent on a new example, in place of one the code has moved on from. */
    onAgain: (() => void) | null;
    /** Puts the start of a request ready in the bar under the map, for another case than this one. */
    onOther: (() => void) | null;
    onLarge(exhibit: M.Exhibit, label: string, says: string): void;
  } | null;
}) {
  const { step, at, of, playing, onGo, onClose, onDetails, up, onPlain, tabs, example } = props;
  const last = at === of - 1;
  const shown = step.shown;
  // The first card of an example says what it is and how far to trust it.
  const opening = !!example && !shown;
  // What this block gave out, when there is something of it the card can show.
  const shows = example && shown?.exhibit && hasSomething(shown.exhibit) ? shown.exhibit : null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <section id="tour" className={example ? (shows ? 'trace' : 'trace bare') : undefined} aria-label="Walk-through" aria-live="polite">
      {tabs && <Tabs tabs={tabs} />}
      <span className="count">
        {at + 1} / {of}
      </span>
      {example && shows && <ExhibitView exhibit={shows} label={step.label} onPress={() => example.onLarge(shows, step.label, step.summary)} />}
      <div className="words">
        <strong>
          {step.label}
          {shown?.inside && <span className="inside">in “{shown.inside}”</span>}
        </strong>
        {step.summary && <p>{step.summary}</p>}
        {step.from && (
          <span className="arrives">
            {step.carries ? `It gets ${step.carries} from “${step.from}”.` : `This comes after “${step.from}”.`}
          </span>
        )}
        {opening && <span className="trust">{example.trust}</span>}
        {opening && example.old && <span className="odd">The code has changed since this example was made.</span>}
        {opening && example.gaps > 0 && (
          <span className="odd">{example.gaps === 1 ? 'At one step it goes' : `At ${example.gaps} steps it goes`} where the map shows no way.</span>
        )}
        {shown?.problem && <span className="broke">{shown.problem}</span>}
        {shown?.gap && <span className="odd">The map shows no way from “{shown.gap}” to here.</span>}
        {shown && !shown.ran && <span className="guess">Worked out by reading the code, not run.</span>}
        {shown?.exhibit?.image && !shown.exhibit.src && <span className="guess">The picture for this step could not be shown.</span>}
        {opening && example.old && example.onAgain && (
          <button className="link" type="button" onClick={example.onAgain} title="Starts the agent on a new example, made from the code as it is now. It replaces this one.">
            Make it again
          </button>
        )}
        {opening && !example.old && example.onOther && (
          <button className="link" type="button" onClick={example.onOther} title="Say in the bar under the map which case to follow instead. It replaces this example.">
            Follow a different case
          </button>
        )}
        {onPlain && (
          <button className="link" type="button" onClick={onPlain} title="Asks the agent to reword every name and explanation on this map for someone who has never programmed. The code is not changed.">
            Hard to follow? Rewrite in plain words
          </button>
        )}
      </div>
      <div className="buttons">
        <button type="button" disabled={at === 0} onClick={() => onGo(at - 1, false)}>
          Back
        </button>
        {last && !playing && !up ? (
          <button className="primary" type="button" onClick={() => onGo(0, true)}>
            Replay
          </button>
        ) : last && !playing ? (
          <button type="button" onClick={() => onGo(0, true)}>
            Replay
          </button>
        ) : (
          <button type="button" onClick={() => onGo(at, !playing)}>
            {playing ? 'Pause' : 'Resume'}
          </button>
        )}
        <button type="button" disabled={last} onClick={() => onGo(at + 1, false)}>
          Next
        </button>
        {onDetails && (
          <button className="primary into" type="button" onClick={onDetails} title="Pause here and walk through what happens inside this block">
            Details
          </button>
        )}
        {up && (
          <button
            className={last && !playing ? 'primary up' : 'up'}
            type="button"
            onClick={up.go}
            title={`Go back to ${up.label} and carry on from where you left it`}
          >
            ↑ Back up
          </button>
        )}
        <button type="button" aria-label="Close the walk-through" title="Close (Esc)" onClick={onClose}>
          ×
        </button>
      </div>
    </section>
  );
}

/** Where the block being looked into lives in the project: its folder, and how much code it holds. */
function Where({ place, onShow }: { place: M.Place; onShow: (() => void) | null }) {
  const parts = place.path.split('/');
  const short = parts.length > 3 ? '…/' + parts.slice(-2).join('/') : place.path;
  const words = (
    <>
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path d="M1.5 3.5A1 1 0 0 1 2.5 2.5H5l1 1.2h3.5a1 1 0 0 1 1 1v4.8a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1z" />
      </svg>
      <span className="path">{short}</span>
      {place.files > 0 && (
        <span className="n">
          {M.count(place.files)} code {place.files === 1 ? 'file' : 'files'}
        </span>
      )}
    </>
  );
  return onShow ? (
    <button className="where" type="button" title={`${place.path}: show it in the file list`} onClick={onShow}>
      {words}
    </button>
  ) : (
    <span className="where" title={place.path}>
      {words}
    </span>
  );
}

/** Finds a block by name anywhere in the map. */
function Find({ nodes, onPick }: { nodes: M.GraphNode[]; onPick(node: M.GraphNode): void }) {
  const [text, setText] = useState('');
  const words = text.trim().toLowerCase();
  const hits = words ? nodes.filter((n) => n.label.toLowerCase().includes(words)).slice(0, 8) : [];
  const pick = (n: M.GraphNode) => {
    setText('');
    onPick(n);
  };
  return (
    <div id="find">
      <input
        type="text"
        value={text}
        placeholder="Find a block"
        aria-label="Find a block"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && hits[0]) pick(hits[0]);
          if (e.key === 'Escape') setText('');
        }}
      />
      {words && (
        <ul role="listbox" aria-label="Blocks found">
          {hits.map((n) => (
            <li key={n.id}>
              <button type="button" role="option" aria-selected="false" onClick={() => pick(n)}>
                {n.label}
              </button>
            </li>
          ))}
          {!hits.length && <li className="none">No block with that name</li>}
        </ul>
      )}
    </div>
  );
}

function Empty({ state, agentName, onSketch, onMore }: { state: CanvasState; agentName: string | null; onSketch(): void; onMore(): void }) {
  const [task, setTask] = useState('');
  const hasCode = state.sourceCount > 0;
  const build = () => {
    if (!task.trim()) return;
    post({ type: 'runAgent', task: 'build', text: task.trim() });
    setTask('');
  };
  // A project that starts here can be seen as a plan before any of it is built.
  const plan = () => {
    if (!task.trim()) return;
    post({ type: 'plan', text: task.trim(), inside: null });
    setTask('');
  };

  if (state.hasGraph) {
    return (
      <div id="empty">
        <h2>The map is empty</h2>
        <p>Ask your coding agent to plan or build something. Blocks appear here as it works.</p>
      </div>
    );
  }

  if (!agentName) {
    return (
      <div id="empty">
        <h2>No map yet</h2>
        <p>
          The canvas works with Claude Code or Codex, and neither was found on this computer. Install one and reopen
          the canvas. To use another agent, copy the request and paste it there.
        </p>
        <div className="row">
          {(['claude', 'codex'] as const).map((agent) => (
            <button key={agent} className="primary" type="button" onClick={() => post({ type: 'getAgent', agent })}>
              Get {M.AGENT_LABEL[agent]}
            </button>
          ))}
          <button type="button" onClick={() => post({ type: 'runAgent', task: 'map' })}>
            Copy the request
          </button>
          <button type="button" onClick={() => post({ type: 'createExample' })}>
            Try the example map
          </button>
        </div>
      </div>
    );
  }

  const waiting = state.agentRunning;
  return (
    <div id="empty">
      <h2>{waiting ? `${agentName} is working` : 'No map yet'}</h2>
      {waiting ? (
        <p>
          Blocks appear here as soon as {agentName} writes the map.
          {state.activity?.running
            ? ' Its progress is shown above.'
            : ' It is running in the terminal below and may be waiting there for your permission.'}
        </p>
      ) : (
        <p>
          {state.sourceCount > M.BIG_PROJECT
            ? `This project has ${M.count(state.sourceCount)} source files, too many to draw in one go. ${agentName} draws the main parts first. Then you open any part to have its inside drawn. It will not change your code.`
            : hasCode
            ? `This project has ${plural(state.sourceCount, 'source file')}. ${agentName} can read them and draw the map. It will not change your code.`
            : `This project has no code yet. Describe what you want, or sketch it as blocks. With “Plan it first”, ${agentName} shows its plan here and builds nothing until you agree.`}
        </p>
      )}
      {hasCode && !waiting && (
        <div className="row">
          <button className="primary" type="button" onClick={() => post({ type: 'runAgent', task: 'map' })}>
            Map this project
          </button>
        </div>
      )}
      <div className="build">
        <textarea
          rows={3}
          value={task}
          onChange={(e) => setTask(e.target.value)}
          aria-label="What should the agent build"
          placeholder={
            hasCode
              ? 'Or describe something to build or change.'
              : 'For example: a model that tells cats from dogs in camera frames and opens the right pet door.'
          }
        />
        <div className="who">
          <Pickers state={state} onMore={onMore} />
        </div>
        <div className="row">
          {!hasCode && (
            <button className="primary" type="button" disabled={!task.trim() || waiting} onClick={plan}>
              Plan it first
            </button>
          )}
          <button className={hasCode && waiting ? 'primary' : undefined} type="button" disabled={!task.trim()} onClick={build}>
            Build with {agentName}
          </button>
          {!hasCode && (
            <button type="button" disabled={waiting} onClick={onSketch} title="Start from a blank canvas: draw the parts you have in mind and connect them">
              Sketch it myself
            </button>
          )}
        </div>
      </div>
      <p className="small">
        {!state.background
          ? `${agentName} works in a VS Code terminal, with your own ${agentName} settings.`
          : `${agentName} works in the background: it reads and edits files in this folder${state.settings.letAgentTry === 'yes' ? ', and tries what it builds there with no internet' : ''}.`}{' '}
        <button className="link" type="button" onClick={() => post({ type: 'createExample' })}>
          Try the example map
        </button>{' '}
        instead.
      </p>
    </div>
  );
}
