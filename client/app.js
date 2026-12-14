import { mount as mountDrawer } from './drawer.js';
import { mount as mountBoard } from './board.js';

const I18N = {
  zh: {
    appTitle: '开黑工具箱', toolboxLabel: '开黑工具箱', drawerTab: '开黑分队', boardTab: '战术板',
    hostError: '无法初始化插件，请重新打开。',
    setupTitle: '分队设置', teamCountLabel: '队伍数量', modeLabel: '分队模式',
    balanced: '均衡随机', balancedHint: '洗牌后轮流分配', snake: '蛇形选人',
    snakeHint: '两队时随机队长并蛇形挑人', snakeFallback: '当前队伍数大于 2，将按均衡随机处理',
    start: '开始分队', reroll: '重摇', membersTitle: '频道成员',
    membersHint: '取消勾选可排除观战或不参与的人', noMembers: '当前频道暂无成员',
    resultsTitle: '分队结果', copy: '复制结果', copied: '结果已复制',
    copyFailed: '自动复制失败，请手动复制', manualCopyLabel: '自动复制失败，请手动复制以下文本',
    membersChanged: '成员已变化，建议重摇', emptyResults: '设置人数和队伍后，点击「开始分队」。',
    includedTag: '参与', excludedTag: '不参与', participantSummary: '{included}/{total} 人参与',
    sizeEven: '每队 {size} 人', sizeDistribution: '{sizes}；余数分给{teams}',
    people: '{count} 人', person: '{count} 人', extraJoiner: '、',
    noParticipants: '至少保留 1 名参与成员',
    resultBalanced: '均衡随机：共 {count} 人，分为 {teams} 队',
    resultGrouped: '同步分队：共 {count} 人，分为 {teams} 队',
    resultSnake: '蛇形选人：共 {count} 人，随机队长已完成挑选',
    captain: '队长', emptyTeam: '暂无成员',
    noDifferent: '已重试 20 次，当前人数下未摇出不同组合', memberCheckbox: '{name}，是否参与分队',
    endGroup: '结束分组', notGrouped: '未分组', groupActive: '分组中：{teams}',
    grouping: '正在同步分组…', endingGroup: '正在结束分组…',
    groupSyncFailed: '分组同步失败，请重试', groupMissingIds: '部分成员缺少有效 id，无法同步分组',
    groupEnded: '已结束分组，回到共用板', sharedBoard: '共用板', noBoard: '无可用画板', myTeamBadge: '本队',
    notInTeam: '你不在任何队伍中',
    teamRed: '红队', teamBlue: '蓝队', teamYellow: '黄队', teamGreen: '绿队',
    pen: '画笔', line: '直线', arrow: '箭头', rect: '矩形', circle: '圆形', text: '文字', eraser: '橡皮',
    undo: '撤销', clear: '清空', confirmClear: '再点一次确认', save: '保存 PNG', background: '背景',
    bgNone: '无', bgGrid: '网格', bgSolid: '纯色',
    red: '红色', green: '绿色', blue: '蓝色', orange: '橙色', white: '白色', black: '黑色',
    thin: '细线 2', medium: '中线 4', thick: '粗线 8',
    online: '已连接', offline: '离线模式', connecting: '连接中', error: '正在重连',
    drawHint: '拖动绘制，笔画完成后自动同步', offlineHint: '离线模式：笔画只保存在本机，不会同步', textHint: '点击画布放置文字，回车确认',
    eraserHint: '拖动擦除，支持鼠标和触摸', textPlaceholder: '输入文字，回车确认',
    syncFailed: '同步失败，本机已保留操作', saveFailed: 'PNG 导出失败',
    boardLabel: '战术板画布', toolsLabel: '绘制工具', actionsLabel: '画板操作',
    colorLabel: '颜色', widthLabel: '线条粗细'
  },
  en: {
    appTitle: 'Lobby Tools', toolboxLabel: 'Lobby tools', drawerTab: 'Team Draw', boardTab: 'Tactical Board',
    hostError: 'The plugin could not start. Reopen it to try again.',
    setupTitle: 'Draw setup', teamCountLabel: 'Number of teams', modeLabel: 'Draw mode',
    balanced: 'Balanced random', balancedHint: 'Shuffle, then deal in turns', snake: 'Snake draft',
    snakeHint: 'Random captains and snake picks for two teams',
    snakeFallback: 'More than two teams: balanced random will be used',
    start: 'Draw teams', reroll: 'Reroll', membersTitle: 'Channel members',
    membersHint: 'Uncheck anyone who is spectating or sitting out', noMembers: 'There are no members in this channel',
    resultsTitle: 'Team results', copy: 'Copy results', copied: 'Results copied',
    copyFailed: 'Automatic copy failed; copy the text manually',
    manualCopyLabel: 'Automatic copy failed. Copy this text manually:',
    membersChanged: 'Members changed; rerolling is recommended',
    emptyResults: 'Choose your settings, then select “Draw teams”.',
    includedTag: 'In', excludedTag: 'Out', participantSummary: '{included}/{total} participating',
    sizeEven: '{size} per team', sizeDistribution: '{sizes}; extra places go to {teams}',
    people: '{count} members', person: '{count} member', extraJoiner: ', ',
    noParticipants: 'Keep at least one participating member',
    resultBalanced: 'Balanced random: {count} members across {teams} teams',
    resultGrouped: 'Synced teams: {count} members across {teams} teams',
    resultSnake: 'Snake draft: {count} members picked by random captains',
    captain: 'Captain', emptyTeam: 'No members',
    noDifferent: 'No different draw found after 20 attempts with this player count',
    memberCheckbox: '{name}, include in team draw',
    endGroup: 'End grouping', notGrouped: 'Not grouped', groupActive: 'Grouped: {teams}',
    grouping: 'Syncing group…', endingGroup: 'Ending grouping…',
    groupSyncFailed: 'Could not sync the group; try again',
    groupMissingIds: 'Some members have no valid id, so the group cannot be synced',
    groupEnded: 'Grouping ended; the shared board is active', sharedBoard: 'Shared board',
    noBoard: 'No board available', myTeamBadge: 'My team',
    notInTeam: 'You are not assigned to any team',
    teamRed: 'Red team', teamBlue: 'Blue team', teamYellow: 'Yellow team', teamGreen: 'Green team',
    pen: 'Pen', line: 'Line', arrow: 'Arrow', rect: 'Rectangle', circle: 'Circle', text: 'Text', eraser: 'Eraser',
    undo: 'Undo', clear: 'Clear', confirmClear: 'Click again to confirm', save: 'Save PNG', background: 'Background',
    bgNone: 'None', bgGrid: 'Grid', bgSolid: 'Solid',
    red: 'Red', green: 'Green', blue: 'Blue', orange: 'Orange', white: 'White', black: 'Black',
    thin: 'Thin 2', medium: 'Medium 4', thick: 'Thick 8',
    online: 'Connected', offline: 'Offline mode', connecting: 'Connecting', error: 'Reconnecting',
    drawHint: 'Drag to draw; strokes sync when completed', offlineHint: 'Offline: strokes stay on this device and will not sync', textHint: 'Click to place text; press Enter to commit',
    eraserHint: 'Drag to erase with mouse or touch', textPlaceholder: 'Type text, then press Enter',
    syncFailed: 'Sync failed; operation kept locally', saveFailed: 'Could not export PNG',
    boardLabel: 'Tactical board canvas', toolsLabel: 'Drawing tools', actionsLabel: 'Board actions',
    colorLabel: 'Color', widthLabel: 'Line width'
  }
};

let language = 'zh';

export function t(key, values = {}) {
  const table = I18N[language] || I18N.zh;
  const template = table[key] ?? I18N.zh[key] ?? key;
  return String(template).replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? `{${name}}`));
}

let root = null;
let tabBar = null;
let tabButtons = [];
let panels = [];
let drawer = null;
let board = null;
let hostError = null;
let hostSignal = null;
let unsubscribeContext = null;
let resizeFrame = 0;
let cleanedUp = false;
const uiController = new AbortController();

function applyChromeContext(next) {
  const context = next && typeof next === 'object' ? next : {};
  language = context.language === 'en' ? 'en' : 'zh';
  document.documentElement.lang = language;
  document.documentElement.dataset.theme = context.theme === 'dark' ? 'dark' : 'light';
  document.title = t('appTitle');
  tabBar?.setAttribute('aria-label', t('toolboxLabel'));
  tabBar?.querySelectorAll('[data-i18n]').forEach((element) => {
    element.textContent = t(element.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-aria]').forEach((element) => {
    element.setAttribute('aria-label', t(element.dataset.i18nAria));
  });
  if (hostError && !hostError.hidden) hostError.textContent = t('hostError');
}

function selectTab(name, focus = false) {
  if (!['drawer', 'board'].includes(name)) return;
  for (const button of tabButtons) {
    const active = button.dataset.tab === name;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
    if (active && focus) button.focus();
  }
  for (const panel of panels) panel.hidden = panel.dataset.panel !== name;

  // The board stays mounted and connected while hidden. Its dimensions are
  // refreshed only after display:none is removed, without recreating state.
  if (name === 'board') {
    if (resizeFrame) cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      board?.resize();
    });
  }
}

function bindTabs() {
  const options = { signal: uiController.signal };
  for (const button of tabButtons) {
    button.addEventListener('click', () => selectTab(button.dataset.tab), options);
  }
  tabBar.addEventListener('keydown', (event) => {
    const current = tabButtons.findIndex((button) => button.dataset.tab === document.activeElement?.dataset.tab);
    if (current < 0) return;
    let next = current;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % tabButtons.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (current + tabButtons.length - 1) % tabButtons.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabButtons.length - 1;
    else return;
    event.preventDefault();
    selectTab(tabButtons[next].dataset.tab, true);
  }, options);
}

function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  if (typeof unsubscribeContext === 'function') {
    try { unsubscribeContext(); } catch { /* The host may already be gone. */ }
  }
  unsubscribeContext = null;
  uiController.abort();
  hostSignal?.removeEventListener('abort', cleanup);
  window.removeEventListener('pagehide', cleanup);
  window.removeEventListener('unload', cleanup);
  if (resizeFrame) cancelAnimationFrame(resizeFrame);
  resizeFrame = 0;
  drawer?.destroy();
  board?.destroy();
}

async function bootstrap() {
  root = document.getElementById('app');
  tabBar = root.querySelector('.tab-bar');
  tabButtons = [...tabBar.querySelectorAll('[role="tab"]')];
  panels = [...root.querySelectorAll('[role="tabpanel"]')];
  hostError = document.getElementById('hostError');
  bindTabs();

  const api = window.webspeak;
  if (!api?.ready) throw new Error('WebSpeak API unavailable');
  hostSignal = api.signal || null;
  window.addEventListener('pagehide', cleanup, { once: true });
  window.addEventListener('unload', cleanup, { once: true });
  hostSignal?.addEventListener('abort', cleanup, { once: true });
  if (hostSignal?.aborted) {
    cleanup();
    return;
  }

  const readyContext = await api.ready;
  if (cleanedUp) return;
  const latest = typeof api.getContext === 'function' ? api.getContext() : readyContext;
  const context = latest || readyContext || {};
  applyChromeContext(context);

  drawer = mountDrawer(document.getElementById('drawerPanel'), { context, t });
  board = mountBoard(document.getElementById('boardPanel'), {
    context,
    t,
    onGroup: (info) => drawer?.setGroup(info)
  });

  // This is the plugin's only host context subscription.
  if (typeof api.onContextChange === 'function') {
    unsubscribeContext = api.onContextChange((next) => {
      if (cleanedUp) return;
      applyChromeContext(next);
      drawer.setContext(next);
      board.setContext(next);
    });
  }
}

function showFatalError() {
  cleanup();
  if (!root) root = document.getElementById('app');
  if (!hostError) hostError = document.getElementById('hostError');
  if (hostError) {
    hostError.textContent = t('hostError');
    hostError.hidden = false;
  }
  for (const id of ['startButton', 'rerollButton', 'copyButton', 'saveButton']) {
    const button = document.getElementById(id);
    if (button) button.disabled = true;
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  bootstrap().catch(showFatalError);
}
