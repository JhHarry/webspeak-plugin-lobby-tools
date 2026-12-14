
const TEAM_KEYS = ["red", "blue", "yellow", "green"];
const TEAM_NAMES = {
  zh: { red: "红队", blue: "蓝队", yellow: "黄队", green: "绿队" },
  en: { red: "Red team", blue: "Blue team", yellow: "Yellow team", green: "Green team" }
};

/** Mount the team drawer. The app owns host subscriptions and distributes context. */
export function mount(rootEl, { context, t, onChange } = {}) {
  if (!rootEl || typeof t !== 'function') throw new Error('Drawer mount options missing');
  const state = {
    language: "zh",
    members: [],
    excluded: new Set(),
    teamCount: 2,
    mode: "balanced",
    result: null,
    memberSignature: "",
    statusKey: "",
    statusTone: "",
    group: null,
    groupVersion: 0,
    groupSignature: "null",
    pending: false
  };

  let dom = {};
  let cleanedUp = false;
  let serverBase = typeof context?.serverUrl === 'string'
    ? context.serverUrl.replace(/\/+$/, '')
    : null;
  const requestController = new AbortController();

  function translate(key, values = {}) {
    return t(key, values);
  }

  function teamName(index, language = state.language) {
    const locale = language === "zh" ? "zh" : "en";
    return TEAM_NAMES[locale][TEAM_KEYS[index]] || TEAM_NAMES[locale].red;
  }

  function normalizeMembers(rawMembers) {
    if (!Array.isArray(rawMembers)) return [];
    const occurrences = new Map();
    return rawMembers.map((raw, index) => {
      const item = raw && typeof raw === "object" ? raw : { nickname: raw };
      const rawId = item.id ?? item.uid;
      const baseKey = rawId === undefined || rawId === null || rawId === ""
        ? `index:${index}`
        : `id:${String(rawId)}`;
      const occurrence = occurrences.get(baseKey) || 0;
      occurrences.set(baseKey, occurrence + 1);
      const key = occurrence ? `${baseKey}:duplicate-${occurrence}` : baseKey;
      const fallback = `Member ${index + 1}`;
      const nickname = String(item.nickname || item.uid || item.id || fallback);
      return {
        key,
        id: rawId === undefined || rawId === null ? '' : String(rawId),
        nickname
      };
    });
  }

  function membersSignature(members) {
    return members
      .map(member => `${member.key}\u0000${member.nickname}`)
      .sort()
      .join("\u0001");
  }

  function getTeamSizes(participantCount, teamCount) {
    const count = Math.max(0, Math.floor(Number(participantCount) || 0));
    const requestedTeams = Number(teamCount);
    const teams = [2, 3, 4].includes(requestedTeams) ? requestedTeams : 2;
    const base = Math.floor(count / teams);
    const remainder = count % teams;
    return Array.from({ length: teams }, (_, index) => base + (index < remainder ? 1 : 0));
  }

  function shuffled(items, random = Math.random) {
    const result = items.slice();
    for (let index = result.length - 1; index > 0; index -= 1) {
      const target = Math.floor(random() * (index + 1));
      [result[index], result[target]] = [result[target], result[index]];
    }
    return result;
  }

  function createBalancedTeams(memberList, teamCount, random = Math.random) {
    const sizes = getTeamSizes(memberList.length, teamCount);
    const teams = sizes.map(() => []);
    shuffled(memberList, random).forEach((member, index) => {
      teams[index % teams.length].push(member);
    });
    return {
      mode: "balanced",
      teams,
      captains: Array(teams.length).fill(null)
    };
  }

  function createSnakeTeams(memberList, teamCount, random = Math.random) {
    if (Number(teamCount) !== 2) return createBalancedTeams(memberList, teamCount, random);

    const sizes = getTeamSizes(memberList.length, 2);
    const teams = [[], []];
    const mixed = shuffled(memberList, random);

    mixed.forEach((member, index) => {
      const round = Math.floor(index / 2);
      const position = index % 2;
      let target = round % 2 === 0 ? position : 1 - position;
      if (teams[target].length >= sizes[target]) target = 1 - target;
      teams[target].push(member);
    });

    return {
      mode: "snake",
      teams,
      captains: [mixed[0]?.key || null, mixed[1]?.key || null]
    };
  }

  function resultSignature(result) {
    if (!result || !Array.isArray(result.teams)) return "";
    return result.teams.map((team, index) => {
      const captain = result.captains?.[index] || "";
      const members = team.map(member => member.key).sort().join(",");
      return `${captain}[${members}]`;
    }).join("|");
  }

  function formatResult(result, language = state.language) {
    if (!result) return "";
    const locale = language === "zh" ? "zh" : "en";
    const separator = locale === "zh" ? "、" : ", ";
    return result.teams.map((team, index) => {
      const names = team.map(member => member.nickname).join(separator);
      return `${teamName(index, locale)}: ${names}`;
    }).join("\n");
  }

  function cacheDom() {
    const ids = [
      "app", "memberNotice", "sizePreview", "teamCountControl", "snakeFallback",
      "startButton", "rerollButton", "ungroupButton", "groupStatus", "memberSummary", "memberList", "emptyMembers",
      "resultMeta", "copyButton", "emptyResults", "teamGrid", "manualCopy",
      "manualCopyText", "status"
    ];
    dom = Object.fromEntries(ids.map(id => [id, rootEl.querySelector(`#${id}`)]));
  }

  function getParticipants() {
    return state.members.filter(member => !state.excluded.has(member.key));
  }

  function setStatus(key = "", tone = "") {
    state.statusKey = key;
    state.statusTone = tone;
    renderStatus();
  }

  function renderStatus() {
    if (!dom.status) return;
    dom.status.textContent = state.statusKey ? translate(state.statusKey) : "";
    dom.status.className = "status";
    if (state.statusTone) dom.status.classList.add(`is-${state.statusTone}`);
  }

  function translateStaticText() {
    rootEl.querySelectorAll("[data-i18n]").forEach(element => {
      element.textContent = translate(element.dataset.i18n);
    });
  }

  function updateActionState() {
    const hasParticipants = getParticipants().length > 0;
    dom.startButton.disabled = state.pending || !hasParticipants;
    dom.rerollButton.disabled = state.pending || !state.result || !hasParticipants;
    dom.ungroupButton.disabled = state.pending;
    dom.rerollButton.classList.toggle('primary', Boolean(state.result));
    dom.rerollButton.classList.toggle('secondary', !state.result);
    dom.startButton.classList.toggle('primary', !state.result);
    dom.startButton.classList.toggle('secondary', Boolean(state.result));
    dom.copyButton.disabled = !state.result;
  }

  function updateMemberSummary() {
    dom.memberSummary.textContent = translate("participantSummary", {
      included: getParticipants().length,
      total: state.members.length
    });
  }

  function renderSetup() {
    const participants = getParticipants();
    const sizes = getTeamSizes(participants.length, state.teamCount);
    const base = Math.floor(participants.length / state.teamCount);
    const remainder = participants.length % state.teamCount;

    if (remainder === 0) {
      dom.sizePreview.textContent = translate("sizeEven", { size: base });
    } else {
      const distribution = sizes.map((size, index) => {
        const countKey = state.language === "en" && size === 1 ? "person" : "people";
        return `${teamName(index)} ${translate(countKey, { count: size })}`;
      }).join(state.language === "zh" ? "，" : ", ");
      const extraTeams = Array.from({ length: remainder }, (_, index) => teamName(index))
        .join(translate("extraJoiner"));
      dom.sizePreview.textContent = translate("sizeDistribution", {
        sizes: distribution,
        teams: extraTeams
      });
    }

    dom.snakeFallback.hidden = !(state.mode === "snake" && state.teamCount > 2);
    updateActionState();
  }

  function renderMembers() {
    dom.memberList.replaceChildren();
    dom.emptyMembers.hidden = state.members.length > 0;
    dom.memberList.hidden = state.members.length === 0;

    state.members.forEach(member => {
      const item = document.createElement("li");
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      const name = document.createElement("span");
      const tag = document.createElement("span");
      const included = !state.excluded.has(member.key);

      label.className = "member-toggle";
      label.classList.toggle("is-excluded", !included);
      checkbox.type = "checkbox";
      checkbox.checked = included;
      checkbox.setAttribute("aria-label", translate("memberCheckbox", { name: member.nickname }));
      name.className = "member-name";
      name.textContent = member.nickname;
      name.title = member.nickname;
      tag.className = "member-state";
      tag.textContent = translate(included ? "includedTag" : "excludedTag");

      checkbox.addEventListener("change", () => {
        if (checkbox.checked) state.excluded.delete(member.key);
        else state.excluded.add(member.key);
        label.classList.toggle("is-excluded", !checkbox.checked);
        tag.textContent = translate(checkbox.checked ? "includedTag" : "excludedTag");
        updateMemberSummary();
        renderSetup();
      });

      label.append(checkbox, name, tag);
      item.append(label);
      dom.memberList.append(item);
    });

    updateMemberSummary();
  }

  function renderResults() {
    if (!state.result) {
      dom.resultMeta.textContent = "";
      dom.emptyResults.hidden = false;
      dom.teamGrid.hidden = true;
      dom.teamGrid.replaceChildren();
      updateActionState();
      return;
    }

    const result = state.result;
    const participantCount = result.teams.reduce((total, team) => total + team.length, 0);
    dom.resultMeta.textContent = translate(
      result.mode === "snake" ? "resultSnake" : result.mode === "synced" ? "resultGrouped" : "resultBalanced",
      { count: participantCount, teams: result.teams.length }
    );
    dom.emptyResults.hidden = true;
    dom.teamGrid.hidden = false;
    dom.teamGrid.replaceChildren();

    result.teams.forEach((members, index) => {
      const card = document.createElement("article");
      const header = document.createElement("header");
      const titleWrap = document.createElement("div");
      const dot = document.createElement("span");
      const title = document.createElement("h3");
      const size = document.createElement("span");
      const list = document.createElement("ul");

      card.className = `team-card team-${TEAM_KEYS[index]}`;
      header.className = "team-header";
      titleWrap.className = "team-title";
      dot.className = "team-dot";
      dot.setAttribute("aria-hidden", "true");
      title.textContent = teamName(index);
      size.className = "team-size";
      const countKey = state.language === "en" && members.length === 1 ? "person" : "people";
      size.textContent = translate(countKey, { count: members.length });
      titleWrap.append(dot, title);
      header.append(titleWrap, size);
      list.className = "team-members";

      if (members.length === 0) {
        const empty = document.createElement("li");
        empty.className = "empty-team";
        empty.textContent = translate("emptyTeam");
        list.append(empty);
      }

      members.forEach(member => {
        const item = document.createElement("li");
        const avatar = document.createElement("span");
        const name = document.createElement("span");
        item.className = "result-member";
        avatar.className = "member-avatar";
        avatar.setAttribute("aria-hidden", "true");
        avatar.textContent = Array.from(member.nickname.trim())[0] || "?";
        name.className = "member-name";
        name.textContent = member.nickname;
        name.title = member.nickname;
        item.append(avatar, name);

        if (result.captains?.[index] === member.key) {
          const captain = document.createElement("span");
          captain.className = "captain-badge";
          captain.textContent = translate("captain");
          item.append(captain);
        }
        list.append(item);
      });

      card.append(header, list);
      dom.teamGrid.append(card);
    });

    if (!dom.manualCopy.hidden) dom.manualCopyText.value = formatResult(result);
    updateActionState();
  }

  function resultFromGroup(teams) {
    const byId = new Map(state.members.map(member => [member.id, member]));
    return {
      mode: "synced",
      captains: Array(teams.length).fill(null),
      teams: teams.map(team => team.ids.map(id => byId.get(id) || {
        key: `id:${id}`, id, nickname: id
      }))
    };
  }

  function renderGroup() {
    if (!state.group) {
      dom.groupStatus.textContent = translate("notGrouped");
    } else {
      const summary = state.group.teams.map((team, index) => {
        const count = team.ids.length;
        const countKey = state.language === "en" && count === 1 ? "person" : "people";
        return `${teamName(index)} ${translate(countKey, { count })}`;
      }).join(state.language === "zh" ? "、" : ", ");
      dom.groupStatus.textContent = translate("groupActive", { teams: summary });
    }
    dom.ungroupButton.hidden = !state.group;
    updateActionState();
  }

  function applyGroupInfo(info = {}) {
    const version = Number.isSafeInteger(info.version) ? info.version : 0;
    const teams = Array.isArray(info.teams)
      ? info.teams.map((team, index) => ({
        name: typeof team?.name === 'string' ? team.name : TEAM_KEYS[index],
        ids: Array.isArray(team) ? team.slice() : (Array.isArray(team?.ids) ? team.ids.slice() : [])
      }))
      : null;
    const signature = JSON.stringify(teams?.map(team => team.ids) ?? null);
    // A delayed POST response must not overwrite a newer SSE group version.
    if (version < state.groupVersion
      || (version === state.groupVersion && signature !== state.groupSignature)) return false;
    const changed = version !== state.groupVersion || signature !== state.groupSignature;
    state.groupVersion = version;
    state.groupSignature = signature;
    state.group = teams ? { version, teams } : null;
    if (changed) state.result = teams ? resultFromGroup(teams) : null;
    renderGroup();
    renderResults();
    return true;
  }

  function showLocalResult(result) {
    state.result = result;
    dom.memberNotice.hidden = true;
    dom.manualCopy.hidden = true;
    dom.manualCopyText.value = "";
    renderResults();
  }

  async function performDraw(isReroll) {
    if (state.pending) return;
    const participants = getParticipants();
    if (participants.length === 0) {
      setStatus("noParticipants", "warning");
      return;
    }

    const previousSignature = resultSignature(state.result);
    let candidate;
    let different = false;
    let attempts = 0;
    do {
      candidate = state.mode === "snake" && state.teamCount === 2
        ? createSnakeTeams(participants, state.teamCount)
        : createBalancedTeams(participants, state.teamCount);
      attempts += 1;
      different = !isReroll || !state.result || resultSignature(candidate) !== previousSignature;
    } while (!different && attempts < 20);

    if (!serverBase) {
      showLocalResult(candidate);
      setStatus(isReroll && !different ? "noDifferent" : "", isReroll && !different ? "warning" : "");
      return;
    }

    const ids = candidate.teams.map(team => team.map(member => member.id));
    const unique = new Set(ids.flat());
    if (ids.flat().some(id => !id || id.length > 128) || unique.size !== ids.flat().length) {
      setStatus("groupMissingIds", "error");
      return;
    }

    state.pending = true;
    setStatus("grouping");
    updateActionState();
    try {
      const response = await fetch(`${serverBase}/group`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ teams: ids }),
        signal: requestController.signal
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error('Group rejected');
      if (cleanedUp) return;
      state.pending = false;
      applyGroupInfo(payload);
      dom.memberNotice.hidden = true;
      dom.manualCopy.hidden = true;
      dom.manualCopyText.value = "";
      setStatus(isReroll && !different ? "noDifferent" : "", isReroll && !different ? "warning" : "");
    } catch (error) {
      if (error.name !== 'AbortError' && !cleanedUp) setStatus("groupSyncFailed", "error");
    } finally {
      if (!cleanedUp) {
        state.pending = false;
        updateActionState();
      }
    }
  }

  async function endGroup() {
    if (!serverBase || state.pending || !state.group) return;
    state.pending = true;
    setStatus("endingGroup");
    updateActionState();
    try {
      const response = await fetch(`${serverBase}/ungroup`, {
        method: 'POST', headers: { accept: 'application/json' }, signal: requestController.signal
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) throw new Error('Ungroup rejected');
      if (cleanedUp) return;
      state.pending = false;
      applyGroupInfo(payload);
      setStatus("groupEnded");
    } catch (error) {
      if (error.name !== 'AbortError' && !cleanedUp) setStatus("groupSyncFailed", "error");
    } finally {
      if (!cleanedUp) {
        state.pending = false;
        updateActionState();
      }
    }
  }

  async function writeToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Continue to the textarea fallback.
      }
    }

    const previousFocus = document.activeElement;
    const helper = document.createElement("textarea");
    helper.className = "clipboard-helper";
    helper.value = text;
    helper.readOnly = true;
    helper.setAttribute("aria-hidden", "true");
    dom.app.append(helper);

    try {
      helper.focus();
      helper.select();
      helper.setSelectionRange(0, helper.value.length);
      return typeof document.execCommand === "function" && document.execCommand("copy");
    } catch {
      return false;
    } finally {
      helper.remove();
      if (previousFocus && typeof previousFocus.focus === "function") {
        try { previousFocus.focus({ preventScroll: true }); } catch { /* Focus restoration is optional. */ }
      }
    }
  }

  async function copyResults() {
    if (!state.result) return;
    const text = formatResult(state.result);
    const copied = await writeToClipboard(text);
    if (cleanedUp) return;
    if (copied) {
      dom.manualCopy.hidden = true;
      dom.manualCopyText.value = "";
      setStatus("copied");
      return;
    }

    dom.manualCopyText.value = text;
    dom.manualCopy.hidden = false;
    dom.manualCopyText.focus();
    dom.manualCopyText.select();
    setStatus("copyFailed", "error");
  }

  function bindUI() {
    rootEl.querySelectorAll('input[name="teamCount"]').forEach(input => {
      input.addEventListener("change", () => {
        if (!input.checked) return;
        state.teamCount = Number(input.value);
        renderSetup();
      });
    });

    rootEl.querySelectorAll('input[name="drawMode"]').forEach(input => {
      input.addEventListener("change", () => {
        if (!input.checked) return;
        state.mode = input.value;
        renderSetup();
      });
    });

    dom.startButton.addEventListener("click", () => { void performDraw(false); });
    dom.rerollButton.addEventListener("click", () => { void performDraw(true); });
    dom.ungroupButton.addEventListener("click", () => { void endGroup(); });
    dom.copyButton.addEventListener("click", copyResults);
    dom.manualCopyText.addEventListener("click", () => dom.manualCopyText.select());
  }

  function applyContext(context, initial = false) {
    const next = context && typeof context === "object" ? context : {};
    state.language = next.language === "en" ? "en" : "zh";
    serverBase = typeof next.serverUrl === 'string' ? next.serverUrl.replace(/\/+$/, '') : null;

    const nextMembers = normalizeMembers(next.connection?.members);
    const nextSignature = membersSignature(nextMembers);
    const changed = !initial && nextSignature !== state.memberSignature;

    state.members = nextMembers;
    state.memberSignature = nextSignature;
    const currentKeys = new Set(nextMembers.map(member => member.key));
    state.excluded = new Set([...state.excluded].filter(key => currentKeys.has(key)));

    if (changed) {
      dom.memberNotice.hidden = false;
      onChange?.({ membersChanged: true });
    }
    if (state.group) state.result = resultFromGroup(state.group.teams);
    translateStaticText();
    renderMembers();
    renderSetup();
    renderGroup();
    renderResults();
    renderStatus();
  }

  function cleanup() {
    cleanedUp = true;
    requestController.abort();
  }

  cacheDom();
  bindUI();
  applyContext(context || {}, true);

  return {
    setContext(next) {
      if (!cleanedUp) applyContext(next || {}, false);
    },
    setGroup(info) {
      if (!cleanedUp) applyGroupInfo(info || {});
    },
    destroy: cleanup
  };
}
