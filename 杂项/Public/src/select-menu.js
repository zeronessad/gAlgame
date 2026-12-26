import { icon } from './icons.js';

// Keep the original select as the form control (validation, labels, live
// options and plugin listeners). Only the transient list is custom rendered.
let dismiss;
export function closeSelectMenu() {
  if (!dismiss) return false;
  dismiss();
  return true;
}

function showOptions(select, firstKey = '') {
  closeSelectMenu();
  if (!select.isConnected || select.matches(':disabled, [hidden]')) return;
  const items = [];
  for (const [index, option] of select.querySelectorAll('option').entries()) {
    const group = option.closest('optgroup');
    if (option.hidden || group?.hidden) continue;
    items.push({ index, option, label: option.label, group: group?.label || '',
      disabled: option.disabled || group?.disabled });
  }
  if (!items.length) return;

  const menu = document.createElement('dialog');
  menu.className = 'select-menu';
  const name = select.getAttribute('aria-label') || select.labels?.[0]?.querySelector('span')?.textContent || '选择选项';
  menu.setAttribute('aria-label', name);
  const list = document.createElement('div');
  list.className = 'select-options';
  list.id = 'gal-select-options';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', name);
  list.tabIndex = 0;
  list.autofocus = true;
  const search = items.length > 9 || select.closest('model-picker') ? document.createElement('input') : null;
  if (search) {
    const bar = document.createElement('div');
    bar.className = 'select-search';
    bar.innerHTML = icon('search');
    search.placeholder = select.closest('model-picker') ? '搜索模型' : '搜索选项';
    search.setAttribute('aria-label', search.placeholder);
    search.setAttribute('role', 'combobox');
    search.setAttribute('aria-controls', list.id);
    search.setAttribute('aria-expanded', 'true');
    search.autocomplete = 'off';
    search.spellcheck = false;
    search.enterKeyHint = 'done';
    bar.append(search);
    menu.append(bar);
  }
  menu.append(list);
  (document.fullscreenElement || document.body).append(menu);
  const active = new AbortController();
  const opts = { signal: active.signal };
  const owner = select.closest('dialog');
  const old = select.selectedIndex;
  let shown = items, cursor = items.findIndex(item => item.index === old);
  let low = 0, high = 0, highlight, frame, prefix = '', typedAt = 0;
  const page = 60;
  const rowId = i => 'gal-select-option-' + i;
  const view = window.visualViewport;
  function place() {
    frame = 0;
    const box = select.getBoundingClientRect();
    if (!box.width || !box.height || select.matches(':disabled, [hidden]')) return close();
    const left = view?.offsetLeft || 0, top = view?.offsetTop || 0;
    const width = view?.width || innerWidth, height = view?.height || innerHeight;
    const gap = 6, margin = 10;
    const below = top + height - box.bottom - gap - margin, above = box.top - top - gap - margin;
    const want = Math.min(368, shown.length * 42 + (search ? 54 : 0) + 16);
    const up = below < want && above > below;
    const available = Math.max(below, above);
    const floating = available < Math.min(158, want);
    const w = Math.min(width - 2 * margin, Math.max(Math.min(box.width, 560), search ? 260 : 194));
    menu.style.width = w + 'px';
    menu.style.maxHeight = Math.min(368, height - 2 * margin, floating ? height : Math.max(0, up ? above : below)) + 'px';
    menu.style.left = Math.max(left + margin, Math.min(box.left, left + width - margin - w)) + 'px';
    const h = menu.offsetHeight;
    const y = floating ? top + (height - h) / 2 : up ? box.top - gap - h : box.bottom + gap;
    menu.style.top = Math.max(top + margin, Math.min(y, top + height - margin - h)) + 'px';
    menu.dataset.side = up ? 'above' : 'below';
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(place); };

  function rows(start, end) {
    const fragment = document.createDocumentFragment();
    for (let i = start; i < end; i++) {
      const item = shown[i];
      if (item.group && (!i || item.group !== shown[i-1].group || (i === start && !list.childElementCount))) {
        const title = document.createElement('div');
        title.className = 'select-group';
        title.textContent = item.group;
        fragment.append(title);
      }
      const row = document.createElement('div');
      row.className = 'select-option';
      row.id = rowId(i);
      row.dataset.index = i;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-setsize', shown.length);
      row.setAttribute('aria-posinset', i + 1);
      row.setAttribute('aria-selected', String(item.index === old));
      if (item.disabled) row.setAttribute('aria-disabled', 'true');
      const label = document.createElement('span');
      label.textContent = item.label || '—';
      row.append(label);
      if (item.index === old) row.insertAdjacentHTML('beforeend', icon('check'));
      fragment.append(row);
    }
    return fragment;
  }
  function populate() {
    list.replaceChildren();
    if (!shown.length) {
      const empty = document.createElement('div');
      empty.className = 'select-empty';
      empty.textContent = '未找到匹配项';
      list.append(empty);
      return;
    }
    low = Math.max(0, cursor - page / 2);
    high = Math.min(shown.length, low + page);
    list.append(rows(low, high));
  }
  function reveal(center = false) {
    highlight?.classList.remove('is-current');
    highlight = list.querySelector('#' + rowId(cursor));
    for (const el of [list, search]) {
      if (highlight) el?.setAttribute('aria-activedescendant', highlight.id);
      else el?.removeAttribute('aria-activedescendant');
    }
    if (!highlight) return;
    highlight.classList.add('is-current');
    const top = highlight.offsetTop, bottom = top + highlight.offsetHeight;
    if (center) list.scrollTop = (top + bottom - list.clientHeight) / 2;
    else if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }
  function go(i, dir = 1) {
    while (shown[i]?.disabled) i += dir;
    if (!shown[i]) return;
    cursor = i;
    if (cursor < low || cursor >= high) populate();
    reveal();
  }
  function filter() {
    const text = search.value.trim().toLowerCase();
    shown = text ? items.filter(item => (item.label + ' ' + item.group).toLowerCase().includes(text)) : items;
    cursor = shown.findIndex(item => !item.disabled);
    populate();
    place();
    list.scrollTop = 0;
    reveal();
  }
  function pick(i) {
    const item = shown[i];
    if (!item || item.disabled || !select.isConnected || select.matches(':disabled')) return;
    close();
    if (item.index === old || item.option !== select.options[item.index]) return;
    select.selectedIndex = item.index;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function keydown(e) {
    if (e.isComposing) return;
    if (e.key === 'Tab') { close(); return; }
    e.stopPropagation();
    const typing = e.target === search;
    const key = e.key;
    if (key === 'Escape') close();
    else if (key === 'Enter' || (!typing && key === ' ')) pick(cursor);
    else if (key === 'ArrowDown') go(cursor+1);
    else if (key === 'ArrowUp') go(cursor-1, -1);
    else if (!typing && key === 'Home') go(0);
    else if (!typing && key === 'End') go(shown.length-1, -1);
    else if (key === 'PageDown') go(Math.min(shown.length-1, cursor+7), -1);
    else if (key === 'PageUp') go(Math.max(0, cursor-7));
    else if (!typing && key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (search) {
        search.focus({preventScroll:true});
        search.value += key;
        filter();
      } else {
        const now = performance.now();
        prefix = (now - typedAt < 750 ? prefix : '') + key.toLowerCase();
        typedAt = now;
        go(shown.findIndex(item => !item.disabled && item.label.toLowerCase().startsWith(prefix)));
      }
    } else return;
    e.preventDefault();
  }
  function close() {
    if (active.signal.aborted) return;
    dismiss = null;
    active.abort();
    observer.disconnect();
    if (frame) cancelAnimationFrame(frame);
    select.removeAttribute('aria-expanded');
    select.removeAttribute('aria-controls');
    menu.close();
    menu.remove();
    if (select.isConnected && !select.hidden) select.focus({preventScroll:true});
  }
  const observer = new MutationObserver(records => {
    if (!select.isConnected || select.hidden || select.matches(':disabled') ||
        records.some(record => select.contains(record.target))) close();
  });
  observer.observe(select, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:['disabled','hidden','label','value']});
  for (let el = select.parentElement; el; el = el.parentElement) observer.observe(el, { childList:true });
  owner?.addEventListener('close', close, opts);
  search?.addEventListener('input', filter, opts);
  list.addEventListener('scroll', () => {
    // Large casts and timelines need only one window of options on open.
    if (low > 0 && list.scrollTop < 90) {
      const start = Math.max(0, low - page);
      const height = list.scrollHeight;
      list.prepend(rows(start, low));
      list.scrollTop += list.scrollHeight - height;
      low = start;
    }
    if (high < shown.length && list.scrollHeight - list.scrollTop - list.clientHeight < 90) {
      const end = Math.min(shown.length, high + page);
      list.append(rows(high, end));
      high = end;
    }
  }, { ...opts, passive:true });
  menu.addEventListener('click', e => {
    e.stopPropagation();
    const item = e.target.closest('.select-option');
    if (item) pick(Number(item.dataset.index));
    else if (e.target === menu) {
      const r = menu.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
    }
  }, opts);
  menu.addEventListener('cancel', e => { e.preventDefault(); close(); }, opts);
  menu.addEventListener('keydown', keydown, opts);
  window.addEventListener('resize', schedule, opts);
  view?.addEventListener('resize', schedule, opts);
  view?.addEventListener('scroll', schedule, opts);
  window.addEventListener('scroll', e => { if (!menu.contains(e.target)) schedule(); }, {...opts, capture:true, passive:true});
  dismiss = close;
  select.setAttribute('aria-expanded', 'true');
  select.setAttribute('aria-controls', list.id);
  if (cursor < 0 || items[cursor]?.disabled) cursor = items.findIndex(item => !item.disabled);
  populate();
  menu.showModal();
  place();
  reveal(true);
  if (firstKey) keydown({key:firstKey, target:list, stopPropagation(){}, preventDefault(){}});
}

export function registerSelectMenu() {
  const trigger = e => {
    const control = e.target.closest?.('select:not([multiple])');
    return control?.size <= 1 && !control.matches(':disabled') ? control : null;
  };
  // Blink opens its native picker on mousedown. Cancel that default, but
  // wait for click so a swipe through a settings page still scrolls.
  document.addEventListener('mousedown', e => {
    const select = trigger(e);
    if (!select || e.button !== 0) return;
    e.preventDefault();
    select.focus({preventScroll:true});
  }, true);
  document.addEventListener('click', e => {
    const select = trigger(e);
    if (!select) return;
    e.preventDefault();
    e.stopPropagation();
    showOptions(select);
  }, true);
  document.addEventListener('keydown', e => {
    const select = trigger(e);
    if (!select || e.isComposing || e.ctrlKey || e.metaKey) return;
    if (![' ', 'Enter', 'F4', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)
        && (e.key.length !== 1 || e.altKey)) return;
    e.preventDefault();
    e.stopPropagation();
    showOptions(select, e.altKey || [' ', 'Enter', 'F4'].includes(e.key) ? '' : e.key);
  }, true);
}
