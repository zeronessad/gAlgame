const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);
const string = value => value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
const own = (obj, key) => !unsafeKeys.has(String(key)) && obj != null && Object.hasOwn(obj, key) ? obj[key] : undefined;
const copy = value => structuredClone(value ?? {});
const paths = key => String(key).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
const read = (value, path) => paths(path).reduce((obj, key) => own(obj, key), value);
function write(value, path, input, remove = false) {
  const parts = paths(path);
  if (!value || typeof value !== 'object' || !parts.length || parts.length > 16
    || parts.some(key => unsafeKeys.has(key) || key === 'length' || key.length > 128 || /^\d+$/.test(key) && Number(key) > 1024)) return;
  for (const [i, key] of parts.slice(0, -1).entries()) {
    if (!own(value, key) || typeof value[key] !== 'object') {
      if (remove) return;
      value[key] = /^\d{1,4}$/.test(parts[i + 1]) ? [] : {};
    }
    value = value[key];
  }
  if (remove) delete value[parts.at(-1)];
  else {
    if (input === undefined) return;
    const encoded = JSON.stringify(input);
    if (encoded.length > 64000) throw new Error('变量值过长');
    value[parts.at(-1)] = JSON.parse(encoded);
  }
  return value;
}

const operators = ['||', '&&', '=== !== == !=', '< <= > >=', '+ -', '* / %'];
function expression(source) {
  const tokens = [];
  const pattern = /\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\d+(?:\.\d+)?|[a-zA-Z_$][\w$]*|===|!==|==|!=|<=|>=|&&|\|\||[-+*/%!.<>()\[\]{},:])/gy;
  source = source.trim();
  while (pattern.lastIndex < source.length) {
    const match = pattern.exec(source);
    if (!match) throw new Error('模板表达式无效');
    tokens.push(match[0].trim());
    if (tokens.length > 512) throw new Error('模板表达式过长');
  }
  let index = 0;
  const take = token => {
    if (tokens[index] !== token) return false;
    index++;
    return true;
  };
  const need = token => { if (!take(token)) throw new Error('模板缺少 ' + token); };
  const sequence = (end, item) => {
    const values = [];
    if (!take(end)) {
      do { values.push(item()); } while (take(',') && tokens[index] !== end);
      need(end);
    }
    return values;
  };
  const literal = token => token[0] === '"' ? JSON.parse(token) : token.slice(1, -1).replace(/\\(['"\\nrt])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t' })[c] || c);
  const primary = () => {
    if (take('!')) return ['unary', '!', primary()];
    if (take('-')) return ['unary', '-', primary()];
    if (take('+')) return ['unary', '+', primary()];
    let node;
    if (take('(')) {
      node = parse(0);
      need(')');
    } else if (take('[')) node = ['array', sequence(']', () => parse(0))];
    else if (take('{')) node = ['object', sequence('}', () => {
      const key = tokens[index++] || '';
      need(':');
      if (!/^[\w$]+$/.test(key) && !/^['"]/.test(key)) throw new Error('模板对象键无效');
      return [/^['"]/.test(key) ? literal(key) : key, parse(0)];
    })];
    else {
      const token = tokens[index++];
      if (!token) throw new Error('模板表达式不完整');
      if (/^['"]/.test(token)) node = ['literal', literal(token)];
      else if (/^\d/.test(token)) node = ['literal', Number(token)];
      else if (/^(true|false|null)$/.test(token)) node = ['literal', { true: true, false: false, null: null }[token]];
      else if (/^[a-zA-Z_$]/.test(token)) node = ['name', token];
      else throw new Error('不支持的模板表达式');
    }
    while (true) {
      if (take('.')) {
        const key = tokens[index++];
        if (!/^[a-zA-Z_$][\w$]*$/.test(key || '')) throw new Error('模板属性无效');
        node = ['member', node, ['literal', key]];
      } else if (take('[')) {
        node = ['member', node, parse(0)];
        need(']');
      } else if (take('(')) node = ['call', node, sequence(')', () => parse(0))];
      else break;
    }
    return node;
  };
  function parse(level) {
    if (level === operators.length) return primary();
    let left = parse(level + 1);
    const allowed = operators[level].split(' ');
    while (allowed.includes(tokens[index])) {
      const op = tokens[index++];
      left = ['binary', op, left, parse(level + 1)];
    }
    return left;
  }
  const result = parse(0);
  if (index !== tokens.length) throw new Error('模板表达式存在多余内容');
  return result;
}

const binary = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b,
  '==': (a, b) => a == b, '!=': (a, b) => a != b, '===': (a, b) => a === b, '!==': (a, b) => a !== b,
  '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b
};
const methods = {
  string: ['includes', 'startsWith', 'endsWith', 'slice', 'indexOf', 'trim', 'toLowerCase', 'toUpperCase'],
  array: ['includes', 'indexOf', 'join', 'slice', 'at']
};
function evaluate([type, a, b, c], locals, calls) {
  const run = node => evaluate(node, locals, calls);
  if (type === 'literal') return a;
  if (type === 'name') return own(locals, a);
  if (type === 'member') return own(run(a), run(b));
  if (type === 'array') return a.map(run);
  if (type === 'object') return Object.fromEntries(a.filter(([key]) => !unsafeKeys.has(key)).map(([key, node]) => [key, run(node)]));
  if (type === 'unary') {
    const value = run(b);
    return a === '!' ? !value : a === '-' ? -value : +value;
  }
  if (type === 'binary') {
    const left = run(b);
    if (a === '&&') return left && run(c);
    if (a === '||') return left || run(c);
    return binary[a](left, run(c));
  }
  const args = b.map(run);
  const [kind, target, keyNode] = a;
  if (kind === 'name' && own(calls, target)) return calls[target](...args);
  if (kind === 'member') {
    const key = run(keyNode);
    if (target[0] === 'name' && target[1] === '_' && own(calls, '_.' + key)) return calls['_.' + key](...args);
    const value = run(target);
    const prototype = typeof value === 'string' ? String.prototype : Array.isArray(value) ? Array.prototype : null;
    const allowed = prototype === String.prototype ? methods.string : methods.array;
    if (prototype && allowed.includes(key)) return prototype[key].call(value, ...args);
  }
  throw new Error('不支持的模板函数');
}

function templateNodes(source) {
  const root = [];
  const stack = [{ children: root }];
  const tags = /<%([=#%-]?)([\s\S]*?)(?:-?%>)/g;
  const append = node => stack.at(-1).children.push(node);
  let end = 0;
  for (const match of source.matchAll(tags)) {
    append({ type: 'text', content: source.slice(end, match.index) });
    end = match.index + match[0].length;
    if (match[0].endsWith('-%>')) end += source.slice(end).match(/^\r?\n/)?.[0].length || 0;
    if (match[1] === '#') continue;
    if (match[1] === '%' || !match[1] && !match[2].trim()) {
      if (match[1] === '%') append({ type: 'text', content: '<%' + match[2].replace(/%$/, '') + '%>' });
      continue;
    }
    const code = match[2].trim();
    if (match[1]) { append({ type: 'output', html: match[1] === '=', expr: expression(code) }); continue; }
    const close = /^}\s*(?:else\s*(?:if\s*\(([\s\S]*)\)\s*)?\{)?\s*;?$/.exec(code);
    if (close) {
      const current = stack.pop();
      if (!stack.length) throw new Error('模板块没有对应开头');
      if (code.includes('else')) {
        if (!current.branch) throw new Error('模板 else 缺少 if');
        const node = { type: 'if', expr: close[1] ? expression(close[1]) : ['literal', true], children: [] };
        current.branch.otherwise = node;
        stack.push({ children: node.children, branch: node });
      }
      continue;
    }
    const branch = /^if\s*\(([\s\S]*)\)\s*\{$/.exec(code);
    const loop = /^for\s*\(\s*(?:var|let|const)\s+([\w$]+)\s*=\s*([^;]+);([^;]+);\s*\1(\+\+|--)\s*\)\s*\{$/.exec(code);
    const iterable = /^for\s*\(\s*(?:var|let|const)\s+([\w$]+)\s+of\s+([\s\S]*)\)\s*\{$/.exec(code);
    if (branch || loop || iterable) {
      if (stack.length >= 16) throw new Error('模板嵌套过深');
      const node = branch
        ? { type: 'if', expr: expression(branch[1]), children: [] }
        : loop
          ? { type: 'for', name: loop[1], initial: expression(loop[2]), condition: expression(loop[3]), step: loop[4] === '++' ? 1 : -1, children: [] }
          : { type: 'forOf', name: iterable[1], expr: expression(iterable[2]), children: [] };
      append(node);
      stack.push({ children: node.children, branch: branch ? node : null });
      continue;
    }
    for (const statement of code.match(/(?:[^;'"]|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')+/g) || []) {
      const assignment = /^(?:(?:var|let|const)\s+)?([a-zA-Z_$][\w$]*)\s*=(?!=)\s*(.+)$/s.exec(statement.trim());
      if (assignment) append({ type: 'assign', name: assignment[1], expr: expression(assignment[2]) });
      else if (statement.trim()) append({ type: 'effect', expr: expression(statement) });
    }
  }
  if (stack.length !== 1) throw new Error('模板块未闭合');
  append({ type: 'text', content: source.slice(end) });
  return root;
}

const htmlEscape = text => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&#34;', "'": '&#39;' })[c]);
function renderEjs(source, context, calls) {
  const escaped = [];
  const locals = Object.assign(Object.create(null), copy(context));
  let text = '';
  let steps = 0;
  const output = value => {
    text += string(value);
    if (text.length > 200000) throw new Error('模板输出过长');
  };
  const functions = { ...calls, print: output };
  const run = expr => evaluate(expr, locals, functions);
  function tick() { if (++steps > 2048) throw new Error('模板执行超出限制'); }
  function execute(nodes) {
    for (const node of nodes) {
      tick();
      if (node.type === 'text') output(node.content);
      else if (node.type === 'output') {
        const value = string(run(node.expr));
        output(node.html ? htmlEscape(value) : value);
      } else if (node.type === 'if') {
        if (run(node.expr)) execute(node.children);
        else if (node.otherwise) execute([node.otherwise]);
      } else if (node.type === 'for') {
        for (locals[node.name] = run(node.initial); run(node.condition); locals[node.name] = Number(locals[node.name]) + node.step) {
          tick();
          execute(node.children);
        }
      } else if (node.type === 'forOf') {
        const list = run(node.expr);
        if (!Array.isArray(list) && typeof list !== 'string') throw new Error('模板循环需要列表');
        for (const value of list) {
          tick();
          locals[node.name] = value;
          execute(node.children);
        }
      } else if (node.type === 'assign') locals[node.name] = run(node.expr);
      else run(node.expr);
    }
  }
  execute(templateNodes(source.replace(/<#escape-ejs>([\s\S]*?)<\/#escape-ejs>/g, (_, value) => '\u0001' + (escaped.push(value) - 1) + '\u0002')));
  return text.replace(/\u0001(\d+)\u0002/g, (_, index) => escaped[index] || '');
}

export function createPromptRenderer(context = {}, variables = {}) {
  const chat = copy(variables.chat);
  const global = copy(variables.global);
  const scope = options => options?.scope === 'global' ? global : chat;
  const get = (key, opts) => {
    const value = read(scope(opts), key) ?? (!opts?.scope || opts.scope === 'cache' ? read(global, key) : undefined);
    return value ?? (opts && typeof opts === 'object' ? opts.defaults ?? '' : opts ?? '');
  };
  const set = (key, value, opts) => { write(scope(opts), key, value); };
  const change = (key, value, opts) => {
    const old = read(scope(opts), key);
    set(key, Array.isArray(old) ? [...old, value] : old == null ? value : typeof old === 'number' ? old + (Number(value) || 0) : string(old) + string(value), opts);
  };
  const calls = {
    getvar: (key, opts) => copy(get(key, opts)),
    setvar: set,
    incvar: (key, amount = 1, opts) => change(key, Number(amount) || 0, opts),
    decvar: (key, amount = 1, opts) => change(key, -(Number(amount) || 0), opts),
    delvar: (key, opts) => { write(scope(opts), key, undefined, true); },
    '_.get': (obj, path, fallback) => read(obj, path) ?? fallback,
    '_.has': (obj, path) => read(obj, path) !== undefined,
    '_.set': (obj, path, value) => { write(obj, path, value); return obj; },
    '_.unset': (obj, path) => { write(obj, path, undefined, true); return true; },
    '_.cloneDeep': copy
  };
  const contextMap = new Map(Object.entries(context).map(([key, value]) => [key.toLowerCase(), value]));
  const expandable = new Set(['description', 'chardescription', 'personality', 'charpersonality', 'scenario', 'charscenario',
    'persona', 'charprompt', 'charinstruction', 'charjailbreak', 'mesexamples', 'charcreatornotes', 'creatornotes']);
  const resolving = new Set();
  const time = context.now ? new Date(context.now) : new Date();
  const macro = (source, original) => {
    const [name, ...args] = source.split('::');
    const key = name.trim().toLowerCase();
    if (key.startsWith('flag:')) return string(own(context.flags, name.slice(5).trim()) ?? 0);
    if (contextMap.has(key)) {
      const value = string(contextMap.get(key));
      if (!expandable.has(key) || resolving.has(key)) return value;
      resolving.add(key);
      try { return renderer.render(value); } finally { resolving.delete(key); }
    }
    if (key.startsWith('//') || ['noop', 'trim'].includes(key)) return '';
    if (key === 'space' || key === 'newline') return (key === 'space' ? ' ' : '\n').repeat(Math.min(200, Math.max(0, Number(args[0] ?? 1) || 0)));
    if (key === 'date') return time.toLocaleDateString();
    if (key === 'weekday') return time.toLocaleDateString(undefined, { weekday: 'long' });
    if (key === 'isodate') return [time.getFullYear(), time.getMonth() + 1, time.getDate()].map(n => String(n).padStart(2, '0')).join('-');
    if (key === 'time' || key === 'isotime' || key.startsWith('time_utc')) {
      const match = /^UTC([+-]\d{1,2})(?::(\d{2}))?$/i.exec(args[0] || key.slice(5));
      const d = match ? new Date(time.getTime() + (Number(match[1]) * 60 + (Number(match[2]) || 0) * (match[1][0] === '-' ? -1 : 1)) * 60000) : time;
      return [match ? d.getUTCHours() : d.getHours(), match ? d.getUTCMinutes() : d.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
    }
    if (key === 'random' || key === 'pick') {
      const choices = args.length === 1 ? args[0].split(',') : args;
      return choices[Math.floor(Math.random() * choices.length)]?.trim() || '';
    }
    if (key === 'roll') {
      const dice = /^(\d{0,3})d(\d{1,5})([+-]\d+)?$/i.exec(args[0] || '');
      if (!dice) return original;
      let sum = Number(dice[3] || 0);
      for (let i = 0; i < Math.min(100, Number(dice[1] || 1)); i++) sum += 1 + Math.floor(Math.random() * Math.max(1, Number(dice[2])));
      return String(sum);
    }
    const match = /^(get|set|add|inc|dec)(global)?var$/.exec(key);
    if (!match || !args[0]) return original;
    const options = match[2] ? { scope: 'global' } : { scope: 'chat' };
    if (match[1] === 'get') return string(get(args[0], options));
    const value = args.slice(1).join('::');
    let parsed = value;
    try { parsed = JSON.parse(value); } catch {}
    if (match[1] === 'set') set(args[0], parsed, options);
    if (match[1] === 'add') change(args[0], parsed, options);
    if (match[1] === 'inc' || match[1] === 'dec') change(args[0], match[1] === 'inc' ? 1 : -1, options);
    return '';
  };
  const renderer = {
    chat, global,
    render(value) {
      let source = string(value);
      if (!source.includes('<%') && !source.includes('{{') && !/\\\{|<(?:USER|CHAR|BOT|GROUP|CHARIFNOTGROUP)>/i.test(source)) return source;
      if (source.length > 200000) return source;
      if (source.includes('<%')) {
        const oldChat = copy(chat), oldGlobal = copy(global);
        try { source = renderEjs(source, context, calls); } catch {
          for (const obj of [chat, global]) for (const key of Object.keys(obj)) delete obj[key];
          Object.assign(chat, oldChat);
          Object.assign(global, oldGlobal);
          return source;
        }
      }
      const escaped = [];
      source = source.replace(/\\\{\\\{([\s\S]*?)\\\}\\\}/g, (_, key) => '\u0003' + (escaped.push('{{' + key + '}}') - 1) + '\u0004')
        .replace(/<(USER|CHAR|BOT|GROUP|CHARIFNOTGROUP)>/gi, (_, key) => macro(key === 'BOT' ? 'char' : key, ''));
      const stack = [true];
      let result = '', end = 0;
      for (const match of source.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
        if (stack.at(-1)) result += source.slice(end, match.index);
        end = match.index + match[0].length;
        const key = match[1].trim();
        if (/^#if\s+/i.test(key)) {
          const name = key.slice(4).trim();
          stack.push(stack.at(-1) && Boolean(macro(name, '')));
        } else if (key === '/if') {
          if (stack.length > 1) stack.pop();
        } else if (stack.at(-1)) {
          if (key === 'trim') {
            result = result.trimEnd();
            end += source.slice(end).match(/^\s*/)[0].length;
          } else result += macro(key, match[0]);
        }
      }
      if (stack.at(-1)) result += source.slice(end);
      return result.replace(/\u0003(\d+)\u0004/g, (_, index) => escaped[index] || '');
    }
  };
  return renderer;
}
