// Portable controls only use standard Cubism face axes published by a model.
// Values are fractions of each axis' own range, relative to its resting value.
const channels = {
  smile:['嘴角','mouthform'],
  mouth:['张嘴','mouthopeny'],
  eyes:['睁眼','eyelopen','eyeropen'],
  brow:['眉毛高度','browly','browry'],
  cheek:['脸红','cheek'],
  tilt:['歪头','anglez'],
  turn:['转头','anglex'],
  nod:['抬头','angley']
};

function indexParameters(parameters) {
  const byId = new Map();
  for (const p of parameters || []) {
    if (![p.min,p.max,p.default].every(Number.isFinite) || p.min >= p.max) continue;
    const key = p.id.replaceAll('_','').toLowerCase();
    if (key.startsWith('param')) byId.set(key.slice(5), p);
  }
  return byId;
}
export function supportedControls(parameters) {
  const table = indexParameters(parameters);
  return Object.keys(channels).filter(id => channels[id].slice(1).some(p => table.has(p)));
}
export function poseControls(controls) {
  return [...new Set((Array.isArray(controls) ? controls : []).filter(id => typeof id === 'string' && Object.hasOwn(channels,id)))]
    .map(id => ({id,title:channels[id][0]}));
}
export function cleanPose(pose, controls) {
  const values = {};
  for (const {id} of poseControls(controls)) {
    const n = pose?.[id];
    if (Number.isFinite(n) && n) values[id] = Math.max(-1,Math.min(1,n));
  }
  return values;
}
function axis(p, n) {
  const extent = n > 0 ? p.max-p.default : p.default-p.min;
  return Math.min(p.max, Math.max(p.min,p.default+Math.min(1,Math.max(-1,n))*extent));
}
export function poseExpression(parameters, values) {
  const table = indexParameters(parameters), output = [];
  for (const [id,n] of Object.entries(values)) {
    if (!Object.hasOwn(channels,id) || !Number.isFinite(n) || !n) continue;
    for (const channel of channels[id].slice(1)) {
      const p = table.get(channel);
      if (p) output.push({id:p.id,blend:'Overwrite',value:axis(p,n)});
    }
  }
  return {label:'角色卡表情',fadeIn:.15,fadeOut:.18,parameters:output};
}

const motions = {
  nod:[0,-.54,-.6,.07,0],
  turn:[0,-.41,.39,-.21,0],
  tilt:[0,.24,.43,.43,.17,0]
};

export function gestureTrack(parameters, gesture) {
  if (!Object.hasOwn(motions,gesture)) return null;
  const p = indexParameters(parameters).get(channels[gesture][1]);
  if (!p) return null;
  const points = motions[gesture], segments = [0,p.default], duration = (points.length-1)*.23;
  for (let i=1;i<points.length;i++) {
    // Bezier tangents flatten at each extremum, so a nod does not snap back.
    const t=(i-1)*.23, value=axis(p,points[i]);
    segments.push(1,t+.23/3,axis(p,points[i-1]),t+.46/3,value,i*.23,value);
  }
  return {Version:3,Meta:{Duration:duration,Fps:30,Loop:false,AreBeziersRestricted:true,
    CurveCount:1,TotalSegmentCount:points.length-1,TotalPointCount:(points.length-1)*3+1},
    Curves:[{Target:'Parameter',Id:p.id,Segments:segments}]};
}

// Only fill missing categories. Never replace an authored expression or motion.
export function fallbackRules(controls, original) {
  const available = poseControls(controls).map(c => c.id);
  const rules = [];
  if (!original.some(r => r.kind === 'expression')) {
    const poses = [
      ['微笑',{smile:.85,eyes:-.13,brow:.1}],
      ['闭眼',{eyes:-1}],
      ['惊讶',{eyes:.85,brow:.64,mouth:.62}],
      ['难过',{smile:-.8,brow:-.45,eyes:-.23}],
      ['害羞',{cheek:.85,tilt:.21,eyes:-.21,smile:.48}]
    ];
    for (const [name,values] of poses) {
      const pose=cleanPose(values,available);
      if (Object.keys(pose).length) rules.push({index:4096+rules.length,label:name,name,kind:'expression',pose});
    }
  }
  if (!original.some(r => r.kind === 'action' && !/^(?:idle|待机|待機)/i.test(r.name))) {
    for (const [name,gesture] of [['点头','nod'],['摇头','turn'],['歪头','tilt']]) {
      if (available.includes(gesture)) rules.push({index:4200+rules.length,label:name,name,kind:'action',gesture});
    }
  }
  return rules;
}
