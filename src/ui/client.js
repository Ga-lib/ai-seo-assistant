"use strict";
// Everything from the page or the AI is added with textContent, never as HTML.
const $ = (id) => document.getElementById(id);
const make = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const form = $("form");
const input = $("url");
const go = $("go");
const status = $("status");
const WORDS = { pass: "Pass", warn: "Improve", fail: "Fix", info: "Not checked" };
const INTENTS = { informational: "Wants to learn", commercial: "Comparing", transactional: "Ready to act", navigational: "Looking for this site" };

function say(text, bad) {
  status.textContent = text;
  status.className = bad ? "bad" : "";
}

function showAudit(data) {
  $("report").hidden = false;
  $("target").textContent = "Report for " + data.url;
  const order = { fail: 0, warn: 1, pass: 2, info: 3 };
  $("counts").replaceChildren(...["fail", "warn", "pass"].map((s) => make("span", "count " + s, data.checks.filter((c) => c.status === s).length + " " + WORDS[s].toLowerCase())));
  $("audit").replaceChildren(...[...data.checks].sort((a, b) => order[a.status] - order[b.status]).map((c) => {
    const item = make("li", "card " + c.status);
    const title = make("h3", "", c.label);
    title.append(make("span", "badge", WORDS[c.status]));
    item.append(title, make("p", "", c.detail));
    if (c.items) {
      const details = make("details");
      const rows = make("ul");
      rows.append(...c.items.map((text) => make("li", "", text)));
      details.append(make("summary", "", "Show details"), rows);
      item.append(details);
    }
    return item;
  }));
}

function showKeywords(data) {
  $("keywords").replaceChildren(...data.groups.map((group) => {
    const card = make("div", "card");
    const chips = make("ul", "chips");
    chips.append(...group.keywords.map((k) => {
      const chip = make("li", "", k.text);
      if (k.onPage) chip.append(make("small", "", "on page"));
      return chip;
    }));
    card.append(make("h3", "", INTENTS[group.intent]), chips);
    return card;
  }));
}

function showSuggestions(data) {
  $("suggestions").replaceChildren(...data.items.map((s) => {
    const card = make("div", "card");
    card.append(make("h3", "", s.field), make("p", "label", "Before"), make("p", "before", s.before || "(nothing)"));
    if (s.after) card.append(make("p", "label", "After"), make("p", "after", s.after));
    const row = make("div", "row");
    row.append(make("span", "", s.note));
    if (s.after) {
      const copy = make("button", "copy", "Copy");
      copy.type = "button";
      copy.addEventListener("click", () => navigator.clipboard.writeText(s.after).then(() => (copy.textContent = "Copied"), () => (copy.textContent = "Press and hold to copy")));
      row.append(copy);
    }
    card.append(row);
    return card;
  }));
}

const waiting = (id, text) => $(id).replaceChildren(make("p", "note", text));

function handle(data, seen) {
  if (data.type === "audit") {
    showAudit(data);
    say("Audit ready. The AI is reading the page...");
    seen.audit = true;
  } else if (data.type === "keywords") {
    showKeywords(data);
    say("Keywords ready. Writing suggestions...");
    seen.keywords = true;
  } else if (data.type === "suggestions") {
    showSuggestions(data);
    seen.suggestions = true;
  } else if (data.type === "error") {
    seen.error = true;
    if (data.stage === "audit") return say(data.message, true);
    const id = data.stage === "keywords" ? "keywords" : "suggestions";
    $(id).replaceChildren(make("p", "error", data.message));
    if (id === "keywords") waiting("suggestions", "Not available without keywords.");
    say("The audit is ready. The AI part did not finish.", true);
  } else if (data.type === "done") {
    seen.done = true;
    if (!seen.error) say("Report ready.");
  }
}

async function run(url) {
  go.disabled = true;
  $("report").hidden = true;
  $("audit").replaceChildren();
  waiting("keywords", "Waiting for the AI...");
  waiting("suggestions", "Waiting for the AI...");
  say("Checking the page...");
  const seen = {};
  try {
    const response = await fetch("/api/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      return say(data.error || "Something went wrong.", true);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      const lines = text.split("\n");
      text = lines.pop();
      lines.filter(Boolean).forEach((line) => handle(JSON.parse(line), seen));
    }
    if (!seen.done) say("The report stopped early. Please try again.", true);
  } catch {
    say("Could not reach the app. Check your connection and try again.", true);
  } finally {
    go.disabled = false;
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (go.disabled) return;
  if (!input.value.trim()) return say("Enter a page link first.", true);
  input.blur();
  run(input.value.trim());
});
document.querySelectorAll("[data-sample]").forEach((button) =>
  button.addEventListener("click", () => {
    if (go.disabled) return;
    input.value = location.origin + "/samples/" + button.dataset.sample;
    run(input.value);
  }),
);
