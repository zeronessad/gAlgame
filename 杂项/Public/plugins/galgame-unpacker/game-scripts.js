const quoted = '"(?:[^"\\\\]|\\\\.)*"';
const say = new RegExp(`^(?:([\\w.]+)(?: +[\\w-]+)* +)?(${quoted})(?: +(?:with|nointeract)\\b.*)?$`);
const decode = value => {
  try { return JSON.parse(value); } catch { return value.slice(1, -1).replace(/\\(["nrt\\])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t' })[c] ?? c); }
};
const scalar = s => s === 'True' ? 1 : s === 'False' ? 0 : Number(s);
const literal = '(True|False|[+-]?\\d+(?:\\.\\d+)?)';
const assignment = new RegExp(`^(?:\\$|default|define) +([a-zA-Z]\\w*) *(=|\\+=|-=) *${literal}$`);
function condition(line) {
  const m = line.trim().match(new RegExp(`^(?:not +)?([a-zA-Z]\\w*)(?: *(==|!=|<=|>=|<|>) *${literal})?$`));
  if (!m) throw new Error('脚本含有当前解析器尚未支持的条件表达式');
  return { flag: m[1], op: m[2] || (line.startsWith('not ') ? '==' : '!='), value: m[3] == null ? 0 : scalar(m[3]) };
}

function indentTree(source) {
  const root = [];
  const stack = [{ indent: -1, children: root }];
  for (const raw of source.split(/\r?\n/)) {
    let line = raw.trim().replace(/("(?:[^"\\]|\\.)*")|#.*$/g, (all, string) => string || '').trimEnd();
    if (!line) continue;
    const indent = raw.match(/^\s*/)[0].replaceAll('\t', '    ').length;
    while (indent <= stack.at(-1).indent) stack.pop();
    const node = { line, indent, children: [] };
    stack.at(-1).children.push(node);
    stack.push(node);
  }
  return root;
}

function builder() {
  const nodes = [];
  const labels = new Map();
  const add = (node, nextNodeId = null) => {
    const id = `n${nodes.length + 1}`;
    nodes.push({ id, nextNodeId, ...node });
    return id;
  };
  const end = add({ sceneTitle: '终幕', endingTitle: '原作终幕', text: '本路线已结束。' });
  const lookup = label => {
    if (!labels.has(label)) throw new Error(`剧本跳转目标不存在：${label}`);
    return labels.get(label);
  };
  const anchor = (label, chapter = label) => {
    if (labels.has(label)) throw new Error(`剧本标签重复：${label}`);
    const id = add({ internal: true, chapter });
    labels.set(label, id);
    return id;
  };
  return { nodes, add, anchor, end, lookup, labels, node: id => nodes[Number(id.slice(1)) - 1] };
}

export function compileIndented(scripts, asset, warn) {
  const b = builder();
  const all = scripts.flatMap(({ path, text }) => indentTree(text).map(node => ({ ...node, path })));
  const cast = new Map();
  const images = new Map();
  const initialFlags = {};
  const labels = [];
  const characterPattern = new RegExp(`^define +([\\w.]+) *= *(?:Character|DynamicCharacter)\\( *(${quoted})`);
  for (const { line, children, path } of all) {
    const person = line.match(characterPattern);
    if (person) cast.set(person[1], decode(person[2]));
    const image = line.match(new RegExp(`^image +(.+?) *= *(${quoted})$`));
    if (image) images.set(image[1], decode(image[2]));
    const label = line.match(/^label +([\w.]+)\s*:/);
    if (label) labels.push({ id: b.anchor(label[1]), children, path });
    const set = line.match(assignment);
    if (set && !line.startsWith('$') && set[2] === '=') initialFlags[set[1]] = scalar(set[3]);
  }
  function compile(list, tail, path) {
    let next = tail;
    for (let i = list.length - 1; i >= 0; i--) {
      const { line, children } = list[i];
      let n = { internal: true };
      let m;
      if (/^(?:if|elif|else)\b.*:$/.test(line)) {
        const clauses = [list[i]];
        while (!clauses[0].line.startsWith('if ') && i > 0) {
          const prev = list[i - 1];
          if (!/^(if|elif) /.test(prev.line)) break;
          i--; clauses.unshift(prev);
        }
        n.branches = clauses.map(c => ({
          conditions: c.line === 'else:' ? [] : [condition(c.line.replace(/^(if|elif) +|:$/g, ''))],
          targetNodeId: compile(c.children, next, path)
        }));
      } else if (/^menu(?: +\w+)?:$/.test(line)) {
        const choices = [];
        const captions = [];
        for (const entry of children) {
          const option = entry.line.match(new RegExp(`^(${quoted})(?: +if +(.+?))?:$`));
          if (!option) { captions.push(entry); continue; }
          choices.push({ text: decode(option[1]), targetNodeId: compile(entry.children, next, path), conditions: option[2] ? [condition(option[2])] : [] });
        }
        if (!choices.length) throw new Error('脚本菜单缺少可解析选项');
        const caption = captions.at(-1)?.line.match(say);
        n = { text: caption ? decode(caption[2]) : '', speaker: (caption && (cast.get(caption[1]) || caption[1])) || '', choices };
      } else if ((m = line.match(/^(jump|call) +([\w.]+)(?: *\(\))?(?: +from +\w+)?$/))) {
        if (m[1] === 'jump') next = b.lookup(m[2]);
        else n.callNodeId = b.lookup(m[2]);
      } else if (/^return\b/.test(line)) {
        n.return = true;
        next = b.end;
      } else if ((m = line.match(assignment))) {
        n[m[2] === '=' ? 'flagsSet' : 'flagsDelta'] = { [m[1]]: scalar(m[3]) * (m[2] === '-=' ? -1 : 1) };
      } else if ((m = line.match(/^(scene|show|hide)\b *(.*?)(?: +at +([\w-]+))?(?: +with +.+)?$/))) {
        const [name, ...mood] = m[2].split(/\s+/);
        if (m[1] === 'scene') {
          n.bg = m[2] ? asset(images.get(m[2]) || m[2], 'bg', path) || '' : '';
          n.sprites = [];
          n.sceneTitle = m[2];
        } else {
          n.sprite = { characterKey: cast.get(name) || name, expression: mood.join(' '), position: m[3] || '', hide: m[1] === 'hide' };
          if (!n.sprite.hide) n.sprite.src = asset(images.get(m[2]) || m[2], 'portrait', path);
        }
      } else if ((m = line.match(new RegExp(`^(?:play +(music|sound) +|voice +)(${quoted})(?: +.*)?$`)))) {
        const sound = asset(decode(m[2]), m[1] === 'music' ? 'bgm' : m[1] === 'sound' ? 'sfx' : 'voice', path);
        n[m[1] === 'music' ? 'bgm' : m[1] === 'sound' ? 'sfx' : 'voice'] = sound;
      } else if ((m = line.match(/^stop +(music|sound)\b/))) {
        n[m[1] === 'music' ? 'bgm' : 'sfx'] = '';
      } else if ((m = line.match(say))) {
        n = { speaker: cast.get(m[1]) || m[1] || '', text: decode(m[2]) };
      } else {
        if (!/^(with|pass|pause)\b/.test(line)) warn(line);
        continue;
      }
      next = b.add(n, next);
    }
    return next;
  }
  if (!labels.length) throw new Error('未找到可回放的脚本章节');
  for (const [i, label] of labels.entries()) b.node(label.id).nextNodeId = compile(label.children, labels[i + 1]?.id || b.end, label.path);
  return { nodes: b.nodes, entryNodeId: b.labels.get('start') || labels[0].id, initialFlags, characterAliases: Object.fromEntries(cast) };
}

function attrs(tag) {
  const values = Object.create(null);
  for (const m of tag.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/g)) values[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4];
  return values;
}

export function compileTagged(scripts, asset, warn) {
  const b = builder();
  const deferred = [];
  const fileKey = path => path.replace(/\\/g, '/').split('/').at(-1).toLowerCase();
  let first;
  for (const { path, text } of scripts) {
    const prefix = fileKey(path);
    let previous = b.anchor(prefix, path.split('/').at(-1).replace(/\.ks$/i, ''));
    first ??= previous;
    let pending = '';
    let speaker = '';
    let choices = [];
    let link;
    const append = node => {
      if (previous) b.node(previous).nextNodeId = node;
      previous = node;
    };
    const add = data => append(b.add(data));
    const flush = () => {
      if (choices.length) {
        add({ text: pending.trim(), speaker, choices });
        pending = ''; choices = [];
      } else if (pending.trim()) {
        add({ text: pending.trim(), speaker });
        pending = '';
      }
    };
    const target = a => {
      const label = (a.target || '').replace(/^\*/, '');
      return `${a.storage ? fileKey(a.storage) : prefix}${label ? '#' + label : ''}`;
    };
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith(';')) continue;
      if (line.startsWith('*')) {
        flush();
        const [label, title] = line.slice(1).split('|');
        append(b.anchor(`${prefix}#${label}`, title || label));
        continue;
      }
      if (line.startsWith('#')) { flush(); speaker = line.slice(1).trim(); continue; }
      const tokens = line.startsWith('@') ? [`[${line.slice(1)}]`] : line.match(/\[[^\]]*\]|[^\[]+|\[/g) || [];
      for (const token of tokens) {
        if (!token.startsWith('[') || token === '[') {
          if (link) link.text += token; else pending += token;
          continue;
        }
        const tag = token.slice(1, -1);
        const [command] = tag.toLowerCase().split(/\s+/);
        const a = attrs(tag);
        if (command === 'link') {
          link = { text: '' }; choices.push(link); deferred.push([link, 'targetNodeId', target(a)]);
        } else if (command === 'endlink') link = null;
        else if (command === 'r') pending += '\n';
        else if (['p', 'l', 's'].includes(command)) {
          flush();
          if (command === 's' && previous && !b.node(previous).choices?.length) { b.node(previous).nextNodeId = b.end; previous = null; }
        } else if (['bg', 'image', 'playbgm', 'stopbgm', 'playse', 'voice', 'jump', 'call', 'return', 'chara_show', 'chara_hide'].includes(command)) {
          flush();
          const n = { internal: true };
          if (command === 'jump' || command === 'call') {
            add(n);
            deferred.push([b.node(previous), command === 'jump' ? 'nextNodeId' : 'callNodeId', target(a)]);
            if (command === 'jump') previous = null;
            continue;
          }
          if (command === 'return') { n.return = true; n.nextNodeId = b.end; }
          else if (command === 'bg' || (command === 'image' && (!a.layer || a.layer === 'base'))) {
            n.bg = asset(a.storage, 'bg', path);
          } else if (['playbgm', 'stopbgm', 'playse', 'voice'].includes(command)) {
            n[command === 'playse' ? 'sfx' : command === 'voice' ? 'voice' : 'bgm'] = command === 'stopbgm' ? '' : asset(a.storage, command === 'playse' ? 'sfx' : command === 'voice' ? 'voice' : 'bgm', path);
          } else {
            n.sprite = { characterKey: a.name || a.layer || a.storage || 'actor', src: asset(a.storage, 'portrait', path), position: a.pos || '', hide: command === 'chara_hide' };
          }
          add(n);
          if (n.return) previous = null;
        } else warn(tag);
      }
    }
    flush();
    if (previous) b.node(previous).nextNodeId = b.end;
  }
  for (const [node, key, label] of deferred) node[key] = b.lookup(label);
  return { nodes: b.nodes, entryNodeId: b.labels.get('first.ks') || first, initialFlags: {} };
}

export function compileStructured(scripts, asset) {
  const nodes = [];
  let entryNodeId;
  const initialFlags = {};
  for (const { data, path } of scripts) {
    const list = Array.isArray(data) ? data : (data.nodes || data.lines || data.dialogue);
    if (!Array.isArray(list)) continue;
    Object.assign(initialFlags, data.initialFlags);
    const section = list.map((raw, i) => {
      const n = typeof raw === 'string' ? { text: raw } : raw;
      const directives = Array.isArray(n.instructions) ? Object.fromEntries(n.instructions.filter(d => d && typeof d.type === 'string').map(d => [d.type, d.path ?? d.value])) : {};
      return {
        ...n, id: n.id || `line-${nodes.length + i + 1}`, speaker: n.speaker || n.name || n.character || '',
        text: n.text ?? n.message ?? n.dialogue ?? '',
        bg: asset(n.bg ?? n.background ?? directives.bg, 'bg', path),
        bgm: asset(n.bgm ?? directives.bgm, 'bgm', path), sfx: asset(n.sfx ?? directives.sfx, 'sfx', path), voice: asset(n.voice ?? directives.voice, 'voice', path),
        sprites: n.sprites?.map(s => ({ ...s, characterKey: s.characterKey || s.name, src: asset(s.src || s.path || [s.characterKey || s.name, s.expression].filter(Boolean).join(' '), 'portrait', path) })),
        sprite: n.sprite && { ...n.sprite, src: asset(n.sprite.src || n.sprite.path || n.sprite.characterKey, 'portrait', path) }
      };
    });
    for (let i = 0; i < section.length; i++) {
      if (section[i].nextNodeId === undefined) section[i].nextNodeId = section[i + 1]?.id ?? null;
    }
    entryNodeId ??= data.entryNodeId || section[0]?.id;
    nodes.push(...section);
  }
  if (!nodes.length) throw new Error('未找到对话列表');
  return { nodes, entryNodeId, initialFlags };
}

export function compileNumbered(scripts, asset, warn) {
  const translated = scripts.map(({ path, text }) => {
    const output = [];
    const quote = value => JSON.stringify(value);
    let started = false;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith(';')) continue;
      if (line === '*define' && !started) continue;
      if (line === 'game' || line === '*start') { if (!started) output.push('*start'); started = true; continue; }
      if (!started && !line.startsWith('*')) continue;
      if (line.startsWith('*')) { started = true; output.push(line); continue; }
      const command = line.match(/^(\w+)\s*(.*)$/);
      const name = command?.[1].toLowerCase();
      const args = command?.[2] || '';
      const resource = args.match(/^"([^"]+)"/)?.[1];
      if (name === 'bg' && resource) output.push(`@bg storage=${quote(resource)}`);
      else if (['bgm', 'mp3loop', 'wave', 'dwave'].includes(name) && resource) output.push(`@${name === 'wave' || name === 'dwave' ? 'playse' : 'playbgm'} storage=${quote(resource)}`);
      else if (name === 'bgmstop') output.push('@stopbgm');
      else if (['goto', 'gosub'].includes(name) && /^\*[\w.-]+$/.test(args)) output.push(`@${name === 'goto' ? 'jump' : 'call'} target=${args}`);
      else if (name === 'return') output.push('@return');
      else if (name === 'end') output.push('@s');
      else if (name === 'select') {
        const choices = [...args.matchAll(/"([^"]*)"\s*,\s*(\*[\w.-]+)/g)];
        if (!choices.length) warn(line);
        else output.push(choices.map(([, label, target]) => `[link target=${target}]${label}[endlink]`).join('') + '[s]');
      } else if (/^[a-z_][a-z0-9_]*\s+/i.test(line) && !line.startsWith('`')) warn(line);
      else output.push(line.replace(/^`/, '').replace(/[@\\]$/, '') + '[p]');
    }
    return { path, text: output.join('\n') };
  });
  return compileTagged(translated, asset, warn);
}
