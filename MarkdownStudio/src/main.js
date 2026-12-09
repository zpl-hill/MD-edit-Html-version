/* main.js — 应用装配与生命周期。构建时被包成 async IIFE 作为入口。 */
import { detectCapabilities } from "./platform.js";
import { icon } from "./icons.js";
import { hasNotices, buildNoticesMarkup } from "./notices.js";
import { getPref, setPref, listRecent, touchRecent, forgetRecent, createStorageAdapter, putEmergencyDraft, putEmergencyDraftSync, readEmergencyDraft, clearEmergencyDraft } from "./storage.js";
import { createThemeController } from "./theme.js";
import { createShortcutRegistry } from "./shortcuts.js";
import { createParser } from "./parser.js";
import { createEditor } from "./editor.js";
import { createPreviewController } from "./viewer.js";
import { createTocTree } from "./toc.js";
import { createSearchController } from "./search.js";
import { createPreviewSearch } from "./previewSearch.js";
import { AUTHOR_NAME, AUTHOR_EMAIL } from "./author.js";
import { APP_VERSION, APP_VERSION_LABEL } from "./version.js";
import { createImageViewer } from "./imageViewer.js";
import { createFileService } from "./fileService.js";
import { createDesktopBridge } from "./desktopBridge.js";
import { createTabs } from "./tabs.js";
import { createPrintController } from "./print.js";
import { createPrintSetup } from "./printSetup.js";
import { createDocxExporter } from "./exportDocx.js";
import { createHelpController } from "./help.js";
import { imageFilesFromDataTransfer, imageFilesFromClipboard, fileToMarkdownImage, buildImageSnippet, toLocalAbsolutePath } from "./imageData.js";
import { createImageInserter } from "./imageInsert.js";
const $ = selector => document.querySelector(selector);

let uiScale = 1.15;

/* 界面字体缩放：默认值由 CSS 按屏幕宽度给出（大屏更大），用户可用 A− / A+ 覆盖并持久化。 */
function applyUiScale(value, persist) {
  const scale = Math.max(0.9, Math.min(1.7, Math.round(Number(value) * 100) / 100));
  if (!Number.isFinite(scale)) return uiScale;
  uiScale = scale;
  document.documentElement.style.setProperty('--ui-scale', String(scale));
  const label = $('#ui-scale-label');
  if (label) label.textContent = Math.round(scale * 100) + '%';
  if (persist) setPref('uiScale', scale);
  return scale;
}

function initUiScale() {
  const saved = getPref('uiScale', null);
  const fromCss = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-scale'));
  applyUiScale(saved != null && Number.isFinite(Number(saved)) ? Number(saved) : (fromCss || 1.15), false);
}

initUiScale();
const SAMPLE = [
  '# Markdown Studio Lite',
  '',
  '欢迎使用！这是一个**完全离线**的 Markdown 编辑、预览与导出工具。',
  '',
  '## 快速开始',
  '',
  '1. 在左侧编辑 Markdown，右侧实时预览。',
  '2. 目录会自动生成，点击即可跳转。',
  '3. 使用 `Ctrl+S` 保存，`Ctrl+Shift+P` 打印 / 另存为 PDF。',
  '',
  '## 功能一览',
  '',
  '| 模块 | 状态 |',
  '| --- | --- |',
  '| 实时预览 | 支持 |',
  '| 目录导航 | 支持 |',
  '| 代码高亮 | 支持 |',
  '| 数学公式 | 支持 |',
  '| Word 导出 | 支持 |',
  '',
  '### 代码',
  '',
  '```javascript',
  'const answer = 42;',
  'console.log(`hello ${answer}`);',
  '```',
  '',
  '### 公式',
  '',
  '行内公式 $E = mc^2$，以及独立公式：',
  '',
  '$$\\text{GRR} = \\sqrt{\\sigma_{EV}^2 + \\sigma_{AV}^2}$$',
  '',
  '> 数据只保存在本机。刷新后可通过草稿横幅恢复。',
  '',
  '---',
  '',
  '*Markdown Studio Lite · 单文件离线运行*'
].join('\n');

let storage = null;
let currentDocId = 'draft';
let dirty = false;
let headings = [];
let autosaveTimer = null;
let viewMode = 'split';
let previewSearch = null;

function setStatus(message) {
  const el = $('#status-text');
  if (el) el.textContent = message;
}

function setSaveStatus(message) {
  const el = $('#status-save');
  if (el) el.textContent = message;
}

function timeNow() {
  const d = new Date();
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

/* 浏览器标签页显示当前文档名，新建 / 打开 / 另存为后都能一眼看出在编辑哪份文件。 */
function syncTitle(name) {
  document.title = 'Markdown Studio Lite — ' + (name || fileService.getName());
}

function banner(message, actions) {
  const root = $('#banner');
  if (!root) return;
  root.innerHTML = '';
  const text = document.createElement('span');
  text.textContent = message;
  root.appendChild(text);
  (actions || []).forEach(action => {
    const button = document.createElement('button');
    button.textContent = action.label;
    button.onclick = action.run;
    root.appendChild(button);
  });
  root.classList.add('visible');
}

function hideBanner() {
  const root = $('#banner');
  if (root) { root.classList.remove('visible'); root.innerHTML = ''; }
}

function updateCounts(text) {
  const el = $('#status-doc');
  if (!el) return;
  const source = text != null ? text : editorRef.getText();
  const stats = editorRef.getStats();
  let words;
  if (source.length > 1000000) {
    // 大文档：按前 64 KB 采样估算词数，避免每次按键全量扫描 10 MB 文本（约 150 万词）。
    const sample = source.slice(0, 65536);
    const density = (sample.match(/\S+/g) || []).length / Math.max(1, sample.length);
    words = '~' + Math.round(source.length * density);
  } else {
    words = String((source.trim().match(/\S+/g) || []).length);
  }
  el.textContent = stats.lines + ' 行 · ' + words + ' 词 · ' + formatSize(new Blob([source]).size);
}

let editorRef = null;

const storageReady = createStorageAdapter();
storage = await storageReady;
const capability = storage.capability();
$('#status-backend').textContent = '存储: ' + capability.backend +
  (capability.backend === 'indexeddb' ? '' : '（降级）');
if (capability.backend !== 'indexeddb') {
  setStatus('存储能力受限：' + (capability.reason || capability.backend) + '，请手动保存文件');
}

/* 桌面版（Tauri）才有原生桥接；浏览器里 enabled=false，行为与之前完全一致。 */
const desktop = createDesktopBridge();

/* 常驻标签条：只负责「显示哪些文档可以一键切过去」，文档切换仍统一走
   activateRecent()（先暂存当前 → 再恢复目标），不引入第二份编辑器状态。 */
const tabs = createTabs({
  onActivate: id => activateTab(id),
  onClose: id => closeTab(id)
});

function syncTabs() {
  tabs.add({
    id: currentDocId,
    name: fileService.getName(),
    path: desktop.enabled ? desktop.getPath() : null
  });
  tabs.setActive(currentDocId);
  tabs.render();
}

function activateTab(id) {
  if (!id) return;
  if (id === currentDocId) { closeQuickSwitch(); return; }
  const fromTab = tabs.list().find(entry => entry.id === id);
  const fromRecent = listRecent().find(entry => entry.id === id);
  if (!fromTab && !fromRecent) {
    setStatus('该标签的文档已不在本机缓存中，请用「最近文件」或「打开」重新载入');
    return;
  }
  const item = Object.assign({}, fromRecent || {}, fromTab || {}, { id });
  if (!item.path && fromRecent && fromRecent.path) item.path = fromRecent.path;
  activateRecent(item).catch(e => {
    console.error('[tabs]', e);
    setStatus('切换失败：' + (e && e.message ? e.message : e));
  });
}

/* 关闭标签只移出标签条，不删缓存。关掉的是当前标签时，先切到相邻标签，
   activateRecent() 会顺带把正在关闭的文档暂存到缓存 + 最近文件，随时能找回。 */
function closeTab(id) {
  const rest = tabs.list().filter(entry => entry.id !== id);
  if (id === tabs.active() && !rest.length) {
    setStatus('至少保留一个标签；想清空当前内容请用「新建」');
    return;
  }
  tabs.remove(id);
  if (id === tabs.active()) activateTab(rest[rest.length - 1].id);
  else tabs.render();
}

const fileService = createFileService({
  initialName: 'untitled.md',
  native: desktop.enabled ? desktop : null,
  onOpen: result => {
    currentDocId = result.id;
    touchRecent({
      id: result.id, name: result.name, size: result.size, source: 'file',
      path: result.path || null
    });
    renderRecent();
    syncTabs();
    // 打开即缓存：拖入 .md 与「打开」都走 onOpen，保证标签随时能切回来
    cacheDocument(result.id, result.name, result.text);
    syncTitle(result.name);
    setStatus('已打开 ' + result.name);
  },
  onLimit: size => window.confirm('文件约 ' + formatSize(size) + '，超出设计容量 20 MB，可能卡顿。仍要继续吗？')
});

editorRef = createEditor({ parent: $('#editor-host'), initial: getPref('startupBlank', false) ? '' : SAMPLE });
const colorController = (() => {
  const menu = $('#color-menu');
  const trigger = $('#toolbar [data-action="color"]');
  const recentHost = $('#color-recent');
  const picker = $('#custom-color-input');
  const presets = {
    '#E53935': 'md-color-red',
    '#EF6C00': 'md-color-orange',
    '#2E7D32': 'md-color-green',
    '#1976D2': 'md-color-blue',
    '#7B1FA2': 'md-color-purple',
    '#616161': 'md-color-gray'
  };
  let recent = getPref('recentColors', []);
  if (!Array.isArray(recent)) recent = [];
  recent = recent.filter(value => /^#[0-9a-f]{6}$/i.test(value)).map(value => value.toLowerCase()).slice(0, 5);

  function ensureCustomRule(hex) {
    const value = String(hex || '').toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(value)) return;
    let style = $('#mdsl-custom-color-styles');
    if (!style) {
      style = document.createElement('style');
      style.id = 'mdsl-custom-color-styles';
      document.head.appendChild(style);
    }
    const className = 'md-color-custom-' + value.slice(1);
    const selector = '.' + className + '{color:' + value + '}';
    if (style.textContent.indexOf(selector) === -1) style.appendChild(document.createTextNode(selector + '\n'));
  }

  function colorClass(hex) {
    const normalized = String(hex || '').toUpperCase();
    return presets[normalized] || ('md-color-custom-' + normalized.slice(1).toLowerCase());
  }

  function syncStyles(source) {
    const text = String(source || '');
    if (text.indexOf('md-color-custom-') === -1) return;
    const pattern = /md-color-custom-([0-9a-f]{6})/gi;
    let match;
    while ((match = pattern.exec(text)) !== null) ensureCustomRule('#' + match[1]);
  }

  function renderRecent() {
    recentHost.replaceChildren();
    if (!recent.length) {
      const empty = document.createElement('span');
      empty.className = 'color-menu-title';
      empty.textContent = '暂无记录';
      recentHost.appendChild(empty);
      return;
    }
    recent.forEach(hex => {
      const button = document.createElement('button');
      button.className = 'color-option';
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.setAttribute('data-color-hex', hex);
      button.setAttribute('aria-label', '最近颜色 ' + hex);
      const swatch = document.createElement('span');
      swatch.className = 'color-swatch';
      swatch.style.backgroundColor = hex;
      const label = document.createElement('span');
      label.textContent = hex;
      button.append(swatch, label);
      recentHost.appendChild(button);
    });
  }

  function remember(hex) {
    recent = [hex.toLowerCase()].concat(recent.filter(value => value.toLowerCase() !== hex.toLowerCase())).slice(0, 5);
    setPref('recentColors', recent);
    renderRecent();
  }

  function apply(hex) {
    ensureCustomRule(hex);
    try {
      editorRef.applyColor(colorClass(hex));
    } catch (e) {
      close();
      setStatus(e && e.message ? e.message : '上色失败');
      return;
    }
    remember(hex);
    close();
    setStatus('已应用字体颜色 ' + hex);
  }

  function positionMenu() {
    const rect = trigger.getBoundingClientRect();
    const width = menu.offsetWidth || 250;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const top = rect.bottom + menu.offsetHeight + 8 < window.innerHeight
      ? rect.bottom + 6
      : Math.max(8, rect.top - menu.offsetHeight - 6);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  }

  function open() {
    syncStyles(editorRef.getText());
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    positionMenu();
    const firstOption = menu.querySelector('.color-option');
    if (firstOption) firstOption.focus();
  }

  function close() {
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
  }

  function toggle() {
    if (menu.hidden) open();
    else close();
  }

  menu.addEventListener('click', event => {
    const clearButton = event.target.closest('[data-color-clear]');
    if (clearButton) {
      try {
        editorRef.applyColor(null);
        setStatus('已清除字体颜色');
      } catch (e) {
        setStatus(e && e.message ? e.message : '清除颜色失败');
      }
      close();
      return;
    }
    const option = event.target.closest('[data-color-hex]');
    if (option) {
      const hex = option.getAttribute('data-color-hex');
      if (/^#[0-9a-f]{6}$/i.test(hex || '')) apply(hex);
    }
  });
  picker.addEventListener('change', () => {
    if (/^#[0-9a-f]{6}$/i.test(picker.value)) apply(picker.value);
  });
  document.addEventListener('pointerdown', event => {
    if (!menu.hidden && !menu.contains(event.target) && !trigger.contains(event.target)) close();
  });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !menu.hidden) {
      close();
      trigger.focus();
    }
  });

  renderRecent();
  syncStyles(editorRef.getText());
  return { open, close, toggle, syncStyles };
})();
const parser = createParser();

/* 桌面版：把 ![](pic.png) / ![](C:/x/pic.png) 换成 WebView 能加载的内部 URL。
   浏览器版不动 —— file:// 下浏览器会按页面位置自行解析相对路径。 */
const localImageCache = new Map();
const localImageFailed = new Set();

function rewriteLocalImages(root) {
  if (!desktop.enabled || !desktop.assetUrl) return;
  const base = desktop.getPath();
  root.querySelectorAll('img').forEach(img => {
    const raw = img.getAttribute('src') || '';
    if (!raw || img.getAttribute('data-mdsl-local')) return;
    const abs = toLocalAbsolutePath(raw, base);
    if (!abs) return;
    img.setAttribute('data-mdsl-local', abs);
    if (localImageFailed.has(abs)) return;
    if (localImageCache.has(abs)) { img.setAttribute('src', localImageCache.get(abs)); return; }
    img.setAttribute('src', desktop.assetUrl(abs));
    img.addEventListener('error', () => {
      desktop.readImageDataUrl(abs).then(url => {
        localImageCache.set(abs, url);
        img.setAttribute('src', url);
      }).catch(() => { localImageFailed.add(abs); });
    }, { once: true });
  });
}

const viewer = createPreviewController({
  container: $('#preview'),
  onHeadings: list => {
    headings = list;
    tocRef.setHeadings(list);
  },
  onStatus: setStatus,
  // 预览 DOM 被整体替换 / 代码块延迟高亮后，重建「预览内查找」的高亮。
  onRendered: () => {
    rewriteLocalImages($('#preview'));
    if (previewSearch) previewSearch.refresh();
  },
  onHighlighted: () => { if (previewSearch) previewSearch.refresh(); }
});

let tocRef = createTocTree($('#toc-tree'), {
  onNavigate: id => setStatus('跳转到 #' + id)
});

const search = createSearchController(editorRef);
previewSearch = createPreviewSearch({
  container: $('#preview'),
  bar: $('#find-bar'),
  input: $('#find-input'),
  count: $('#find-count'),
  onStatus: setStatus
});

/* 阅读模式下编辑器被隐藏：Ctrl+F 改走「预览内查找」；
   Ctrl+H 替换必须看到源码，先切回三栏视图再打开 CM6 替换面板。 */
function doFind() {
  if (viewMode === 'reader') { previewSearch.open(); return; }
  search.find();
}

function doReplace() {
  if (viewMode === 'reader') {
    applyView('split', true);
    setStatus('替换需要编辑器，已切回三栏视图');
  }
  setTimeout(() => search.replace(), 60);
}

const imageViewer = createImageViewer();

const printController = createPrintController({
  getHtml: () => viewer.getHtml(),
  getTitle: () => {
    const first = headings[0];
    return first ? first.text : fileService.getName();
  },
  settings: getPref('printSettings', null),
  onSettings: settings => setPref('printSettings', settings),
  onStatus: setStatus
});

/* 打印设置（纸张 / 方向 / 页边距）：对话框只改设置，出纸仍走系统打印对话框。 */
const printSetup = createPrintSetup({ controller: printController });

const docxExporter = createDocxExporter({
  desktop,
  getTokens: () => parser.lex(editorRef.getText()),
  getTitle: () => (headings[0] ? headings[0].text : fileService.getName())
});

const theme = createThemeController(value => editorRef.setTheme(value));

const help = createHelpController({
  dialog: $('#help-dialog'),
  onInsert: text => {
    // 阅读模式下编辑器是隐藏的，先切回可编辑视图再插入示例
    if (viewMode === 'reader') applyView('split', true);
    editorRef.insertText(text);
    editorRef.focus();
    setStatus('已插入语法示例，把占位文字改成自己的内容即可');
  }
});

editorRef.onChange(text => {
  dirty = true;
  colorController.syncStyles(text);
  viewer.scheduleRender(text);
  updateCounts(text);
  setSaveStatus('有未保存更改');
});
editorRef.onScroll(ratio => viewer.syncScroll(ratio));

$('#preview').addEventListener('click', event => {
  const image = event.target.closest('img[data-viewer]');
  if (image) imageViewer.open(image.getAttribute('src'), image.getAttribute('alt'));
  const anchor = event.target.closest('a[href^="#"]');
  if (anchor) {
    event.preventDefault();
    const id = decodeURIComponent(anchor.getAttribute('href').slice(1));
    tocRef.goto(id);
  }
});

async function saveSnapshot(trigger) {
  if (!dirty) return;
  const text = editorRef.getText();
  try {
    await storage.putSnapshot({
      docId: currentDocId, at: Date.now(), content: text,
      name: fileService.getName(), trigger
    });
    await putEmergencyDraft(text, fileService.getName());
    dirty = false;
    setSaveStatus('自动保存 ' + timeNow());
  } catch (e) {
    setSaveStatus('自动保存失败');
    console.warn('[autosave]', e);
  }
}

async function saveFile() {
  const text = editorRef.getText();
  let name = null;
  try {
    name = await fileService.save(text);
  } catch (e) {
    setStatus('保存失败：' + (e && e.message ? e.message : e));
    return;
  }
  if (!name) { setStatus('已取消保存'); return; }
  syncTitle(name);
  try {
    await storage.putDoc({ id: currentDocId, name, content: text, updatedAt: Date.now(), version: 1 });
    await storage.clearSnapshots(currentDocId);
    clearEmergencyDraft();
    touchRecent({
      id: currentDocId, name, size: text.length, source: 'file',
      path: desktop.enabled ? desktop.getPath() : null
    });
    renderRecent();
    syncTabs();
  } catch (e) { console.warn('[save]', e); }
  dirty = false;
  setSaveStatus('已保存 ' + timeNow());
  setStatus(desktop.enabled
    ? '已保存到 ' + fileService.getName()
    : '已下载 ' + name + '；正文已存入本机存储');
}

async function saveAs() {
  let name = null;
  try {
    name = await fileService.saveAs(editorRef.getText());
  } catch (e) {
    setStatus('另存为失败：' + (e && e.message ? e.message : e));
    return;
  }
  if (!name) return;
  syncTitle(name);
  /* 另存为会改变文件名与（桌面版）磁盘路径：同步缓存与最近文件，
     否则快速切换列表里仍是旧名字，桌面版还会写回旧路径。 */
  try {
    const text = editorRef.getText();
    await cacheDocument(currentDocId, name, text);
    await storage.clearSnapshots(currentDocId);
    clearEmergencyDraft();
    touchRecent({
      id: currentDocId, name, size: text.length, source: 'file',
      path: desktop.enabled ? desktop.getPath() : null
    });
    renderRecent();
    syncTabs();
  } catch (e) { console.warn('[save-as]', e); }
  dirty = false;
  setStatus('已另存为 ' + name);
  setSaveStatus('已保存 ' + timeNow());
}

async function openFile() {
  let result = null;
  try {
    result = await fileService.open();
  } catch (e) {
    setStatus('打开失败：' + (e && e.message ? e.message : e));
    return;
  }
  if (!result) return;
  /* 打开即写正文缓存：最近文件条目此前只记元数据，未保存过的文件点开时
     getDoc() 会返回 null，表现为「点了没反应」。 */
  await cacheDocument(currentDocId, result.name, result.text);
  editorRef.reset(result.text);
  viewer.render(result.text);
  updateCounts();
  dirty = false;                       // 放在最后，压住 reset 触发的同步回调
  setSaveStatus('已打开 ' + timeNow());
}

/* 桌面版：宿主送进来的文件（双击 .md 的命令行参数，或第二个实例转发）。
   取一次即清空，避免下次刷新又重开同一个文件。 */
async function openFromHost() {
  if (!desktop.enabled) return null;
  let doc = null;
  try {
    doc = await desktop.takePending();
  } catch (e) {
    setStatus('打开外部文件失败：' + (e && e.message ? e.message : e));
    return null;
  }
  if (!doc) return null;
  // 先定 id 再缓存：否则正文会写进旧的 'draft' 槽，最近文件条目却指向新 id
  currentDocId = 'file:' + doc.name + ':' + doc.size;
  await cacheDocument(currentDocId, doc.name, doc.text);
  editorRef.reset(doc.text);
  viewer.render(doc.text);
  updateCounts();
  fileService.setName(doc.name);
  fileService.setId(currentDocId);
  touchRecent({
    id: currentDocId, name: doc.name, size: doc.size, source: 'file',
    path: doc.path || null
  });
  renderRecent();
  syncTabs();
  syncTitle(doc.name);
  dirty = false;
  setSaveStatus('已打开 ' + timeNow());
  setStatus('已打开 ' + doc.name);
  return doc;
}

/* ---------- 新建文档 ----------
   绝对不能只是「清空编辑器」：IndexedDB 快照、全局紧急草稿、恢复横幅都还指向旧内容，
   任何一处没处理，刷新后旧文档都会被恢复回来；Ctrl+Z 也不该把上一份文档撤回来
   （由 editor.reset() 重建 EditorState 保证）。
   文档 id 复位回固定的 'draft' 槽位（单文档工具无多标签页），这样 30 秒自动保存
   与启动时的 restoreDraft() 仍命中同一处；旧文档留在本机存储与「最近文件」里。 */
async function createNewDocument() {
  const oldId = currentDocId;
  currentDocId = fileService.reset('untitled.md');
  // 旧文档（以及此前未命名草稿）的快照都要清，否则刷新后会被恢复出来。
  try { await storage.clearSnapshots(oldId); } catch (e) { /* 存储不可用时忽略 */ }
  if (oldId !== currentDocId) {
    try { await storage.clearSnapshots(currentDocId); } catch (e) { /* ignore */ }
  }
  clearEmergencyDraft();
  hideBanner();
  setPref('startupBlank', true);   // 以后启动默认空白，不再把示例文档当成新建的文档

  editorRef.reset('');
  viewer.render('');
  updateCounts('');
  $('#preview').scrollTop = 0;

  // 与旧内容相关的浮层 / 打印页一并收掉
  search.close();
  if (previewSearch) previewSearch.close();
  imageViewer.close();
  if (printController.getMode() === 'print') printController.setMode('read');
  $('#print-pages').replaceChildren();
  $('#print-source').replaceChildren();

  // 阅读模式下编辑器被隐藏，新建之后必须回到能立刻写字的视图
  if (viewMode === 'reader') applyView('split', true);

  syncTitle();
  syncTabs();
  editorRef.focus();
  dirty = false;                       // 放在最后，压住 reset 可能触发的同步回调
  setSaveStatus('新文档');
  setStatus('已新建空白文档 ' + fileService.getName() + ' · 开始输入，Ctrl+S 可保存为 .md 文件');
}

function askBeforeNew() {
  const dialog = $('#new-dialog');
  if (!dialog) return;
  dialog.querySelector('.new-doc-name').textContent = fileService.getName();
  dialog.classList.add('open');
  const primary = dialog.querySelector('[data-new="save"]');
  if (primary) primary.focus();
}

function requestNew() {
  if (dirty) { askBeforeNew(); return; }
  createNewDocument();
}

async function exportDocx() {
  setStatus('正在生成 DOCX…');
  try {
    const filename = fileService.baseName('.docx');
    const result = await docxExporter.generate(filename);
    let message = '已导出 ' + filename + '（' + formatSize(result.size) + '）';
    const stats = result.stats;
    if (stats && stats.mathCount) message += ' · ' + stats.mathCount + ' 个公式已转为 Word 原生公式';
    if (stats && stats.mathFailures) message += ' · 注意：' + stats.mathFailures + ' 个公式转换失败，已保留源码';
    if (stats && stats.imageCount) message += ' · ' + stats.imageCount + ' 张图片已嵌入 Word';
    if (stats && stats.imageFailures) message += ' · 注意：' + stats.imageFailures + ' 张图片是路径/外链引用，Word 里只留占位文字（想带上图请改用「内嵌 Base64」）';
    setStatus(message);
  } catch (e) {
    setStatus('DOCX 导出失败：' + (e && e.message ? e.message : '未知错误'));
    console.error('[docx]', e);
  }
}

/* ---------- 最近文件 / 快速切换 ----------
   统一由 activateRecent() 切换文档：切换前把当前文档暂存到本机（单窗口快速切换，
   不做多标签）；桌面版按 path 重新读取磁盘原文件，浏览器版只能从本机缓存恢复。 */
const RECENT_HINT_DESKTOP = '点击带「原文件」标记的条目会重新读取磁盘上的最新内容；其余条目从本机缓存恢复。切换前会自动暂存当前文档，可随时切回。';
const RECENT_HINT_BROWSER = '浏览器在 file:// 下无法记住磁盘路径，仅能从本机缓存恢复；需要直接打开历史原文件请用桌面版 EXE。切换前会自动暂存当前文档，可随时切回。';

async function cacheDocument(id, name, text) {
  try {
    await storage.putDoc({ id, name, content: text, updatedAt: Date.now(), version: 1 });
    return true;
  } catch (e) {
    console.warn('[recent] 正文缓存失败:', e);
    return false;
  }
}

function recentMeta(id, name, text, path) {
  return {
    id, name, size: text.length, source: 'file',
    path: path === undefined ? (desktop.enabled ? desktop.getPath() : null) : path
  };
}

/* 切换前暂存当前文档：正文 + 快照 + 紧急草稿，并登记进最近列表，保证能切回来。
   注意这只是「暂存到本机」，并未写回磁盘原文件，状态栏文案必须区分。 */
async function captureCurrentForSwitch() {
  const text = editorRef.getText();
  const name = fileService.getName();
  const id = currentDocId;
  if (!text && id === 'draft') return;   // 空白草稿不污染列表
  await cacheDocument(id, name, text);
  try {
    await storage.putSnapshot({ docId: id, at: Date.now(), content: text, name, trigger: 'switch' });
    await putEmergencyDraft(text, name);
  } catch (e) { console.warn('[recent] 暂存快照失败:', e); }
  touchRecent(recentMeta(id, name, text));
  renderRecent();
  dirty = false;
  setSaveStatus('已暂存（未写回文件）' + timeNow());
}

async function activateRecent(item) {
  if (!item || !item.id) return;
  if (item.id === currentDocId) {
    if (dirty) await captureCurrentForSwitch();
    closeQuickSwitch();
    setStatus(dirty ? '当前文档已暂存到本机（未写回原文件）' : '已在当前文档：' + item.name);
    return;
  }
  try { await captureCurrentForSwitch(); }
  catch (e) { console.warn('[recent] 暂存当前文档失败:', e); }

  let text = null;
  let name = item.name;
  let fromDisk = false;

  if (desktop.enabled && item.path) {
    try {
      const doc = await desktop.loadPath(item.path);  // 同时把原生 currentPath 指向该文件
      text = doc.text; name = doc.name;
      fromDisk = true;
    } catch (e) {
      setStatus('原文件读取失败，改从本机缓存恢复：' + (e && e.message ? e.message : e));
    }
  }
  if (text == null) {
    const cached = await storage.getDoc(item.id);
    if (!cached) {
      setStatus(desktop.enabled
        ? '未找到该文件的正文缓存，请用「打开」重新选择文件'
        : '该条目无正文缓存；浏览器版请用「打开」重新选择文件，或改用桌面版直接打开历史原文件');
      return;
    }
    text = cached.content;
    name = cached.name || name;
    // 该条目没有磁盘路径：清掉原生 currentPath，避免「保存」写回上一个文件
    if (desktop.enabled && desktop.resetPath) desktop.resetPath();
  }

  editorRef.reset(text);   // reset 清 undo 历史，Ctrl+Z 不会撤回上一份文档
  viewer.render(text);
  updateCounts(text);
  currentDocId = item.id;
  fileService.setName(name);
  fileService.setId(item.id);
  syncTitle(name);
  clearEmergencyDraft();
  await cacheDocument(item.id, name, text);
  touchRecent(recentMeta(item.id, name, text, fromDisk ? item.path : undefined));
  renderRecent();
  renderQuickList();
  syncTabs();
  dirty = false;           // 放在最后，压住 reset 可能触发的同步回调
  setSaveStatus((fromDisk ? '已打开原文件 ' : '已从缓存恢复 ') + timeNow());
  setStatus((fromDisk ? '已重新打开原文件 ' : '已从本机缓存恢复 ') + name + '；原文档已暂存，可随时切回');
  closeQuickSwitch();
}

function buildRecentItem(item, withBadge) {
  const entry = document.createElement('div');
  entry.className = 'recent-entry';
  entry.dataset.id = item.id;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'recent-item';
  button.dataset.id = item.id;
  button.title = item.name + (item.path ? '\n原文件：' + item.path : '');
  const name = document.createElement('span');
  name.className = 'recent-name';
  name.textContent = item.name;
  const meta = document.createElement('span');
  meta.className = 'recent-meta';
  const when = item.openedAt ? new Date(item.openedAt).toLocaleString() : '';
  const sz = item.size != null ? formatSize(item.size) : '';
  meta.textContent = [when, sz].filter(Boolean).join(' · ') || '本机缓存';
  if (withBadge) {
    const badge = document.createElement('em');
    badge.className = 'recent-badge';
    badge.textContent = item.path && desktop.enabled ? ' · 原文件' : ' · 本机缓存';
    meta.appendChild(badge);
  }
  button.append(name, meta);
  entry.appendChild(button);
  if (!item.path) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'recent-remove';
    remove.dataset.removeRecent = item.id;
    remove.setAttribute('aria-label', '删除缓存文件 ' + item.name);
    remove.title = '删除本机缓存和最近记录（不删除原文件）';
    remove.textContent = '×';
    entry.appendChild(remove);
  }
  return entry;
}

function renderRecent() {
  const root = $('#recent-list');
  if (!root) return;
  const list = listRecent();
  root.replaceChildren();
  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'recent-empty';
    empty.textContent = '暂无最近文件';
    root.appendChild(empty);
    return;
  }
  list.forEach(item => root.appendChild(buildRecentItem(item, false)));
}

function renderQuickList() {
  const root = $('#recent-switch-list');
  if (!root) return;
  const list = listRecent();
  root.replaceChildren();
  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'recent-empty';
    empty.textContent = '暂无最近文件；用「打开」读入一份 .md 后即可快速切换。';
    root.appendChild(empty);
    return;
  }
  list.forEach(item => {
    const node = buildRecentItem(item, true);
    if (item.id === currentDocId) node.classList.add('is-current');
    root.appendChild(node);
  });
}

function isQuickSwitchOpen() {
  const dialog = $('#recent-switcher');
  return !!dialog && dialog.classList.contains('open');
}

function openQuickSwitch() {
  const dialog = $('#recent-switcher');
  if (!dialog) return;
  renderQuickList();
  const hint = $('#recent-hint');
  if (hint) hint.textContent = desktop.enabled ? RECENT_HINT_DESKTOP : RECENT_HINT_BROWSER;
  const cur = $('#recent-current');
  if (cur) cur.textContent = '当前：' + fileService.getName();
  dialog.classList.add('open');
  const first = dialog.querySelector('.recent-item');
  if (first) first.focus();
}

function closeQuickSwitch() {
  const dialog = $('#recent-switcher');
  if (dialog) dialog.classList.remove('open');
}

function bindRecentList(selector) {
  const root = $(selector);
  if (!root) return;
  root.addEventListener('click', event => {
    const remove = event.target.closest('.recent-remove[data-remove-recent]');
    if (remove) {
      event.preventDefault();
      event.stopPropagation();
      deleteCachedRecent(remove.getAttribute('data-remove-recent')).catch(e => {
        console.error('[recent]', e);
        setStatus('删除缓存失败：' + (e && e.message ? e.message : e));
      });
      return;
    }
    const button = event.target.closest('.recent-item[data-id]');
    if (!button) return;
    const id = button.getAttribute('data-id');
    const item = listRecent().find(entry => entry.id === id);
    if (!item) return;
    activateRecent(item).catch(e => {
      console.error('[recent]', e);
      setStatus('切换失败：' + (e && e.message ? e.message : e));
    });
  });
}

async function deleteCachedRecent(id) {
  const item = listRecent().find(entry => entry.id === id);
  if (!item || item.path) return;
  if (!window.confirm('确定删除“' + item.name + '”的本机缓存和最近记录吗？不会删除磁盘上的原文件。')) return;

  const deleted = await storage.deleteDoc(id);
  if (deleted === false) throw new Error('正文缓存未能删除');
  const snapshotsCleared = await storage.clearSnapshots(id);
  if (snapshotsCleared === false) throw new Error('快照缓存未能删除');
  if (!forgetRecent(id)) throw new Error('缓存已删除，但最近文件记录无法保存更新');

  renderRecent();
  renderQuickList();
  setStatus('已删除本机缓存和最近记录：' + item.name);
}
bindRecentList('#recent-list');
bindRecentList('#recent-switch-list');

$('#recent-switcher').addEventListener('click', event => {
  if (event.target === $('#recent-switcher') || event.target.closest('[data-close]')) closeQuickSwitch();
});
$('#recent-fab').addEventListener('click', () => {
  if (isQuickSwitchOpen()) closeQuickSwitch(); else openQuickSwitch();
});

async function restoreDraft() {
  let snapshot = await storage.latestSnapshot(currentDocId);
  let emergency = false;
  if (!snapshot) {
    const draft = await readEmergencyDraft();
    if (draft && draft.content) {
      snapshot = { content: draft.content, at: draft.at, name: draft.name, truncated: draft.truncated };
      emergency = true;
    }
  }
  if (!snapshot || snapshot.content === editorRef.getText()) return;
  const label = new Date(snapshot.at).toLocaleString();
  banner('发现 ' + label + ' 的未保存草稿' + (snapshot.truncated ? '（不完整）' : '') + '，是否恢复？', [
    {
      label: '恢复', run: () => {
        editorRef.setText(snapshot.content);
        viewer.render(snapshot.content);
        if (snapshot.name) { fileService.setName(snapshot.name); syncTitle(snapshot.name); }
        updateCounts();
        syncTabs();
        dirty = true;
        hideBanner();
        setStatus('草稿已恢复');
      }
    },
    {
      label: '丢弃', run: async () => {
        await storage.clearSnapshots(currentDocId);
        clearEmergencyDraft();
        hideBanner();
        setStatus('草稿已丢弃');
      }
    }
  ]);
}

const VIEW_LABELS = { split: '三栏', editor: '仅编辑', reader: '仅阅读' };

function applyView(mode, persist) {
  viewMode = ['split', 'editor', 'reader'].indexOf(mode) >= 0 ? mode : 'split';
  document.body.classList.remove('view-split', 'view-editor', 'view-reader');
  document.body.classList.add('view-' + viewMode);
  Array.from(document.querySelectorAll('.view-btn')).forEach(button =>
    button.classList.toggle('active', button.getAttribute('data-view') === viewMode));
  const label = $('#status-view');
  if (label) label.textContent = '视图: ' + VIEW_LABELS[viewMode];
  if (persist) setPref('viewMode', viewMode);
  // 两种查找面板互相排斥：进入阅读模式关掉 CM6 面板，离开阅读模式关掉预览查找条。
  if (viewMode === 'reader') search.close();
  else if (previewSearch) previewSearch.close();
  // 编辑器从隐藏状态恢复后需要 CM6 重新测量视区
  setTimeout(() => { if (editorRef) editorRef.refresh(); }, 50);
  return viewMode;
}

function cycleView() {
  const order = ['split', 'editor', 'reader'];
  const next = order[(order.indexOf(viewMode) + 1) % order.length];
  applyView(next, true);
  setStatus('视图: ' + VIEW_LABELS[next] + '（F6 循环切换）');
  return next;
}

/* 注册 HKCU 文件关联。Windows 10/11 的 UserChoice 保护决定程序无法静默成为默认，
   所以这里只负责「登记 + 引导用户确认一次」，不假装已经成功。 */
async function makeDefaultApp() {
  if (!desktop.enabled) return;
  try {
    await desktop.setDefaultApp();
    const status = await desktop.defaultStatus();
    if (status && status.is_default) {
      banner('已设为 .md 的默认打开方式。双击任意 .md 文件即可用本程序打开。', [
        { label: '知道了', run: hideBanner }
      ]);
      setStatus('已设为默认打开方式');
      return;
    }
    banner('文件关联已登记。点「选择打开方式」并勾选「始终使用此应用」，之后双击 .md 就会用本程序打开。', [
      {
        label: '选择打开方式',
        run: async () => {
          try {
            await desktop.openWithDialog(desktop.getPath());
          } catch (e) {
            setStatus('打开「打开方式」失败：' + (e && e.message ? e.message : e));
          }
          hideBanner();
        }
      },
      { label: '系统设置', run: () => { desktop.openDefaultSettings(); hideBanner(); } }
    ]);
    setStatus('已登记文件关联，等待系统确认');
  } catch (e) {
    setStatus('设置默认打开方式失败：' + (e && e.message ? e.message : e));
  }
}

function showAbout() {
  const dialog = $('#about-dialog');
  dialog.querySelector('.about-body').innerHTML =
    '<div class="about-author">' +
      '<div class="about-author-label">作者 / Author</div>' +
      '<div class="about-author-name">' + AUTHOR_NAME + '</div>' +
      '<div class="about-author-contact">' +
        '<a href="mailto:' + AUTHOR_EMAIL + '">' + AUTHOR_EMAIL + '</a>' +
        '<button class="tbtn about-copy" type="button" data-copy-email="1">复制邮箱</button>' +
      '</div>' +
    '</div>' +
    '<p><strong>Markdown Studio Lite ' + APP_VERSION_LABEL + ' · ' + APP_VERSION + '（' +
      (desktop.enabled ? '桌面版' : '单文件版') + '）</strong></p>' +
    (desktop.enabled
      ? '<p>Tauri 2 + 系统 WebView2 · 完全离线 · 免安装单文件</p>'
      : '<p>单 HTML 文件 · 纯前端 · 完全离线 · 无需安装</p>') +
    '<p>运行时不依赖 Node / Python / 服务器 / 网络。</p>' +
    '<p>存储后端：' + capability.backend + ' · 导出的 Word 文档属性中也会写入作者信息。</p>' +
    (desktop.enabled
      ? '<div class="about-desktop"><p><strong>文件关联</strong></p>' +
        '<p>设为默认后，双击任意 .md 文件即可直接进入编辑器；保存会写回原文件。</p>' +
        '<p><button class="tbtn" type="button" data-default-app="1">设为 .md 默认打开方式</button></p>' +
        '</div>'
      : '') +
    '<details open><summary>第三方软件许可证（' + (hasNotices() ? '已内嵌' : '缺失') + '）</summary>' +
    buildNoticesMarkup() + '</details>';
  dialog.classList.add('open');
}

const shortcuts = createShortcutRegistry(window);
/* Ctrl+N 是 Chrome/Edge 保留快捷键（开新窗口），网页无法拦截，故用 Alt+N / Ctrl+Alt+N。 */
shortcuts.register('Alt+N', requestNew);
shortcuts.register('Ctrl+Alt+N', requestNew);
shortcuts.register('Alt+I', () => imageInserter.open());
shortcuts.register('Alt+Shift+C', () => colorController.toggle());
shortcuts.register('Ctrl+O', openFile);
shortcuts.register('Ctrl+S', saveFile);
shortcuts.register('Ctrl+Shift+S', saveAs);
shortcuts.register('Ctrl+F', doFind);
shortcuts.register('Ctrl+H', doReplace);
shortcuts.register('Ctrl+Shift+P', () => printController.print());
shortcuts.register('Ctrl+P', () => printSetup.open());
shortcuts.register('Ctrl+Shift+W', exportDocx);
shortcuts.register('F6', cycleView);
shortcuts.register('F8', () => { setStatus('主题: ' + theme.cycle()); });
shortcuts.register('F1', () => help.toggle());
shortcuts.register('Ctrl+/', () => help.toggle());
/* 最近文件快速切换：Alt+R 为主快捷键，Ctrl+Alt+R 作为某些浏览器占用 Alt 单键时的备用。 */
const toggleQuickSwitch = () => { if (isQuickSwitchOpen()) closeQuickSwitch(); else openQuickSwitch(); };
shortcuts.register('Alt+R', toggleQuickSwitch);
shortcuts.register('Ctrl+Alt+R', toggleQuickSwitch);
/* 标签条快捷切换：Alt+1..9 对应从左到右第 1..9 个标签 */
for (let n = 1; n <= 9; n++) {
  shortcuts.register('Alt+' + n, () => {
    const entry = tabs.list()[n - 1];
    if (entry) activateTab(entry.id);
  });
}
shortcuts.attach();

$('#toolbar').addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.getAttribute('data-action');
  if (action === 'new') requestNew();
  else if (action === 'open') openFile();
  else if (action === 'save') saveFile();
  else if (action === 'save-as') saveAs();
  else if (action === 'image') imageInserter.open();
  else if (action === 'color') colorController.toggle();
  else if (action === 'pdf') printController.print();
  else if (action === 'print') printController.print();
  else if (action === 'print-setup') printSetup.open();
  else if (action === 'docx') exportDocx();
  else if (action === 'theme') setStatus('主题: ' + theme.cycle());
  else if (action === 'print-mode') printController.setMode(printController.getMode() === 'print' ? 'read' : 'print');
  else if (action === 'exit-preview') {
    printController.setMode('read');
    setStatus('已退出打印预览，回到编辑');
  }
  else if (action === 'zoom-in') printController.stepZoom(1);
  else if (action === 'zoom-out') printController.stepZoom(-1);
  else if (action === 'fit') printController.setZoom(1);
  else if (action === 'orientation') setStatus('方向: ' + printController.setOrientation(
    printController.getOrientation() === 'portrait' ? 'landscape' : 'portrait'));
  else if (action === 'about') showAbout();
  else if (action === 'find') doFind();
  else if (action === 'help') help.toggle();
  else if (action === 'ui-smaller') { applyUiScale(uiScale - 0.1, true); setStatus('界面字体: ' + Math.round(uiScale * 100) + '%'); }
  else if (action === 'ui-larger') { applyUiScale(uiScale + 0.1, true); setStatus('界面字体: ' + Math.round(uiScale * 100) + '%'); }
});

$('.view-switch').addEventListener('click', event => {
  const button = event.target.closest('[data-view]');
  if (!button) return;
  applyView(button.getAttribute('data-view'), true);
  setStatus('视图: ' + VIEW_LABELS[viewMode]);
});

$('#about-dialog').addEventListener('click', async event => {
  const defaultButton = event.target.closest('[data-default-app]');
  if (defaultButton) {
    defaultButton.disabled = true;
    defaultButton.textContent = '正在登记…';
    await makeDefaultApp();
    defaultButton.disabled = false;
    defaultButton.textContent = '设为 .md 默认打开方式';
    return;
  }
  const copyButton = event.target.closest('[data-copy-email]');
  if (copyButton) {
    let copied = false;
    try { await navigator.clipboard.writeText(AUTHOR_EMAIL); copied = true; } catch (e) { /* 降级 */ }
    if (!copied) {
      const temp = document.createElement('textarea');
      temp.value = AUTHOR_EMAIL;
      temp.setAttribute('readonly', '');
      temp.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(temp);
      temp.select();
      try { copied = document.execCommand('copy'); } catch (e) { /* ignore */ }
      temp.remove();
    }
    if (!copied) {
      // 无剪贴板权限时（企业策略 / 非用户手势）退而求其次：选中邮箱文字，按 Ctrl+C 即可。
      const link = $('#about-dialog').querySelector('.about-author-contact a');
      if (link) {
        const range = document.createRange();
        range.selectNodeContents(link);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
    }
    copyButton.textContent = copied ? '已复制' : '已选中，按 Ctrl+C';
    setTimeout(() => { copyButton.textContent = '复制邮箱'; }, 2200);
    return;
  }
  if (event.target === $('#about-dialog') || event.target.closest('[data-close]')) {
    $('#about-dialog').classList.remove('open');
  }
});

/* 新建确认框：有未保存更改时给三条路——保存后新建 / 直接新建 / 取消。 */
$('#new-dialog').addEventListener('click', async event => {
  const dialog = $('#new-dialog');
  const choice = event.target.closest('[data-new]');
  if (choice) {
    const action = choice.getAttribute('data-new');
    dialog.classList.remove('open');
    if (action === 'cancel') { setStatus('已取消新建，当前文档保持不变'); return; }
    if (action === 'save') await saveFile();
    await createNewDocument();
    return;
  }
  if (event.target === dialog || event.target.closest('[data-close]')) dialog.classList.remove('open');
});
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  const dialog = $('#new-dialog');
  if (dialog && dialog.classList.contains('open')) { dialog.classList.remove('open'); return; }
  // 快速切换浮层：Esc 只关浮层，不退出打印预览
  if (isQuickSwitchOpen()) { closeQuickSwitch(); return; }
  // 打印设置对话框自己处理 Esc（并 stopPropagation），这里兜底
  if (printSetup.isOpen && printSetup.isOpen()) { printSetup.close(); return; }
  // 打印预览是「全屏」状态，Esc 是用户最直觉的退出方式
  if (printController.getMode() === 'print') {
    printController.setMode('read');
    setStatus('已退出打印预览，回到编辑');
  }
});

/* 图片：粘贴截图 / 拖入图片文件 / 对话框选择，三种入口统一走这里。
   内嵌模式写 data URI（图片随文档走），路径模式只写路径（文档更小，需同目录带图）。 */
function insertImageEntry(entry) {
  if (viewMode === 'reader') applyView('split', true);
  const state = editorRef.view.state;
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  const before = line.text.slice(0, head - line.from);
  const after = line.text.slice(head - line.from);
  editorRef.insertText(buildImageSnippet(entry, before, after));
}

const imageInserter = createImageInserter({
  dialog: $('#image-dialog'),
  desktop,
  getPref,
  setPref,
  setStatus,
  insert: entry => {
    insertImageEntry(entry);
    if (entry.mode === 'path') {
      setStatus('已按路径插入 ' + (entry.alt || entry.path) + '（图片文件需与 .md 一起保存）');
    } else {
      setStatus('已内嵌 1 张图片（约 ' + formatSize(entry.bytes) + '），随 .md 一起保存，导出 DOCX 会保留');
    }
  }
});

async function insertImageFiles(files) {
  let ok = 0, failed = 0, bytes = 0;
  for (const file of files) {
    try {
      const entry = await fileToMarkdownImage(file);
      insertImageEntry(entry);
      ok++;
      bytes += entry.bytes;
    } catch (e) {
      failed++;
      console.warn('[image]', e);
    }
  }
  const wantPath = imageInserter.getPreferredMode() === 'path';
  setStatus('已内嵌 ' + ok + ' 张图片（约 ' + formatSize(bytes) + '，随 .md 一起保存，导出 DOCX 会保留）'
    + (failed ? ' · ' + failed + ' 张无法解码' : '')
    + (wantPath ? ' · 拖入无法取得磁盘路径，想引用路径请用「插入图片」选择文件' : ''));
}

/* 捕获阶段拦截：有图片时不再让 CodeMirror 把剪贴板内容当纯文本粘贴。 */
document.addEventListener('paste', async event => {
  const files = imageFilesFromClipboard(event.clipboardData);
  if (!files.length) return;
  event.preventDefault();
  event.stopPropagation();
  await insertImageFiles(files);
}, true);

window.addEventListener('dragover', event => event.preventDefault());
window.addEventListener('drop', async event => {
  event.preventDefault();
  const images = imageFilesFromDataTransfer(event.dataTransfer);
  if (images.length) { await insertImageFiles(images); return; }
  const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
  if (!file) return;
  const result = await fileService.openDropped(file);
  if (result) {
    editorRef.setText(result.text);
    viewer.render(result.text);
    updateCounts();
    dirty = false;
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveSnapshot('hidden');
});
window.addEventListener('pagehide', () => {
  if (dirty) putEmergencyDraftSync(editorRef.getText(), fileService.getName());
});

/* 作者信息统一由 author.js 提供：关于页 / 帮助页脚 / DOCX 属性 / HTML meta。 */
const helpCredit = $('#help-credit');
if (helpCredit) {
  helpCredit.appendChild(document.createTextNode('作者：' + AUTHOR_NAME + ' · '));
  const mailLink = document.createElement('a');
  mailLink.href = 'mailto:' + AUTHOR_EMAIL;
  mailLink.textContent = AUTHOR_EMAIL;
  helpCredit.appendChild(mailLink);
  helpCredit.appendChild(document.createTextNode(' · ' + APP_VERSION_LABEL));
}

const versionMeta = document.querySelector('meta[name="version"]');
if (versionMeta) versionMeta.setAttribute('content', APP_VERSION);

viewer.render(editorRef.getText());
syncTitle();
updateCounts();
renderRecent();
syncTabs();
/* 标签条里的第一枚标签必须能切回来：初始文档（示例 / 空白草稿）也写一份正文缓存。
   仅当该槽位为空时写，绝不覆盖上次切换时暂存进 'draft' 槽的真实文档。 */
try {
  if (!(await storage.getDoc(currentDocId))) {
    await cacheDocument(currentDocId, fileService.getName(), editorRef.getText());
  }
} catch (e) { console.warn('[tabs] 初始缓存失败:', e); }
applyView(getPref('viewMode', 'split'), false);
setSaveStatus('就绪');
setStatus(desktop.enabled ? '就绪 · 桌面版，双击 .md 即可直接打开' : '就绪 · 双击即可离线使用');
if (globalThis.__MDSL_I18N && globalThis.__MDSL_I18N.subtitle) {
  $('#app-subtitle').textContent = globalThis.__MDSL_I18N.subtitle;
  setStatus(globalThis.__MDSL_I18N.ready);
}

/* 桌面版：第二个实例双击文件时，Rust 侧会 eval pull() 把焦点与文件送进来。
   首次启动则由下面这行主动取一次：命令行里的文件优先于上次草稿。 */
if (desktop.enabled) {
  globalThis.__MDSL_DESKTOP__ = {
    pull: () => { openFromHost(); },
    setDefault: () => makeDefaultApp()
  };
  const hostDoc = await openFromHost();
  if (!hostDoc) await restoreDraft();
} else {
  await restoreDraft();
}

if (location.hash && location.hash.length > 1) {
  try { tocRef.goto(decodeURIComponent(location.hash.slice(1))); } catch (e) { /* ignore */ }
}

autosaveTimer = setInterval(() => saveSnapshot('interval'), 30000);
window.addEventListener('pagehide', () => { if (autosaveTimer) clearInterval(autosaveTimer); });
