import { icon } from './icons.js';

const names = {
  memoryModel:['memoryUrl','memoryKey','memoryProtocol'],
  llmOverrideModel:['llmOverrideBaseUrl','llmOverrideApiKey','llmOverrideProtocol']
};

export function groupModels(models, kind) {
  const groups = [[],[]];
  for (const id of models) {
    const media = /tts|cosyvoice|speech|voice|audio|eleven[_-]/i.test(id) ? 'tts'
      : /image|dall-e|flux|stable-diffusion|wanx|midjourney|sdxl/i.test(id) ? 'image'
      : /embed|bge-|e5-|gte-/i.test(id) ? 'vector' : 'chat';
    groups[media === kind ? 0 : 1].push(id);
  }
  return groups;
}

export function registerModelPicker(api) {
  if (customElements.get('model-picker')) return;
  customElements.define('model-picker', class extends HTMLElement {
    connectedCallback() {
      queueMicrotask(()=>{ if (this.isConnected && !this.cleanup) this.mount(); });
    }
    disconnectedCallback() { this.cleanup?.(); this.cleanup = null; }
    mount() {
      const input = this.querySelector('input');
      const scope = this.closest('.rf-inspector, form');
      if (!input || !scope) return;
      const get = name => scope.querySelector('[name="'+name+'"],[data-node-prop="'+name+'"]');
      const [address,key,protocol] = (names[input.name] || ['baseUrl','apiKey','protocol']).map(get);
      const url = input.dataset.nodeProp ? get('endpointUrl') || address : address;
      if (!url) return;
      const kind = this.dataset.kind || (scope.querySelector('[name="localLexical"]') ? 'vector' : 'chat');
      const select = document.createElement('select');
      select.setAttribute('aria-label','可用模型');
      const refresh = document.createElement('button');
      refresh.type = 'button';
      refresh.className = 'icon-btn';
      refresh.setAttribute('aria-label','刷新模型列表');
      refresh.title = '刷新模型列表';
      refresh.innerHTML = icon('refresh');
      const note = document.createElement('small');
      note.className = 'muted';
      note.setAttribute('role','status');
      this.append(select,refresh,note);
      let timer, pending, manual = false;
      const originOf = value => { try { return new URL(value).origin; } catch { return ''; } };
      let keyOrigin = originOf(url.value);
      const listeners = new AbortController();
      const listen = (el,event,fn)=>el?.addEventListener(event,fn,{signal:listeners.signal});
      const display = useList => {
        select.hidden = !useList;
        input.hidden = useList;
        input.required = !useList && required;
      };
      const required = input.required;
      function render(models) {
        const groups = groupModels(models,kind);
        const current = input.value;
        select.replaceChildren();
        if (!current) select.add(new Option('选择模型',''));
        if (current && !models.includes(current)) select.add(new Option(current+' · 当前',current));
        for (const [i, items] of groups.entries()) {
          if (!items.length) continue;
          const parent = document.createElement('optgroup');
          parent.label = groups.every(g=>g.length) ? (i ? '其他模型' : '推荐模型') : '可用模型';
          for (const id of items) parent.append(new Option(id,id));
          select.append(parent);
        }
        select.add(new Option('手动输入模型 ID…',''));
        select.value = current;
        display(!manual && document.activeElement!==input);
        select.required = required && !input.value;
      }
      listen(select,'change',event=>{
        event.stopPropagation();
        if (!select.value) {
          manual = true;
          select.required = false;
          display(false);
          input.focus();
          input.select();
          return;
        }
        input.value = select.value;
        input.dispatchEvent(new Event('input',{bubbles:true}));
        input.dispatchEvent(new Event('change',{bubbles:true}));
      });
      const schedule = (delay=550)=>{
        clearTimeout(timer);
        pending?.abort();
        select.required = false;
        display(false);
        note.textContent = '';
        refresh.removeAttribute('aria-busy');
        const baseUrl = url.value.trim();
        if (!/^https?:\/\//i.test(baseUrl) || (input.name==='memoryModel' && !protocol?.value)) return;
        timer = setTimeout(async()=>{
          const controller = pending = new AbortController();
          refresh.setAttribute('aria-busy','true');
          try {
            const config = {baseUrl, protocol:protocol?.value || 'openai',apiKey:keyOrigin === originOf(baseUrl) ? key?.value.trim() || '' : ''};
            const {models} = await api('models',{config},controller.signal);
            if (controller.signal.aborted) return;
            if (!models?.length) throw Error();
            render(models);
          } catch {
            if (!controller.signal.aborted) note.textContent = key?.value && keyOrigin !== originOf(baseUrl)
              ? '服务地址已更换，请重新填写密钥' : '未获取到列表，可手动填写模型 ID';
          } finally {
            if (!controller.signal.aborted) refresh.removeAttribute('aria-busy');
          }
        },delay);
      };
      for (const el of [url,key,protocol]) listen(el,'input',()=>{
        if (el === key) keyOrigin = originOf(url.value);
        manual = false;
        schedule();
      });
      listen(refresh,'click',e=>{e.preventDefault(); manual=false; schedule(0);});
      this.cleanup=()=>{clearTimeout(timer);pending?.abort();listeners.abort();select.remove();refresh.remove();note.remove();display(false);};
      schedule(150);
    }
  });
}
