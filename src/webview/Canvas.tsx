import { createContext, memo, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  MiniMap,
  NodeToolbar,
  Position,
  ReactFlow,
  useConnection,
  useInternalNode,
  useNodes,
  useReactFlow,
} from '@xyflow/react';
import type { ColorMode, Edge, EdgeProps, InternalNode, Node, NodeProps, OnNodesChange, ReactFlowInstance } from '@xyflow/react';
import * as M from '../shared/model.ts';
import type { Box, CheckMark, Layout, LevelView, Place, Point, Route, Stub, ViewEdge, ViewNode } from '../shared/model.ts';
import type { Selection } from './App.tsx';

type BlockNode = Node<{ node: ViewNode; fresh: boolean; touched: boolean; working: boolean; lit: boolean; tipAbove: boolean }, 'block'>;
type StubNode = Node<{ stub: Stub }, 'stub'>;
/** A block opened in place, drawn as a frame around the blocks inside it. */
type FrameNode = Node<{ node: ViewNode }, 'frame'>;
type FlowNode = BlockNode | StubNode | FrameNode;
/** `quiet` is set when so many lines are only asked for that naming them all unasked would crowd the picture. */
type FlowEdge = Edge<{ edge: ViewEdge; quiet?: boolean }, 'flow'>;

interface Props {
  view: LevelView;
  pos: Layout;
  /** Laid-out courses for the connections whose ends have not been dragged. */
  routes: Record<string, Route>;
  /** Where the frame of each opened block goes. */
  frames: Record<string, Box>;
  /** The blocks on the main row, in the order they are read. */
  row: string[];
  sel: Selection;
  fresh: ReadonlySet<string>;
  /** Blocks the agent's last task changed. */
  touched: ReadonlySet<string>;
  /** How each block did when it was last tried. */
  marks: Record<string, CheckMark>;
  /** Where each block's code lives and how much of it there is. */
  places: Record<string, Place>;
  /** What to say on each block that was not found in the code, or that has such a block inside it. */
  alerts: Record<string, string>;
  /** Blocks the agent is reading or writing right now. */
  working: ReadonlySet<string>;
  /** The block where a run starts, while its button above the map is pointed at. */
  lit: ReadonlySet<string>;
  /** The walk-through step to show, or null. */
  play: Playing | null;
  /** True while blocks are placed automatically and cannot be dragged. */
  locked: boolean;
  /** What the legend calls the dashed blocks on screen: a sketch, a suggestion, or requests. */
  drawnAs: string;
  /** Changes whenever the view should be re-fitted: on entering a level and after Tidy. */
  fitKey: number;
  /** Changes when the space around the diagram changes; it is re-fitted only if the user has not moved the view. */
  softFitKey: number;
  /** The block just opened in place. If the whole diagram would be too small to read, the view goes to it instead. */
  fitTo: string | null;
  /** Show every connection's label, not only the ones being pointed at. */
  labels: boolean;
  onSelect(sel: Selection): void;
  /** Show a block's inner blocks in place, or put them away again. */
  onExpand(id: string, open: boolean): void;
  /** Go into a block, so its inner blocks fill the canvas. */
  onOpen(id: string): void;
  onMove(id: string, p: Point): void;
  onConnect(from: string, to: string): void;
}

/** Below this zoom the names on the blocks are too small to read comfortably. */
const READABLE_ZOOM = 0.62;
/** Below this the whole map is not worth showing at once: it opens at a readable size with an overview. */
const CROWDED_ZOOM = 0.45;

/** How much of the bottom of the map is taken by the bar that lies over it, for what is fitted to stay clear of it. */
function roomBelow(pane: DOMRect): number {
  const tops = [...document.querySelectorAll('#ask, #ask #next, #proposal, #sketch')]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.height > 0)
    .map((r) => r.top);
  const top = Math.min(...tops);
  return Number.isFinite(top) && top > pane.top + pane.height / 2 ? Math.round(pane.bottom - top) + 12 : 40;
}

/** How far down the run buttons along the top of the map reach, from the top of the map; 0 when there are none. */
function runsBottom(pane: DOMRect): number {
  const r = document.getElementById('runs')?.getBoundingClientRect();
  return r && r.height > 0 ? Math.max(0, Math.round(r.bottom - pane.top)) : 0;
}

/** How much of the top of the map is kept clear when the diagram is fitted: more when the run buttons lie over it. */
function roomAbove(pane: DOMRect): number {
  const bottom = runsBottom(pane);
  return bottom ? bottom + 16 : 40;
}

/** True when a block is wholly on screen, clear of the bars along the top and the bottom. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function inSight(flow: ReactFlowInstance<any, any>, id: string): boolean {
  const pane = document.querySelector('.react-flow')?.getBoundingClientRect();
  if (!pane || !flow.getNode(id)) return false;
  const box = flow.getNodesBounds([id]);
  const at = flow.getViewport();
  const left = box.x * at.zoom + at.x;
  const top = box.y * at.zoom + at.y;
  return left >= 0 && top >= runsBottom(pane) && left + box.width * at.zoom <= pane.width && top + box.height * at.zoom <= pane.height - roomBelow(pane) + 12;
}

const SelectEdge = createContext<(id: string) => void>(() => {});
/** The laid-out positions and routes, so a connection can tell whether its ends are still in place. */
const Arranged = createContext<{ pos: Layout; frames: Record<string, Box>; routes: Record<string, Route> }>({ pos: {}, frames: {}, routes: {} });
/** The block the pointer is on or that is selected, with everything directly connected to it. */
/** The step of the walk-through being shown, if one is playing. */
export interface Playing {
  node: string;
  edge: string | null;
  /** Blocks and connections already told. */
  seen: ReadonlySet<string>;
  seenEdges: ReadonlySet<string>;
  step: number;
  /** With a real example: the picture that arrives along the connection, when the step before gave one out. */
  carried?: string;
  /** True when the example goes against the arrow of its connection. */
  back?: boolean;
  /** True when the running code failed at this block. */
  failed?: boolean;
}
const Play = createContext<Playing | null>(null);

/** How each block did when the agent last tried the system. */
const Marks = createContext<Record<string, CheckMark>>({});
/** Where each block's code lives and how much of it there is. */
const Places = createContext<Record<string, Place>>({});
/** For each block the canvas could not find in the code: why, in a sentence. */
const Alerts = createContext<Record<string, string>>({});

const Focus = createContext<{ id: string; near: ReadonlySet<string>; fade: boolean; many: boolean } | null>(null);
/**
 * Links to parts outside the level that are not on the main flow. They are kept out of the picture,
 * so that a level shows its own blocks and the way through them, until a block they belong to is pointed at.
 */
const Aside = createContext<ReadonlySet<string>>(new Set());
/** Pointing at a block with more connections than this names only the ones on the main flow: the rest would pile up. */
const MANY_LINKS = 4;
/** Up to this many lines that are only asked for name themselves unasked; a bigger plan names them on pointing. */
const FEW_DRAWN = 4;

const ICONS: Record<string, React.ReactNode> = {
  input: <path d="M2 8h7M6.5 5.5 9 8l-2.5 2.5M9 3h4v10H9" />,
  output: <path d="M7 8h7M11.5 5.5 14 8l-2.5 2.5M7 3H3v10h4" />,
  process: (
    <>
      <circle cx="8" cy="8" r="2.5" />
      <path d="M8 2v2M8 12v2M2 8h2M12 8h2M3.8 3.8l1.4 1.4M10.8 10.8l1.4 1.4M3.8 12.2l1.4-1.4M10.8 5.2l1.4-1.4" />
    </>
  ),
  model: (
    <>
      <circle cx="3.5" cy="8" r="1.8" />
      <circle cx="12.5" cy="4" r="1.8" />
      <circle cx="12.5" cy="12" r="1.8" />
      <path d="M5.2 7.3 10.8 4.7M5.2 8.7l5.6 2.6" />
    </>
  ),
  store: (
    <>
      <ellipse cx="8" cy="4" rx="5" ry="2" />
      <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
    </>
  ),
  service: (
    <>
      <rect x="2.5" y="3" width="11" height="4" rx="1" />
      <rect x="2.5" y="9" width="11" height="4" rx="1" />
      <path d="M5 5h.01M5 11h.01" />
    </>
  ),
  ui: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M2 6h12" />
    </>
  ),
  external: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M2 8h12M8 2c2.2 2 2.2 10 0 12M8 2c-2.2 2-2.2 10 0 12" />
    </>
  ),
  many: (
    <>
      <rect x="2" y="6" width="9" height="8" rx="1.5" />
      <path d="M4.5 4h7A1.5 1.5 0 0 1 13 5.5v6M7 2h6.5A1.5 1.5 0 0 1 15 3.5V9" />
    </>
  ),
  block: <rect x="3" y="3" width="10" height="10" rx="2" />,
};

function KindIcon({ kind }: { kind: string }) {
  return (
    <svg className="node-icon" viewBox="0 0 16 16" aria-hidden="true">
      {ICONS[kind] ?? ICONS.block}
    </svg>
  );
}

const STATUS_TEXT = { built: 'Built', building: 'Building', planned: 'Planned' };

/** What kind of part a block is, said without jargon. */
const KIND_TEXT: Record<string, string> = {
  input: 'Where things come in',
  output: 'Where results go',
  process: 'A step that does some work',
  model: 'An AI part',
  store: 'A place where things are kept',
  service: 'Works in the background',
  ui: 'Something you see and use',
  external: 'An outside helper',
  many: 'Many parts built the same way',
};
export function kindText(n: ViewNode): string {
  return KIND_TEXT[(n.kind || '').toLowerCase()] ?? (n.kind || 'A part');
}

export function statusText(n: ViewNode): string {
  if (n.requested) return n.requestState === 'sent' ? 'Waiting for agent' : M.fromPlan(n.requestId) ? 'Suggested, not built yet' : 'Drawn by you, not built yet';
  return STATUS_TEXT[n.status];
}

/** What the pointer is on, and whether every connection label is on show. */
const Pointer = createContext<{ node: string | null; edge: string | null; labels: boolean }>({ node: null, edge: null, labels: false });

const Block = memo(function Block({ id, data, selected }: NodeProps<BlockNode>) {
  const n = data.node;
  // While the user drags a connection, the whole block is the drop target.
  const connectingFrom = useConnection((c) => (c.inProgress ? c.fromNode.id : null));
  const focus = useContext(Focus);
  const pointer = useContext(Pointer);
  const kind = (n.kind || 'block').toLowerCase();
  const classes = ['vc-node', 'status-' + n.status, 'kind-' + (kind in ICONS ? kind : 'block')];
  const play = useContext(Play);
  if (play ? play.node !== id && !play.seen.has(id) : focus?.fade && focus.id !== id && !focus.near.has(id)) classes.push('dim');
  if (play?.node === id) classes.push('playing');
  if (play?.node === id && play.failed) classes.push('failed');
  if (n.childCount) classes.push('has-inside');
  if (n.requested) classes.push('requested');
  // A block the user drew keeps its connecting dot in view: it is how a sketch gets its lines.
  if (n.requested && n.requestState !== 'sent' && !M.fromPlan(n.requestId)) classes.push('sketched');
  if (n.removing) classes.push('removing');
  if (selected) classes.push('selected');
  if (data.fresh) classes.push('fresh');
  if (data.touched) classes.push('touched');
  if (data.working) classes.push('working');
  if (data.lit) classes.push('lit');
  const mark = useContext(Marks)[id];
  if (mark?.result === 'broken') classes.push('check-broken');
  // A big part with nothing drawn inside it yet: it can be opened further.
  const place = useContext(Places)[id];
  const more = M.undrawn(n, n.childCount, place?.files);
  if (more) classes.push('deeper');
  const holds = place?.files ? `${M.count(place.files)} code ${place.files === 1 ? 'file' : 'files'}` : '';
  const tried = !mark ? '' : mark.result === 'works' ? 'Tried, and it works' : mark.broken.includes(id) ? 'Tried, and it did not work' : 'A part inside did not work when tried';
  const drift = n.missing.length ? 'A file this block lists is missing' : n.changed.length ? 'Its code changed after the map was updated' : '';
  // Held against the code and not found there. It shares the one "!" with a file that is gone: the map says something the code does not have.
  const lost = useContext(Alerts)[id] ?? '';
  // Code that only changed since is the everyday state of a project worked on outside the canvas: a quiet mark, not a warning.
  const alert = n.missing.length ? drift : lost;
  const moved = !alert && n.changed.length > 0;
  const asks = `${n.prompts} request${n.prompts === 1 ? '' : 's'} for the agent`;
  return (
    <div className={classes.join(' ')} data-id={id}>
      <Handle
        type="target"
        position={Position.Left}
        isConnectableStart={false}
        className={'vc-drop' + (connectingFrom && connectingFrom !== id ? ' active' : '')}
      />
      <KindIcon kind={kind} />
      <div className="node-label">{n.label}</div>
      {/* One mark says how far the block is: planned, building, built, or, once it has been tried, works or did not work. */}
      {mark ? (
        <i className={'node-status check ' + mark.result} role="img" aria-label={tried}>
          <svg viewBox="0 0 12 12" aria-hidden="true">
            {mark.result === 'works' ? <path d="M2 6.5 4.8 9.3 10 3" /> : <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />}
          </svg>
        </i>
      ) : (
        <i className="node-status" role="img" aria-label={statusText(n)} />
      )}
      <div className="node-badges">
        {n.childCount > 0 && (
          <span className="inside" aria-label={`${n.childCount} blocks inside`}>
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <rect x="1.5" y="3.5" width="7" height="7" rx="1.5" />
              <path d="M4 1.5h5A1.5 1.5 0 0 1 10.5 3v5" />
            </svg>
            {n.childCount}
          </span>
        )}
        {more && (
          <span className="more" aria-label={`Its inside is not drawn yet${holds ? `: ${holds}` : ''}`}>
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M1.5 3.5A1 1 0 0 1 2.5 2.5H5l1 1.2h3.5a1 1 0 0 1 1 1v4.8a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1z" />
            </svg>
            {place?.files ? M.count(place.files) : ''}
          </span>
        )}
        {data.touched && (
          <span className="touched" aria-label="Changed by the last task">
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2 10l.6-2.6L8.3 1.7l2 2-5.7 5.7L2 10z" />
            </svg>
          </span>
        )}
        {alert && (
          <span className="alert" aria-label={alert.replace(/\.$/, '')}>
            !
          </span>
        )}
        {moved && (
          <span className="changed" aria-label={drift}>
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M9.9 6.6A4 4 0 1 1 8.8 3.1" />
              <path d="M9.4 1.3v2.4H7" />
            </svg>
          </span>
        )}
        {n.removing && (
          <span className="alert" aria-label="You asked to remove this block">
            ×
          </span>
        )}
        {n.prompts > 0 && (
          <span className="asks" aria-label={asks}>
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2 2.5h8v5.5H6l-2.5 2V8H2z" />
            </svg>
            {n.prompts}
          </span>
        )}
      </div>
      <NodeToolbar isVisible={pointer.node === id && !connectingFrom} position={data.tipAbove ? Position.Top : Position.Bottom} offset={10} className="vc-tip">
        <div className="tip-meta">
          {kindText(n)} · {data.working ? 'The agent is working here' : statusText(n)}
        </div>
        {n.summary && <div className="tip-summary">{n.summary}</div>}
        {(n.childCount > 0 || drift || lost || n.prompts > 0 || n.removing || mark || more) && (
          <ul className="tip-notes">
            {mark && <li className={'check ' + mark.result}>{tried}.{mark.note ? ' ' + mark.note : ''}</li>}
            {n.childCount > 0 && <li className="inside">{n.childCount} blocks inside. Click to open.</li>}
            {more && <li className="inside">Its inside is not drawn yet{holds ? ` (${holds})` : ''}. Click it, then “Draw what is inside”.</li>}
            {drift && <li className={moved ? 'changed' : 'alert'}>{drift}.{n.changed.length > 0 && !n.missing.length ? ' Press Update map to refresh it.' : ''}</li>}
            {lost && <li className="alert">{lost}{drift ? '' : ' Press Update map to refresh it.'}</li>}
            {n.removing && <li className="alert">You asked to remove this block.</li>}
            {n.prompts > 0 && <li className="asks">{asks}.</li>}
          </ul>
        )}
      </NodeToolbar>
      <Handle type="source" position={Position.Right} className="vc-port" title="Drag to another block to connect them" />
    </div>
  );
});

/** What a frame's buttons do. */
const FrameActions = createContext<{ collapse(id: string): void; open(id: string): void }>({ collapse() {}, open() {} });

const Frame = memo(function Frame({ id, data, selected }: NodeProps<FrameNode>) {
  const n = data.node;
  const focus = useContext(Focus);
  const actions = useContext(FrameActions);
  const kind = (n.kind || 'block').toLowerCase();
  const classes = ['vc-frame', 'vc-node-hue', 'status-' + n.status, 'kind-' + (kind in ICONS ? kind : 'block')];
  if (selected) classes.push('selected');
  void focus;
  return (
    <div className={classes.join(' ')} data-id={id}>
      <div className="frame-head">
        <KindIcon kind={kind} />
        <span className="frame-label">{n.label}</span>
        <i className="node-status" role="img" aria-label={statusText(n)} />
        <button
          type="button"
          className="nodrag nopan"
          title="Fill the canvas with what is inside this block"
          aria-label={`Open ${n.label} on its own`}
          onClick={(e) => {
            e.stopPropagation();
            actions.open(id);
          }}
        >
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M7 1.5h3.5V5M10.5 1.5 6.5 5.5M5 10.5H1.5V7M1.5 10.5l4-4" />
          </svg>
        </button>
        <button
          type="button"
          className="nodrag nopan"
          title="Close this block"
          aria-label={`Close ${n.label}`}
          onClick={(e) => {
            e.stopPropagation();
            actions.collapse(id);
          }}
        >
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2.5 6h7" />
          </svg>
        </button>
      </div>
      <Handle type="target" position={Position.Left} isConnectable={false} className="vc-hidden-handle" />
      <Handle type="source" position={Position.Right} isConnectable={false} className="vc-hidden-handle" />
    </div>
  );
});

const StubPill = memo(function StubPill({ data, selected }: NodeProps<StubNode>) {
  const s = data.stub;
  const focus = useContext(Focus);
  const play = useContext(Play);
  const pointer = useContext(Pointer);
  const dim = (play ? play.node !== s.id && !play.seen.has(s.id) : focus?.fade && !focus.near.has(s.id)) ? ' dim' : play?.node === s.id ? ' playing' : '';
  const aside = useContext(Aside).has(s.id) && !selected && !play && !pointer.labels && !focus?.near.has(s.id) ? ' aside' : '';
  return (
    <div className={'vc-stub ' + s.side + dim + aside + (selected ? ' selected' : '')} title={`${s.label} is outside this level`} aria-hidden={aside ? true : undefined}>
      <span>{s.label}</span>
      <Handle
        type={s.side === 'in' ? 'source' : 'target'}
        position={s.side === 'in' ? Position.Right : Position.Left}
        isConnectable={false}
        className="vc-hidden-handle"
      />
    </div>
  );
});

function boxOf(n: InternalNode): Box {
  return {
    x: n.internals.positionAbsolute.x,
    y: n.internals.positionAbsolute.y,
    w: n.measured.width ?? n.width ?? M.NODE_W,
    h: n.measured.height ?? n.height ?? M.NODE_H,
  };
}

const near = (p: Point | undefined, q: Point) => !!p && Math.abs(p.x - q.x) < 1 && Math.abs(p.y - q.y) < 1;

function Flow({ id, source, target, data, selected }: EdgeProps<FlowEdge>) {
  const a = useInternalNode(source);
  const b = useInternalNode(target);
  const nodes = useNodes<FlowNode>();
  const select = useContext(SelectEdge);
  const arranged = useContext(Arranged);
  const focus = useContext(Focus);
  const pointer = useContext(Pointer);
  if (!a || !b || !data) return null;
  const e = data.edge;

  // The laid-out route holds while both ends are where the layout put them; a dragged end falls back to a direct line.
  const planned = arranged.routes[id];
  const placed = (end: string) => arranged.pos[end] ?? arranged.frames[end];
  const inPlace = planned && near(placed(source), a.internals.positionAbsolute) && near(placed(target), b.internals.positionAbsolute);
  const others = () =>
    nodes.filter((n) => n.type === 'block' && n.id !== source && n.id !== target).map((n) => ({ x: n.position.x, y: n.position.y, w: M.NODE_W, h: M.NODE_H }));
  const { path, label } = inPlace ? planned : M.routeEdge(boxOf(a), boxOf(b), others());
  const labelX = label.x;
  const labelY = label.y;

  // With every label on show the layout has kept room for them; otherwise a label has to fit the gap between blocks.
  const lines = M.edgeLabelLines(e, boxOf(b).x >= boxOf(a).x, pointer.labels ? undefined : M.GAP_LABEL);
  const play = useContext(Play);
  const flowing = play?.edge === id;
  const touches = play ? flowing : focus && (focus.id === source || focus.id === target);
  const fade = play ? !flowing && !play.seenEdges.has(id) : focus?.fade;
  const classes = ['vc-wire', e.main ? 'main' : 'support'];
  const asides = useContext(Aside);
  // A side link to something outside the level is not drawn until the block it belongs to is pointed at.
  const aside = !play && !pointer.labels && !selected && !touches && (asides.has(source) || asides.has(target));
  if (aside) classes.push('aside');
  // Labels stay out of the way until they are asked for: by pointing, selecting, or the Labels switch.
  // A block with many connections names only its main ones when pointed at.
  const named = !!touches && (play || !focus?.many || e.main);
  // A line that is only asked for names itself unasked, so a suggestion can be read at a glance: but only
  // where the name has room, and only while there are few such lines. A whole plan stays as calm as a built map.
  const A = boxOf(a);
  const B = boxOf(b);
  const across = Math.max(B.x - (A.x + A.w), A.x - (B.x + B.w));
  const down = Math.max(B.y - (A.y + A.h), A.y - (B.y + B.h));
  const roomy = across >= Math.max(0, ...lines.map((l) => l.length)) * 6.2 + 22 || down >= lines.length * 18 + 14;
  // A picture on its way along the line says what the line carries better than its name would, and needs the room.
  const carrying = flowing && !!play?.carried;
  const showLabel = !aside && !carrying && (pointer.labels || selected || named || pointer.edge === id || (e.requested && !data.quiet && roomy) || e.removing);
  if (pointer.edge === id) classes.push('hot');
  if (e.requested) classes.push('requested');
  if (e.removing) classes.push('removing');
  if (selected) classes.push('selected');
  if (touches) classes.push('hot');
  else if (fade) classes.push('dim');
  if (flowing) classes.push('flowing');
  const state = (selected ? ' selected' : '') + (touches ? ' hot' : fade ? ' dim' : '');
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        className={classes.join(' ')}
        markerEnd="url(#vc-arrow)"
        markerStart={e.both ? 'url(#vc-arrow)' : undefined}
        interactionWidth={aside ? 0 : 16}
      />
      {/* What travels along the line: a dot, or with a real example the picture the block before gave out. */}
      {flowing && !play!.carried && <circle key={play!.step} className={'vc-dot' + (play!.back ? ' back' : '')} r={6} style={{ offsetPath: `path("${path}")` }} />}
      {flowing && play!.carried && (
        <g key={play!.step} className={'vc-parcel' + (play!.back ? ' back' : '')} style={{ offsetPath: `path("${path}")` }}>
          <rect x={-24} y={-24} width={48} height={48} rx={10} />
          <image href={play!.carried} x={-21} y={-21} width={42} height={42} preserveAspectRatio="xMidYMid slice" />
        </g>
      )}
      {lines.length > 0 && showLabel && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className={'vc-wire-label nodrag nopan' + state + (pointer.labels ? '' : ' passive')}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            title={[e.label, e.backLabel].filter(Boolean).join(' / ')}
            onClick={() => select(id)}
          >
            {lines.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const nodeTypes = { block: Block, stub: StubPill, frame: Frame };
const edgeTypes = { flow: Flow };

function useColorMode(): ColorMode {
  const read = (): ColorMode => (document.body.classList.contains('vscode-light') ? 'light' : 'dark');
  const [mode, setMode] = useState<ColorMode>(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setMode(read()));
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  return mode;
}

export function Canvas({ view, pos, routes, frames, row, sel, fresh, touched, marks, places, alerts, working, lit, play, locked, drawnAs, fitKey, softFitKey, fitTo, labels, onSelect, onExpand, onOpen, onMove, onConnect }: Props) {
  const flow = useReactFlow<FlowNode, FlowEdge>();
  const colorMode = useColorMode();

  // Blocks are laid out afresh while any block is opened in place, so they are not dragged then.
  const anyOpen = locked || view.nodes.some((n) => n.expanded);
  // The note shown while pointing at a block goes below it, unless more of its neighbours stand there than above it.
  const tipAbove = useMemo(() => {
    const boxes = [
      ...view.nodes.filter((n) => !n.expanded && pos[n.id]).map((n) => ({ id: n.id, ...pos[n.id], w: M.NODE_W, h: M.NODE_H })),
      ...view.stubs.filter((s) => pos[s.id]).map((s) => ({ id: s.id, ...pos[s.id], w: M.STUB_W, h: M.STUB_H })),
    ];
    const out = new Set<string>();
    for (const b of boxes) {
      const near = (top: number) => boxes.filter((o) => o.id !== b.id && o.x < b.x + b.w + 26 && o.x + o.w > b.x - 26 && o.y < top + 130 && o.y + o.h > top).length;
      if (near(b.y - 136) < near(b.y + b.h + 6)) out.add(b.id);
    }
    return out;
  }, [view, pos]);
  const fromProps = useMemo<FlowNode[]>(
    () => [
      ...view.nodes
        .filter((n) => n.expanded && frames[n.id])
        .map(
          (n): FrameNode => ({
            id: n.id,
            type: 'frame',
            position: { x: frames[n.id].x, y: frames[n.id].y },
            data: { node: n },
            width: frames[n.id].w,
            height: frames[n.id].h,
            draggable: false,
            // Behind the blocks inside it; only its title bar takes the pointer.
            zIndex: -1,
            style: { pointerEvents: 'none' },
            selected: sel?.type === 'node' && sel.id === n.id,
          })
        ),
      ...view.nodes.filter((n) => !n.expanded).map(
        (n): BlockNode => ({
          id: n.id,
          type: 'block',
          position: pos[n.id],
          data: { node: n, fresh: fresh.has(n.id), touched: touched.has(n.id), working: working.has(n.id), lit: lit.has(n.id), tipAbove: tipAbove.has(n.id) },
          width: M.NODE_W,
          height: M.NODE_H,
          draggable: !anyOpen,
          selected: sel?.type === 'node' && sel.id === n.id,
        })
      ),
      ...view.stubs.map(
        (s): StubNode => ({
          id: s.id,
          type: 'stub',
          position: pos[s.id],
          data: { stub: s },
          width: M.STUB_W,
          height: M.STUB_H,
          draggable: false,
          selected: sel?.type === 'stub' && sel.id === s.id,
        })
      ),
    ],
    [view, pos, frames, sel, fresh, touched, working, lit, anyOpen, tipAbove]
  );

  // React Flow owns positions while a block is being dragged; everything else comes from props.
  const [nodes, setNodes] = useState<FlowNode[]>(fromProps);
  useEffect(() => setNodes(fromProps), [fromProps]);
  const onNodesChange: OnNodesChange<FlowNode> = (changes) => setNodes((old) => changes.applyTo(old));

  const edges = useMemo<FlowEdge[]>(() => {
    const quiet = view.edges.filter((e) => e.requested).length > FEW_DRAWN;
    return view.edges.map((e) => ({
      id: e.id,
      source: e.from,
      target: e.to,
      type: 'flow',
      data: { edge: e, quiet },
      selected: sel?.type === 'edge' && sel.id === e.id,
    }));
  }, [view, sel]);

  const quietUntil = useRef(0);
  /** True when the whole diagram does not fit at a readable size, so an overview is shown. */
  const [crowded, setCrowded] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  // True once the user has panned or zoomed since the diagram was last fitted to the window.
  const userMoved = useRef(false);
  const fitToRef = useRef(fitTo);
  fitToRef.current = fitTo;
  const rowRef = useRef(row);
  rowRef.current = row;
  // The blocks the user is drawing by hand on this level, in the order they were drawn.
  const drawnRef = useRef<string[]>([]);
  drawnRef.current = view.nodes.filter((n) => n.requested && n.requestState !== 'sent' && !M.fromPlan(n.requestId)).map((n) => n.id);
  // Fits the whole diagram, unless that would make it too small to read and a block was just opened:
  // then the view goes to that block.
  const playingRef = useRef(false);
  playingRef.current = !!play?.node;
  const fit = (force = false) => {
    // While the walk-through holds a block in the middle, nothing else moves the view.
    if (playingRef.current && !force) return;
    const target = fitToRef.current;
    const pane = document.querySelector('.react-flow')?.getBoundingClientRect();
    // The bar along the bottom lies over the map, and the run buttons along the top: the middle of what can be seen moves with them.
    const below = pane ? roomBelow(pane) : 40;
    const above = pane ? roomAbove(pane) : 40;
    const lift = (below - above) / 2;
    const all = flow.getNodesBounds(flow.getNodes());
    const zoomForAll = pane && all.width ? Math.min((pane.width - 80) / all.width, (pane.height - above - below) / all.height) : 1;
    if (target && flow.getNode(target) && zoomForAll < READABLE_ZOOM) {
      // Centred on the opened block, at a zoom that still shows what is around it.
      const box = flow.getNodesBounds([target]);
      const zoom = Math.min(0.8, Math.max(READABLE_ZOOM, Math.min(1, (pane!.width - 80) / box.width, (pane!.height - above - below) / box.height) * 0.7));
      flow.setCenter(box.x + box.width / 2, box.y + box.height / 2 + lift / zoom, { zoom, duration: 200 });
    } else if (zoomForAll < CROWDED_ZOOM && drawnRef.current.some((id) => flow.getNode(id))) {
      // Too big to read as a whole, and the user is drawing blocks of their own here: the view stays with
      // those, so that none is left out of sight or under the bar. All of them when they fit at a size
      // that reads, the one drawn last when they do not.
      const drawn = drawnRef.current.filter((id) => flow.getNode(id));
      let box = flow.getNodesBounds(drawn);
      if (box.width * READABLE_ZOOM > pane!.width - 80 || box.height * READABLE_ZOOM > pane!.height - above - below) box = flow.getNodesBounds([drawn[drawn.length - 1]]);
      flow.setCenter(box.x + box.width / 2, box.y + box.height / 2 + lift / READABLE_ZOOM, { zoom: READABLE_ZOOM, duration: 150 });
    } else if (zoomForAll < CROWDED_ZOOM) {
      // Too big to read as a whole: start at the left end of the main row, where the story begins, at a
      // size that reads. The overview in the corner shows the rest.
      const first = rowRef.current.find((id) => flow.getNode(id));
      const start = first ? flow.getNodesBounds([first]) : all;
      flow.setViewport(
        { x: 40 - all.x * READABLE_ZOOM, y: pane!.height / 2 - lift - (start.y + start.height / 2) * READABLE_ZOOM, zoom: READABLE_ZOOM },
        { duration: 150 }
      );
    } else {
      flow.fitView({ padding: { top: `${above}px`, right: '40px', bottom: `${below}px`, left: '40px' }, maxZoom: 1, duration: 150 });
    }
    setCrowded(zoomForAll < CROWDED_ZOOM);
  };
  // When the pane changes size, as it does when code opens beside the map, the diagram is fitted to it again.
  // A view the user placed by hand is left as it is, except that a selected block pushed out of sight is brought back.
  const selRef = useRef(sel);
  selRef.current = sel;
  useEffect(() => {
    const pane = document.querySelector('.react-flow');
    if (!pane) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let size = '';
    const watch = new ResizeObserver(([entry]) => {
      const now = `${Math.round(entry.contentRect.width)}x${Math.round(entry.contentRect.height)}`;
      const first = !size;
      if (now === size) return;
      size = now;
      if (first) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!userMoved.current) return fit();
        const id = selRef.current?.type === 'node' ? selRef.current.id : null;
        if (!id || !flow.getNode(id) || inSight(flow, id)) return;
        const box = flow.getNodesBounds([id]);
        const zoom = flow.getZoom();
        const rect = pane.getBoundingClientRect();
        flow.setCenter(box.x + box.width / 2, box.y + box.height / 2 + (roomBelow(rect) - roomAbove(rect)) / 2 / zoom, { zoom, duration: 200 });
      }, 120);
    });
    watch.observe(pane);
    return () => {
      watch.disconnect();
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow]);
  useEffect(() => {
    // Wait for React Flow to take in the new blocks before fitting them.
    const timer = setTimeout(() => {
      userMoved.current = false;
      fit();
    }, 60);
    // Blocks that appear under a pointer that has not moved should not light up as if pointed at.
    quietUntil.current = Date.now() + 450;
    setHover(null);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, flow]);
  useEffect(() => {
    if (userMoved.current) return;
    const timer = setTimeout(() => fit(), 60);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [softFitKey, flow]);

  const isBlock = (id: string) => view.nodes.some((n) => n.id === id);

  // Pointing at a block brings out its connections and fades the rest. Picking a block only outlines it:
  // the picture stays as calm as it was, however many connections the block has.
  const focusId = hover;
  const focus = useMemo(() => {
    if (!focusId || !view.nodes.some((n) => n.id === focusId)) return null;
    const touching = view.edges.filter((e) => e.from === focusId || e.to === focusId);
    return { id: focusId, near: new Set(touching.flatMap((e) => [e.from, e.to])), fade: touching.length > 0, many: touching.length > MANY_LINKS };
  }, [focusId, view]);
  const asides = useMemo(() => {
    const out = new Set(view.stubs.map((s) => s.id));
    for (const e of view.edges) {
      if (!e.main && !e.requested && !e.removing) continue;
      out.delete(e.from);
      out.delete(e.to);
    }
    return out;
  }, [view]);
  const arranged = useMemo(() => ({ pos, frames, routes }), [pos, frames, routes]);
  // During the walk-through the view glides to each block in turn and holds it in the middle, large enough
  // to read, a little above centre so the caption below does not crowd it. Afterwards the whole map returns.
  const playNode = play?.node;
  const wasPlaying = useRef(false);
  useEffect(() => {
    const node = playNode && flow.getInternalNode(playNode);
    if (!node) {
      if (wasPlaying.current) fit(true);
      wasPlaying.current = false;
      return;
    }
    wasPlaying.current = true;
    const w = node.measured.width ?? M.NODE_W;
    const h = node.measured.height ?? M.NODE_H;
    const zoom = Math.min(1.15, Math.max(0.95, flow.getZoom()));
    // The run buttons along the top take some of the room above it, so it sits that much lower.
    const pane = document.querySelector('.react-flow')?.getBoundingClientRect();
    const lower = pane ? (roomAbove(pane) - 40) / 2 : 0;
    flow.setCenter(node.internals.positionAbsolute.x + w / 2, node.internals.positionAbsolute.y + h / 2 + (45 - lower) / zoom, { zoom, duration: 650 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playNode, flow]);
  const frameActions = useMemo(() => ({ collapse: (id: string) => onExpand(id, false), open: onOpen }), [onExpand, onOpen]);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const pointer = useMemo(() => ({ node: hover, edge: hoverEdge, labels }), [hover, hoverEdge, labels]);

  const has = useMemo(() => {
    const blocks = view.nodes.filter((n) => !n.expanded);
    const plain = blocks.filter((n) => !n.requested && !marks[n.id]);
    return {
      built: plain.some((n) => n.status === 'built'),
      building: plain.some((n) => n.status === 'building'),
      planned: plain.some((n) => n.status === 'planned'),
      works: blocks.some((n) => marks[n.id]?.result === 'works'),
      broken: blocks.some((n) => marks[n.id]?.result === 'broken'),
      deeper: blocks.some((n) => M.undrawn(n, n.childCount, places[n.id]?.files)),
      main: view.edges.some((e) => e.main),
      support: view.edges.some((e) => !e.main && !e.requested),
      requested: view.nodes.some((n) => n.requested) || view.edges.some((e) => e.requested),
    };
  }, [view, marks, places]);

  return (
    <SelectEdge.Provider value={(id) => onSelect({ type: 'edge', id })}>
      <Arranged.Provider value={arranged}>
      <Aside.Provider value={asides}>
      <Focus.Provider value={play ? null : focus}>
      <Play.Provider value={play}>
      <Pointer.Provider value={pointer}>
      <FrameActions.Provider value={frameActions}>
      <Marks.Provider value={marks}>
      <Places.Provider value={places}>
      <Alerts.Provider value={alerts}>
      <svg className="vc-defs" aria-hidden="true">
        <defs>
          <marker id="vc-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
            <path d="M1 1.5 L9 5 L1 8.5 L3 5 z" fill="context-stroke" />
          </marker>
        </defs>
      </svg>
      <ReactFlow<FlowNode, FlowEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        forceColorMode={colorMode}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => {
          onSelect({ type: n.type === 'stub' ? 'stub' : 'node', id: n.id });
          // Clicking a block that has blocks inside it opens it in place.
          if (n.type === 'block' && n.data.node.childCount > 0 && !n.data.node.requested) onExpand(n.id, true);
        }}
        onNodeMouseEnter={(_, n) => {
          setHoverEdge(null);
          if (n.type === 'block' && Date.now() > quietUntil.current) setHover(n.id);
        }}
        onNodeMouseLeave={() => setHover(null)}
        onNodeDragStart={() => setHover(null)}
        onNodeDragStop={(_, n) => {
          if (n.type === 'block') onMove(n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) });
        }}
        onEdgeClick={(_, e) => onSelect({ type: 'edge', id: e.id })}
        onEdgeMouseEnter={(_, e) => setHoverEdge(e.id)}
        onEdgeMouseLeave={() => setHoverEdge(null)}
        // A line that redraws under the pointer can miss its leave event, so moving onto anything else also lets go of it.
        onPaneMouseMove={() => hoverEdge && setHoverEdge(null)}
        onPaneClick={() => onSelect(null)}
        onMoveEnd={(event) => {
          if (event) userMoved.current = true;
        }}
        onConnect={(c) => {
          if (isBlock(c.source) && isBlock(c.target) && c.source !== c.target) onConnect(c.source, c.target);
        }}
        isValidConnection={(c) => c.source !== c.target && isBlock(c.target)}
        connectionRadius={0}
        panOnScroll
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        minZoom={0.2}
        maxZoom={2}
      >
        <Background gap={22} size={1.2} />
        <Controls showInteractive={false} position="bottom-right" />
        {crowded && (
          <MiniMap
            position="top-right"
            pannable
            zoomable
            ariaLabel="Overview of the whole map. Drag to move around."
            bgColor="var(--panel)"
            maskColor="rgba(0, 0, 0, 0.45)"
            nodeColor={(n) => (n.type === 'frame' ? 'transparent' : n.type === 'stub' ? 'rgba(138, 148, 166, 0.35)' : 'rgba(138, 148, 166, 0.8)')}
            nodeBorderRadius={12}
            style={{ width: 180, height: 110 }}
          />
        )}
      </ReactFlow>
      {/* The legend explains only what is on screen right now. */}
      <div id="legend" aria-label="Legend">
        {has.built && <span><i className="dot built" />Built</span>}
        {has.building && <span><i className="dot building" />Building</span>}
        {has.planned && <span><i className="dot planned" />Planned</span>}
        {has.works && <span><i className="tick works">✓</i>Tried, works</span>}
        {has.broken && <span><i className="tick broken">✕</i>Did not work</span>}
        {has.main && has.support && <span><i className="line main" />Main flow</span>}
        {has.main && has.support && <span><i className="line support" />Supporting</span>}
        {has.deeper && <span><i className="swatch deeper" />More inside, not drawn yet</span>}
        {has.requested && <span><i className="swatch requested" />{drawnAs}</span>}
        {touched.size > 0 && <span><i className="swatch touched" />Just changed</span>}
        {working.size > 0 && <span><i className="swatch working" />Being worked on</span>}
      </div>
      </Alerts.Provider>
      </Places.Provider>
      </Marks.Provider>
      </FrameActions.Provider>
      </Pointer.Provider>
      </Play.Provider>
      </Focus.Provider>
      </Aside.Provider>
      </Arranged.Provider>
    </SelectEdge.Provider>
  );
}
