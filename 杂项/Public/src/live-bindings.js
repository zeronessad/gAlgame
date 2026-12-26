import { cleanPose, fallbackRules, poseControls } from './live-parameters.js';

// A card keeps just its editable cue table. Model bytes live in mediaStore.
// Clip numbers refer to the normalized model, never to the user's directory.
const clean = (value, n = 60) => typeof value === 'string' ? value.trim().slice(0, n) : '';
const key = value => clean(value, 240).normalize('NFKC').toLowerCase().replace(/[\s_·#\-~～]+/g,'');
const tags = value => [...new Set((Array.isArray(value) ? value : String(value || '').split(/[,，、；;\n]/))
  .map(t => clean(t, 40)).filter(Boolean))].slice(0,24);
const ids = /^[a-z\d][a-z\d-]{0,79}$/i;
const validIndex = x => Number.isInteger(x) && x >= 0 && x <= 2048;
const autoNames = {
  happy:'开心', smile:'微笑', sad:'悲伤', angry:'生气', surprised:'惊讶', surprise:'惊讶', shy:'害羞',
  blush:'脸红', love:'爱心', cry:'哭泣', tears:'流泪', wink:'眨眼', confused:'疑惑', laugh:'大笑',
  wave:'挥手', tapbody:'轻触', bow:'鞠躬', nod:'点头', shake:'摇头', jump:'跳跃', selfie:'自拍',
  '笑顔':'微笑', '怒り':'生气', '照れ':'害羞', '泣き':'哭泣', 'びっくり':'惊讶', '手振り':'挥手'
};

export function createLiveBinding(id, name, clips, controls = []) {
  const rules = [];
  let idle = -1;
  for (const [index, clip] of clips.entries()) {
    if (!clip.expression && !clip.File) continue;
    const kind = clip.expression ? 'expression' : 'action';
    const raw = clean(clip.name, 80);
    const title = raw.replace(/^(?:exp(?:ression)?|motion)?[ _#\d.-]+/i, '') || raw;
    const label = Object.hasOwn(autoNames, key(title)) ? autoNames[key(title)] : title;
    if (kind === 'action' && idle < 0 && /^(?:idle|待机|待機)$/i.test(clip.group)) idle = index;
    rules.push({index, kind, label:raw, name:clean(label,40) || kind + (index+1),
      tags:tags([raw !== label ? raw : '', clip.group !== raw ? clip.group : '']),
      enabled:!/(?:水印|watermark|透かし)/i.test(raw)});
  }
  rules.push(...fallbackRules(controls,rules));
  return normalizeLiveBinding({id,name,rules,idle,face:-1,controls});
}

export function normalizeLiveBinding(input) {
  if (!input || !ids.test(clean(input.id, 100)) || !Array.isArray(input.rules)) return null;
  const seen = new Set(), rules = [];
  const controls = poseControls(input.controls).map(c => c.id);
  for (const rule of input.rules.slice(0,2128)) {
    if (!rule || seen.has(rule.index) || !['action','expression'].includes(rule.kind)) continue;
    const custom = {};
    if (!validIndex(rule.index)) {
      if (!Number.isInteger(rule.index) || rule.index < 4096 || rule.index > 4999 || !controls.length) continue;
      if (rule.kind === 'expression' && rule.pose) custom.pose = cleanPose(rule.pose,controls);
      else if (rule.kind === 'action' && ['nod','turn','tilt'].includes(rule.gesture) && controls.includes(rule.gesture)) custom.gesture = rule.gesture;
      else continue;
    }
    seen.add(rule.index);
    const label = clean(rule.label,80);
    rules.push({...custom,index:rule.index, kind:rule.kind, label, name:clean(rule.name,40) || label.slice(0,40) || '差分',
      tags:tags(rule.tags), enabled:rule.enabled !== false, sourceId:clean(rule.sourceId,256)});
  }
  const base = (index, kind) => rules.some(r => r.index === index && r.kind === kind && r.enabled) ? index : -1;
  return {id:input.id.trim(), name:clean(input.name,120) || 'Live2D', rules,controls,
    idle:base(input.idle, 'action'), face:base(input.face, 'expression')};
}

export function livePromptVariants(profile, kind, legacy) {
  const list = Array.isArray(profile?.rules) ? profile.rules.filter(r => r.enabled && r.kind === kind && r.index !== profile.idle) : legacy;
  if (!list?.length) return undefined;
  return list.map(({name,tags}) => ({name,tags}));
}

const cues = [
  ['脸红','害羞','羞涩','红着脸','羞怯','腼腆','不好意思','泛红','心动'],
  ['开心','高兴','喜悦','愉快','快乐','兴奋','欢喜','开心兴奋'],
  ['温柔','浅笑','微笑','温和','轻笑','柔和'],
  ['哭','哭泣','泪目','流泪','伤心','悲伤','难过','委屈','失落','难受'],
  ['害怕','恐惧','担心','担忧','不安','忧虑','紧张'],
  ['疑惑','困惑','好奇','不解','疑问','迷惑'],
  ['震惊','惊讶','吃惊','意外','惊愕','惊慌','惊呼'],
  ['生气','愤怒','不满','恼火','气愤','气鼓鼓'],
  ['挥手','招手','摆手','挥了挥手','打招呼'],
  ['点头','点了点头','颔首'], ['摇头','摇了摇头'], ['鞠躬','弯腰致谢']
];
const groups = new Map(cues.flatMap((words,i) => words.map(w => [w,i])));
function rank(r, primary, secondary) {
  const labels = [r.name,...r.tags,r.label].map(key).filter(Boolean);
  let score = 0;
  for (const word of labels) {
    if (primary && word === primary) return 100;
    if (primary && Math.min(primary.length, word.length) >= 2 && (word.includes(primary) || primary.includes(word))) score = Math.max(score,80);
    if (groups.has(word) && groups.get(word) === groups.get(primary)) score = Math.max(score,65);
    if (!primary && word.length >= 2 && secondary.includes(word)) score = Math.max(score,40);
  }
  return score;
}

function matchesImage(image, path, src) {
  if (!image || image.length > 4096) return false;
  if (image === src || image === path) return true;
  if (!path || !image.startsWith('game-media:')) return false;
  return image.endsWith(':'+encodeURIComponent(path));
}

// Scripts without sprite tracks can still use a model on the speaking card.
// An authored cast (including explicit clears and hides) always has priority.
const hasCast = new WeakMap();
export function scriptCast(story, game, characters) {
  const actors = story.sourceStage?.sprites || [];
  const line = story.line;
  if (actors.length || story.mode !== 'script' || !line?.speaker || line.isPlayer ||
      line.speaker === '旁白' || !characters.some(c => c.name === line.speaker && c.live2d)) return actors;
  const nodes = game?.graph?.nodes;
  if (!Array.isArray(nodes)) return actors;
  if (!hasCast.has(nodes)) hasCast.set(nodes,nodes.some(n => n.sprite || Array.isArray(n.sprites)));
  return hasCast.get(nodes) ? actors : [{characterKey:line.speaker, position:'center', activeSpeaker:true}];
}

// Original sprite identity is stronger than a localized guess. A supplied
// action and expression stay independent, including when one is unspecified.
export function resolveLiveCues(character, {line = {}, active = true, sprite, path = '', scripted = false, manualVariantId = ''} = {}) {
  const live = character?.live2d;
  if (!Array.isArray(live?.rules) || manualVariantId) return null;
  const original = scripted && sprite;
  function choose(kind, base) {
    const legacy = kind === 'expression' ? character.expressions : character.actions;
    const matches = original ? (legacy || []).filter(v => matchesImage(v.image, path, sprite.src)) : [];
    const cue = kind === 'expression'
      ? (active && (line.mood || line.expression)) || (original && (sprite.expression || sprite.mood)) || sprite?.liveMood
      : (active && (line.action || line.motion)) || (original && (sprite.action || sprite.motion)) || sprite?.liveAction;
    const primary = key(cue);
    const secondary = active ? key(line.text) : '';
    const aliases = matches.flatMap(m => [m.name,...(m.tags || [])]).map(key).filter(Boolean);
    if (original && path) aliases.push(key(path.split('/').pop().replace(/\.[^.]+$/,'')));
    let top = 0, best = base;
    for (const r of live.rules) {
      if (r.kind !== kind || !r.enabled) continue;
      if (r.sourceId && matches.some(v => v.id === r.sourceId)) return r.index;
      let score = rank(r,primary,secondary);
      if (aliases.length && !primary) for (const alias of aliases) score = Math.max(score, rank(r,alias,''));
      if (score > top) { best = r.index; top = score; }
    }
    return best;
  }
  return liveCue(live,choose('action',live.idle),choose('expression',live.face));
}

export function liveCue(live, motion, expression) {
  const pose = live.rules.find(r => r.index === expression)?.pose;
  const gesture = live.rules.find(r => r.index === motion)?.gesture;
  const defaultGesture = live.rules.find(r => r.index === live.idle)?.gesture;
  return {id:live.id,motion,expression,...(pose && {pose}),...(gesture && {gesture}),...(defaultGesture && {defaultGesture})};
}
