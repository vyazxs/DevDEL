const loginScreen = document.querySelector("#login-screen");
const loadingScreen = document.querySelector("#loading-screen");
const dashboard = document.querySelector("#dashboard");
const loginMessage = document.querySelector("#login-message");
const state = { csrfToken: "", user: null, webhooks: [], currentTab: "news", toastTimer: null };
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
  const list = document.querySelector("#webhook-list");
  list.replaceChildren();
  for (const webhook of state.webhooks) {
    const item = document.createElement("div");
    item.className = "webhook-row";
    const icon = document.createElement("span");
    icon.className = "webhook-icon";
    icon.textContent = "#";
    const copy = document.createElement("span");
    copy.className = "webhook-copy";
    const name = document.createElement("strong");
    name.textContent = webhook.name;
    const status = document.createElement("small");
    status.innerHTML = '<i></i> Ready to receive embeds';
    copy.append(name, status);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-webhook";
    remove.textContent = "×";
    remove.title = `Remove ${webhook.name}`;
    remove.addEventListener("click", () => removeWebhook(webhook));
    item.append(icon, copy, remove);
    list.append(item);
  }
  document.querySelector("#empty-webhooks").classList.toggle("hidden", state.webhooks.length > 0);
  document.querySelector("#webhook-list").classList.toggle("hidden", state.webhooks.length === 0);
  document.querySelector("#connection-count").textContent = `${state.webhooks.length} ACTIVE`;
  document.querySelector("#studio-connected-count").textContent = state.webhooks.length;
  document.querySelector("#enable-button").classList.toggle("hidden", state.webhooks.length >= 5);
  document.querySelector("#disable-button").classList.toggle("hidden", state.webhooks.length === 0);
}

async function refreshSession() {
  const data = await api("/api/me");
  state.csrfToken = data.csrfToken;
  state.webhooks = data.webhooks;
  updateUser(data.user);
  renderWebhooks();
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
  document.querySelector("#crumb-tab").textContent = name.toUpperCase();
}

function openModal() {
  document.querySelector("#webhook-modal").classList.remove("hidden");
  document.querySelector("#webhook-name").focus();
}

function closeModal() {
  document.querySelector("#webhook-modal").classList.add("hidden");
  document.querySelector("#webhook-error").textContent = "";
  document.querySelector("#webhook-form").reset();
}

async function removeWebhook(webhook) {
  if (!confirm(`Remove “${webhook.name}” from this dashboard?`)) return;
  try {
    const data = await api(`/api/webhooks/${encodeURIComponent(webhook.id)}`, { method: "DELETE" });
    state.webhooks = data.webhooks;
    renderWebhooks();
    showToast("Webhook removed.");
  } catch (error) {
    showToast(error.message, "error");
  }
}

document.querySelectorAll(".nav-item").forEach((item) => item.addEventListener("click", () => switchTab(item.dataset.tab)));
document.querySelectorAll("[data-go]").forEach((button) => button.addEventListener("click", () => switchTab(button.dataset.go)));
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
      body: JSON.stringify({ name: form.get("name"), url: form.get("url") }),
    });
    state.webhooks = data.webhooks;
    renderWebhooks();
    closeModal();
    showToast("Webhook enabled and ready.");
  } catch (error) {
    document.querySelector("#webhook-error").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#disable-button").addEventListener("click", async () => {
  if (!confirm("Disable all webhooks? This removes every saved connection from the dashboard.")) return;
  try {
    for (const webhook of [...state.webhooks]) {
      await api(`/api/webhooks/${encodeURIComponent(webhook.id)}`, { method: "DELETE" });
    }
    state.webhooks = [];
    renderWebhooks();
    showToast("All webhooks disabled.");
  } catch (error) {
    showToast(error.message, "error");
  }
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
  const description = descriptionInput.value.trim();
  const footer = document.querySelector("#embed-footer").value.trim();
  document.querySelector("#preview-message").textContent = content || "Your message will appear here.";
  document.querySelector("#preview-embed-author").textContent = author;
  document.querySelector("#preview-embed-author").classList.toggle("hidden", !author);
  document.querySelector("#preview-title").textContent = title || "Your embed title";
  document.querySelector("#preview-description").textContent = description || previewDefaults.description;
  document.querySelector("#preview-footer").textContent = footer || previewDefaults.footer;
  document.querySelector("#preview-embed").style.borderLeftColor = document.querySelector("#embed-color").value;
  document.querySelector("#description-count").textContent = `${descriptionInput.value.length} / 4096`;
  document.querySelector("#author-count").textContent = `${document.querySelector("#embed-author").value.length} / 256`;
}

for (const id of ["embed-content", "embed-author", "embed-title", "embed-description", "embed-footer", "embed-color"]) {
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
  const description = descriptionInput.value.trim();
  const image = document.querySelector("#embed-image").value.trim();
  const footer = document.querySelector("#embed-footer").value.trim();
  if (!content && !author && !title && !description && !image && !footer) {
    showToast("Add a message or at least one embed detail first.", "error");
    return;
  }
  const count = state.webhooks.length;
  const message = count === 1
    ? `Send this embed to ${state.webhooks[0].name}?`
    : `Send this embed to all ${count} connected webhooks?`;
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
        description,
        image,
        footer,
        color: document.querySelector("#embed-color").value,
      }),
    });
    const successCount = result.results.filter((item) => item.ok).length;
    const failed = result.results.filter((item) => !item.ok).map((item) => item.name);
    const status = `${successCount} of ${result.results.length} webhook${result.results.length === 1 ? "" : "s"} received the embed.${failed.length ? ` Failed: ${failed.join(", ")}.` : ""}`;
    document.querySelector("#send-status").textContent = status;
    showToast(failed.length ? status : "Your embed was sent successfully.", failed.length ? "error" : "success");
  } catch (error) {
    document.querySelector("#send-status").textContent = error.message;
    showToast(error.message, "error");
  } finally {
    button.disabled = false;
    button.innerHTML = "<span>↗</span> Publish to connected channels";
  }
});

const loginStatus = new URLSearchParams(window.location.search).get("login");
if (loginStatus && messages[loginStatus]) loginMessage.textContent = messages[loginStatus];
refreshSession().catch((error) => {
  if (error.message !== "Please log in with Discord first.") loginMessage.textContent = error.message;
});
