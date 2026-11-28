
/* =========================================
   NOTGPT — VERSION 5.0
   Mobile First | Real AI | Chat History
========================================= */

document.addEventListener("DOMContentLoaded", () => {
  "use strict";

  const API = "https://notgpt-ind-api.premkashyap7678.workers.dev/api/chat";
  const $ = id => document.getElementById(id);

  const ui = {
    prompt: $("prompt"),
    send: $("sendBtn"),
    messages: $("messages"),
    welcome: $("welcomeScreen"),
    history: $("chatHistory"),
    chatArea: $("chatArea"),
    newChat: $("newChat"),

    sidebar: $("sidebar"),
    openSidebar: $("openSidebar"),
    closeSidebar: $("closeSidebar"),
    overlay: $("sidebarOverlay"),

    theme: $("themeToggle"),
    about: $("aboutBtn"),
    aboutModal: $("aboutModal"),
    closeAbout: $("closeAbout"),

    menu: $("chatMenu"),
    menuOverlay: $("chatMenuOverlay"),
    rename: $("renameChatBtn"),
    clear: $("clearChatBtn"),
    delete: $("deleteChatBtn"),

    settings: $("settingsBtn"),
    attach: $("attachBtn")
  };

  if (!ui.prompt || !ui.messages || !ui.send) {
    console.error("NOTGPT: Required HTML elements missing.");
    return;
  }

  let chats = [];
  let activeId = null;
  let view = "chat";
  let sending = false;
  let menuId = null;
  let requestToken = 0;

  // -------------------------------------
  // STORAGE
  // -------------------------------------

  function loadChats() {
    try {
      const saved = JSON.parse(
        localStorage.getItem("notgpt_chats") || "[]"
      );

      chats = Array.isArray(saved) ? saved : [];

      chats = chats.filter(chat =>
        chat &&
        typeof chat.id === "string" &&
        Array.isArray(chat.messages)
      );

      chats.forEach(chat => {
        chat.title = chat.title || "New chat";

        chat.messages = chat.messages.filter(message =>
          message &&
          ["user", "assistant"].includes(message.role) &&
          typeof message.content === "string"
        );
      });
    } catch (error) {
      chats = [];
    }
  }

  function saveChats() {
    try {
      localStorage.setItem("notgpt_chats", JSON.stringify(chats));
    } catch (error) {
      toast("Unable to save chat. Storage may be full.");
    }
  }

  function makeId() {
    return Date.now().toString(36) +
      Math.random().toString(36).slice(2);
  }

  function currentChat() {
    return chats.find(chat => chat.id === activeId);
  }

  // -------------------------------------
  // TOAST
  // -------------------------------------

  function toast(message) {
    document.querySelector(".notgpt-toast")?.remove();

    const node = document.createElement("div");
    node.className = "notgpt-toast";
    node.textContent = message;

    document.body.appendChild(node);

    setTimeout(() => node.remove(), 2400);
  }

  // -------------------------------------
  // SIDEBAR
  // -------------------------------------

  function openDrawer() {
    ui.sidebar?.classList.add("open");
    ui.overlay?.classList.add("show");
  }

  function closeDrawer() {
    ui.sidebar?.classList.remove("open");
    ui.overlay?.classList.remove("show");
  }

  ui.openSidebar?.addEventListener("click", openDrawer);
  ui.closeSidebar?.addEventListener("click", closeDrawer);
  ui.overlay?.addEventListener("click", closeDrawer);

  // -------------------------------------
  // CHAT CREATION
  // -------------------------------------

  function newChat() {
    const chat = {
      id: makeId(),
      title: "New chat",
      messages: [],
      createdAt: Date.now()
    };

    chats.unshift(chat);
    activeId = chat.id;
    view = "chat";

    requestToken++;

    saveChats();
    renderHistory();
    renderChat();
    setNav("chat");
    closeDrawer();

    ui.prompt.focus();
  }

  ui.newChat?.addEventListener("click", newChat);

  // -------------------------------------
  // NAVIGATION
  // -------------------------------------

  function setNav(name) {
    document.querySelectorAll(".nav-item").forEach(item => {
      const label = item.textContent.toLowerCase();

      item.classList.toggle(
        "active",
        label.includes(name)
      );
    });
  }

  function openChat(id) {
    activeId = id;
    view = "chat";
    requestToken++;

    renderChat();
    renderHistory();
    setNav("chat");
    closeDrawer();
  }

  // -------------------------------------
  // MESSAGE STORAGE
  // -------------------------------------

  function addMessage(id, role, content) {
    const chat = chats.find(item => item.id === id);
    if (!chat) return;

    chat.messages.push({
      role,
      content,
      createdAt: Date.now()
    });

    if (role === "user" && chat.title === "New chat") {
      chat.title = content.length > 35
        ? content.slice(0, 35) + "..."
        : content;
    }

    saveChats();
    renderHistory();

    if (activeId === id && view === "chat") {
      renderChat();
    }
  }

  // -------------------------------------
  // MESSAGE RENDERING
  // -------------------------------------

  function renderChat() {
    view = "chat";
    ui.messages.replaceChildren();

    const chat = currentChat();

    if (!chat || chat.messages.length === 0) {
      ui.welcome?.classList.remove("hidden");
      return;
    }

    ui.welcome?.classList.add("hidden");

    chat.messages.forEach(message => {
      const bubble = document.createElement("div");

      bubble.className = message.role === "user"
        ? "message user-message"
        : "message ai-message";

      const text = document.createElement("div");
      text.className = "message-content";
      text.textContent = message.content;

      bubble.appendChild(text);

      if (message.role === "assistant") {
        const copy = document.createElement("button");
        copy.className = "copy-response-btn";
        copy.type = "button";
        copy.textContent = "▢ Copy response";

        copy.addEventListener("click", () => copyText(message.content));

        bubble.appendChild(copy);
      }

      ui.messages.appendChild(bubble);
    });

    scrollBottom();
  }

  function scrollBottom() {
    requestAnimationFrame(() => {
      ui.chatArea?.scrollTo({
        top: ui.chatArea.scrollHeight,
        behavior: "smooth"
      });
    });
  }

  // -------------------------------------
  // COPY
  // -------------------------------------

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const input = document.createElement("textarea");
        input.value = text;
        input.style.position = "fixed";
        input.style.opacity = "0";
        document.body.appendChild(input);
        input.select();

        const ok = document.execCommand("copy");
        input.remove();

        if (!ok) throw new Error("Copy failed");
      }

      toast("Copied!");
    } catch (error) {
      toast("Copy unavailable.");
    }
  }

  // -------------------------------------
  // CHAT HISTORY
  // -------------------------------------

  function renderHistory() {
    if (!ui.history) return;

    ui.history.replaceChildren();

    if (chats.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-history";
      empty.textContent = "Your conversations will appear here.";
      ui.history.appendChild(empty);
      return;
    }

    chats.forEach(chat => {
      const item = document.createElement("div");
      item.className = "history-item";

      if (chat.id === activeId) {
        item.classList.add("active");
      }

      const title = document.createElement("span");
      title.className = "history-title";
      title.textContent = chat.title;

      const more = document.createElement("button");
      more.className = "history-menu-btn";
      more.type = "button";
      more.textContent = "⋯";
      more.setAttribute("aria-label", "Chat options");

      title.addEventListener("click", () => openChat(chat.id));

      more.addEventListener("click", event => {
        event.stopPropagation();
        openMenu(chat.id, more);
      });

      item.append(title, more);
      ui.history.appendChild(item);
    });
  }

  // -------------------------------------
  // THREE DOT MENU
  // -------------------------------------

  function openMenu(id, button) {
    if (!ui.menu || !ui.menuOverlay) return;

    menuId = id;

    const rect = button.getBoundingClientRect();

    ui.menu.style.position = "fixed";
    ui.menu.style.top =
      Math.min(rect.bottom + 5, innerHeight - 170) + "px";

    ui.menu.style.left =
      Math.max(8, Math.min(rect.left - 150, innerWidth - 205)) + "px";

    ui.menu.classList.add("show");
    ui.menuOverlay.classList.add("show");
  }

  function closeMenu() {
    ui.menu?.classList.remove("show");
    ui.menuOverlay?.classList.remove("show");
    menuId = null;
  }

  ui.menuOverlay?.addEventListener("click", closeMenu);

  ui.rename?.addEventListener("click", () => {
    const chat = chats.find(item => item.id === menuId);
    if (!chat) return closeMenu();

    const name = prompt("Conversation name:", chat.title);

    if (name?.trim()) {
      chat.title = name.trim().slice(0, 60);
      saveChats();
      renderHistory();
      toast("Chat renamed.");
    }

    closeMenu();
  });

  ui.clear?.addEventListener("click", () => {
    const chat = chats.find(item => item.id === menuId);
    if (!chat) return closeMenu();

    if (confirm("Clear this conversation?")) {
      chat.messages = [];
      chat.title = "New chat";

      if (activeId === chat.id) {
        requestToken++;
        renderChat();
      }

      saveChats();
      renderHistory();
      toast("Conversation cleared.");
    }

    closeMenu();
  });

  ui.delete?.addEventListener("click", () => {
    const id = menuId;
    if (!chats.some(chat => chat.id === id)) return closeMenu();

    if (confirm("Delete this conversation?")) {
      chats = chats.filter(chat => chat.id !== id);

      if (activeId === id) {
        activeId = chats[0]?.id || null;
        requestToken++;
        renderChat();
      }

      saveChats();
      renderHistory();
      toast("Conversation deleted.");
    }

    closeMenu();
  });

  // -------------------------------------
  // AI REQUEST
  // -------------------------------------

  async function askAI(chat) {
    const messages = chat.messages.slice(-20).map(message => ({
      role: message.role,
      content: message.content
    }));

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);

    try {
      const response = await fetch(API, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ messages }),
        signal: controller.signal
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || data.detail || "Server error");
      }

      if (typeof data.reply !== "string" || !data.reply.trim()) {
        throw new Error("Empty AI response");
      }

      return data.reply.trim();
    } catch (error) {
      if (error.name === "AbortError") {
        throw new Error("Request timed out. Try again.");
      }

      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  // -------------------------------------
  // SEND MESSAGE
  // -------------------------------------

  async function sendMessage() {
    if (sending) return;

    const text = ui.prompt.value.trim();
    if (!text) return;

    if (!currentChat()) newChat();

    const id = activeId;
    const chat = chats.find(item => item.id === id);

    view = "chat";
    setNav("chat");

    addMessage(id, "user", text);

    ui.prompt.value = "";
    ui.prompt.style.height = "auto";

    sending = true;
    ui.send.disabled = true;

    const typing = document.createElement("div");
    typing.className = "message ai-message";
    typing.textContent = "Thinking…";

    if (activeId === id) {
      ui.messages.appendChild(typing);
      scrollBottom();
    }

    try {
      const reply = await askAI(chat);

      addMessage(id, "assistant", reply);

    } catch (error) {
      console.error("NOTGPT:", error);

      addMessage(
        id,
        "assistant",
        "Sorry, I couldn't connect to AI.\n\n" + error.message
      );
    } finally {
      typing.remove();
      sending = false;
      ui.send.disabled = false;
    }
  }

  ui.send.addEventListener("click", sendMessage);

  ui.prompt.addEventListener("keydown", event => {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.isComposing
    ) {
      event.preventDefault();
      sendMessage();
    }
  });

  ui.prompt.addEventListener("input", () => {
    ui.prompt.style.height = "auto";
    ui.prompt.style.height =
      Math.min(ui.prompt.scrollHeight, 140) + "px";
  });

  // -------------------------------------
  // EXPLORE
  // -------------------------------------

  const explore = [
    ["✍️", "Writing Assistant", "Emails, letters and content.", "Help me write a professional email."],
    ["📚", "Study Helper", "Learn topics and prepare notes.", "Explain a difficult topic in simple words."],
    ["💻", "Coding Assistant", "Learn coding and fix errors.", "Teach me JavaScript basics with examples."],
    ["💡", "Creative Ideas", "Discover new project ideas.", "Suggest creative beginner projects."],
    ["📊", "Business Learning", "Business and finance concepts.", "Explain a business concept with examples."],
    ["🌍", "General Knowledge", "Learn something new.", "Teach me something interesting today."]
  ];

  function showExplore() {
    view = "explore";
    requestToken++;

    ui.welcome?.classList.add("hidden");
    ui.messages.replaceChildren();

    const page = document.createElement("section");
    page.className = "notgpt-page";

    const heading = document.createElement("h2");
    heading.textContent = "Explore NOTGPT";

    const intro = document.createElement("p");
    intro.className = "notgpt-page-description";
    intro.textContent = "Choose a topic to start a conversation.";

    const grid = document.createElement("div");
    grid.className = "notgpt-explore-grid";

    explore.forEach(data => {
      const card = document.createElement("button");
      card.className = "notgpt-explore-card";
      card.type = "button";

      const title = document.createElement("strong");
      title.textContent = data[0] + " " + data[1];

      const desc = document.createElement("span");
      desc.textContent = data[2];

      card.append(title, desc);

      card.addEventListener("click", () => {
        newChat();
        ui.prompt.value = data[3];
        sendMessage();
      });

      grid.appendChild(card);
    });

    page.append(heading, intro, grid);
    ui.messages.appendChild(page);

    setNav("explore");
    closeDrawer();
  }

  // -------------------------------------
  // LIBRARY
  // -------------------------------------

  function showLibrary() {
    view = "library";
    requestToken++;

    ui.welcome?.classList.add("hidden");
    ui.messages.replaceChildren();

    const page = document.createElement("section");
    page.className = "notgpt-page";

    const heading = document.createElement("h2");
    heading.textContent = "Your Library";

    const intro = document.createElement("p");
    intro.className = "notgpt-page-description";
    intro.textContent = "Your saved conversations on this device.";

    const list = document.createElement("div");
    list.className = "notgpt-library-list";

    const saved = chats.filter(chat => chat.messages.length);

    if (!saved.length) {
      const empty = document.createElement("div");
      empty.className = "notgpt-empty";
      empty.textContent = "Your library is empty. Start a chat first.";
      list.appendChild(empty);
    }

    saved.forEach(chat => {
      const button = document.createElement("button");
      button.className = "notgpt-library-item";
      button.type = "button";

      const title = document.createElement("strong");
      title.textContent = chat.title;

      const detail = document.createElement("small");
      detail.textContent = chat.messages.length + " messages";

      button.append(title, detail);
      button.addEventListener("click", () => openChat(chat.id));

      list.appendChild(button);
    });

    page.append(heading, intro, list);
    ui.messages.appendChild(page);

    setNav("library");
    closeDrawer();
  }

  // -------------------------------------
  // NAVIGATION BUTTONS
  // -------------------------------------

  document.querySelectorAll(".nav-item").forEach(button => {
    button.addEventListener("click", () => {
      const label = button.textContent.toLowerCase();

      if (label.includes("explore")) {
        showExplore();
      } else if (label.includes("library")) {
        showLibrary();
      } else if (label.includes("chat")) {
        view = "chat";
        renderChat();
        setNav("chat");
        closeDrawer();
      }
    });
  });

  // -------------------------------------
  // SUGGESTION CARDS
  // -------------------------------------

  document.querySelectorAll(".suggestion-card").forEach(button => {
    button.addEventListener("click", () => {
      ui.prompt.value = button.dataset.prompt || "";
      sendMessage();
    });
  });

  // -------------------------------------
  // THEME
  // -------------------------------------

  function setTheme(theme) {
    document.body.classList.toggle(
      "light-mode",
      theme === "light"
    );

    try {
      localStorage.setItem("notgpt_theme", theme);
    } catch (error) {}
  }

  ui.theme?.addEventListener("click", () => {
    const light = document.body.classList.contains("light-mode");
    setTheme(light ? "dark" : "light");
  });

  try {
    setTheme(localStorage.getItem("notgpt_theme") || "dark");
  } catch (error) {
    setTheme("dark");
  }

  // -------------------------------------
  // ABOUT
  // -------------------------------------

  function closeAbout() {
    ui.aboutModal?.classList.remove("show");
    ui.aboutModal?.setAttribute("aria-hidden", "true");
  }

  ui.about?.addEventListener("click", () => {
    ui.aboutModal?.classList.add("show");
    ui.aboutModal?.setAttribute("aria-hidden", "false");
  });

  ui.closeAbout?.addEventListener("click", closeAbout);

  ui.aboutModal?.addEventListener("click", event => {
    if (event.target === ui.aboutModal) closeAbout();
  });

  // -------------------------------------
  // OTHER BUTTONS
  // -------------------------------------

  ui.settings?.addEventListener("click", () => {
    toast("More settings coming soon.");
    closeDrawer();
  });

  ui.attach?.addEventListener("click", () => {
    toast("File uploads are not available yet.");
  });

  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      closeDrawer();
      closeMenu();
      closeAbout();
    }

    if (
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === "k"
    ) {
      event.preventDefault();
      newChat();
    }
  });

  // -------------------------------------
  // START
  // -------------------------------------

  loadChats();

  activeId = chats[0]?.id || null;

  renderHistory();
  renderChat();
  setNav("chat");

  console.log("NOTGPT v5.0 loaded.");
});
