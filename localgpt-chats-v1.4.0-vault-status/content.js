(() => {
  "use strict";

  const STORAGE_KEY = "localgptState";
  const VAULT_KEY = "localgptVaultV1";
  const ROUTE_CONTEXT_KEY = "localgptRouteContextV2";
  const CONTINUE_KEY = "localgptContinueRequestsV1";
  const CONTINUE_QUERY = "localgpt_continue";
  const CHECK_ORIGINAL_QUERY = "localgpt_check_original";
  const SAVE_BUTTON_ID = "localgpt-save-to-vault";
  const MAX_CONTINUE_CONTEXT_CHARS = 90000;
  const FILTER_DEBOUNCE_MS = 60;
  const SNAPSHOT_DEBOUNCE_MS = 1200;
  const ROUTE_POLL_MS = 200;
  const NAV_SUPPRESS_MS = 5000;
  const EXPLICIT_NEW_CHAT_TTL_MS = 5 * 60 * 1000;
  const DELETE_INTENT_TTL_MS = 30 * 1000;
  const ORIGINAL_CHECK_TIMEOUT_MS = 12000;

  const DEFAULT_STATE = Object.freeze({ version: 1, mode: "mine", chats: {} });
  const DEFAULT_VAULT = Object.freeze({ version: 1, items: {} });

  let cachedState = { ...DEFAULT_STATE, chats: {} };
  let cachedVault = { ...DEFAULT_VAULT, items: {} };
  let filterTimer = null;
  let snapshotTimer = null;
  let saveButtonTimer = null;
  let routeTimerRunning = false;
  let activeContinuation = null;
  let pendingDeleteIntent = null;
  let originalCheckRunning = false;

  let lastUrl = location.href;
  let lastConversationId = extractConversationId(location.href);
  let recentExistingNavigation = null;
  let recentPopStateAt = 0;
  let explicitNewChatIntent = null;

  function normalizeState(raw) {
    const state = raw && typeof raw === "object" ? raw : {};
    return {
      version: 1,
      mode: state.mode === "all" ? "all" : "mine",
      chats: state.chats && typeof state.chats === "object" ? state.chats : {}
    };
  }

  function normalizeVault(raw) {
    const value = raw && typeof raw === "object" ? raw : {};
    return {
      version: 1,
      items: value.items && typeof value.items === "object" ? value.items : {}
    };
  }

  async function loadState() {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    cachedState = normalizeState(result[STORAGE_KEY]);
    return cachedState;
  }

  async function loadVault() {
    const result = await chrome.storage.local.get(VAULT_KEY);
    cachedVault = normalizeVault(result[VAULT_KEY]);
    return cachedVault;
  }

  async function writeState(nextState) {
    cachedState = normalizeState(nextState);
    await chrome.storage.local.set({ [STORAGE_KEY]: cachedState });
    return cachedState;
  }

  async function updateState(mutator) {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    const state = normalizeState(result[STORAGE_KEY]);
    const next = mutator(state) || state;
    return writeState(next);
  }

  async function writeVault(nextVault) {
    cachedVault = normalizeVault(nextVault);
    await chrome.storage.local.set({ [VAULT_KEY]: cachedVault });
    return cachedVault;
  }

  async function updateVault(mutator) {
    const result = await chrome.storage.local.get(VAULT_KEY);
    const vault = normalizeVault(result[VAULT_KEY]);
    const next = mutator(vault) || vault;
    return writeVault(next);
  }

  function extractConversationId(value = location.href) {
    try {
      const url = new URL(value, location.origin);
      const match = url.pathname.match(/\/c\/([^/?#]+)/i);
      return match ? decodeURIComponent(match[1]) : null;
    } catch {
      return null;
    }
  }

  function resolveVaultItemKey(conversationId, vault = cachedVault) {
    if (!conversationId) return null;
    if (vault.items?.[conversationId]) return conversationId;
    for (const [key, item] of Object.entries(vault.items || {})) {
      if (item?.activeConversationId === conversationId) return key;
      if (Array.isArray(item?.continuationConversationIds) && item.continuationConversationIds.includes(conversationId)) return key;
    }
    return null;
  }

  function normalizeOriginalStatus(value) {
    return value === "available" || value === "deleted" ? value : "unknown";
  }

  async function setOriginalStatus(vaultKey, status, reason = "") {
    if (!vaultKey) return false;
    const normalized = normalizeOriginalStatus(status);
    let changed = false;
    await updateVault((vault) => {
      const item = vault.items?.[vaultKey];
      if (!item) return vault;
      const now = Date.now();
      const previous = normalizeOriginalStatus(item.originalStatus);
      const sameRecent = previous === normalized && item.originalStatusReason === reason && now - (item.originalLastCheckedAt || 0) < 15000;
      if (sameRecent) return vault;
      item.originalStatus = normalized;
      item.originalStatusReason = reason || "";
      item.originalLastCheckedAt = now;
      if (normalized === "deleted") item.originalDeletedAt = item.originalDeletedAt || now;
      if (normalized === "available") delete item.originalDeletedAt;
      changed = true;
      return vault;
    });
    return changed;
  }

  async function setOriginalStatusForConversation(conversationId, status, reason = "") {
    const vaultKey = resolveVaultItemKey(conversationId);
    if (!vaultKey) return false;
    const item = cachedVault.items?.[vaultKey];
    const originalId = item?.originalConversationId || item?.id || vaultKey;
    if (conversationId !== originalId) return false;
    return setOriginalStatus(vaultKey, status, reason);
  }

  function pageShowsConversationMissing() {
    const root = document.querySelector("main") || document.body;
    const text = String(root?.innerText || root?.textContent || "").replace(/\s+/g, " ").toLowerCase();
    if (!text) return false;
    const phrases = [
      "unable to load conversation",
      "conversation not found",
      "conversation is unavailable",
      "this conversation is unavailable",
      "could not load conversation",
      "không thể tải cuộc trò chuyện",
      "không tìm thấy cuộc trò chuyện",
      "cuộc trò chuyện không tồn tại",
      "đoạn chat không tồn tại",
      "không thể tải đoạn chat"
    ];
    return phrases.some((phrase) => text.includes(phrase));
  }

  function isOriginalConversationLoaded(item, currentId) {
    const originalId = item?.originalConversationId || item?.id;
    if (!originalId || currentId !== originalId) return false;
    return collectMessages().length > 0 || Boolean(document.querySelector('article[data-testid^="conversation-turn-"], [data-message-author-role="user"], [data-message-author-role="assistant"]'));
  }

  function isChatGptHost() {
    return location.hostname === "chatgpt.com" || location.hostname === "www.chatgpt.com";
  }

  function getConversationAnchors() {
    const selectors = [
      'nav[aria-label="Chat history"] a[href*="/c/"]',
      'nav a[href*="/c/"]',
      'aside a[href*="/c/"]',
      '[data-testid*="history"] a[href*="/c/"]',
      'a[href^="/c/"]'
    ];
    const seen = new Set();
    const anchors = [];
    for (const selector of selectors) {
      for (const anchor of document.querySelectorAll(selector)) {
        if (!seen.has(anchor)) {
          seen.add(anchor);
          anchors.push(anchor);
        }
      }
    }
    return anchors;
  }

  function applyFilterNow() {
    if (!isChatGptHost()) return;
    const showAll = cachedState.mode === "all";
    const mine = cachedState.chats || {};
    for (const anchor of getConversationAnchors()) {
      const id = extractConversationId(anchor.getAttribute("href") || anchor.href);
      if (!id) continue;
      if (showAll || Object.prototype.hasOwnProperty.call(mine, id)) {
        anchor.removeAttribute("data-localgpt-hidden");
      } else {
        anchor.setAttribute("data-localgpt-hidden", "true");
      }
    }
  }

  function scheduleFilter() {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(applyFilterNow, FILTER_DEBOUNCE_MS);
  }

  function cleanTitle(text) {
    return String(text || "")
      .replace(/\s*[-|]\s*ChatGPT\s*$/i, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 240);
  }

  function getCurrentTitle(id) {
    const anchors = getConversationAnchors();
    const matching = anchors.find((a) => extractConversationId(a.getAttribute("href") || a.href) === id);
    const sidebarTitle = cleanTitle(matching?.textContent);
    if (sidebarTitle) return sidebarTitle;
    const docTitle = cleanTitle(document.title);
    if (docTitle && !/^chatgpt$/i.test(docTitle)) return docTitle;
    return `Chat ${id.slice(0, 8)}`;
  }

  function textOf(node) {
    return (node?.innerText || node?.textContent || "").replace(/\u00a0/g, " ").trim();
  }

  function collectMessages() {
    const messages = [];
    const turns = [...document.querySelectorAll('article[data-testid^="conversation-turn-"]')];

    if (turns.length) {
      for (let i = 0; i < turns.length; i += 1) {
        const turn = turns[i];
        const roleNode = turn.querySelector('[data-message-author-role]');
        const role = roleNode?.getAttribute("data-message-author-role") || "";
        if (!role || !["user", "assistant"].includes(role)) continue;
        const text = textOf(roleNode);
        if (!text) continue;
        const messageId = roleNode.closest('[data-message-id]')?.getAttribute('data-message-id');
        const turnId = turn.getAttribute('data-testid');
        const key = messageId ? `message:${messageId}` : (turnId ? `turn:${turnId}` : `fallback:${i}:${role}`);
        messages.push({ key, role, text });
      }
      if (messages.length) return messages;
    }

    const roleNodes = [...document.querySelectorAll('[data-message-author-role="user"], [data-message-author-role="assistant"]')];
    const seenNodes = new Set();
    for (let i = 0; i < roleNodes.length; i += 1) {
      const node = roleNodes[i];
      if ([...seenNodes].some((parent) => parent.contains(node))) continue;
      const role = node.getAttribute("data-message-author-role");
      const text = textOf(node);
      if (!text) continue;
      seenNodes.add(node);
      const messageId = node.closest('[data-message-id]')?.getAttribute('data-message-id');
      messages.push({ key: messageId ? `message:${messageId}` : `fallback:${i}:${role}`, role, text });
    }
    return messages;
  }

  function mergeCapturedMessages(existingMessages, capturedMessages, { continuation = false } = {}) {
    if (!existingMessages?.length) return capturedMessages || [];
    if (!capturedMessages?.length) return existingMessages || [];

    if (continuation) {
      const merged = existingMessages.map((m) => ({ ...m }));
      const indexByKey = new Map();
      merged.forEach((m, i) => { if (m?.key) indexByKey.set(m.key, i); });
      for (const msg of capturedMessages) {
        const index = msg?.key ? indexByKey.get(msg.key) : undefined;
        if (index !== undefined) merged[index] = msg;
        else {
          indexByKey.set(msg.key, merged.length);
          merged.push(msg);
        }
      }
      return merged;
    }

    const allHaveStableKeys = [...existingMessages, ...capturedMessages].every((m) => m?.key && !String(m.key).startsWith("fallback:"));
    if (!allHaveStableKeys) return capturedMessages.length >= existingMessages.length ? capturedMessages : existingMessages;

    const merged = existingMessages.map((m) => ({ ...m }));
    const indexByKey = new Map();
    merged.forEach((m, i) => indexByKey.set(m.key, i));
    for (const msg of capturedMessages) {
      const index = indexByKey.get(msg.key);
      if (index !== undefined) merged[index] = msg;
      else {
        indexByKey.set(msg.key, merged.length);
        merged.push(msg);
      }
    }
    return merged;
  }

  function transformContinuationCapture(existing, captured, conversationId) {
    const session = existing?.continuationSessions?.[conversationId];
    if (!session) return { messages: captured, continuation: false };
    const marker = `[[LOCALGPT_VAULT_CONTINUATION:${session.token}]]`;
    const messages = captured.map((msg, index) => {
      if (msg.role === "user" && String(msg.text || "").includes(marker)) {
        return {
          key: `branch:${conversationId}:continued-user`,
          role: "user",
          text: session.question || "(continued message)"
        };
      }
      return { ...msg, key: `branch:${conversationId}:${msg.key || `${index}:${msg.role}`}` };
    });
    return { messages, continuation: true };
  }

  function buildSnapshot(vaultKey, conversationId, existing = null) {
    const now = Date.now();
    const capturedRaw = collectMessages();
    const transformed = transformContinuationCapture(existing, capturedRaw, conversationId);
    const messages = mergeCapturedMessages(existing?.messages || [], transformed.messages, { continuation: transformed.continuation });
    const continuationIds = Array.isArray(existing?.continuationConversationIds) ? [...existing.continuationConversationIds] : [];
    if (existing && conversationId !== (existing.originalConversationId || existing.id || vaultKey) && !continuationIds.includes(conversationId)) {
      continuationIds.push(conversationId);
    }
    const originalConversationId = existing?.originalConversationId || existing?.id || vaultKey;
    const isOriginal = conversationId === originalConversationId;
    return {
      ...(existing || {}),
      id: existing?.id || vaultKey,
      originalConversationId,
      originalStatus: isOriginal ? "available" : normalizeOriginalStatus(existing?.originalStatus),
      originalStatusReason: isOriginal ? "saved-from-original" : (existing?.originalStatusReason || ""),
      originalLastCheckedAt: isOriginal ? now : (existing?.originalLastCheckedAt || null),
      originalDeletedAt: isOriginal ? null : (existing?.originalDeletedAt || null),
      activeConversationId: conversationId,
      continuationConversationIds: continuationIds,
      title: existing?.title || getCurrentTitle(conversationId),
      url: location.href,
      originalUrl: existing?.originalUrl || existing?.url || location.href,
      firstSavedAt: existing?.firstSavedAt || now,
      updatedAt: now,
      messageCount: messages.length,
      messages
    };
  }

  function sameMessages(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i]?.role !== b[i]?.role || a[i]?.text !== b[i]?.text) return false;
    }
    return true;
  }

  async function saveCurrentSnapshot({ silent = false } = {}) {
    const conversationId = extractConversationId();
    if (!conversationId) return { ok: false, reason: "no-conversation" };

    let resultItem = null;
    let changed = false;
    let vaultKey = null;
    await updateVault((vault) => {
      vaultKey = resolveVaultItemKey(conversationId, vault) || conversationId;
      const existing = vault.items[vaultKey] || null;
      const next = buildSnapshot(vaultKey, conversationId, existing);
      if (!next.messages.length && existing?.messages?.length) {
        resultItem = existing;
        return vault;
      }
      if (existing && sameMessages(existing.messages || [], next.messages || []) && existing.title === next.title && existing.url === next.url && normalizeOriginalStatus(existing.originalStatus) === normalizeOriginalStatus(next.originalStatus) && (existing.originalStatusReason || "") === (next.originalStatusReason || "")) {
        resultItem = existing;
        return vault;
      }
      vault.items[vaultKey] = next;
      resultItem = next;
      changed = true;
      return vault;
    });

    const markedAsMine = await autoMarkConversation(conversationId, "vault-save");
    if (!silent) {
      console.info(`[LocalGPT Chats] snapshot ${changed ? "saved" : "unchanged"}: ${conversationId} -> ${vaultKey}`);
    }
    scheduleSaveButton();
    return {
      ok: true,
      markedAsMine,
      id: vaultKey,
      conversationId,
      changed,
      messageCount: resultItem?.messageCount || resultItem?.messages?.length || 0,
      title: resultItem?.title || getCurrentTitle(conversationId)
    };
  }

  async function removeCurrentSnapshot() {
    const id = extractConversationId();
    if (!id) return { ok: false, reason: "no-conversation" };
    let vaultKey = null;
    await updateVault((vault) => {
      vaultKey = resolveVaultItemKey(id, vault);
      if (vaultKey) delete vault.items[vaultKey];
      return vault;
    });
    scheduleSaveButton();
    return { ok: true, id: vaultKey || id };
  }

  function scheduleSnapshotRefresh() {
    const id = extractConversationId();
    if (!id || !resolveVaultItemKey(id)) return;
    clearTimeout(snapshotTimer);
    snapshotTimer = setTimeout(() => {
      void saveCurrentSnapshot({ silent: true }).catch((error) => {
        console.error("[LocalGPT Chats] auto snapshot error", error);
      });
    }, SNAPSHOT_DEBOUNCE_MS);
  }

  function buildContinuationPrompt(item, request) {
    const marker = `[[LOCALGPT_VAULT_CONTINUATION:${request.token}]]`;
    const header = `${marker}\nYou are continuing a conversation restored from a private local archive. Treat the archived messages below as prior conversation context. Do not summarize the archive or mention the restoration unless it is necessary. Respond naturally to NEXT USER MESSAGE as though the conversation had continued normally.\n\nARCHIVED CONVERSATION:\n`;
    const footer = `\n\nNEXT USER MESSAGE:\n${request.question}`;
    const pieces = [];
    let used = header.length + footer.length;
    const messages = Array.isArray(item?.messages) ? item.messages : [];
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i];
      const role = msg?.role === "assistant" ? "ASSISTANT" : "USER";
      const block = `${role}: ${String(msg?.text || "").trim()}\n\n`;
      if (used + block.length > MAX_CONTINUE_CONTEXT_CHARS) break;
      pieces.unshift(block);
      used += block.length;
    }
    const omitted = pieces.length < messages.length ? "[Earlier archived messages omitted locally to fit the continuation context.]\n\n" : "";
    return header + omitted + pieces.join("") + footer;
  }

  async function getContinueRequests() {
    const result = await chrome.storage.local.get(CONTINUE_KEY);
    const raw = result[CONTINUE_KEY];
    return raw && typeof raw === "object" ? raw : {};
  }

  async function writeContinueRequests(requests) {
    await chrome.storage.local.set({ [CONTINUE_KEY]: requests });
  }

  function findComposer() {
    return document.querySelector('#prompt-textarea, textarea[data-testid="prompt-textarea"], [contenteditable="true"][data-testid*="prompt"], form [contenteditable="true"]');
  }

  function setComposerText(composer, text) {
    composer.focus();
    if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
      const proto = composer instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(composer, text);
      else composer.value = text;
      composer.dispatchEvent(new Event("input", { bubbles: true }));
      composer.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    composer.focus();
    let inserted = false;
    try {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(composer);
      selection.removeAllRanges();
      selection.addRange(range);
      inserted = document.execCommand("insertText", false, text);
    } catch {}
    if (!inserted) composer.textContent = text;
    composer.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  }

  function findSendButton() {
    const candidates = [
      '[data-testid="send-button"]',
      'button[aria-label*="Send"]',
      'button[aria-label*="send"]',
      'button[aria-label*="Gửi"]',
      'form button[type="submit"]'
    ];
    for (const selector of candidates) {
      const button = document.querySelector(selector);
      if (button && !button.disabled && button.getAttribute("aria-disabled") !== "true") return button;
    }
    return null;
  }

  async function waitFor(getter, timeoutMs = 30000, intervalMs = 150) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const value = getter();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
    return null;
  }

  async function linkContinuationConversation(conversationId) {
    if (!activeContinuation?.vaultId || !conversationId) return false;
    const session = activeContinuation;
    let linked = false;
    await updateVault((vault) => {
      const item = vault.items[session.vaultId];
      if (!item) return vault;
      const ids = Array.isArray(item.continuationConversationIds) ? [...item.continuationConversationIds] : [];
      if (!ids.includes(conversationId)) ids.push(conversationId);
      item.originalConversationId = item.originalConversationId || item.id || session.vaultId;
      item.originalUrl = item.originalUrl || item.url || `https://chatgpt.com/c/${encodeURIComponent(item.originalConversationId)}`;
      item.activeConversationId = conversationId;
      item.continuationConversationIds = ids;
      item.continuationSessions = item.continuationSessions && typeof item.continuationSessions === "object" ? item.continuationSessions : {};
      item.continuationSessions[conversationId] = {
        token: session.token,
        question: session.question,
        startedAt: session.createdAt || Date.now()
      };
      item.url = location.href;
      item.updatedAt = Date.now();
      linked = true;
      return vault;
    });
    if (linked) {
      await autoMarkConversation(conversationId, "vault-continuation");
      const requests = await getContinueRequests();
      if (requests[session.token]) {
        requests[session.token] = { ...requests[session.token], status: "linked", conversationId, linkedAt: Date.now() };
        await writeContinueRequests(requests);
      }
      scheduleSnapshotRefresh();
      scheduleSaveButton();
      activeContinuation = null;
    }
    return linked;
  }

  async function handleContinueRequestFromUrl() {
    let token = null;
    try { token = new URL(location.href).searchParams.get(CONTINUE_QUERY); } catch {}
    if (!token) return;
    const requests = await getContinueRequests();
    const request = requests[token];
    if (!request || !request.vaultId || !request.question || request.status === "linked") return;
    await loadVault();
    const item = cachedVault.items[request.vaultId];
    if (!item) return;
    activeContinuation = { ...request, token };

    const composer = await waitFor(findComposer, 30000);
    if (!composer) return;
    noteExplicitNewChat();
    const prompt = buildContinuationPrompt(item, activeContinuation);
    setComposerText(composer, prompt);
    const sendButton = await waitFor(findSendButton, 10000, 100);
    if (!sendButton) return;

    requests[token] = { ...request, status: "sent", sentAt: Date.now() };
    await writeContinueRequests(requests);
    sendButton.click();
    try {
      const url = new URL(location.href);
      url.searchParams.delete(CONTINUE_QUERY);
      history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
      lastUrl = location.href;
    } catch {}
  }

  function scheduleSaveButton() {
    clearTimeout(saveButtonTimer);
    saveButtonTimer = setTimeout(ensureSaveButton, 80);
  }

  function ensureSaveButton() {
    if (!document.body || !isChatGptHost()) return;
    const conversationId = extractConversationId();
    let button = document.getElementById(SAVE_BUTTON_ID);
    if (!conversationId) {
      if (button) button.remove();
      return;
    }
    if (!button) {
      button = document.createElement("button");
      button.id = SAVE_BUTTON_ID;
      button.type = "button";
      button.addEventListener("click", async () => {
        if (button.dataset.busy === "1") return;
        button.dataset.busy = "1";
        button.textContent = "Saving…";
        try {
          const result = await saveCurrentSnapshot();
          button.textContent = result.ok ? `Saved ✓ ${result.messageCount || 0}` : "Save failed";
          setTimeout(() => { button.dataset.busy = "0"; scheduleSaveButton(); }, 1200);
        } catch {
          button.textContent = "Save failed";
          setTimeout(() => { button.dataset.busy = "0"; scheduleSaveButton(); }, 1600);
        }
      });
      document.body.appendChild(button);
    }
    if (button.dataset.busy === "1") return;
    const key = resolveVaultItemKey(conversationId);
    const item = key ? cachedVault.items[key] : null;
    button.textContent = item ? "Update Vault" : "Save to Vault";
    button.title = item ? `Update local copy (${item.messageCount || item.messages?.length || 0} messages) and keep it in This device` : "Save this conversation to LocalGPT Vault and add it to This device";
  }

  function cleanupCheckQuery() {
    try {
      const url = new URL(location.href);
      if (!url.searchParams.has(CHECK_ORIGINAL_QUERY)) return;
      url.searchParams.delete(CHECK_ORIGINAL_QUERY);
      history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
      lastUrl = location.href;
    } catch {}
  }

  async function verifyCurrentOriginalStatus(reason = "loaded-original") {
    const currentId = extractConversationId();
    if (!currentId) return false;
    const vaultKey = resolveVaultItemKey(currentId);
    if (!vaultKey) return false;
    const item = cachedVault.items?.[vaultKey];
    const originalId = item?.originalConversationId || item?.id || vaultKey;
    if (currentId !== originalId) return false;
    if (pageShowsConversationMissing()) return setOriginalStatus(vaultKey, "deleted", `${reason}-not-found`);
    if (isOriginalConversationLoaded(item, currentId)) return setOriginalStatus(vaultKey, "available", reason);
    return false;
  }

  async function handleOriginalCheckFromUrl() {
    if (originalCheckRunning) return;
    let vaultKey = null;
    try { vaultKey = new URL(location.href).searchParams.get(CHECK_ORIGINAL_QUERY); } catch {}
    if (!vaultKey) return;
    originalCheckRunning = true;
    try {
      await loadVault();
      const item = cachedVault.items?.[vaultKey];
      if (!item) { cleanupCheckQuery(); return; }
      const expectedId = item.originalConversationId || item.id || vaultKey;
      const startedAt = Date.now();
      while (Date.now() - startedAt < ORIGINAL_CHECK_TIMEOUT_MS) {
        const currentId = extractConversationId();
        if (pageShowsConversationMissing()) {
          await setOriginalStatus(vaultKey, "deleted", "manual-check-not-found");
          cleanupCheckQuery();
          return;
        }
        if (currentId === expectedId && isOriginalConversationLoaded(item, currentId)) {
          await setOriginalStatus(vaultKey, "available", "manual-check-loaded");
          cleanupCheckQuery();
          return;
        }
        if (currentId && currentId !== expectedId) {
          await setOriginalStatus(vaultKey, "deleted", "manual-check-redirected");
          cleanupCheckQuery();
          return;
        }
        if (!currentId && Date.now() - startedAt > 1800 && !/^\/c\//i.test(location.pathname)) {
          await setOriginalStatus(vaultKey, "deleted", "manual-check-redirected-home");
          cleanupCheckQuery();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      await setOriginalStatus(vaultKey, "unknown", "manual-check-inconclusive");
      cleanupCheckQuery();
    } finally {
      originalCheckRunning = false;
    }
  }

  function saveRouteContext() {
    try {
      sessionStorage.setItem(ROUTE_CONTEXT_KEY, JSON.stringify({
        lastUrl,
        lastConversationId,
        recentExistingNavigation,
        recentPopStateAt,
        explicitNewChatIntent,
        pendingDeleteIntent,
        savedAt: Date.now()
      }));
    } catch {}
  }

  function restoreRouteContext() {
    try {
      const raw = sessionStorage.getItem(ROUTE_CONTEXT_KEY);
      if (!raw) return;
      const ctx = JSON.parse(raw);
      if (!ctx || typeof ctx !== "object") return;
      const now = Date.now();
      if (ctx.recentExistingNavigation && now - ctx.recentExistingNavigation.at <= NAV_SUPPRESS_MS) recentExistingNavigation = ctx.recentExistingNavigation;
      if (typeof ctx.recentPopStateAt === "number" && now - ctx.recentPopStateAt <= NAV_SUPPRESS_MS) recentPopStateAt = ctx.recentPopStateAt;
      if (ctx.explicitNewChatIntent && now - ctx.explicitNewChatIntent.at <= EXPLICIT_NEW_CHAT_TTL_MS) explicitNewChatIntent = ctx.explicitNewChatIntent;
      if (ctx.pendingDeleteIntent && now - ctx.pendingDeleteIntent.at <= DELETE_INTENT_TTL_MS) pendingDeleteIntent = ctx.pendingDeleteIntent;
    } catch {}
  }

  function looksLikeNewChatControl(element) {
    const control = element?.closest?.('a, button, [role="button"]');
    if (!control) return false;
    const testId = (control.getAttribute("data-testid") || "").toLowerCase();
    const aria = (control.getAttribute("aria-label") || "").toLowerCase();
    const title = (control.getAttribute("title") || "").toLowerCase();
    const text = (control.textContent || "").trim().toLowerCase();
    const href = control.getAttribute("href") || "";
    if (testId.includes("new-chat") || testId.includes("new_chat") || testId.includes("create-chat")) return true;
    if (/(new\s*chat|đoạn\s*chat\s*mới|chat\s*mới|cuộc\s*trò\s*chuyện\s*mới)/i.test(`${aria} ${title} ${text}`)) return true;
    if (control.tagName === "A" && href) {
      try {
        const url = new URL(href, location.origin);
        if (url.origin === location.origin && (url.pathname === "/" || url.pathname === "")) return Boolean(control.closest("nav, aside"));
      } catch {}
    }
    return false;
  }

  function looksLikeDeleteControl(element) {
    const control = element?.closest?.('button, [role="button"], [role="menuitem"]');
    if (!control || control.id === SAVE_BUTTON_ID) return null;
    const text = `${control.getAttribute("aria-label") || ""} ${control.getAttribute("title") || ""} ${control.textContent || ""}`.replace(/\s+/g, " ").trim().toLowerCase();
    if (!text) return null;
    const isDelete = /(^|\b)(delete|remove chat|delete chat)(\b|$)|x[oó]a( đoạn chat| cuộc trò chuyện| chat)?/i.test(text);
    if (!isDelete) return null;
    return control;
  }

  function noteDeleteIntent(element) {
    const control = looksLikeDeleteControl(element);
    if (!control) return;
    const conversationId = extractConversationId();
    const vaultKey = conversationId ? resolveVaultItemKey(conversationId) : null;
    if (!conversationId || !vaultKey) return;
    const now = Date.now();
    const inDialog = Boolean(control.closest('[role="dialog"], dialog, [data-state="open"]'));
    const sameRecent = pendingDeleteIntent?.conversationId === conversationId && now - (pendingDeleteIntent?.at || 0) <= DELETE_INTENT_TTL_MS;
    pendingDeleteIntent = {
      conversationId,
      vaultKey,
      at: now,
      confirmed: Boolean(inDialog || sameRecent)
    };
    saveRouteContext();
  }

  function notePotentialExistingNavigation(element) {
    const anchor = element?.closest?.('a[href*="/c/"]');
    if (!anchor) return;
    const id = extractConversationId(anchor.getAttribute("href") || anchor.href);
    if (!id) return;
    recentExistingNavigation = { id, at: Date.now() };
    saveRouteContext();
  }

  function noteExplicitNewChat() {
    explicitNewChatIntent = { previousId: extractConversationId(), at: Date.now() };
    recentExistingNavigation = null;
    saveRouteContext();
  }

  function shouldSuppressAutoClaim(id) {
    const now = Date.now();
    if (explicitNewChatIntent && now - explicitNewChatIntent.at <= EXPLICIT_NEW_CHAT_TTL_MS && id !== explicitNewChatIntent.previousId) return false;
    if (recentExistingNavigation && recentExistingNavigation.id === id && now - recentExistingNavigation.at <= NAV_SUPPRESS_MS) return true;
    if (now - recentPopStateAt <= NAV_SUPPRESS_MS) return true;
    return false;
  }

  async function autoMarkConversation(id, source) {
    if (!id) return false;
    if (cachedState.chats?.[id]) return false;
    let added = false;
    await updateState((state) => {
      if (!state.chats[id]) {
        state.chats[id] = { source, createdAt: Date.now(), firstSeenUrl: location.href };
        added = true;
      }
      return state;
    });
    if (added) console.info(`[LocalGPT Chats] saved ${id} (${source})`);
    scheduleFilter();
    return added;
  }

  async function handleRouteTransition() {
    if (routeTimerRunning) return;
    routeTimerRunning = true;
    try {
      const currentUrl = location.href;
      const currentId = extractConversationId(currentUrl);
      const previousId = lastConversationId;
      const urlChanged = currentUrl !== lastUrl;
      if (!urlChanged && currentId === previousId) return;

      if (activeContinuation && currentId && currentId !== previousId) {
        await linkContinuationConversation(currentId);
      } else if (!previousId && currentId && !shouldSuppressAutoClaim(currentId)) {
        await autoMarkConversation(currentId, "created-here-route");
      }
      if (previousId && currentId && previousId !== currentId && explicitNewChatIntent) {
        const age = Date.now() - explicitNewChatIntent.at;
        const differsFromOld = currentId !== explicitNewChatIntent.previousId;
        if (age <= EXPLICIT_NEW_CHAT_TTL_MS && differsFromOld && !shouldSuppressAutoClaim(currentId)) {
          await autoMarkConversation(currentId, "created-here-new-chat-intent");
        }
      }
      if (!currentId && explicitNewChatIntent && Date.now() - explicitNewChatIntent.at <= EXPLICIT_NEW_CHAT_TTL_MS) recentExistingNavigation = null;

      if (pendingDeleteIntent) {
        const age = Date.now() - pendingDeleteIntent.at;
        const leftDeletedConversation = previousId && previousId === pendingDeleteIntent.conversationId && currentId !== previousId;
        if (age <= DELETE_INTENT_TTL_MS && pendingDeleteIntent.confirmed && leftDeletedConversation) {
          await setOriginalStatusForConversation(previousId, "deleted", "delete-confirmed-on-chatgpt");
          pendingDeleteIntent = null;
        } else if (age > DELETE_INTENT_TTL_MS) {
          pendingDeleteIntent = null;
        }
      }

      lastUrl = currentUrl;
      lastConversationId = currentId;
      if (currentId && explicitNewChatIntent && currentId !== explicitNewChatIntent.previousId) explicitNewChatIntent = null;
      if (recentExistingNavigation && Date.now() - recentExistingNavigation.at > NAV_SUPPRESS_MS) recentExistingNavigation = null;
      saveRouteContext();
      scheduleFilter();
      scheduleSnapshotRefresh();
      scheduleSaveButton();
      setTimeout(() => { void verifyCurrentOriginalStatus("route-loaded"); }, 900);
    } catch (error) {
      console.error("[LocalGPT Chats] route tracking error", error);
    } finally {
      routeTimerRunning = false;
    }
  }

  async function markCurrent(source = "manual") {
    const id = extractConversationId();
    if (!id) return { ok: false, reason: "no-conversation" };
    await updateState((state) => {
      state.chats[id] = state.chats[id] || { source, createdAt: Date.now(), firstSeenUrl: location.href };
      if (source === "manual") state.chats[id].source = "manual";
      return state;
    });
    scheduleFilter();
    return { ok: true, id };
  }

  async function removeCurrent() {
    const id = extractConversationId();
    if (!id) return { ok: false, reason: "no-conversation" };
    await updateState((state) => {
      delete state.chats[id];
      return state;
    });
    scheduleFilter();
    return { ok: true, id };
  }

  async function setMode(mode) {
    const normalized = mode === "all" ? "all" : "mine";
    await updateState((state) => {
      state.mode = normalized;
      return state;
    });
    scheduleFilter();
    return normalized;
  }

  function getStatus() {
    const currentId = extractConversationId();
    const vaultKey = currentId ? resolveVaultItemKey(currentId) : null;
    const snapshot = vaultKey ? cachedVault.items[vaultKey] : null;
    return {
      ok: true,
      currentId,
      currentIsMine: Boolean(currentId && cachedState.chats[currentId]),
      currentHasSnapshot: Boolean(snapshot),
      currentVaultId: vaultKey,
      snapshotMessageCount: snapshot?.messageCount || snapshot?.messages?.length || 0,
      snapshotUpdatedAt: snapshot?.updatedAt || null,
      vaultCount: Object.keys(cachedVault.items).length,
      mode: cachedState.mode,
      count: Object.keys(cachedState.chats).length,
      host: location.hostname,
      tracker: currentId ? "conversation" : "new-chat-ready"
    };
  }

  document.addEventListener("pointerdown", (event) => {
    notePotentialExistingNavigation(event.target);
    if (looksLikeNewChatControl(event.target)) noteExplicitNewChat();
  }, true);

  document.addEventListener("click", (event) => {
    notePotentialExistingNavigation(event.target);
    noteDeleteIntent(event.target);
    if (looksLikeNewChatControl(event.target)) noteExplicitNewChat();
  }, true);

  window.addEventListener("popstate", () => {
    recentPopStateAt = Date.now();
    saveRouteContext();
    setTimeout(() => void handleRouteTransition(), 0);
  }, true);

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes[STORAGE_KEY]) {
      cachedState = normalizeState(changes[STORAGE_KEY].newValue);
      scheduleFilter();
    }
    if (changes[VAULT_KEY]) {
      cachedVault = normalizeVault(changes[VAULT_KEY].newValue);
      scheduleSaveButton();
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== "object") return;
    (async () => {
      switch (message.type) {
        case "LOCALGPT_GET_STATUS":
          await Promise.all([loadState(), loadVault()]);
          sendResponse(getStatus());
          break;
        case "LOCALGPT_SET_MODE":
          await setMode(message.mode);
          sendResponse(getStatus());
          break;
        case "LOCALGPT_MARK_CURRENT":
          sendResponse(await markCurrent("manual"));
          break;
        case "LOCALGPT_REMOVE_CURRENT":
          sendResponse(await removeCurrent());
          break;
        case "LOCALGPT_SAVE_SNAPSHOT":
          sendResponse(await saveCurrentSnapshot());
          break;
        case "LOCALGPT_REMOVE_SNAPSHOT":
          sendResponse(await removeCurrentSnapshot());
          break;
        case "LOCALGPT_REFRESH":
          await Promise.all([loadState(), loadVault()]);
          scheduleFilter();
          sendResponse(getStatus());
          break;
        default:
          sendResponse({ ok: false, reason: "unknown-message" });
      }
    })().catch((error) => {
      console.error("[LocalGPT Chats] message error", error);
      sendResponse({ ok: false, reason: "internal-error" });
    });
    return true;
  });

  const observer = new MutationObserver(() => {
    scheduleFilter();
    void handleRouteTransition();
    scheduleSnapshotRefresh();
    scheduleSaveButton();
  });

  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

  setInterval(() => { void handleRouteTransition(); }, ROUTE_POLL_MS);
  restoreRouteContext();

  void Promise.all([loadState(), loadVault()]).then(() => {
    scheduleFilter();
    scheduleSnapshotRefresh();
    scheduleSaveButton();
    setTimeout(() => { void verifyCurrentOriginalStatus("initial-load"); }, 1200);
    void handleOriginalCheckFromUrl().catch((error) => {
      console.error("[LocalGPT Chats] original check error", error);
    });
    void handleContinueRequestFromUrl().catch((error) => {
      console.error("[LocalGPT Chats] continuation start error", error);
    });
  }).catch((error) => {
    console.error("[LocalGPT Chats] init error", error);
  });
})();
