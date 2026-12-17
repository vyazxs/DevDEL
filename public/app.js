const loginScreen = document.querySelector("#login-screen");
const loadingScreen = document.querySelector("#loading-screen");
const dashboard = document.querySelector("#dashboard");
const loginMessage = document.querySelector("#login-message");
const state = { csrfToken: "", user: null, webhooks: [], activity: [], currentTab: "overview", toastTimer: null };
const MAX_ACTIVITY_ITEMS = 30;
const messages = {
  failed: "Discord sign-in didn’t complete. Please try again.",
  denied: "This dashboard is private to the configured DevDEL owner.",
  "not-configured": "Discord sign-in is not configured yet. Ask the dashboard owner to finish setup.",
};

function showToast(message, type = "success") {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.className = `toast visible ${type}`;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove("visible"), 3600);
}

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body) headers["Content-Type"] = "application/json";
  if (options.method && options.method !== "GET") headers["X-CSRF-Token"] = state.csrfToken;
  const response = await fetch(url, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

function updateUser(user) {
  state.user = user;
  const name = user.username || "DevDEL owner";
  document.querySelector("#user-name").textContent = name;
  const initials = name.slice(0, 1).toUpperCase();
  for (const avatar of [document.querySelector("#user-avatar"), document.querySelector("#top-avatar")]) {
    avatar.textContent = user.avatar ? "" : initials;
    if (user.avatar) avatar.style.backgroundImage = `url(https://cdn.discordapp.com/avatars/${encodeURIComponent(user.id)}/${encodeURIComponent(user.avatar)}.png?size=64)`;
  }
}

function renderWebhooks() {
  const enabled = state.webhooks.length > 0;
  const list = document.querySelector("#webhook-list");
  list.replaceChildren();
  for (const webhook of state.webhooks) {
    const row = document.createElement("div");
    row.className = "webhook-connection-row";
    const indicator = document.createElement("span");
    indicator.className = "webhook-connection-indicator";
    indicator.textContent = "✓";
    const name = document.createElement("strong");
    name.textContent = webhook.name;
    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "webhook-remove-button";
    removeButton.textContent = "Remove";
    removeButton.setAttribute("aria-label", `Remove ${webhook.name}`);
    removeButton.addEventListener("click", async () => {
      if (!confirm(`Remove ${webhook.name} from global broadcasts?`)) return;
      removeButton.disabled = true;
      try {
        const data = await api(`/api/webhooks/${encodeURIComponent(webhook.id)}`, { method: "DELETE" });
        state.webhooks = data.webhooks;
        renderWebhooks();
        showToast("Webhook removed from global broadcasts.");
      } catch (error) {
        showToast(error.message, "error");
      } finally {
        removeButton.disabled = false;
      }
    });
    row.append(indicator, name, removeButton);
    list.append(row);
  }
  document.querySelector("#webhook-state").classList.toggle("enabled", enabled);
  document.querySelector("#webhook-state-icon").textContent = enabled ? "✓" : "○";
  document.querySelector("#webhook-state-title").textContent = enabled ? "Global delivery is enabled" : "Webhook delivery is disabled";
  document.querySelector("#webhook-state-copy").textContent = enabled
    ? `Studio sends each confirmed announcement to all ${state.webhooks.length} connected webhook${state.webhooks.length === 1 ? "" : "s"}.`
    : "Press Enable and paste the Discord webhook URL you want to connect.";
  document.querySelector("#connection-count").textContent = enabled
    ? `${state.webhooks.length.toLocaleString()} CONNECTED`
    : "DISABLED";
  document.querySelector("#studio-connected-count").textContent = state.webhooks.length;
  document.querySelector("#enable-button").textContent = enabled ? "＋ Add another webhook" : "＋ Enable";
  document.querySelector("#disable-button").classList.toggle("hidden", !enabled);
  document.querySelector("#disable-button").textContent = state.webhooks.length > 1 ? "Disable all" : "Disable";
  document.querySelector("#overview-webhook-status").textContent = enabled ? "Connected" : "Needs setup";
}

function activityStorageKey() {
  return `devdel:activity:${state.user.id}`;
}

function loadActivity() {
  try {
    const saved = JSON.parse(localStorage.getItem(activityStorageKey()) || "[]");
    if (!Array.isArray(saved)) throw new Error("Saved activity has an invalid format.");
    state.activity = saved.filter((item) =>
      item && Number.isFinite(item.at) &&
      Number.isFinite(new Date(item.at).getTime()) &&
      Number.isInteger(item.total) && item.total >= 0 &&
      Number.isInteger(item.sent) && item.sent >= 0 &&
      Number.isInteger(item.failed) && item.failed >= 0 &&
      item.sent + item.failed === item.total
    ).slice(0, MAX_ACTIVITY_ITEMS);
  } catch (error) {
    state.activity = [];
    showToast(`Could not read saved activity: ${error.message}`, "error");
  }
}

function saveActivity() {
  try {
    localStorage.setItem(activityStorageKey(), JSON.stringify(state.activity.slice(0, MAX_ACTIVITY_ITEMS)));
    return true;
  } catch {
    showToast("Could not save activity in this browser.", "error");
    return false;
  }
}

function activitySummary(item) {
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(item.at);
  if (item.failed === 0) return `Delivered to ${item.sent} webhook${item.sent === 1 ? "" : "s"} · ${date}`;
  if (item.sent === 0) return `Delivery failed for ${item.total} webhook${item.total === 1 ? "" : "s"} · ${date}`;
  return `${item.sent} delivered, ${item.failed} failed · ${date}`;
}

function renderActivity() {
  const list = document.querySelector("#activity-list");
  list.replaceChildren();
  const empty = state.activity.length === 0;
  document.querySelector("#activity-empty").classList.toggle("hidden", !empty);
  for (const item of state.activity) {
    const row = document.createElement("article");
    row.className = `activity-row ${item.failed ? "partial" : "complete"}`;
    const icon = document.createElement("span");
    icon.className = "activity-row-icon";
    icon.textContent = item.failed ? "!" : "✓";
    const copy = document.createElement("div");
    copy.className = "activity-row-copy";
    const title = document.createElement("strong");
    title.textContent = item.failed ? (item.sent ? "Partially delivered" : "Delivery failed") : "Announcement delivered";
    const details = document.createElement("small");
    details.textContent = activitySummary(item);
    copy.append(title, details);
    const count = document.createElement("span");
    count.className = "activity-row-count";
    count.textContent = `${item.sent}/${item.total}`;
    row.append(icon, copy, count);
    list.append(row);
  }
  const successful = state.activity.reduce((total, item) => total + item.sent, 0);
  const failed = state.activity.reduce((total, item) => total + item.failed, 0);
  document.querySelector("#overview-success-count").textContent = successful.toLocaleString();
  document.querySelector("#activity-post-count").textContent = state.activity.length.toLocaleString();
  document.querySelector("#activity-success-count").textContent = successful.toLocaleString();
  document.querySelector("#activity-failed-count").textContent = failed.toLocaleString();
  const preview = document.querySelector("#overview-activity-preview");
  preview.replaceChildren();
  if (empty) {
    const message = document.createElement("p");
    message.textContent = "Your delivery history will appear here after your first post.";
    preview.append(message);
    return;
  }
  const latest = state.activity[0];
  const mark = document.createElement("span");
  mark.className = `activity-empty-mark ${latest.failed ? "partial" : ""}`;
  mark.textContent = latest.failed ? "!" : "✓";
  const description = document.createElement("div");
  description.className = "overview-activity-copy";
  const title = document.createElement("strong");
  title.textContent = latest.failed ? "Delivery needs attention" : "Last announcement delivered";
  const details = document.createElement("small");
  details.textContent = activitySummary(latest);
  description.append(title, details);
  preview.append(mark, description);
}

async function refreshSession() {
  const data = await api("/api/me");
  state.csrfToken = data.csrfToken;
  state.webhooks = data.webhooks;
  updateUser(data.user);
  loadActivity();
  renderWebhooks();
  renderActivity();
  if (new URLSearchParams(window.location.search).has("loading")) {
    loginScreen.classList.add("hidden");
    loadingScreen.classList.remove("hidden");
    setTimeout(() => {
      loadingScreen.classList.add("hidden");
      dashboard.classList.remove("hidden");
    }, 900);
  } else {
    loginScreen.classList.add("hidden");
    dashboard.classList.remove("hidden");
  }
}

function switchTab(name) {
  state.currentTab = name;
  document.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.tab === name));
  document.querySelectorAll(".tab-panel").forEach((panel) => panel.classList.toggle("hidden", panel.id !== `tab-${name}`));
  const labels = { overview: "OVERVIEW", news: "ROBLOX NEWS", studio: "STUDIO", setup: "SETUP", activity: "ACTIVITY", info: "ABOUT" };
  document.querySelector("#crumb-tab").textContent = labels[name] || name.toUpperCase();
}

function openModal() {
  document.querySelector("#webhook-modal").classList.remove("hidden");
  document.querySelector("#webhook-url").focus();
}

function closeModal() {
  document.querySelector("#webhook-modal").classList.add("hidden");
  document.querySelector("#webhook-error").textContent = "";
  document.querySelector("#webhook-form").reset();
}

document.querySelectorAll(".nav-item").forEach((item) => item.addEventListener("click", () => switchTab(item.dataset.tab)));
document.querySelectorAll("[data-go]").forEach((button) => button.addEventListener("click", () => switchTab(button.dataset.go)));
document.querySelectorAll("[data-draft-source]").forEach((button) => button.addEventListener("click", () => {
  document.querySelector("#embed-source").value = button.dataset.draftSource;
  switchTab("studio");
  document.querySelector("#embed-title").focus();
  updatePreview();
  showToast("Source added to your Studio draft.");
}));
document.querySelectorAll("[data-copy-value]").forEach((button) => button.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(button.dataset.copyValue);
    showToast("ID copied to clipboard.");
  } catch {
    showToast("Could not access the clipboard. Copy the ID manually.", "error");
  }
}));
document.querySelector(".discord-button").addEventListener("click", (event) => {
  event.preventDefault();
  loginScreen.classList.add("hidden");
  loadingScreen.classList.remove("hidden");
  window.location.assign(event.currentTarget.href);
});
document.querySelector("#enable-button").addEventListener("click", openModal);
document.querySelector("#close-modal").addEventListener("click", closeModal);
document.querySelector("#webhook-modal").addEventListener("click", (event) => {
  if (event.target.id === "webhook-modal") closeModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeModal();
});

document.querySelector("#webhook-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const button = document.querySelector("#save-webhook");
  button.disabled = true;
  document.querySelector("#webhook-error").textContent = "";
  try {
    const data = await api("/api/webhooks", {
      method: "POST",
      body: JSON.stringify({ url: form.get("url") }),
    });
    state.webhooks = data.webhooks;
    renderWebhooks();
    closeModal();
    showToast("Webhook added to global broadcasts.");
  } catch (error) {
    document.querySelector("#webhook-error").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#disable-button").addEventListener("click", async () => {
  const prompt = state.webhooks.length > 1
    ? `Disable all ${state.webhooks.length} saved webhooks? The owner will no longer be able to send Studio embeds to them.`
    : "Disable webhook delivery? The owner will no longer be able to send Studio embeds to this webhook.";
  if (!confirm(prompt)) return;
  try {
    const data = await api("/api/webhooks", { method: "DELETE" });
    state.webhooks = data.webhooks;
    renderWebhooks();
    showToast("Webhook delivery disabled.");
  } catch (error) {
    showToast(error.message, "error");
  }
});

document.querySelector("#clear-history").addEventListener("click", () => {
  if (!state.activity.length || !confirm("Clear this browser’s delivery history?")) return;
  const previous = state.activity;
  state.activity = [];
  if (!saveActivity()) {
    state.activity = previous;
    return;
  }
  renderActivity();
  showToast("Delivery history cleared.");
});

const descriptionInput = document.querySelector("#embed-description");
const previewDefaults = {
  description: "Your message will look like this. Add a description to share more with your community.",
  footer: "DEVDEL · TODAY AT 12:00 PM",
};

function updatePreview() {
  const content = document.querySelector("#embed-content").value.trim();
  const author = document.querySelector("#embed-author").value.trim();
  const title = document.querySelector("#embed-title").value.trim();
  const source = document.querySelector("#embed-source").value.trim();
  const description = descriptionInput.value.trim();
  const footer = document.querySelector("#embed-footer").value.trim();
  const sourceInput = document.querySelector("#embed-source");
  document.querySelector("#preview-message").textContent = content || "Your message will appear here.";
  document.querySelector("#preview-embed-author").textContent = author;
  document.querySelector("#preview-embed-author").classList.toggle("hidden", !author);
  const previewTitle = document.querySelector("#preview-title");
  previewTitle.textContent = title || "Your embed title";
  if (source && title && sourceInput.validity.valid && source.toLowerCase().startsWith("https://")) {
    previewTitle.href = source;
    previewTitle.target = "_blank";
    previewTitle.rel = "noopener noreferrer";
  } else {
    previewTitle.removeAttribute("href");
    previewTitle.removeAttribute("target");
    previewTitle.removeAttribute("rel");
  }
  document.querySelector("#preview-description").textContent = description || previewDefaults.description;
  document.querySelector("#preview-footer").textContent = footer || previewDefaults.footer;
  const color = document.querySelector("#embed-color").value;
  document.querySelector("#preview-embed").style.borderLeftColor = color;
  document.querySelector("#preview-title").style.color = color;
  document.querySelector("#preview-embed-author").style.color = color;
  document.querySelector("#description-count").textContent = `${descriptionInput.value.length} / 4096`;
  document.querySelector("#author-count").textContent = `${document.querySelector("#embed-author").value.length} / 256`;
}

for (const id of ["embed-content", "embed-author", "embed-title", "embed-source", "embed-description", "embed-footer", "embed-color"]) {
  document.querySelector(`#${id}`).addEventListener("input", updatePreview);
}
document.querySelector("#embed-image").addEventListener("input", (event) => {
  const image = document.querySelector("#preview-image");
  const value = event.target.value.trim();
  image.classList.toggle("hidden", !value);
  if (value) image.src = value;
});
document.querySelector("#preview-image").addEventListener("error", (event) => event.currentTarget.classList.add("hidden"));
document.querySelector("#clear-draft").addEventListener("click", () => {
  document.querySelector("#embed-form").reset();
  document.querySelector("#preview-image").classList.add("hidden");
  document.querySelector("#send-status").textContent = "";
  updatePreview();
  showToast("Studio draft cleared.");
});
updatePreview();

document.querySelector("#embed-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.webhooks.length) {
    showToast("Enable a webhook in Setup before sending.", "error");
    switchTab("setup");
    return;
  }
  const content = document.querySelector("#embed-content").value.trim();
  const author = document.querySelector("#embed-author").value.trim();
  const title = document.querySelector("#embed-title").value.trim();
  const source = document.querySelector("#embed-source").value.trim();
  const description = descriptionInput.value.trim();
  const image = document.querySelector("#embed-image").value.trim();
  const footer = document.querySelector("#embed-footer").value.trim();
  if (source && !title) {
    showToast("Add a title to make the source link clickable.", "error");
    return;
  }
  if (!content && !author && !title && !description && !image && !footer) {
    showToast("Add a message or at least one embed detail first.", "error");
    return;
  }
  const count = state.webhooks.length;
  const message = `Send this embed to all ${count.toLocaleString()} connected webhook${count === 1 ? "" : "s"}?`;
  if (!confirm(message)) return;
  const button = document.querySelector("#send-button");
  button.disabled = true;
  button.innerHTML = "<span class=\"loading-spinner\"></span> Sending…";
  document.querySelector("#send-status").textContent = "";
  try {
    const result = await api("/api/send", {
      method: "POST",
      body: JSON.stringify({
        content,
        author,
        title,
        source,
        description,
        image,
        footer,
        color: document.querySelector("#embed-color").value,
      }),
    });
    const successCount = result.results.filter((item) => item.ok).length;
    const failed = result.results.filter((item) => !item.ok).map((item) => item.name);
    const status = `${successCount} of ${result.results.length} webhook${result.results.length === 1 ? "" : "s"} received the embed.${failed.length ? ` Failed: ${failed.join(", ")}.` : ""}`;
    state.activity.unshift({
      at: Date.now(),
      total: result.results.length,
      sent: successCount,
      failed: result.results.length - successCount,
    });
    state.activity = state.activity.slice(0, MAX_ACTIVITY_ITEMS);
    const historySaved = saveActivity();
    renderActivity();
    document.querySelector("#send-status").textContent = status;
    const toastMessage = failed.length
      ? status
      : historySaved ? "Your embed was sent successfully." : "Embed sent, but local activity history could not be saved.";
    showToast(toastMessage, failed.length || !historySaved ? "error" : "success");
  } catch (error) {
    document.querySelector("#send-status").textContent = error.message;
    showToast(error.message, "error");
  } finally {
    button.disabled = false;
    button.innerHTML = "<span>↗</span> Send to all connected webhooks";
  }
});

const loginStatus = new URLSearchParams(window.location.search).get("login");
if (loginStatus && messages[loginStatus]) loginMessage.textContent = messages[loginStatus];
refreshSession().catch((error) => {
  if (error.message !== "Please log in with Discord first.") loginMessage.textContent = error.message;
});
