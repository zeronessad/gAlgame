import { unpacked } from '../../src/host-paths.js';
import { importGame, psbGuide, psbPath } from './unpacker.js';
import { packGameZip, selectGameFiles, unpackGameZip } from '../../src/story-graph.js';

export function createPluginRuntime(host) {
  const {
    getState, isImportBusy, setImportBusy, showModal, getModal,
    button, iconButton, field, filePicker, updateFilePickerStatus, confirmAction,
    runGameFileTask, installReviewedGame, downloadBlob, setMarkup, api, toast, render, I, E
  } = host;

  let unpackedPackages = [];

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const text = String(reader.result || '');
        const comma = text.indexOf(',');
        resolve(comma >= 0 ? text.slice(comma + 1) : text);
      };
      reader.onerror = () => reject(reader.error || new Error('文件读取失败'));
      reader.readAsDataURL(blob);
    });
  }

  function localUnpackedPackagesHtml() {
    if (window.AndroidBridge || !unpackedPackages.length) return '';
    const S = getState();
    const importedTitles = new Set(Object.values(S.games || {}).map(g => g.manifest?.title?.toLowerCase()));
    return `
      <div class="local-packages-block">
        <div class="section-label"><strong>本机已解包成品包</strong><span><code>${unpacked}/</code> · ${unpackedPackages.length} 个</span></div>
        <div class="package-grid compact">
          ${unpackedPackages.map(f => {
            const stemTitle = f.name.replace(/\.zip$/i, '');
            const alreadyImported = importedTitles.has(stemTitle.toLowerCase());
            return `
              <article class="package-card local-zip-card">
                <div class="package-card-head">
                  <div>
                    <h3>${E(f.name)}</h3>
                    <small>${(f.size / 1048576).toFixed(1)} MB · 本机 ZIP 包</small>
                  </div>
                  ${alreadyImported ? '<span class="package-badge">已导入工作台</span>' : '<span class="package-badge">未导入</span>'}
                </div>
                <div class="package-card-actions">
                  ${button('import-local-zip', '导入文件', 'upload', 'primary compact', `data-name="${E(f.name)}"`)}
                  ${button('local-zip-rename', '重命名', 'edit', 'quiet compact', `data-name="${E(f.name)}"`)}
                  ${iconButton('local-zip-delete', `删除磁盘包 ${f.name}`, 'trash', `data-name="${E(f.name)}"`, 'danger')}
                </div>
              </article>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  async function refreshLocalPackages() {
    if (window.AndroidBridge) return;
    try {
      const resp = await fetch('/api/unpack/local-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      });
      const data = resp.ok ? await resp.json() : null;
      if (Array.isArray(data?.files)) {
        unpackedPackages = data.files;
        const modal = getModal();
        const modalHost = modal.open ? modal.querySelector('#modal-local-packages-host') : null;
        if (modalHost) setMarkup(modalHost, localUnpackedPackagesHtml() || `<p class="muted">${unpacked}/ 目录下暂无 .zip 成品包。</p>`);
      }
    } catch {}
  }

  function openLocalPackagesModal() {
    showModal('本机已解包成品包', `
      <div class="game-workbench">
        <div class="game-toolbar">
          ${button('refresh-local-packages', '刷新列表', null, 'quiet compact')}
        </div>
        <div id="modal-local-packages-host">${localUnpackedPackagesHtml() || `<p class="muted">${unpacked}/ 目录下暂无 .zip 成品包。</p>`}</div>
      </div>
    `, true);
    void refreshLocalPackages();
  }

  function localRenameModal(rawName) {
    showModal(`重命名本机成品包 · ${E(rawName)}`, `
      <form id="local-zip-rename-form" class="game-workbench">
        <input type="hidden" name="name" value="${E(rawName)}">
        ${field('新文件名（将自动保留 .zip 后缀）', 'nextName', rawName.replace(/\.zip$/i, ''), { required: true, maxlength: 120 })}
        <div class="modal-actions">
          <button type="button" class="btn quiet" data-action="close-modal">取消</button>
          <button type="submit" class="btn primary">${I('check')}<span>保存名称</span></button>
        </div>
      </form>
    `);
  }

  async function saveZipOnDesktop(title, zipBlob) {
    if (window.AndroidBridge) return `Downloads/gAlgame/${title}.zip`;
    try {
      const response = await fetch(`/api/unpack/save-zip?title=${encodeURIComponent(title || 'UnpackedGame')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: zipBlob
      });
      if (response.ok) {
        const data = await response.json();
        if (data.savedPath) return data.savedPath;
      }
    } catch {}
    return `${unpacked}/${title}.zip`;
  }

  async function runDesktopAutoUnpack(files, options, extraOptions = {}) {
    options.log('正在后台调用桌面解包引擎…');
    const payloadFiles = await Promise.all(files.map(async file => ({
      path: file.webkitRelativePath || file.name,
      base64: await blobToBase64(file)
    })));
    const response = await fetch('/api/unpack/auto', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: options.title,
        password: extraOptions.password || '',
        files: payloadFiles
      })
    });
    if (!response.ok) {
      let errData = {};
      try { errData = await response.json(); } catch {}
      const err = new Error(errData.error || '桌面后台解包失败');
      if (errData.code === 'PASSWORD_REQUIRED' || response.status === 422) err.code = 'PASSWORD_REQUIRED';
      throw err;
    }
    const zip = await response.blob();
    const game = await unpackGameZip(zip);
    const serverLogs = JSON.parse(decodeURIComponent(response.headers.get('X-Import-Log') || '%5B%5D'));
    const savedPath = decodeURIComponent(response.headers.get('X-Saved-Zip-Path') || '') || `${unpacked}/${game.manifest.title}.zip`;
    return { zip, game, serverLogs, savedPath };
  }

  function showUnpackPasswordModal(files, reason, extraOptions = {}) {
    showModal('输入解包密码', `
      <form id="game-unpack-password-form" class="game-workbench">
        <p class="modal-intro">${E(reason || '该归档受密码保护，请输入解包密码后继续提取。')}</p>
        ${field('解包密码 / 密钥', 'password', extraOptions.password || '', {
          type: 'password',
          required: true,
          placeholder: '输入归档密码或解密密钥',
          hint: '密码仅用于本次本机解包，不会上传至任何外部服务。'
        })}
        <div class="game-import-log" id="game-import-log" role="status" aria-live="polite"></div>
        <p class="form-error" role="alert">${extraOptions.retryError ? E(extraOptions.retryError) : ''}</p>
        <div class="modal-actions">
          ${button('game-unpack-files', '返回重新选择', null, 'quiet')}
          <button type="submit" class="btn primary">${I('check')}<span>确认密码并继续解包</span></button>
        </div>
      </form>
    `);
    const pwdForm = getModal().querySelector('#game-unpack-password-form');
    pwdForm?.addEventListener('submit', event => {
      event.preventDefault();
      event.stopPropagation();
      const password = pwdForm.elements.password.value;
      if (!password) {
        pwdForm.querySelector('.form-error').textContent = '请输入解包密码';
        return;
      }
      pwdForm.querySelector('.form-error').textContent = '';
      doGameUnpack(files, pwdForm, { ...extraOptions, password, fromPasswordModal: true }).catch(error => toast(error.message, true));
    });
  }

  function showMobileUnsupportedUnpackModal(files, title, reason = '') {
    const safeTitle = String(title || files?.[0]?.name?.replace(/\.[^.]+$/, '') || 'Game').trim() || 'Game';
    const fileNames = (files || []).slice(0, 3).map(f => f.name).join('、');
    showModal('请使用电脑端解包该格式', `
      <div class="game-workbench">
        <p class="modal-intro">当前所选文件（<strong>${E(fileNames || safeTitle)}</strong>）需使用电脑端解包引擎处理，手机端暂无法直接解包该格式。</p>
        ${reason ? `<p class="muted" style="margin:0 0 8px">原因：${E(reason)}</p>` : ''}
        <div class="settings-note">
          ${I('info')}
          <span>请在电脑端打开 WebUI，在「插件库 -> Galgame 通用解包器」中选择「打开解包器」，生成标准 <code>.zip</code> 游戏包。</span>
        </div>
        <div class="game-import-log" role="status">电脑端自动保存路径：${unpacked}/${E(safeTitle)}.zip
电脑端手动下载路径：系统「下载 (Downloads)」目录/${E(safeTitle)}.zip
手机端导出保存路径：Downloads/gAlgame/${E(safeTitle)}.zip</div>
        <p class="muted" style="margin:0">将电脑端生成的 <code>${E(safeTitle)}.zip</code> 传至手机后，在「故事库」中选择「导入 -> 导入文件」。</p>
        <div class="modal-actions">
          ${button('game-unpack-files', '返回重新选择', null, 'quiet')}
          ${button('close-modal', '知道了', 'check', 'primary')}
        </div>
      </div>
    `);
  }

  function showUnpackedGame(zip, game, lines, savedPath = '') {
    const filename = `${game.manifest.title}.zip`;
    const resolvedPath = savedPath || (window.AndroidBridge ? `Downloads/gAlgame/${filename}` : `${unpacked}/${filename}`);
    const pathNote = window.AndroidBridge
      ? `点击「下载 ZIP」将保存至手机：<code>${E(resolvedPath)}</code>`
      : `标准 .zip 游戏包已自动保存至：<code>${E(resolvedPath)}</code>`;
    showModal('解包完成', `
      <div class="game-workbench">
        <p>已生成 <strong>${E(filename)}</strong>。现在导入工作台吗？</p>
        <div class="settings-note">${I('folder')}<span>${pathNote}</span></div>
        ${lines.length ? `<details><summary>处理日志</summary><div class="game-import-log">${E(lines.join('\n'))}</div></details>` : ''}
        <p class="form-error" role="alert"></p>
        <div class="modal-actions">
          ${button('close-modal', '暂不导入', null, 'quiet')}
          <button type="button" class="btn quiet" data-unpack-download>${I('download')}<span>下载 ZIP</span></button>
          <button type="button" class="btn primary" data-unpack-confirm>确认导入</button>
        </div>
      </div>
    `);
    const body = getModal().querySelector('.modal-body');
    const loadButton = body.querySelector('[data-unpack-confirm]');
    body.querySelector('[data-unpack-download]').onclick = () => downloadBlob(zip, filename);
    loadButton.onclick = async () => {
      if (isImportBusy()) return;
      setImportBusy(true);
      loadButton.disabled = true;
      try { await installReviewedGame(game); }
      catch (error) {
        body.querySelector('.form-error').textContent = error.message;
        loadButton.disabled = false;
      } finally {
        setImportBusy(false);
      }
    };
  }

  function doGameUnpack(files, form, extraOptions = {}) {
    return runGameFileTask(files, form, '正在解包…', async (options, lines) => {
      const modal = getModal();
      if (files.every(f => psbPath(f.name))) throw new Error(psbGuide);
      // Never send NOA containers or PSB assets through the base64 upload fallback.
      const desktopFiles = files.filter(f => !psbPath(f.name));
      const rangeOnly = desktopFiles.some(f => /\.noa$/i.test(f.name));
      const unpackDesktopFiles = async () => {
        const result = await runDesktopAutoUnpack(desktopFiles, options, extraOptions);
        if (desktopFiles.length !== files.length) result.serverLogs.push(psbGuide);
        return result;
      };
      const hasSqliteDb = files.some(f => /(?:^|\/)script(?:_sm|_text)?\.db$/i.test(f.webkitRelativePath || f.name));
      const hasDesktopExtendedFormat = files.some(f => /\.(?:int|ypf|pac|npa|cpz|lpk|paz|vfs|gxp|ast|asb|tlg|dds|psd|pvr|ktx2?)$/i.test(f.name));

      if (hasSqliteDb && window.AndroidBridge) {
        showMobileUnsupportedUnpackModal(files, options.title, 'SQLite 脚本数据库（script.db）需使用电脑端内置数据库引擎解包。');
        return;
      }

      try {
        if (!window.AndroidBridge && !rangeOnly && (hasSqliteDb || hasDesktopExtendedFormat)) {
          const { zip, game, serverLogs, savedPath } = await unpackDesktopFiles();
          if (modal.open && form.isConnected) showUnpackedGame(zip, game, serverLogs.length ? serverLogs : lines.slice(1), savedPath);
          return;
        }

        let game;
        try {
          game = await importGame(await selectGameFiles(files), { ...options, ...extraOptions, aggressive: true });
        } catch (innerError) {
          if (!modal.open || !form.isConnected) return;
          if (rangeOnly || innerError?.code === 'PASSWORD_REQUIRED' || window.AndroidBridge) throw innerError;
          const { zip, game: autoGame, serverLogs, savedPath } = await unpackDesktopFiles();
          if (modal.open && form.isConnected) showUnpackedGame(zip, autoGame, serverLogs.length ? serverLogs : lines.slice(1), savedPath);
          return;
        }

        if (!modal.open || !form.isConnected) return;
        options.log('正在生成 ZIP…');
        const zip = await packGameZip(game, { asBlob: true });
        if (!modal.open || !form.isConnected) return;
        const savedPath = await saveZipOnDesktop(game.manifest.title, zip);
        if (modal.open && form.isConnected) showUnpackedGame(zip, game, lines.slice(1, -1), savedPath);
      } catch (error) {
        // The user may have closed this picker or already opened another one.
        if (!modal.open || !form.isConnected) return;
        if (error?.code === 'PASSWORD_REQUIRED') {
          showUnpackPasswordModal(files, error.message, {
            ...extraOptions,
            retryError: extraOptions.fromPasswordModal ? error.message : ''
          });
          return;
        }
        if (window.AndroidBridge && !rangeOnly) {
          showMobileUnsupportedUnpackModal(files, options.title, error.message);
          return;
        }
        throw error;
      }
    });
  }

  function openUnpackFilesModal() {
    const formats = '选择游戏归档（XP3、RPA、NOA 明文包、NSA、SAR、NS2、PFS、ARC、BIN、INT、YPF、PAC、CPZ、001、script.db 等）、ZIP 或剧本与素材';
    const accept = '.noa,.psb,.xp3,.rpa,.nsa,.sar,.ns2,.pfs,.arc,.bin,.001,.db,.int,.ypf,.pac,.npa,.cpz,.lpk,.paz,.vfs,.gxp,.ast,.asb,.dat,.pak,.zip,.rpy,.ks,.txt,.json,image/*,audio/*,video/*';
    showModal('解包文件 · Galgame 通用解包器', `
      <form id="game-unpack-form" class="game-workbench">
        <div class="game-drop">
          <small id="story-import-formats">${formats}，也可直接拖入。</small>
          ${filePicker({ name: 'files', accept, multiple: true, description: 'story-import-formats' })}
          ${!window.AndroidBridge ? filePicker({ name: 'folder', label: '选择游戏目录', directory: true }) : ''}
        </div>
        <div class="game-import-log" id="game-import-log" role="status" aria-live="polite"></div>
        <div class="modal-actions">
          ${!window.AndroidBridge ? button('open-local-unpacked-modal', '本机成品包', 'folder', 'quiet') : ''}
          <button type="submit" class="btn primary">解包并打包</button>
        </div>
      </form>
    `);
    const form = getModal().querySelector('form');
    const drop = form.querySelector('.game-drop');
    drop.addEventListener('dragover', event => event.preventDefault());
    drop.addEventListener('drop', event => {
      event.preventDefault();
      doGameUnpack([...event.dataTransfer.files], form).catch(error => toast(error.message, true));
    });
    form.elements.files.addEventListener('change', () => {
      if (form.elements.folder) {
        form.elements.folder.value = '';
        updateFilePickerStatus(form.elements.folder);
      }
    });
    form.elements.folder?.addEventListener('change', () => {
      form.elements.files.value = '';
      updateFilePickerStatus(form.elements.files);
    });
  }

  return {
    async importGameEntries(entries, options) {
      return importGame(entries, options);
    },
    async runTool(toolId) {
      if (toolId === 'local-packages') {
        openLocalPackagesModal();
        return true;
      }
      if (toolId === 'unpack-files') {
        openUnpackFilesModal();
        return true;
      }
      return false;
    },
    async handleAction(action, el) {
      if (action === 'game-unpack-files') {
        openUnpackFilesModal();
        return true;
      }
      if (action === 'open-local-unpacked-modal') {
        openLocalPackagesModal();
        return true;
      }
      if (action === 'refresh-local-packages') {
        await refreshLocalPackages();
        toast('已刷新本机作品包列表');
        return true;
      }
      if (action === 'local-zip-rename') {
        localRenameModal(el.dataset.name);
        return true;
      }
      if (action === 'local-zip-delete') {
        const targetName = el.dataset.name;
        if (!targetName) return true;
        confirmAction({
          secondConfirm: true,
          title: '删除本机已解包成品',
          message: `确定从磁盘 ${unpacked}/ 目录永久删除「${targetName}」吗？（已导入到工作台的副本不会受影响）`,
          confirmLabel: '确认删除文件',
          onConfirm: async () => {
            await api('unpack/local-delete', { name: targetName });
            await refreshLocalPackages();
            render();
            toast(`已删除 ${targetName}`);
          }
        });
        return true;
      }
      if (action === 'import-local-zip') {
        const name = el.dataset.name;
        if (!name || isImportBusy()) return true;
        setImportBusy(true);
        el.disabled = true;
        try {
          toast(`正在读取 ${name}…`);
          const resp = await fetch('/api/unpack/local-read', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name })
          });
          if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error || '读取本地游戏包失败');
          const zipBlob = await resp.blob();
          const game = await unpackGameZip(zipBlob);
          await installReviewedGame(game);
        } finally {
          setImportBusy(false);
          if (el.isConnected) el.disabled = false;
        }
        return true;
      }
      return false;
    },
    async handleSubmit(form, data) {
      if (form.id === 'game-unpack-form') {
        const folder = [...form.elements.folder?.files || []];
        await doGameUnpack([...form.elements.files.files, ...folder], form);
        return true;
      }
      if (form.id === 'local-zip-rename-form') {
        const result = await api('unpack/local-rename', { name: data.name, nextName: data.nextName });
        host.closeModal();
        await refreshLocalPackages();
        render();
        toast(`已重命名为 ${result.name}`);
        return true;
      }
      return false;
    }
  };
}
