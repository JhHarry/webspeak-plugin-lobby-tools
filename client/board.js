// Pure helpers are exported so the core coordinate/history rules stay testable.
export function normalizePoint(clientX, clientY, rect) {
  const width = rect.width > 0 ? rect.width : 1;
  const height = rect.height > 0 ? rect.height : 1;
  const clamp = (value) => Math.max(0, Math.min(1, value));
  return {
    x: clamp((clientX - rect.left) / width),
    y: clamp((clientY - rect.top) / height)
  };
}

export function pushHistory(history, ops) {
  // Operations are immutable after commit, so a shallow array snapshot is safe.
  history.push(ops.slice());
  if (history.length > 50) history.splice(0, history.length - 50);
}

/** Mount the board once; hiding its tab never closes SSE or resets canvas state. */
export function mount(rootEl, { context, t, onContext, onGroup } = {}) {
    if (!rootEl || typeof t !== 'function') throw new Error('Board mount options missing');
    context = context && typeof context === 'object' ? context : {};
    const $ = (selector) => rootEl.querySelector(selector);
    const cleanupController = new AbortController();
    const signal = cleanupController.signal;
    const drawCanvas = $('#drawCanvas');
    const backgroundCanvas = $('#backgroundCanvas');
    const boardShell = $('#boardShell');
    const textInput = $('#textInput');
    const backgroundSelect = $('#backgroundSelect');
    const undoButton = $('#undoButton');
    const clearButton = $('#clearButton');
    const clearLabel = $('#clearLabel');
    const statusElement = $('#connectionStatus');
    const statusText = $('#statusText');
    const syncMessage = $('#syncMessage');
    const toolHint = $('#toolHint');
    const boardTitle = $('#boardTitle');
    const boardTeamBadge = $('#boardTeamBadge');
    const boardAccessMessage = $('#boardAccessMessage');
    const saveButton = $('#saveButton');
    const drawContext = drawCanvas.getContext('2d');
    const backgroundContext = backgroundCanvas.getContext('2d');
    if (!drawContext || !backgroundContext) return;

    let language = 'zh';
    let theme = context?.theme === 'dark' ? 'dark' : 'light';
    let tool = 'pen';
    let color = '#ff4757';
    let lineWidth = 4;
    let ops = [];
    let history = [];
    let background = 'none';
    let currentOperation = null;
    let activePointer = null;
    let textPoint = null;
    let cssWidth = 1;
    let cssHeight = 1;
    let pixelRatio = 1;
    let renderFrame = 0;
    let eventSource = null;
    let ownSid = null;
    let currentVersion = 0;
    let hasState = !context.serverUrl;
    let syncing = false;
    let pendingMessages = [];
    let connectionState = context.serverUrl ? 'connecting' : 'offline';
    let clearArmed = false;
    let clearTimer = null;
    let cleaned = false;
    let selfId = typeof context?.self?.id === 'string' ? context.self.id : '';
    let groupTeams = null;
    let groupVersion = 0;
    let groupSignature = 'null';
    let myTeam = null;
    let boardAccess = true;
    let stateRequest = 0;
    let groupPollTimer = null;
    const teamKeys = ['red', 'blue', 'yellow', 'green'];
    const sentIds = new Set();
    const sentOrder = [];
    const timers = new Set();
    const objectUrls = new Set();
    const serverBase = typeof context.serverUrl === 'string'
      ? context.serverUrl.replace(/\/+$/, '')
      : null;

    const makeId = () => globalThis.crypto?.randomUUID?.()
      || `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const later = (callback, delay) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        callback();
      }, delay);
      timers.add(timer);
      return timer;
    };

    function updateBoardAccess() {
      const grouped = Array.isArray(groupTeams);
      boardAccess = !grouped || myTeam !== null;
      const titleKey = myTeam === null ? null
        : `team${teamKeys[myTeam][0].toUpperCase()}${teamKeys[myTeam].slice(1)}`;
      boardTitle.textContent = grouped
        ? (titleKey ? t(titleKey) : t('noBoard'))
        : t('sharedBoard');
      boardTeamBadge.hidden = !grouped || myTeam === null;
      if (!boardTeamBadge.hidden) {
        boardTeamBadge.className = `board-team-badge team-${teamKeys[myTeam]}`;
      }
      boardAccessMessage.hidden = boardAccess;
      boardAccessMessage.textContent = t('notInTeam');
      boardShell.dataset.access = boardAccess ? 'allowed' : 'denied';
      rootEl.querySelectorAll('.toolbar button, .toolbar select').forEach((control) => {
        control.disabled = !boardAccess;
      });
      if (!boardAccess) {
        activePointer = null;
        currentOperation = null;
        cancelTextEditor();
      }
      updateButtons();
      saveButton.disabled = !boardAccess;
      updateHint();
      updateStatus(connectionState);
    }

    function updateGroup(info = {}) {
      const version = Number.isSafeInteger(info.version) ? info.version : 0;
      const teams = Array.isArray(info.teams)
        ? info.teams.map((team) => ({
          name: typeof team?.name === 'string' ? team.name : '',
          ids: Array.isArray(team) ? team.slice() : (Array.isArray(team?.ids) ? team.ids.slice() : [])
        }))
        : null;
      const signature = JSON.stringify(teams?.map((team) => team.ids) ?? null);
      if (version < groupVersion
        || (version === groupVersion && signature !== groupSignature)) return false;
      const changed = version !== groupVersion || signature !== groupSignature;
      groupVersion = version;
      groupSignature = signature;
      groupTeams = teams;
      myTeam = teams
        ? (Object.prototype.hasOwnProperty.call(info, 'myTeam')
          ? (Number.isInteger(info.myTeam) ? info.myTeam : null)
          : (() => {
            const index = teams.findIndex((team) => team.ids.includes(selfId));
            return index >= 0 ? index : null;
          })())
        : null;
      updateBoardAccess();
      onGroup?.({ teams: groupTeams, version: groupVersion, myTeam });
      return changed;
    }

    function resetLocalBoard() {
      stateRequest += 1;
      syncing = false;
      ops = [];
      history = [];
      background = 'none';
      currentVersion = 0;
      hasState = !serverBase;
      pendingMessages = [];
      currentOperation = null;
      activePointer = null;
      backgroundSelect.value = 'none';
      cancelTextEditor();
      resetClearConfirmation();
      updateButtons();
      drawBackground();
      renderNow();
    }

    function updateStatus(state) {
      connectionState = state;
      statusElement.dataset.state = state;
      statusText.textContent = boardAccess ? t(state) : t('notInTeam');
      if (toolHint) {
        toolHint.textContent = !boardAccess ? t('notInTeam')
          : state === 'offline' ? t('offlineHint')
          : tool === 'text' ? t('textHint') : tool === 'eraser' ? t('eraserHint') : t('drawHint');
      }
    }

    function updateHint() {
      toolHint.textContent = !boardAccess ? t('notInTeam') : tool === 'text' ? t('textHint')
        : tool === 'eraser' ? t('eraserHint') : t('drawHint');
    }

    function updateClearLabel() {
      clearLabel.textContent = clearArmed ? t('confirmClear') : t('clear');
      clearButton.classList.toggle('confirming', clearArmed);
      clearButton.title = clearArmed ? t('confirmClear') : t('clear');
      clearButton.setAttribute('aria-label', clearButton.title);
    }

    function applyContext(next) {
      const safeContext = next && typeof next === 'object' ? next : {};
      language = safeContext.language === 'en' ? 'en' : 'zh';
      theme = safeContext.theme === 'dark' ? 'dark' : 'light';
      selfId = typeof safeContext.self?.id === 'string' ? safeContext.self.id : '';
      if (groupTeams) {
        const index = groupTeams.findIndex((team) => team.ids.includes(selfId));
        myTeam = index >= 0 ? index : null;
      }
      onContext?.(safeContext);
      rootEl.querySelectorAll('[data-i18n]').forEach((element) => {
        element.textContent = t(element.dataset.i18n);
      });
      rootEl.querySelectorAll('[data-tool]').forEach((button) => {
        if (button.tagName !== 'BUTTON') return;
        button.title = t(button.dataset.tool);
        button.setAttribute('aria-label', button.title);
      });
      const colorKeys = ['red', 'green', 'blue', 'orange', 'white', 'black'];
      rootEl.querySelectorAll('[data-color]').forEach((button, index) => {
        button.setAttribute('aria-label', t(colorKeys[index]));
      });
      const widthKeys = ['thin', 'medium', 'thick'];
      rootEl.querySelectorAll('[data-width]').forEach((button, index) => {
        button.title = t(widthKeys[index]);
        button.setAttribute('aria-label', button.title);
      });
      const optionKeys = { none: 'bgNone', grid: 'bgGrid', solid: 'bgSolid' };
      for (const option of backgroundSelect.options) option.textContent = t(optionKeys[option.value]);
      undoButton.title = t('undo');
      undoButton.setAttribute('aria-label', t('undo'));
      $('#saveButton').title = t('save');
      $('#saveButton').setAttribute('aria-label', t('save'));
      $('.tool-group[role="toolbar"]').setAttribute('aria-label', t('toolsLabel'));
      $('.board-actions').setAttribute('aria-label', t('actionsLabel'));
      $('.color-group').setAttribute('aria-label', t('colorLabel'));
      $('.width-group').setAttribute('aria-label', t('widthLabel'));
      boardShell.setAttribute('aria-label', t('boardLabel'));
      textInput.placeholder = t('textPlaceholder');
      textInput.setAttribute('aria-label', t('textPlaceholder'));
      updateClearLabel();
      updateBoardAccess();
      drawBackground();
    }

    function flashError(message) {
      syncMessage.textContent = message;
      later(() => { syncMessage.textContent = ''; }, 4500);
    }

    function rememberSent(id) {
      if (!id) return;
      sentIds.add(id);
      sentOrder.push(id);
      if (sentOrder.length > 100) sentIds.delete(sentOrder.shift());
    }

    async function postOperation(operation) {
      if (!serverBase || cleaned || !boardAccess) return;
      rememberSent(operation.id);
      try {
        const response = await fetch(`${serverBase}/op`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(operation),
          signal
        });
        if (response.status === 403) {
          resetLocalBoard();
          const canAccess = await syncGroup();
          if (!cleaned) {
            flashError(t('notInTeam'));
            if (canAccess) void syncState();
          }
          return;
        }
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error('Operation rejected');
        if (typeof result.sid === 'string') ownSid = result.sid;
      } catch (error) {
        if (error.name !== 'AbortError') {
          updateStatus('error');
          flashError(t('syncFailed'));
        }
      }
    }

    function commitLocal(operation) {
      if (!boardAccess) {
        flashError(t('notInTeam'));
        return;
      }
      applyMessage(operation);
      renderNow();
      if (serverBase) void postOperation(operation);
    }

    function receiveMessage(message) {
      if (!message || typeof message !== 'object') return;
      if (message.op === 'ready') {
        if (typeof message.sid === 'string') ownSid = message.sid;
        return;
      }
      if (message.op === 'group') {
        const changed = updateGroup(message);
        if (changed) {
          resetLocalBoard();
          if (boardAccess) void syncState();
        }
        return;
      }
      if (Number.isSafeInteger(message.version) && message.version <= currentVersion) return;
      if (syncing || !hasState) {
        pendingMessages.push(message);
        if (pendingMessages.length > 3000) pendingMessages.shift();
        return;
      }
      const isEcho = (message.sid && message.sid === ownSid)
        || (message.id && sentIds.has(message.id));
      if (isEcho) {
        if (Number.isSafeInteger(message.version)) currentVersion = message.version;
        return;
      }
      applyMessage(message);
    }

    async function syncState() {
      if (!serverBase || cleaned || !boardAccess) return;
      const request = ++stateRequest;
      syncing = true;
      try {
        const response = await fetch(`${serverBase}/state`, {
          headers: { accept: 'application/json' }, signal
        });
        if (response.status === 403) {
          if (request !== stateRequest || cleaned) return;
          resetLocalBoard();
          const canAccess = await syncGroup();
          if (!cleaned && canAccess) void syncState();
          return;
        }
        if (!response.ok) throw new Error('State request failed');
        const state = await response.json();
        if (request !== stateRequest || cleaned) return;
        updateGroup({
          teams: state.group?.teams ?? null,
          version: Number.isSafeInteger(state.groupVersion) ? state.groupVersion : groupVersion,
          myTeam: state.myTeam
        });
        if (!boardAccess) {
          resetLocalBoard();
          return;
        }
        ops = Array.isArray(state.ops) ? state.ops.slice(-3000) : [];
        background = ['none', 'grid', 'solid'].includes(state.bg) ? state.bg : 'none';
        currentVersion = Number.isSafeInteger(state.version) ? state.version : 0;
        history = [];
        hasState = true;
        backgroundSelect.value = background;
        syncing = false;
        const queued = pendingMessages;
        pendingMessages = [];
        for (const message of queued) receiveMessage(message);
        updateButtons();
        drawBackground();
        renderNow();
        if (eventSource?.readyState === EventSource.OPEN) updateStatus('online');
      } catch (error) {
        if (request === stateRequest && error.name !== 'AbortError') updateStatus('error');
      } finally {
        if (request === stateRequest) syncing = false;
      }
    }

    async function syncGroup() {
      if (!serverBase || cleaned) return true;
      try {
        const response = await fetch(`${serverBase}/group`, {
          headers: { accept: 'application/json' }, signal
        });
        if (!response.ok) throw new Error('Group request failed');
        const info = await response.json();
        if (cleaned) return boardAccess;
        const changed = updateGroup(info);
        if (changed) resetLocalBoard();
        return boardAccess;
      } catch (error) {
        if (error.name !== 'AbortError') updateStatus('error');
        // Keep the normal SSE retry path when the metadata request itself failed.
        return true;
      }
    }

    function scheduleGroupPoll() {
      if (!serverBase || cleaned || eventSource || groupPollTimer !== null) return;
      groupPollTimer = later(async () => {
        groupPollTimer = null;
        const canAccess = await syncGroup();
        if (cleaned) return;
        if (canAccess) connectEvents();
        else scheduleGroupPoll();
      }, 4000);
    }

    function connectEvents() {
      if (!serverBase || cleaned || !boardAccess) return;
      if (groupPollTimer !== null) {
        clearTimeout(groupPollTimer);
        timers.delete(groupPollTimer);
        groupPollTimer = null;
      }
      eventSource?.close();
      eventSource = new EventSource(`${serverBase}/events`);
      eventSource.onopen = () => {
        updateStatus('online');
        // Re-fetch after reconnects to recover events missed while disconnected.
        void syncState();
      };
      eventSource.onmessage = (event) => {
        try {
          receiveMessage(JSON.parse(event.data));
        } catch {
          // Ignore malformed individual events without breaking the stream.
        }
      };
      eventSource.onerror = () => updateStatus('error');
      void syncState();
    }

    function applyMessage(message) {
      const drawingOps = ['stroke', 'line', 'arrow', 'rect', 'circle', 'text', 'erase'];
      if (drawingOps.includes(message.op)) {
        const duplicate = message.id && ops.some((operation) => operation.id === message.id);
        if (!duplicate) {
          pushHistory(history, ops);
          ops.push(message);
          if (ops.length > 3000) ops = ops.slice(-3000);
        }
      } else if (message.op === 'bg' && ['none', 'grid', 'solid'].includes(message.value)) {
        background = message.value;
        backgroundSelect.value = background;
      } else if (message.op === 'undo') {
        // Prefer the local snapshot stack; fall back to the last op after reload.
        ops = history.length > 0 ? history.pop() : ops.slice(0, -1);
      } else if (message.op === 'clear') {
        ops = [];
        history = [];
      } else {
        return;
      }
      if (Number.isSafeInteger(message.version)) {
        currentVersion = Math.max(currentVersion, message.version);
      }
      updateButtons();
      drawBackground();
      queueRender();
    }

    function resetClearConfirmation() {
      clearArmed = false;
      if (clearTimer !== null) {
        clearTimeout(clearTimer);
        timers.delete(clearTimer);
        clearTimer = null;
      }
      updateClearLabel();
    }

    function updateButtons() {
      undoButton.disabled = !boardAccess || ops.length === 0;
      clearButton.disabled = !boardAccess || ops.length === 0;
      if (clearButton.disabled && clearArmed) resetClearConfirmation();
    }

    function paintBackground(ctx, width, height, scale) {
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (background === 'none') return;
      const dark = theme === 'dark';
      ctx.fillStyle = dark ? '#151b22' : '#ffffff';
      ctx.fillRect(0, 0, width, height);
      if (background !== 'grid') return;

      const step = Math.max(20, width / 24);
      ctx.lineWidth = 1;
      for (let x = step, index = 1; x < width; x += step, index += 1) {
        ctx.strokeStyle = index % 4 === 0
          ? (dark ? '#3c4c5a' : '#cbd8e2')
          : (dark ? '#29343e' : '#e7edf2');
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      for (let y = step, index = 1; y < height; y += step, index += 1) {
        ctx.strokeStyle = index % 4 === 0
          ? (dark ? '#3c4c5a' : '#cbd8e2')
          : (dark ? '#29343e' : '#e7edf2');
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }
    }

    function drawBackground() {
      if (!backgroundContext) return;
      paintBackground(backgroundContext, cssWidth, cssHeight, pixelRatio);
    }

    function drawOperation(ctx, operation, width, height) {
      const numeric = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
      const size = Math.max(1, Math.min(40, numeric(operation.size) || 4));
      const strokeColor = /^#[0-9a-f]{6}$/i.test(operation.color || '') ? operation.color : '#ff4757';
      const x1 = numeric(operation.x1) * width;
      const y1 = numeric(operation.y1) * height;
      const x2 = numeric(operation.x2) * width;
      const y2 = numeric(operation.y2) * height;
      ctx.save();
      ctx.strokeStyle = strokeColor;
      ctx.fillStyle = strokeColor;
      ctx.lineWidth = size;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (operation.op === 'stroke' || operation.op === 'erase') {
        const points = Array.isArray(operation.points) ? operation.points : [];
        const erasing = operation.op === 'erase' || operation.tool === 'eraser';
        ctx.globalCompositeOperation = erasing ? 'destination-out' : 'source-over';
        ctx.lineWidth = erasing ? size * 3 : size;
        if (points.length === 1) {
          const point = points[0];
          ctx.beginPath();
          ctx.arc(numeric(point.x) * width, numeric(point.y) * height, ctx.lineWidth / 2, 0, Math.PI * 2);
          ctx.fill();
        } else if (points.length > 1) {
          ctx.beginPath();
          points.forEach((point, index) => {
            const x = numeric(point.x) * width;
            const y = numeric(point.y) * height;
            if (index === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();
        }
      } else if (operation.op === 'line' || operation.op === 'arrow') {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        if (operation.op === 'arrow') {
          const angle = Math.atan2(y2 - y1, x2 - x1);
          const head = Math.max(10, size * 3);
          ctx.beginPath();
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
          ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
          ctx.stroke();
        }
      } else if (operation.op === 'rect') {
        ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
      } else if (operation.op === 'circle') {
        // The first point is the center; measuring in CSS pixels keeps it circular.
        const radius = Math.hypot(x2 - x1, y2 - y1);
        ctx.beginPath();
        ctx.arc(x1, y1, radius, 0, Math.PI * 2);
        ctx.stroke();
      } else if (operation.op === 'text') {
        const fontSize = Math.max(14, width * 0.024) * (size / 4);
        ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
        ctx.textBaseline = 'middle';
        ctx.fillText(String(operation.text || '').slice(0, 120), numeric(operation.x) * width, numeric(operation.y) * height);
      }
      ctx.restore();
    }

    function redraw() {
      drawContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      drawContext.clearRect(0, 0, cssWidth, cssHeight);
      for (const operation of ops) {
        try {
          drawOperation(drawContext, operation, cssWidth, cssHeight);
        } catch {
          // A malformed remote operation must not prevent the rest from rendering.
        }
      }
      if (currentOperation) drawOperation(drawContext, currentOperation, cssWidth, cssHeight);
    }

    function queueRender() {
      if (!renderFrame && !cleaned) {
        renderFrame = requestAnimationFrame(() => {
          renderFrame = 0;
          redraw();
        });
      }
    }

    function renderNow() {
      if (renderFrame) cancelAnimationFrame(renderFrame);
      renderFrame = 0;
      redraw();
    }

    function resizeCanvases() {
      const rect = boardShell.getBoundingClientRect();
      if (rect.width < 1) return;
      cssWidth = rect.width;
      cssHeight = rect.height > 0 ? rect.height : rect.width * 9 / 16;
      pixelRatio = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      for (const canvas of [drawCanvas, backgroundCanvas]) {
        canvas.width = Math.round(cssWidth * pixelRatio);
        canvas.height = Math.round(cssHeight * pixelRatio);
      }
      drawBackground();
      renderNow();
    }

    function savePng() {
      if (!boardAccess) return;
      saveButton.disabled = true;
      try {
        const output = document.createElement('canvas');
        output.width = drawCanvas.width;
        output.height = drawCanvas.height;
        const outputContext = output.getContext('2d');
        paintBackground(outputContext, cssWidth, cssHeight, pixelRatio);
        outputContext.setTransform(1, 0, 0, 1, 0, 0);
        outputContext.drawImage(drawCanvas, 0, 0);
        output.toBlob((blob) => {
          saveButton.disabled = !boardAccess;
          if (!blob || cleaned) {
            if (!cleaned) flashError(t('saveFailed'));
            return;
          }
          const url = URL.createObjectURL(blob);
          objectUrls.add(url);
          const link = document.createElement('a');
          link.href = url;
          link.download = `tactical-board-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
          rootEl.appendChild(link);
          link.click();
          link.remove();
          later(() => {
            objectUrls.delete(url);
            URL.revokeObjectURL(url);
          }, 1000);
        }, 'image/png');
      } catch {
        saveButton.disabled = !boardAccess;
        flashError(t('saveFailed'));
      }
    }

    function selectTool(nextTool) {
      cancelTextEditor();
      tool = nextTool;
      rootEl.querySelectorAll('button[data-tool]').forEach((button) => {
        const active = button.dataset.tool === tool;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
      });
      boardShell.dataset.tool = tool;
      updateHint();
    }

    function openTextEditor(point) {
      textPoint = point;
      textInput.value = '';
      textInput.style.left = `${point.x * 100}%`;
      textInput.style.top = `${point.y * 100}%`;
      textInput.hidden = false;
      textInput.focus({ preventScroll: true });
    }

    function hideTextEditor() {
      textInput.hidden = true;
      textInput.value = '';
      textPoint = null;
    }

    function cancelTextEditor() {
      if (!textInput.hidden) hideTextEditor();
    }

    function commitTextEditor() {
      if (textInput.hidden || !textPoint) return;
      const point = textPoint;
      const value = textInput.value.trim();
      hideTextEditor();
      if (!value) return;
      commitLocal({
        op: 'text', id: makeId(), x: point.x, y: point.y,
        text: value.slice(0, 120), color, size: lineWidth
      });
    }

    function updateCurrentPoint(event, final = false) {
      if (!currentOperation) return;
      const point = normalizePoint(event.clientX, event.clientY, drawCanvas.getBoundingClientRect());
      if (currentOperation.op === 'stroke') {
        const points = currentOperation.points;
        const last = points.at(-1);
        const distance = last ? Math.hypot((point.x - last.x) * cssWidth, (point.y - last.y) * cssHeight) : 2;
        // Bounding the point count also keeps a stroke below the 64 KiB POST limit.
        if ((distance >= 1.5 || (final && distance > 0)) && points.length < 1000) points.push(point);
      } else {
        currentOperation.x2 = point.x;
        currentOperation.y2 = point.y;
      }
      queueRender();
    }

    function onPointerDown(event) {
      if (cleaned || !boardAccess || activePointer !== null) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const point = normalizePoint(event.clientX, event.clientY, drawCanvas.getBoundingClientRect());
      if (tool === 'text') {
        openTextEditor(point);
        event.preventDefault();
        return;
      }
      activePointer = event.pointerId;
      if (tool === 'pen' || tool === 'eraser') {
        currentOperation = {
          op: 'stroke', id: makeId(), tool, points: [point], color, size: lineWidth
        };
      } else {
        currentOperation = {
          op: tool, id: makeId(), x1: point.x, y1: point.y,
          x2: point.x, y2: point.y, color, size: lineWidth
        };
      }
      try { drawCanvas.setPointerCapture(event.pointerId); } catch {}
      queueRender();
      event.preventDefault();
    }

    function onPointerMove(event) {
      if (event.pointerId !== activePointer || !currentOperation) return;
      updateCurrentPoint(event);
      event.preventDefault();
    }

    function onPointerUp(event) {
      if (event.pointerId !== activePointer || !currentOperation) return;
      updateCurrentPoint(event, true);
      const completed = currentOperation;
      currentOperation = null;
      activePointer = null;
      try { drawCanvas.releasePointerCapture(event.pointerId); } catch {}
      if (completed.op !== 'stroke') {
        const distance = Math.hypot(
          (completed.x2 - completed.x1) * cssWidth,
          (completed.y2 - completed.y1) * cssHeight
        );
        if (distance < 2) {
          renderNow();
          return;
        }
      }
      commitLocal(completed);
      event.preventDefault();
    }

    function onPointerCancel(event) {
      if (event.pointerId !== activePointer) return;
      activePointer = null;
      currentOperation = null;
      renderNow();
    }

    rootEl.querySelectorAll('button[data-tool]').forEach((button) => {
      button.addEventListener('click', () => selectTool(button.dataset.tool));
    });
    rootEl.querySelectorAll('[data-color]').forEach((button) => {
      button.addEventListener('click', () => {
        color = button.dataset.color;
        rootEl.querySelectorAll('[data-color]').forEach((swatch) => {
          const active = swatch === button;
          swatch.classList.toggle('active', active);
          swatch.setAttribute('aria-pressed', String(active));
        });
      });
    });
    rootEl.querySelectorAll('[data-width]').forEach((button) => {
      button.addEventListener('click', () => {
        lineWidth = Number(button.dataset.width);
        rootEl.querySelectorAll('[data-width]').forEach((widthButton) => {
          const active = widthButton === button;
          widthButton.classList.toggle('active', active);
          widthButton.setAttribute('aria-pressed', String(active));
        });
      });
    });

    undoButton.addEventListener('click', () => {
      resetClearConfirmation();
      if (ops.length > 0) commitLocal({ op: 'undo', id: makeId() });
    });
    clearButton.addEventListener('click', () => {
      if (ops.length === 0) return;
      if (!clearArmed) {
        clearArmed = true;
        updateClearLabel();
        clearTimer = later(() => {
          clearTimer = null;
          clearArmed = false;
          updateClearLabel();
        }, 3000);
        return;
      }
      resetClearConfirmation();
      commitLocal({ op: 'clear', id: makeId() });
    });
    $('#saveButton').addEventListener('click', savePng);
    backgroundSelect.addEventListener('change', () => {
      commitLocal({ op: 'bg', id: makeId(), value: backgroundSelect.value });
    });

    drawCanvas.addEventListener('pointerdown', onPointerDown);
    drawCanvas.addEventListener('pointermove', onPointerMove);
    drawCanvas.addEventListener('pointerup', onPointerUp);
    drawCanvas.addEventListener('pointercancel', onPointerCancel);
    drawCanvas.addEventListener('lostpointercapture', onPointerCancel);
    textInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commitTextEditor();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        cancelTextEditor();
      }
    });
    textInput.addEventListener('blur', commitTextEditor);

    const resizeObserver = typeof ResizeObserver === 'function'
      ? new ResizeObserver(resizeCanvases)
      : null;
    resizeObserver?.observe(boardShell);
    window.addEventListener('resize', resizeCanvases);

    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      cleanupController.abort();
      eventSource?.close();
      eventSource = null;
      resizeObserver?.disconnect();
      window.removeEventListener('resize', resizeCanvases);
      if (renderFrame) cancelAnimationFrame(renderFrame);
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      for (const url of objectUrls) URL.revokeObjectURL(url);
      objectUrls.clear();
      activePointer = null;
      currentOperation = null;
      hideTextEditor();
    }

    applyContext(context || {});
    boardShell.dataset.tool = tool;
    updateButtons();
    resizeCanvases();
    if (serverBase) {
      void (async () => {
        const canAccess = await syncGroup();
        if (cleaned) return;
        if (canAccess) connectEvents();
        else {
          resetLocalBoard();
          updateStatus('online');
          scheduleGroupPoll();
        }
      })();
    } else updateStatus('offline');

    return {
      setContext(next) {
        if (!cleaned) applyContext(next || {});
      },
      resize() {
        if (!cleaned) resizeCanvases();
      },
      destroy: cleanup
    };
  }
