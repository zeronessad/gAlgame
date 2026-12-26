import { indexStoryHistory } from './engine.js';
import { indexScriptHistory } from './game-session.js';
import { E, button } from './ui-elements.js';

const PAGE = 80;

export function historyIndex(story, game) {
  const player = story.player?.name;
  if (story.mode === 'script') return indexScriptHistory(game, game?.replay || story.sourceReplay, player);
  const branch = indexStoryHistory(story);
  const anchor = story.mode === 'hijack' && story.fork?.sourceCursor;
  if (!anchor?.path) return branch;
  // A previous insertion can already contain user messages. Its first user
  // line does not mark the start of this branch.
  const firstTurn = story.history.findIndex(m => m.at || Object.hasOwn(m, 'timelineAnchor'));
  const count = story.fork.historyLength ?? (firstTurn < 0 ? story.history.length : firstTurn);
  if (!Number.isSafeInteger(count) || count <= 0 || count > branch.length) return branch;
  const prefix = indexScriptHistory(game, anchor, player);
  if (!prefix.length) return branch;
  const checkpointIndex = branch.slice(count - 1, count)[0]?.checkpointIndex ?? -1;
  const offset = prefix.length - count;
  const length = branch.length + offset;
  return {
    length, rollbackCount: branch.rollbackCount,
    slice(start = 0, end = length) {
      const result = prefix.slice(start, end).map(line => ({
        ...line, kind: line.kind || 'assistant', turn: null,
        checkpointIndex: line.isCurrent ? checkpointIndex : -1,
        badge: line.isCurrent ? '分叉起点' : line.inserted ? 'AI 回复' : '原作前情',
        isCurrent: line.isCurrent && count === branch.length
      }));
      return end <= prefix.length ? result : result.concat(branch.slice(Math.max(count, start - offset), end - offset));
    }
  };
}

function dialogueRow(entry, script) {
  if (!script && entry.kind === 'user') {
    return `<div class="history-player">
      <div class="history-item-head"><div class="history-item-title">
        <strong>${E(entry.speaker)}</strong><span class="history-badge">你的行动</span>
      </div></div>
      <p>${E(entry.text)}</p>
    </div>`;
  }
  const meta = [!script && entry.turn != null ? `第 ${entry.turn + 1} 幕` : '', entry.chapter].filter(Boolean).join(' · ');
  const step = script ? `<span class="history-step mono">#${String(entry.stepIndex + 1).padStart(2, '0')}</span>` : '';
  const badge = script && entry.inserted ? (entry.kind === 'user' ? '你的行动' : 'AI 回复') : entry.badge;
  const attr = script && !entry.inserted ? `data-path-index="${entry.pathIndex}"`
    : entry.checkpointIndex >= 0 ? `data-index="${entry.checkpointIndex}"` : '';
  const action = entry.isCurrent ? '<span class="history-current-badge">当前</span>'
    : attr ? button('rollback-to', '回溯至此', 'back', 'text-btn history-rollback-btn', attr) : '';
  return `<div class="history-item ${entry.isCurrent ? 'is-current' : ''}">
    <div class="history-item-head">
      <div class="history-item-title">
        ${step}<strong>${E(entry.speaker)}</strong>
        ${meta ? `<span class="history-meta">${E(meta)}</span>` : ''}
        ${badge ? `<span class="history-badge">${E(badge)}</span>` : ''}
      </div>
      ${action}
    </div>
    <p>${E(entry.text || '（场景演出节点）')}</p>
    ${entry.chosenText ? `<div class="history-choice-tag">已选择：${E(entry.chosenText)}</div>` : ''}
  </div>`;
}

export function historyPage(index, script, page = 0) {
  if (!index.length) return '<p class="muted">故事刚刚开始。推进后的对话会保存在这里。</p>';
  const last = Math.ceil(index.length / PAGE) - 1;
  const end = index.length - page * PAGE;
  const start = Math.max(0, end - PAGE);
  const control = (label, n) => `<button type="button" class="btn quiet compact" data-history-page="${n}">${label}</button>`;
  const pager = last ? `<div class="history-pager">
    ${page < last ? control('上一页', page + 1) : ''}
    <span class="mono">${start + 1}–${end} / ${index.length}</span>
    ${page > 0 ? control('下一页', page - 1) : ''}
    ${page > 1 ? control('最新', 0) : ''}
  </div>` : '';
  return `<div class="history-summary">
    <span>共记录 ${index.length} 条剧情对话</span>
    <span>${index.rollbackCount ? '可回溯到标记的历史节点' : '继续推进后可回溯至先前节点'}</span>
  </div>
  ${pager}<div class="history-list">${index.slice(start, end).map(entry => dialogueRow(entry, script)).join('')}</div>${pager}`;
}

export function showHistory(story, game, modal, showModal) {
  const index = historyIndex(story, game);
  const script = story.mode === 'script';
  showModal('故事回看', historyPage(index, script), true);
  const body = modal.querySelector('.modal-body');
  body.scrollTop = body.scrollHeight;
  let page = 0;
  body.addEventListener('click', event => {
    const target = event.target.closest('[data-history-page]');
    if (!target) return;
    const next = Number(target.dataset.historyPage);
    body.innerHTML = historyPage(index, script, next);
    body.scrollTop = next > page || next === 0 ? body.scrollHeight : 0;
    body.focus({ preventScroll: true });
    page = next;
  });
}
