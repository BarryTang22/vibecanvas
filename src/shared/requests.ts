// Building and editing the list of changes the user asks the agent for.
import type { AddNodeItem, EdgeItem, Graph, Item } from './model.ts';
import { sketchOf } from './model.ts';

export function newId(prefix: string): string {
  return prefix + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
}

export function addPrompt(items: Item[], node: string, text: string): Item[] {
  return [...items, { id: newId('r'), type: 'prompt', node, text, state: 'draft' }];
}

export function addNote(items: Item[], text: string): Item[] {
  return [...items, { id: newId('r'), type: 'note', text, state: 'draft' }];
}

export function requestRemoveNode(items: Item[], node: string): Item[] {
  if (items.some((i) => i.type === 'removeNode' && i.node === node)) return items;
  return [...items, { id: newId('r'), type: 'removeNode', node, state: 'draft' }];
}

export function requestRemoveEdge(items: Item[], from: string, to: string): Item[] {
  if (items.some((i) => i.type === 'removeEdge' && i.from === from && i.to === to)) return items;
  return [...items, { id: newId('r'), type: 'removeEdge', from, to, label: '', state: 'draft' }];
}

/** Asks for a connection unless the map or an earlier request already has it. */
export function requestEdge(graph: Graph, items: Item[], from: string, to: string): Item[] {
  if (from === to) return items;
  const exists =
    graph.edges.some((e) => e.from === from && e.to === to) ||
    items.some((i) => i.type === 'addEdge' && i.from === from && i.to === to);
  if (exists) return items;
  return [...items, { id: newId('r'), type: 'addEdge', from, to, label: '', state: 'draft' }];
}

export function requestBlock(items: Item[], parent: string | null): { items: Item[]; tempId: string } {
  const tempId = newId('new-');
  const item: AddNodeItem = { id: newId('r'), type: 'addNode', tempId, label: 'New block', summary: '', parent, state: 'draft' };
  return { items: [...items, item], tempId };
}

export function updateItem(items: Item[], id: string, patch: Partial<AddNodeItem> | Partial<EdgeItem>): Item[] {
  return items.map((i) => (i.id === id ? ({ ...i, ...patch } as Item) : i));
}

/** Removes a request, and with a requested block, the requests that only made sense with it. */
export function dropItem(items: Item[], id: string): Item[] {
  const gone = items.find((i) => i.id === id);
  let next = items.filter((i) => i.id !== id);
  if (gone && gone.type === 'addNode') {
    const temp = gone.tempId;
    next = next.filter(
      (i) => !(i.type === 'addEdge' && (i.from === temp || i.to === temp)) && !(i.type === 'addNode' && i.parent === temp)
    );
  }
  return next;
}

/** Throws the sketch away: the blocks the user drew and the connections drawn with them. Other requests stay. */
export function dropSketch(items: Item[]): Item[] {
  const sketch = sketchOf(items);
  if (!sketch) return items;
  const gone = new Set([...sketch.blocks, ...sketch.links].map((i) => i.id));
  return items.filter((i) => !gone.has(i.id));
}

/** A short title and optional detail line for a request, for the list in the side panel. */
export function describeItem(item: Item, labelOf: (id: string) => string): [string, string] {
  switch (item.type) {
    case 'prompt':
      return [`Change ${labelOf(item.node)}`, item.text];
    case 'removeNode':
      return [`Remove ${labelOf(item.node)}`, ''];
    case 'addNode':
      return [`Add block “${item.label}”`, item.summary];
    case 'addEdge':
      return [`Connect ${labelOf(item.from)} → ${labelOf(item.to)}`, item.label];
    case 'removeEdge':
      return [`Disconnect ${labelOf(item.from)} → ${labelOf(item.to)}`, ''];
    case 'note':
      return ['Note', item.text];
  }
}
