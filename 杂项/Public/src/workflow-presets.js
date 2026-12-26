// Each host provides a schema and a secret scrubber. Presets never rebind the target.
export function mediaPresets({ normalize, defaults, scrub, id, title, fallback = title }) {
  function serialize(raw, graph, label) {
    return {
      id: graph.id,
      name: String(raw.name || graph.name || label).trim().slice(0, 60) || label,
      createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString(),
      defaultBadgeColor: graph.defaultBadgeColor || '',
      nodes: scrub(graph.nodes), edges: structuredClone(graph.edges)
    };
  }
  function parse(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const graph = normalize({
      id: raw.id || id(), name: raw.name || fallback, defaultBadgeColor: raw.defaultBadgeColor,
      nodes: raw.nodes, edges: raw.edges, viewport: raw.viewport
    });
    return serialize(raw, graph, fallback);
  }
  function create(workflow, name) {
    const graph = normalize(workflow || defaults());
    return serialize({ name: name || workflow?.name || title }, { ...graph, id: id() }, title);
  }
  function apply(target, raw) {
    if (!target || !raw) return target;
    const preset = parse(raw);
    if (!preset) return target;
    target.defaultBadgeColor = preset.defaultBadgeColor;
    target.nodes = preset.nodes;
    target.edges = preset.edges;
    target.viewport = { x: 0, y: 0, zoom: 1 };
    return target;
  }
  return { parse, create, apply };
}
