// Execution indexes are scoped to a single run. Editors mutate connections in place.
export function indexWorkflow(workflow, { strict = false } = {}) {
  const nodes = new Map(), incoming = new Map(), outgoing = new Map();
  for (const node of workflow?.nodes || []) {
    if (!node?.id || nodes.has(node.id)) throw new Error('工作流节点编号缺失或重复');
    nodes.set(node.id, node);
    incoming.set(node.id, []);
    outgoing.set(node.id, []);
  }
  for (const { source, target } of workflow?.edges || []) {
    if (!nodes.has(source) || !nodes.has(target)) {
      if (strict) throw new Error('工作流存在无效连线');
      continue;
    }
    incoming.get(target).push(source);
    outgoing.get(source).push(target);
  }
  return { nodes, incoming, outgoing };
}

export function checkConnection(workflow, source, target, name = '工作流') {
  const reject = reason => ({ ok: false, reason });
  if (!workflow || !source || !target) return reject('连接端点无效');
  if (source === target) return reject('节点不能连接到自身');
  const { nodes, outgoing } = indexWorkflow(workflow);
  if (!nodes.has(source) || !nodes.has(target)) return reject('节点不存在');
  if (outgoing.get(source).includes(target)) return reject('这两个节点之间已存在连线');
  const stack = [target], visited = new Set();
  while (stack.length) {
    const id = stack.pop();
    if (id === source) return reject('连线会造成' + name + '循环，已阻止');
    if (visited.has(id)) continue;
    visited.add(id);
    for (const next of outgoing.get(id)) stack.push(next);
  }
  return { ok: true, reason: '' };
}

// Min-heap with FIFO tie breaking preserves the old spatial order without
// sorting the entire ready queue on each insertion.
export function compileWorkflow(workflow, name = '工作流') {
  const index = indexWorkflow(workflow);
  const { nodes, incoming, outgoing } = index;
  const ready = [], pending = new Map(), ordered = [];
  let counter = 0;
  const before = (a, b) => ((a.node.x - b.node.x) || (a.node.y - b.node.y) || a.seq - b.seq) < 0;
  function push(node) {
    const item = { node, seq: counter++ };
    let i = ready.length;
    while (i > 0 && before(item, ready[(i-1) >> 1])) {
      ready[i] = ready[(i-1) >> 1];
      i = (i-1) >> 1;
    }
    ready[i] = item;
  }
  for (const [id, sources] of incoming) {
    pending.set(id, sources.length);
    if (!sources.length) push(nodes.get(id));
  }
  while (ready.length) {
    const { node } = ready[0], tail = ready.pop();
    if (ready.length) {
      let i = 0;
      while (2*i + 1 < ready.length) {
        let child = 2*i + 1;
        if (child + 1 < ready.length && before(ready[child+1], ready[child])) child++;
        if (!before(ready[child], tail)) break;
        ready[i] = ready[child];
        i = child;
      }
      ready[i] = tail;
    }
    ordered.push(node);
    for (const next of outgoing.get(node.id)) {
      const left = pending.get(next) - 1;
      pending.set(next, left);
      if (!left) push(nodes.get(next));
    }
  }
  if (ordered.length !== nodes.size) throw new Error(name + '存在循环连接，请先断开回环连线');
  return { ...index, ordered };
}

// A plan can be a full media DAG or the ancestors of a selected output.
// A late network response after cancellation must never start another node.
export async function executeSteps(plan, run, { signal, onStatus, name = '工作流' } = {}) {
  function check() {
    if (signal?.aborted) throw signal.reason || new DOMException(name + '执行已取消', 'AbortError');
  }
  for (const step of plan) {
    check();
    const node = step.id ? step : step.node;
    onStatus?.(node.id, 'running', node.label);
    try {
      const detail = await run(step);
      check();
      onStatus?.(node.id, 'done', detail);
    } catch (error) {
      if (!signal?.aborted) onStatus?.(node.id, 'error', error.message);
      throw error;
    }
  }
}

export function copyWorkflowGraph(source) {
  const ids = new Map();
  const nodes = source.nodes.map((node, index) => {
    const id = node.type.split('-')[0] + '-' + (index + 1) + '-' + Math.random().toString(36).slice(2, 6);
    ids.set(node.id, id);
    return { ...structuredClone(node), id };
  });
  const edges = [];
  for (const edge of source.edges) {
    const from = ids.get(edge.source), to = ids.get(edge.target);
    if (from && to) edges.push({ id: 'e-' + from + '-' + to, source: from, target: to,
      ...(edge.label && { label: edge.label }) });
  }
  return { nodes, edges };
}
