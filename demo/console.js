import { formatDate } from "../public/lib/dates.js";

/**
 * The other side of the demo: buttons that send MCP requests to the Worker running in this tab,
 * the same JSON-RPC an MCP client sends over HTTP, and a log of what went over the wire.
 */

const PROTOCOL_VERSION = "2025-11-25";
const LOG_LIMIT = 30;
const NEW_TASKS = [
  "Water the plants ~10m",
  "Book a haircut ~20m",
  "Read chapter 4 ~45m",
  "Fix the bike light ~30m",
  "Write to the study group ~15m",
];

export function createMcpClient({ send, token }) {
  let id = 0;
  async function request(method, params) {
    const body = { jsonrpc: "2.0", id: ++id, method, params };
    const response = await send("/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": PROTOCOL_VERSION,
      },
      body: JSON.stringify(body),
    });
    const answer = parseMessage(await response.text(), response.headers.get("content-type"));
    return { request: body, status: response.status, answer };
  }

  return {
    async listTools() {
      const { answer } = await request("tools/list", {});
      return answer.result.tools;
    },
    async callTool(name, args) {
      const exchange = await request("tools/call", { name, arguments: args });
      const { result, error } = exchange.answer;
      const isError = !result || result.isError === true;
      const text = result ? result.content[0].text : error.message;
      return { ...exchange, isError, value: isError ? text : JSON.parse(text) };
    },
  };
}

/** A tool call is answered with one JSON-RPC message, as plain JSON or as one server-sent event. */
export function parseMessage(body, contentType) {
  if (contentType?.startsWith("application/json")) return JSON.parse(body);
  const data = body
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");
  return JSON.parse(data);
}

/**
 * Each scenario is what an MCP client would do for one request from its user: read first when it
 * needs to know what is there, then change something. Every call is logged on its own.
 */
export function scenarios(callTool, log) {
  let added = 0;
  const call = async (name, args, explain) => {
    const outcome = await callTool(name, args);
    log(name, outcome, outcome.isError ? outcome.value : explain(outcome.value));
    return outcome;
  };
  const readToday = () =>
    call("get_plan", {}, (plan) => {
      const day = plan.days[0];
      const open = day.markdown.split("\n").filter((line) => /^\s*[-*+] \[ \]/.test(line));
      const free = day.free.join(", ") || "none";
      return `Read ${formatDate(day.date)}, version ${day.version}: ${count(open.length, "open task")}, free time ${free}.`;
    });

  return {
    read: readToday,

    async add() {
      const { value: plan } = await readToday();
      const task = NEW_TASKS[added++ % NEW_TASKS.length];
      await call("add_items", { date: plan.today, tasks: [task] }, ({ change }) => change.summary);
    },

    plan: () =>
      call("plan_day", {}, ({ placed, left }) =>
        [
          placed.length
            ? `Placed ${placed.map(({ task, time }) => `${task} at ${time}`).join(", ")}.`
            : "Nothing new to place.",
          left.length
            ? `Left out: ${left.map(({ task, reason }) => `${task} (${reason})`).join(", ")}.`
            : "",
        ]
          .join(" ")
          .trim(),
      ),

    async complete() {
      const { value: plan } = await readToday();
      const day = plan.days[0];
      const lines = day.markdown.split("\n");
      const line = lines.findIndex((text) => /^[-*+] \[ \] /.test(text));
      if (line === -1) return log("update_task", null, "No open task left today.");
      const task = lines[line].replace(/^[-*+] \[ \] /, "").trimEnd();
      await call(
        "update_task",
        { date: day.date, task, line, done: true },
        ({ change }) =>
          `${change.summary}. The task was found by its text; the line only breaks ties.`,
      );
    },

    carryOver: () =>
      call("carry_over", {}, ({ change }) =>
        change ? `${change.summary}. Old times became estimates again.` : "Nothing to carry.",
      ),

    async staleWrite() {
      const { value: plan } = await readToday();
      const day = plan.days[0];
      const outcome = await callTool("write_day", {
        date: day.date,
        markdown: `${day.markdown}\nWritten from an old copy.`,
        version: day.version - 1,
      });
      log(
        "write_day",
        outcome,
        outcome.isError
          ? `Refused, nothing changed: the text was based on version ${day.version - 1}, and the day has changed since. Over HTTP this answer is a 409. The client has to read the day again and redo its edit.`
          : "Written.",
      );
    },

    async undo() {
      const { value: plan } = await readToday();
      if (!plan.last_change) return log("undo", null, "There is nothing to undo.");
      await call(
        "undo",
        { change_id: plan.last_change.id },
        ({ undone }) => `Undone: ${undone}. The page shows the state from before it.`,
      );
    },
  };
}

/** Wires the console in the page. `onChange` redraws the planner after a request. */
export function connectConsole({ send, token, onChange }) {
  const list = document.getElementById("console-log");
  const log = (tool, outcome, says) => {
    const entry = document.createElement("li");
    entry.className = outcome?.isError ? "refused" : "accepted";
    const head = document.createElement("p");
    head.className = "entry-head";
    const name = document.createElement("code");
    name.textContent = tool;
    const verdict = document.createElement("span");
    verdict.textContent = !outcome ? "not sent" : outcome.isError ? "refused" : "done";
    head.append(name, verdict);
    const text = document.createElement("p");
    text.textContent = says;
    entry.append(head, text);
    if (outcome) entry.append(wire(outcome));
    list.prepend(entry);
    while (list.children.length > LOG_LIMIT) list.lastElementChild.remove();
  };
  const client = createMcpClient({ send, token });
  const run = scenarios(client.callTool, log);
  connectAnyCall(client, log, onChange);

  for (const button of document.querySelectorAll("#console [data-scenario]")) {
    button.onclick = async () => {
      button.disabled = true;
      try {
        await run[button.dataset.scenario]();
      } catch (error) {
        log(button.dataset.scenario, null, `Failed: ${error.message}`);
      } finally {
        button.disabled = false;
        await onChange();
      }
    };
  }
}

/** Arguments to start from for each tool; the text field can be edited before sending. */
const EXAMPLES = {
  get_plan: { days: 3 },
  add_items: { date: "TODAY", tasks: ["Call the bank ~15m"], events: ["18:00-19:00 Yoga"] },
  update_task: { date: "TODAY", task: "Call grandma", move_to: "inbox" },
  delete_task: { date: "TODAY", task: "Call grandma" },
  plan_day: { start: "13:00", end: "18:00" },
  carry_over: {},
  repeat_week: {},
  write_day: { date: "TODAY", markdown: "- [ ] Only this", version: 1 },
  undo: { change_id: 1 },
};

/** A form for any tool with any arguments, to see the schemas and the refusals for yourself. */
function connectAnyCall(client, log, onChange) {
  const panel = document.getElementById("any-call");
  const tool = document.getElementById("any-tool");
  const description = document.getElementById("any-description");
  const args = document.getElementById("any-arguments");
  let tools = [];
  let today = "";

  const showExample = () => {
    const chosen = tools.find(({ name }) => name === tool.value);
    description.textContent = chosen.description;
    const example = JSON.stringify(EXAMPLES[chosen.name] ?? {}, null, 2);
    args.value = example.replaceAll('"TODAY"', JSON.stringify(today));
  };

  panel.ontoggle = async () => {
    if (!panel.open || tools.length) return;
    const [list, { value: plan }] = await Promise.all([
      client.listTools(),
      client.callTool("get_plan", {}),
    ]);
    tools = list;
    today = plan.today;
    tool.replaceChildren(...tools.map(({ name }) => new Option(name, name)));
    showExample();
  };
  tool.onchange = showExample;

  document.getElementById("any-form").onsubmit = async (event) => {
    event.preventDefault();
    let parsed;
    try {
      parsed = JSON.parse(args.value);
    } catch {
      return log(tool.value, null, "The arguments are not valid JSON.");
    }
    const outcome = await client.callTool(tool.value, parsed);
    const says = outcome.isError ? outcome.value : (outcome.value.change?.summary ?? "Answered.");
    log(tool.value, outcome, says);
    await onChange();
  };
}

function wire({ request, status, answer, value }) {
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Request and answer";
  const sent = document.createElement("pre");
  sent.textContent = `POST /mcp\n${JSON.stringify(request, null, 2)}`;
  const received = document.createElement("pre");
  received.textContent = `${status}\n${JSON.stringify(answer, null, 2)}`;
  const text = document.createElement("pre");
  text.textContent = `content[0].text, parsed:\n${JSON.stringify(value, null, 2)}`;
  details.append(summary, sent, received, text);
  return details;
}

function count(number, noun) {
  return `${number} ${noun}${number === 1 ? "" : "s"}`;
}
