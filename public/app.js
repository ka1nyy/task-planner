import { formatDate, mondayOf, shiftDate } from "./lib/dates.js";
import { formatMinutes, newLines, parseDay } from "./lib/markdown.js";
import { findOverlaps, layOut, plannedMinutes } from "./lib/schedule.js";

const TOKEN_KEY = "task-planner-token";
const REFRESH_MS = 10_000;

const $ = (id) => document.getElementById(id);

const view = {
  plan: null, // last get_plan response: the selected week and the inbox
  date: null, // selected day; null until the server says what today is
  editing: null, // { version, original } while the Markdown editor is open
  drawn: new Map(), // date → the Markdown last drawn, to mark what an MCP client changed
};

/** The Worker over the network, or the demo's copy of it running in this tab. */
let send = (path, init) => fetch(path, init);

async function call(command, body = {}) {
  const response = await send(`/api/${command}`, {
    method: "POST",
    headers: { authorization: `Bearer ${localStorage.getItem(TOKEN_KEY)}` },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new Error("The planner cannot be reached");
  });
  const result = await response.json();
  if (response.ok) return result;
  if (response.status === 401) showLogin();
  throw Object.assign(new Error(result.error), { status: response.status });
}

async function refresh() {
  const requested = view.date;
  const today = requested ?? (await call("get_plan")).today;
  const plan = await call("get_plan", { from: mondayOf(today), days: 7 });
  if (view.date !== requested) return; // another day was opened while this was loading
  const unchanged = JSON.stringify(plan) === JSON.stringify(view.plan);
  view.date = today;
  view.plan = plan;
  if (!unchanged && !isTypingInList()) render();
}

/** Runs a command, shows the outcome and draws the new state. Returns whether it succeeded. */
async function act(command, body, describe = ({ change }) => change?.summary ?? "Nothing to do") {
  let succeeded = false;
  try {
    say(describe(await call(command, body)));
    succeeded = true;
  } catch (error) {
    say(error.message, true);
  }
  await attempt(refresh);
  render();
  return succeeded;
}

function isTypingInList() {
  return document.activeElement?.closest(".lines input[type=text]") != null;
}

function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

const documentOf = (date) =>
  date === "inbox" ? view.plan.inbox : view.plan.days.find((day) => day.date === date);

function render() {
  const items = parseDay(documentOf(view.date).markdown);
  renderWeek();
  renderSummary(items);
  renderLines($("day-lines"), view.date);
  renderLines($("inbox-lines"), "inbox");
  renderTimeline(items);
  renderLastChange();
}

function renderWeek() {
  const capacity = minutesOf(view.plan.day_end) - minutesOf(view.plan.day_start);
  $("days").replaceChildren(
    ...view.plan.days.map(({ date, markdown }) => {
      const planned = plannedMinutes(parseDay(markdown));
      const load = element("meter", { max: capacity, value: planned, high: capacity * 0.8 });
      load.title = `${duration(planned)} of plans`;
      const button = element(
        "button",
        { onclick: () => openDay(date) },
        element("span", { textContent: formatDate(date, { weekday: "short" }) }),
        element("b", { textContent: Number(date.slice(8)) }),
        load,
      );
      if (date === view.date) button.setAttribute("aria-current", "date");
      button.classList.toggle("today", date === view.plan.today);
      return element("li", {}, button);
    }),
  );
}

function renderSummary(items) {
  $("day-title").textContent = formatDate(view.date, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const open = items.filter((item) => item.kind === "task" && !item.done).length;
  const overlaps = findOverlaps(items).length;
  $("day-summary").textContent = [
    `${open} open`,
    `${duration(plannedMinutes(items))} of plans`,
    overlaps && `${overlaps} overlapping`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The list is the document: every line is shown, and only tasks and events become controls. */
function renderLines(list, date) {
  const { markdown } = documentOf(date);
  const items = new Map(parseDay(markdown).map((item) => [item.line, item]));
  const fresh = linesChangedByMcp(date, markdown);
  const lines = markdown.split("\n").flatMap((raw, line) => {
    if (!raw.trim()) return [];
    const item = items.get(line);
    const row = !item
      ? noteLine(raw)
      : item.kind === "event"
        ? eventLine(item)
        : taskLine(date, item);
    row.style.setProperty("--indent", raw.length - raw.trimStart().length);
    row.classList.toggle("fresh", fresh.has(line));
    return [row];
  });
  const empty = date === "inbox" ? "The inbox is empty." : "Nothing planned yet.";
  list.replaceChildren(...(lines.length ? lines : [element("li", { className: "note" }, empty)]));
}

/**
 * Lines that are new since this document was last drawn, when the newest change came over MCP.
 * Your own edits are not marked: you just made them.
 */
function linesChangedByMcp(date, markdown) {
  const before = view.drawn.get(date);
  view.drawn.set(date, markdown);
  const byMcp = before !== undefined && view.plan.last_change?.actor === "mcp";
  return byMcp ? newLines(before, markdown) : new Set();
}

function noteLine(raw) {
  const heading = raw.match(/^#{1,6} +(.*)/)?.[1];
  return element("li", { className: heading ? "heading" : "note", textContent: heading ?? raw });
}

function eventLine(item) {
  return element("li", { className: "event" }, timeOf(item), element("span", {}, item.title));
}

function taskLine(date, item) {
  const address = { date, task: item.text, line: item.line };
  const checkbox = element("input", {
    type: "checkbox",
    checked: item.done,
    ariaLabel: `Done: ${item.title}`,
    onchange: () => act("update_task", { ...address, done: checkbox.checked }),
  });
  const title = element("button", {
    className: "title",
    textContent: item.title,
    title: "Edit",
    onclick: () => editTask(row, address),
  });
  const target = date === "inbox" ? view.date : shiftDate(date, 1);
  const targetName = date === "inbox" ? formatDate(target) : "the next day";
  const row = element(
    "li",
    { className: `task priority-${item.priority}` },
    checkbox,
    ...(item.start === null ? [] : [timeOf(item)]),
    title,
    ...(item.estimate ? [element("small", { textContent: `${item.estimate} min` })] : []),
    element("button", {
      className: "quiet",
      textContent: "→",
      title: `Move to ${targetName}`,
      ariaLabel: `Move "${item.title}" to ${targetName}`,
      onclick: () => act("update_task", { ...address, move_to: target }),
    }),
    element("button", {
      className: "quiet",
      textContent: "×",
      title: "Delete",
      ariaLabel: `Delete "${item.title}"`,
      onclick: () => act("delete_task", address),
    }),
  );
  row.classList.toggle("done", item.done);
  return row;
}

function editTask(row, address) {
  const input = element("input", { type: "text", value: address.task, ariaLabel: "Task text" });
  let finished = false;
  const finish = async (save) => {
    if (finished) return;
    finished = true;
    const text = input.value.trim();
    if (save && text && text !== address.task) await act("update_task", { ...address, text });
    else render();
  };
  input.onblur = () => finish(true);
  input.onkeydown = (event) => {
    if (event.key === "Enter") finish(true);
    if (event.key === "Escape") finish(false);
  };
  row.replaceChildren(input);
  input.focus();
}

function timeOf(item) {
  const end = item.finish === null ? "" : `–${formatMinutes(item.finish)}`;
  return element("time", { textContent: formatMinutes(item.start) + end });
}

function renderTimeline(items) {
  const timed = layOut(items);
  const firstHour = Math.floor(
    Math.min(minutesOf(view.plan.day_start), ...timed.map(({ from }) => from)) / 60,
  );
  const lastHour = Math.ceil(
    Math.max(minutesOf(view.plan.day_end), ...timed.map(({ to }) => to)) / 60,
  );
  const timeline = $("timeline");
  timeline.style.setProperty("--hours", lastHour - firstHour);
  const position = (minutes) => minutes / 60 - firstHour;

  const hours = Array.from({ length: lastHour - firstHour + 1 }, (_, i) => {
    const label = element("div", { className: "hour" }, formatMinutes((firstHour + i) * 60));
    label.style.setProperty("--from", i);
    return label;
  });
  const clashing = new Set(findOverlaps(items).flat());
  const blocks = timed.map(({ item, from, to, lane, lanes }) => {
    const block = element(
      "div",
      { className: `block ${item.kind}` },
      timeOf(item),
      " ",
      item.title,
    );
    block.classList.toggle("done", item.done);
    block.classList.toggle("clash", clashing.has(item));
    block.style.setProperty("--from", position(from));
    block.style.setProperty("--length", (to - from) / 60);
    block.style.setProperty("--lane", lane);
    block.style.setProperty("--lanes", lanes);
    return block;
  });
  timeline.replaceChildren(...hours, ...blocks);

  const { today, now } = view.plan;
  const minutes = minutesOf(now);
  if (view.date === today && minutes >= firstHour * 60 && minutes <= lastHour * 60) {
    const line = element("div", { className: "now", title: now });
    line.style.setProperty("--from", position(minutes));
    timeline.append(line);
  }
}

function renderLastChange() {
  const last = view.plan.last_change;
  $("undo").hidden = !last;
  $("last-change").textContent = last
    ? `${last.actor === "mcp" ? "Over MCP" : "You"}: ${last.summary}`
    : "No changes yet";
}

let messageTimer;
function say(text, isError = false) {
  const message = $("message");
  message.textContent = text;
  message.classList.toggle("error", isError);
  message.hidden = false;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => (message.hidden = true), 5000);
}

function duration(minutes) {
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours} h`, (minutes % 60 || !hours) && `${minutes % 60} min`]
    .filter(Boolean)
    .join(" ");
}

function minutesOf(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function openEditor() {
  const { markdown, version } = documentOf(view.date);
  view.editing = { version, original: markdown };
  $("editor-text").value = markdown;
  showConflict(null);
  toggleEditor(true);
  $("editor-text").focus();
}

function toggleEditor(open) {
  if (!open) view.editing = null;
  $("editor").hidden = !open;
  $("day-lines").hidden = open;
  $("add-to-day").hidden = open;
  for (const id of ["plan-day", "carry-over", "repeat-week"]) $(id).disabled = open;
  $("edit").setAttribute("aria-pressed", open);
}

function showConflict(theirs) {
  $("editor-conflict").hidden = theirs === null;
  $("editor-theirs").hidden = theirs === null;
  $("editor-theirs").textContent = theirs || "(empty)";
  $("editor-save").textContent = theirs === null ? "Save" : "Replace with my text";
}

async function saveEditor() {
  try {
    const { change } = await call("write_day", {
      date: view.date,
      markdown: $("editor-text").value,
      version: view.editing.version,
    });
    say(change?.summary ?? "No changes");
    toggleEditor(false);
    await refresh();
    render();
  } catch (error) {
    if (error.status !== 409) return say(error.message, true);
    await refresh();
    const { markdown, version } = documentOf(view.date);
    view.editing.version = version;
    showConflict(markdown);
  }
}

const hasUnsavedText = () =>
  view.editing !== null && $("editor-text").value !== view.editing.original;

const mayLeaveEditor = () => !hasUnsavedText() || confirm("Discard your unsaved Markdown?");

async function openDay(date) {
  if (!mayLeaveEditor()) return;
  toggleEditor(false);
  view.date = date;
  if (view.plan.days.some((day) => day.date === date)) render();
  await attempt(refresh);
}

async function attempt(action) {
  try {
    await action();
  } catch (error) {
    say(error.message, true);
  }
}

function showLogin() {
  localStorage.removeItem(TOKEN_KEY);
  $("planner").hidden = true;
  $("login").hidden = false;
}

async function begin() {
  // A link may carry the token in its fragment, which browsers do not send to the server.
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
    history.replaceState(null, "", location.pathname);
  }
  if (!localStorage.getItem(TOKEN_KEY)) return showLogin();
  await refresh();
  $("login").hidden = true;
  $("planner").hidden = false;
}

function connectControls() {
  $("login").onsubmit = (event) => {
    event.preventDefault();
    localStorage.setItem(TOKEN_KEY, $("token").value.trim());
    attempt(begin);
  };
  for (const form of document.querySelectorAll("form.add")) {
    form.onsubmit = async (event) => {
      event.preventDefault();
      const { text, kind } = form.elements;
      const date = form.dataset.list === "inbox" ? "inbox" : view.date;
      if (await act("add_items", { date, [kind?.value ?? "tasks"]: [text.value] })) text.value = "";
    };
  }
  $("previous-week").onclick = () => openDay(shiftDate(view.date, -7));
  $("next-week").onclick = () => openDay(shiftDate(view.date, 7));
  $("plan-day").onclick = () =>
    act("plan_day", { date: view.date }, ({ placed, left }) =>
      [
        placed.length ? `Planned ${placed.length}` : "Nothing to plan",
        ...left.map(({ task, reason }) => `${task}: ${reason}`),
      ].join(" · "),
    );
  $("carry-over").onclick = () => act("carry_over", { to: view.date });
  $("repeat-week").onclick = () => act("repeat_week", { week: view.date });
  $("undo").onclick = () =>
    act("undo", { change_id: view.plan.last_change.id }, ({ undone }) => `Undone: ${undone}`);
  $("edit").onclick = () => {
    if (!view.editing) openEditor();
    else if (mayLeaveEditor()) toggleEditor(false);
  };
  $("editor-cancel").onclick = () => mayLeaveEditor() && toggleEditor(false);
  $("editor").onsubmit = (event) => {
    event.preventDefault();
    attempt(saveEditor);
  };
  window.onbeforeunload = (event) => {
    if (hasUnsavedText()) event.preventDefault();
  };
  setInterval(() => {
    if (view.plan && !document.hidden) attempt(refresh);
  }, REFRESH_MS);
}

/**
 * Starts the page. The demo passes its own `send` and token; the returned `refresh` lets it show
 * changes made by its MCP console without waiting for the next poll.
 */
export function start(options = {}) {
  if (options.send) send = options.send;
  if (options.token) localStorage.setItem(TOKEN_KEY, options.token);
  connectControls();
  attempt(begin);
  return { refresh: () => attempt(refresh) };
}
