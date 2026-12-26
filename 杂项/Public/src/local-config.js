import { connectionCards } from './card-identity.js';

// Connection settings live outside the portable story and preset data.
const fields = ['protocol','baseUrl','endpointUrl','model','apiKey'];
function pick(value) {
  return Object.fromEntries(fields.filter(k=>typeof value?.[k] === 'string').map(k=>[k,value[k]]));
}
const primary = {image:'image-generate',tts:'tts-synthesize'};
const serviceFields = {
  image: ['aiAutoAdapt'],
  tts: ['voice','speed','language','format','localFallback','aiAutoAdapt'],
  vector: ['enabled','localLexical','timeoutSeconds','topK'],
  decision: ['timeoutSeconds']
};

function serviceValues(kind, value) {
  const values = pick(value);
  for (const key of serviceFields[kind]) {
    const v = value?.[key];
    if (typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v)) values[key] = v;
  }
  return values;
}

function mediaConfig(kind, data) {
  const values = serviceValues(kind, data);
  if (values.protocol === 'custom-http' && values.endpointUrl) values.baseUrl = values.endpointUrl;
  delete values.endpointUrl;
  return values;
}

function applyMedia(kind, data, service) {
  const values = serviceValues(kind,service);
  if (values.baseUrl !== undefined) {
    values.endpointUrl = (values.protocol || data.protocol) === 'custom-http' ? values.baseUrl : '';
  }
  Object.assign(data,values);
}

function nodes(settings,kind) {
  const entries = [];
  for (const flow of settings[kind+'Workflows'] || []) {
    const main = flow.id === 'default-'+kind+'-workflow'
      ? flow.nodes?.find(n=>n.type === primary[kind]) : null;
    for (const node of flow.nodes || []) {
      if (!node.data || !('apiKey' in node.data)) continue;
      const id = [kind,flow.id,node.id,node.type].map(encodeURIComponent).join('/');
      const role = flow.id.startsWith('pack-') && node.type === primary[kind];
      entries.push({id,data:node.data,main:node===main,role});
    }
  }
  return entries;
}

// Only inherit the service connection. The package owns each character's voice.
function connection(data) {
  const {protocol,baseUrl,model,apiKey} = data;
  return {protocol,baseUrl,model,apiKey};
}
function matches(kind,data,service) {
  return JSON.stringify(connection(mediaConfig(kind,data))) === JSON.stringify(connection(service));
}
export function bindPackageConnection(settings,kind,flow) {
  const source = nodes(settings,kind).find(n=>n.main)?.data || settings[kind];
  if (!source?.apiKey || !source.baseUrl) return;
  for (const node of flow.nodes) {
    if (node.type === primary[kind] && !node.data.baseUrl && !node.data.endpointUrl)
      applyMedia(kind,node.data,connection(mediaConfig(kind,source)));
  }
}
export function updateInheritedConnections(settings,kind,previous) {
  if (!previous) return;
  const next = mediaConfig(kind,nodes(settings,kind).find(n=>n.main)?.data || settings[kind]);
  for (const {role,data} of nodes(settings,kind)) {
    if (role && matches(kind,data,mediaConfig(kind,previous))) applyMedia(kind,data,connection(next));
  }
}
function preferences(settings) {
  const out = {};
  if (['live','demo'].includes(settings.mode)) out.mode = settings.mode;
  if (typeof settings.streaming === 'boolean') out.streaming = settings.streaming;
  if (Number.isInteger(settings.memoryLength) && settings.memoryLength >= 0) out.memoryLength = settings.memoryLength;
  if (typeof settings.audio?.muted === 'boolean') out.muted = settings.audio.muted;
  if (Number.isFinite(settings.audio?.bgmVolume)) out.bgmVolume = Math.max(0,Math.min(1,settings.audio.bgmVolume));
  return out;
}

export function captureConfig(settings, state = {}) {
  const config = {version:1, llm:pick(settings.llm), memoryLlm:{enabled:!!settings.memoryLlm,protocol:'',baseUrl:'',model:'',apiKey:'',...pick(settings.memoryLlm)}};
  for (const service of ['vector','decision']) {
    config[service] = {baseUrl:'',model:'',apiKey:'',...serviceValues(service,settings.memoryServices?.[service])};
  }
  config.preferences = preferences(settings);
  config.characters = {};
  for (const {key,llm} of connectionCards(state)) config.characters[key] = pick(llm);
  config.workflows = {};
  for (const kind of Object.keys(primary)) {
    const entries = nodes(settings,kind);
    const main = entries.find(n=>n.main)?.data || settings[kind];
    config[kind] = mediaConfig(kind,main);
    for (const {id,data,main,role} of entries) {
      if (main) continue;
      if (role && matches(kind,data,config[kind])) {
        config.workflows[id] = {inherit:true};
        continue;
      }
      if (role && !data.endpointUrl && !data.baseUrl && !data.apiKey && !config[kind].baseUrl) continue;
      config.workflows[id] = pick(data);
    }
  }
  return config;
}

export function restoreConfig(settings, config, state = {}) {
  if (config?.version !== 1) throw Error('config.json 版本无效');
  const prefs = config.preferences || {};
  const { muted, bgmVolume, ...general } = preferences({...prefs,audio:prefs});
  Object.assign(settings,general);
  if (settings.audio && muted !== undefined) settings.audio.muted = muted;
  if (settings.audio && bgmVolume !== undefined) settings.audio.bgmVolume = bgmVolume;
  for (const {key, legacy, llm} of connectionCards(state)) {
    const stored = config.characters?.[key] ?? (legacy ? config.characters?.[legacy] : null);
    if (stored && stored.baseUrl === llm.baseUrl && stored.protocol === llm.protocol)
      Object.assign(llm, pick(stored));
  }
  Object.assign(settings.llm, pick(config.llm));
  if (Object.hasOwn(config,'memoryLlm')) settings.memoryLlm = config.memoryLlm && config.memoryLlm.enabled !== false ? pick(config.memoryLlm) : null;
  for (const service of ['vector','decision']) {
    const values = serviceValues(service,config[service]);
    if (Object.values(values).some(v=>v !== '') || settings.memoryServices?.[service]) {
      settings.memoryServices ||= {};
      Object.assign(settings.memoryServices[service] ||= {}, values);
    }
  }
  for (const kind of Object.keys(primary)) {
    const service = config[kind];
    if (service) applyMedia(kind,settings[kind] ||= {},service);
    for (const {id,data,main,role} of nodes(settings,kind)) {
      const override = config.workflows?.[id];
      if (main && service) applyMedia(kind,data,service);
      else if (role && override?.inherit && service) applyMedia(kind,data,connection(service));
      else if (override) Object.assign(data,pick(override));
      else if (role && service?.baseUrl && (!data.baseUrl || data.baseUrl === service.baseUrl)) {
        applyMedia(kind,data,connection(service));
      }
    }
  }
}

export function connectionStore(request) {
  let snapshot, baseline;
  return {
    async load(settings,state = {}) {
      snapshot = baseline = undefined;
      snapshot = await request({action:'read'});
      restoreConfig(settings,snapshot.config,state);
      baseline = captureConfig(settings,state);
      for (const {legacy, llm} of connectionCards(state)) {
        const old = legacy && snapshot.config.characters?.[legacy];
        if (old && old.baseUrl === llm.baseUrl && old.protocol === llm.protocol)
          delete snapshot.config.characters[legacy];
      }
      // Remove the old per-node copies for promoted default connections.
      for (const kind of Object.keys(primary)) {
        for (const node of nodes(settings,kind)) {
          if (node.main && snapshot.config.workflows) delete snapshot.config.workflows[node.id];
        }
      }
      if (snapshot.migrate || !snapshot.config.image || !snapshot.config.tts) await this.save(baseline,true);
    },
    async save(current, migrate = false) {
      if (!baseline) throw Error('未读取到本地配置，请检查 config.json 后刷新页面。');
      if (!migrate && JSON.stringify(current) === JSON.stringify(baseline)) return;
      const workflows = {...snapshot.config.workflows,...current.workflows};
      for (const id of Object.keys(baseline.workflows)) {
        if (!Object.hasOwn(current.workflows,id)) delete workflows[id];
      }
      const characters = {...snapshot.config.characters,...current.characters};
      for (const id of Object.keys(baseline.characters)) {
        if (!Object.hasOwn(current.characters,id)) delete characters[id];
      }
      const config = {...snapshot.config,...current,workflows,characters};
      const {revision} = await request({action:'save',revision:snapshot.revision,config});
      snapshot = {config,revision};
      baseline = current;
    }
  };
}

export async function desktopConfig(payload) {
  const response = await fetch('/api/local-config',{
    method:'POST', cache:'no-store',
    headers:{'Content-Type':'application/json','X-gAlgame-Config':'1'},
    body:JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || '无法同步 config.json');
  return data;
}
