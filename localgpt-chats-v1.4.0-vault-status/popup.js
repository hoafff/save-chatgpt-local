"use strict";

const STORAGE_KEY = "localgptState";
const VAULT_KEY = "localgptVaultV1";
const DEFAULT_STATE = { version: 1, mode: "mine", chats: {} };
const DEFAULT_VAULT = { version: 1, items: {} };

const els = {
  summary: document.getElementById("summary"),
  mineMode: document.getElementById("mineMode"),
  allMode: document.getElementById("allMode"),
  currentStatus: document.getElementById("currentStatus"),
  currentDot: document.getElementById("currentDot"),
  removeCurrent: document.getElementById("removeCurrent"),
  snapshotStatus: document.getElementById("snapshotStatus"),
  saveSnapshot: document.getElementById("saveSnapshot"),
  removeSnapshot: document.getElementById("removeSnapshot"),
  openVault: document.getElementById("openVault"),
  vaultCount: document.getElementById("vaultCount"),
  chatCount: document.getElementById("chatCount"),
  exportBtn: document.getElementById("exportBtn"),
  importInput: document.getElementById("importInput"),
  resetBtn: document.getElementById("resetBtn"),
  clearVaultBtn: document.getElementById("clearVaultBtn"),
  message: document.getElementById("message")
};

let state = { ...DEFAULT_STATE, chats: {} };
let vault = { ...DEFAULT_VAULT, items: {} };
let tabStatus = null;

function normalizeState(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  return {
    version: 1,
    mode: value.mode === "all" ? "all" : "mine",
    chats: value.chats && typeof value.chats === "object" ? value.chats : {}
  };
}

function normalizeVault(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  return {
    version: 1,
    items: value.items && typeof value.items === "object" ? value.items : {}
  };
}

function setMessage(text = "", kind = "") {
  els.message.textContent = text;
  els.message.className = `message ${kind}`.trim();
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

async function sendToChatGpt(message) {
  const tab = await getActiveTab();
  if (!tab?.id) throw new Error("NO_ACTIVE_TAB");
  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    throw new Error("NOT_CHATGPT_TAB");
  }
}

async function loadLocalData() {
  const result = await chrome.storage.local.get([STORAGE_KEY, VAULT_KEY]);
  state = normalizeState(result[STORAGE_KEY]);
  vault = normalizeVault(result[VAULT_KEY]);
}

async function saveLocalData() {
  await chrome.storage.local.set({ [STORAGE_KEY]: state, [VAULT_KEY]: vault });
}

function formatWhen(ms) {
  if (!ms) return "";
  try { return new Date(ms).toLocaleString(); } catch { return ""; }
}

function render() {
  const count = Object.keys(state.chats).length;
  const vaultCount = Object.keys(vault.items).length;
  els.chatCount.textContent = `${count} chat${count === 1 ? "" : "s"}`;
  els.vaultCount.textContent = String(vaultCount);
  els.summary.textContent = state.mode === "mine"
    ? `Đang lọc: ${count} chat • Vault: ${vaultCount}`
    : `Đang hiện toàn bộ chat • Vault: ${vaultCount}`;

  els.mineMode.classList.toggle("active", state.mode === "mine");
  els.allMode.classList.toggle("active", state.mode === "all");

  const onChatGpt = Boolean(tabStatus?.ok);
  const hasConversation = Boolean(tabStatus?.currentId);
  const isMine = Boolean(tabStatus?.currentIsMine);
  const hasSnapshot = Boolean(tabStatus?.currentHasSnapshot);

  els.removeCurrent.disabled = !onChatGpt || !hasConversation || !isMine;
  els.saveSnapshot.disabled = !onChatGpt || !hasConversation;
  els.removeSnapshot.disabled = !onChatGpt || !hasConversation || !hasSnapshot;

  els.currentDot.className = "dot neutral";
  if (!onChatGpt) {
    els.currentStatus.textContent = "Mở chatgpt.com để quản lý chat hiện tại.";
  } else if (!hasConversation) {
    els.currentStatus.textContent = "Đây là New chat; sau lần gửi đầu tiên nó sẽ có conversation ID.";
  } else if (isMine) {
    els.currentStatus.textContent = "Conversation này thuộc danh sách máy này.";
    els.currentDot.className = "dot mine";
  } else {
    els.currentStatus.textContent = "Conversation này chưa thuộc danh sách máy này.";
    els.currentDot.className = "dot other";
  }

  if (!onChatGpt || !hasConversation) {
    els.snapshotStatus.textContent = "Mở một conversation để lưu bản sao nội dung.";
  } else if (hasSnapshot) {
    const n = tabStatus.snapshotMessageCount || 0;
    const when = formatWhen(tabStatus.snapshotUpdatedAt);
    els.snapshotStatus.textContent = `Đã lưu ${n} message${n === 1 ? "" : "s"}${when ? ` • cập nhật ${when}` : ""}.`;
  } else {
    els.snapshotStatus.textContent = "Chưa lưu bản sao chat hiện tại.";
  }
}

async function refresh() {
  await loadLocalData();
  try {
    tabStatus = await sendToChatGpt({ type: "LOCALGPT_GET_STATUS" });
    if (tabStatus?.mode) state.mode = tabStatus.mode;
  } catch {
    tabStatus = null;
  }
  render();
}

async function chooseMode(mode) {
  setMessage();
  state.mode = mode;
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
  try { tabStatus = await sendToChatGpt({ type: "LOCALGPT_SET_MODE", mode }); } catch {}
  render();
}

els.mineMode.addEventListener("click", () => chooseMode("mine"));
els.allMode.addEventListener("click", () => chooseMode("all"));

els.removeCurrent.addEventListener("click", async () => {
  setMessage();
  try {
    const result = await sendToChatGpt({ type: "LOCALGPT_REMOVE_CURRENT" });
    if (!result?.ok) throw new Error(result?.reason || "REMOVE_FAILED");
    await refresh();
    setMessage("Đã bỏ chat hiện tại khỏi danh sách local.", "success");
  } catch { setMessage("Không thể bỏ chat hiện tại.", "error"); }
});

els.saveSnapshot.addEventListener("click", async () => {
  setMessage("Đang lưu vào Vault và thêm vào This device…");
  try {
    const result = await sendToChatGpt({ type: "LOCALGPT_SAVE_SNAPSHOT" });
    if (!result?.ok) throw new Error(result?.reason || "SNAPSHOT_FAILED");
    await refresh();
    setMessage(`Đã lưu ${result.messageCount || 0} message vào Vault và chat đã thuộc This device.`, "success");
  } catch {
    setMessage("Không lưu được nội dung. Hãy mở chat và chờ nội dung tải xong rồi thử lại.", "error");
  }
});

els.removeSnapshot.addEventListener("click", async () => {
  if (!confirm("Xóa bản sao local của chat hiện tại? Chat trên ChatGPT không bị ảnh hưởng.")) return;
  try {
    const result = await sendToChatGpt({ type: "LOCALGPT_REMOVE_SNAPSHOT" });
    if (!result?.ok) throw new Error(result?.reason || "REMOVE_SNAPSHOT_FAILED");
    await refresh();
    setMessage("Đã xóa bản sao local.", "success");
  } catch { setMessage("Không thể xóa bản sao local.", "error"); }
});

els.openVault.addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("vault.html") });
});

els.exportBtn.addEventListener("click", async () => {
  await loadLocalData();
  const backup = {
    format: "localgpt-chats-backup",
    version: 3,
    exportedAt: new Date().toISOString(),
    state,
    vault
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `localgpt-chats-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
  setMessage("Đã tạo full backup gồm danh sách + nội dung Vault.", "success");
});

els.importInput.addEventListener("change", async () => {
  const file = els.importInput.files?.[0];
  els.importInput.value = "";
  if (!file) return;
  setMessage();
  try {
    const parsed = JSON.parse(await file.text());
    const importedState = normalizeState(parsed?.state || parsed);
    const importedVault = normalizeVault(parsed?.vault);
    await loadLocalData();
    state.chats = { ...state.chats, ...importedState.chats };
    vault.items = { ...vault.items, ...importedVault.items };
    await saveLocalData();
    try { await sendToChatGpt({ type: "LOCALGPT_REFRESH" }); } catch {}
    render();
    const chatN = Object.keys(importedState.chats).length;
    const vaultN = Object.keys(importedVault.items).length;
    setMessage(`Đã import/merge ${chatN} chat ID và ${vaultN} bản nội dung.`, "success");
  } catch { setMessage("File backup không hợp lệ.", "error"); }
});

els.resetBtn.addEventListener("click", async () => {
  if (!confirm("Xóa toàn bộ danh sách conversation local? Các bản nội dung trong Vault vẫn được giữ.")) return;
  state = { version: 1, mode: "mine", chats: {} };
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
  try { tabStatus = await sendToChatGpt({ type: "LOCALGPT_REFRESH" }); } catch {}
  render();
  setMessage("Đã reset danh sách local. Vault không bị xóa.", "success");
});

els.clearVaultBtn.addEventListener("click", async () => {
  if (!confirm("XÓA TOÀN BỘ nội dung đã lưu trong Vault trên máy này? Hành động này không thể hoàn tác nếu chưa export backup.")) return;
  vault = { version: 1, items: {} };
  await chrome.storage.local.set({ [VAULT_KEY]: vault });
  try { tabStatus = await sendToChatGpt({ type: "LOCALGPT_REFRESH" }); } catch {}
  render();
  setMessage("Đã xóa toàn bộ Vault local.", "success");
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes[STORAGE_KEY]) state = normalizeState(changes[STORAGE_KEY].newValue);
  if (changes[VAULT_KEY]) vault = normalizeVault(changes[VAULT_KEY].newValue);
  render();
});

refresh().catch(() => render());
