"use strict";

const VAULT_KEY = "localgptVaultV1";
const CONTINUE_KEY = "localgptContinueRequestsV1";
let vault = { version: 1, items: {} };
let selectedId = null;

const els = {
  countText: document.getElementById("countText"),
  search: document.getElementById("search"),
  list: document.getElementById("list"),
  empty: document.getElementById("empty"),
  chat: document.getElementById("chat"),
  title: document.getElementById("title"),
  meta: document.getElementById("meta"),
  messages: document.getElementById("messages"),
  originStatus: document.getElementById("originStatus"),
  originBanner: document.getElementById("originBanner"),
  checkOriginal: document.getElementById("checkOriginal"),
  openOriginal: document.getElementById("openOriginal"),
  openLatest: document.getElementById("openLatest"),
  exportOne: document.getElementById("exportOne"),
  deleteOne: document.getElementById("deleteOne"),
  continueInput: document.getElementById("continueInput"),
  continueBtn: document.getElementById("continueBtn"),
  continueStatus: document.getElementById("continueStatus")
};

function normalizeVault(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  return { version: 1, items: value.items && typeof value.items === "object" ? value.items : {} };
}

function allItems() {
  return Object.values(vault.items).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function formatDate(ms) {
  if (!ms) return "không rõ thời gian";
  try { return new Date(ms).toLocaleString(); } catch { return "không rõ thời gian"; }
}

function originalStatusInfo(item) {
  const status = item?.originalStatus === "available" || item?.originalStatus === "deleted" ? item.originalStatus : "unknown";
  if (status === "available") {
    return { status, short: "🟢 trên ChatGPT", label: "Trên ChatGPT", title: "Bản gốc còn trên ChatGPT", detail: "Conversation gốc đã được extension nhìn thấy/tải thành công. Bản Vault vẫn là bản sao local độc lập." };
  }
  if (status === "deleted") {
    return { status, short: "🔴 local backup", label: "LOCAL BACKUP", title: "Bản gốc đã bị xóa / không còn", detail: "Đây là bản backup trong máy. Nội dung local vẫn giữ nguyên và bạn vẫn có thể Continue conversation sang một chat mới." };
  }
  return { status: "unknown", short: "🟠 chưa xác minh", label: "Chưa xác minh", title: "Chưa xác minh bản gốc", detail: "Vault có bản local, nhưng extension chưa đủ bằng chứng để kết luận conversation gốc còn hay đã mất. Dùng Check original để kiểm tra." };
}

function renderOriginalStatus(item) {
  const info = originalStatusInfo(item);
  els.originStatus.className = `origin-status ${info.status}`;
  els.originStatus.textContent = info.label;
  els.originBanner.className = `origin-banner ${info.status}`;
  els.originBanner.textContent = "";
  const strong = document.createElement("strong");
  strong.textContent = info.title;
  const span = document.createElement("span");
  const checked = item?.originalLastCheckedAt ? ` Kiểm tra gần nhất: ${formatDate(item.originalLastCheckedAt)}.` : "";
  span.textContent = `${info.detail}${checked}`;
  els.originBanner.append(strong, span);
}

function buildOriginalCheckUrl(item, vaultId) {
  const base = item?.originalUrl || (item?.originalConversationId ? `https://chatgpt.com/c/${encodeURIComponent(item.originalConversationId)}` : "");
  if (!base) return "";
  try {
    const url = new URL(base);
    url.searchParams.set("localgpt_check_original", vaultId);
    return url.toString();
  } catch {
    return base;
  }
}

function matches(item, query) {
  if (!query) return true;
  const q = query.toLowerCase();
  if ((item.title || "").toLowerCase().includes(q)) return true;
  return (item.messages || []).some((m) => (m.text || "").toLowerCase().includes(q));
}

function renderList() {
  const query = els.search.value.trim();
  const items = allItems().filter((item) => matches(item, query));
  const total = allItems().length;
  els.countText.textContent = `${total} bản lưu`;
  els.list.textContent = "";

  if (!items.length) {
    const p = document.createElement("p");
    p.textContent = total ? "Không có kết quả phù hợp." : "Chưa có chat nào được Save vào Vault.";
    p.style.opacity = ".6";
    p.style.fontSize = "12px";
    els.list.appendChild(p);
    return;
  }

  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `item${item.id === selectedId ? " active" : ""}`;
    const title = document.createElement("strong");
    title.textContent = item.title || `Chat ${String(item.id || "").slice(0, 8)}`;
    const meta = document.createElement("span");
    const n = item.messageCount || item.messages?.length || 0;
    const branches = item.continuationConversationIds?.length || 0;
    const origin = originalStatusInfo(item);
    meta.textContent = `${origin.short} • ${n} messages${branches ? ` • ${branches} continuation` : ""} • ${formatDate(item.updatedAt)}`;
    btn.classList.add(`origin-${origin.status}`);
    btn.append(title, meta);
    btn.addEventListener("click", () => selectItem(item.id));
    els.list.appendChild(btn);
  }
}

function appendMessage(msg, previousBranchId, branchId) {
  if (branchId && branchId !== previousBranchId) {
    const divider = document.createElement("div");
    divider.className = "branch-divider";
    divider.textContent = "Continued from local backup";
    els.messages.appendChild(divider);
  }

  const row = document.createElement("section");
  row.className = `message ${msg.role || "unknown"}`;
  const role = document.createElement("div");
  role.className = "role";
  role.textContent = msg.role === "user" ? "You" : msg.role === "assistant" ? "ChatGPT" : (msg.role || "Message");
  const body = document.createElement("div");
  body.className = "body";
  body.textContent = msg.text || "";
  row.append(role, body);
  els.messages.appendChild(row);
}

function selectItem(id) {
  const item = vault.items[id];
  if (!item) return;
  selectedId = id;
  els.empty.classList.add("hidden");
  els.chat.classList.remove("hidden");
  els.title.textContent = item.title || `Chat ${String(item.id || "").slice(0, 8)}`;
  const n = item.messageCount || item.messages?.length || 0;
  const branches = item.continuationConversationIds?.length || 0;
  els.meta.textContent = `${n} messages • lưu lần đầu ${formatDate(item.firstSavedAt)} • cập nhật nội dung ${formatDate(item.updatedAt)}${branches ? ` • ${branches} nhánh tiếp tục` : ""}`;
  renderOriginalStatus(item);
  els.messages.textContent = "";
  els.continueStatus.textContent = "";

  let previousBranchId = null;
  for (const msg of item.messages || []) {
    const match = String(msg.key || "").match(/^branch:([^:]+):/);
    const branchId = match ? match[1] : null;
    appendMessage(msg, previousBranchId, branchId);
    previousBranchId = branchId;
  }

  const originalUrl = item.originalUrl || item.url || "";
  const latestUrl = item.url || originalUrl;
  els.checkOriginal.disabled = !originalUrl;
  els.openOriginal.disabled = !originalUrl;
  els.openLatest.disabled = !latestUrl;
  els.openLatest.classList.toggle("hidden", !item.continuationConversationIds?.length);
  renderList();
}

function newToken() {
  if (crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

async function createContinuation() {
  const item = selectedId ? vault.items[selectedId] : null;
  const question = els.continueInput.value.trim();
  if (!item || !question) {
    els.continueStatus.textContent = "Nhập câu hỏi bạn muốn hỏi tiếp trước đã.";
    return;
  }

  els.continueBtn.disabled = true;
  els.continueStatus.textContent = "Đang chuẩn bị chat mới từ bản lưu…";
  try {
    const token = newToken();
    const result = await chrome.storage.local.get(CONTINUE_KEY);
    const requests = result[CONTINUE_KEY] && typeof result[CONTINUE_KEY] === "object" ? result[CONTINUE_KEY] : {};
    requests[token] = {
      token,
      vaultId: selectedId,
      question,
      createdAt: Date.now(),
      status: "pending"
    };
    await chrome.storage.local.set({ [CONTINUE_KEY]: requests });
    await chrome.tabs.create({ url: `https://chatgpt.com/?localgpt_continue=${encodeURIComponent(token)}` });
    els.continueInput.value = "";
    els.continueStatus.textContent = "Đã mở ChatGPT mới. Extension sẽ đưa context cũ vào và gửi câu hỏi này; câu trả lời sẽ nối lại vào Vault.";
  } catch (error) {
    console.error("[LocalGPT Vault] continuation error", error);
    els.continueStatus.textContent = "Không mở được continuation. Hãy thử lại.";
  } finally {
    els.continueBtn.disabled = false;
  }
}

els.search.addEventListener("input", renderList);

els.checkOriginal.addEventListener("click", async () => {
  const item = selectedId ? vault.items[selectedId] : null;
  if (!item || !selectedId) return;
  const url = buildOriginalCheckUrl(item, selectedId);
  if (!url) return;
  els.continueStatus.textContent = "Đã mở bản gốc để kiểm tra. Vault sẽ tự đổi nhãn nếu xác minh được.";
  await chrome.tabs.create({ url });
});

els.openOriginal.addEventListener("click", () => {
  const item = selectedId ? vault.items[selectedId] : null;
  const url = item?.originalUrl || item?.url;
  if (url) chrome.tabs.create({ url });
});

els.openLatest.addEventListener("click", () => {
  const item = selectedId ? vault.items[selectedId] : null;
  if (item?.url) chrome.tabs.create({ url: item.url });
});

els.continueBtn.addEventListener("click", createContinuation);
els.continueInput.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") createContinuation();
});

els.exportOne.addEventListener("click", () => {
  const item = selectedId ? vault.items[selectedId] : null;
  if (!item) return;
  const blob = new Blob([JSON.stringify({ format: "localgpt-vault-item", version: 3, item }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const safe = (item.title || "chat").replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "chat";
  a.download = `${safe}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
});

els.deleteOne.addEventListener("click", async () => {
  if (!selectedId || !vault.items[selectedId]) return;
  if (!confirm("Xóa bản local này khỏi Vault? Conversation trên ChatGPT không bị ảnh hưởng.")) return;
  delete vault.items[selectedId];
  await chrome.storage.local.set({ [VAULT_KEY]: vault });
  selectedId = null;
  els.chat.classList.add("hidden");
  els.empty.classList.remove("hidden");
  renderList();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || !changes[VAULT_KEY]) return;
  vault = normalizeVault(changes[VAULT_KEY].newValue);
  if (selectedId && !vault.items[selectedId]) selectedId = null;
  renderList();
  if (selectedId) selectItem(selectedId);
});

(async () => {
  const result = await chrome.storage.local.get(VAULT_KEY);
  vault = normalizeVault(result[VAULT_KEY]);
  renderList();
  const first = allItems()[0];
  if (first) selectItem(first.id);
})();
