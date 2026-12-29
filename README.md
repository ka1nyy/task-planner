# Task Planner

[![CI](https://github.com/ka1nyy/task-planner/actions/workflows/ci.yml/badge.svg)](https://github.com/ka1nyy/task-planner/actions/workflows/ci.yml)
![Cloudflare Workers + D1](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-f38020)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

Task Planner is a day planner where every day is a Markdown document, edited by you in the browser and by any [MCP](https://modelcontextprotocol.io) client at the same time, without either side silently overwriting the other.

**[Open the live demo](https://ka1nyy.github.io/task-planner/)**: the real Worker code runs in your browser tab on SQLite compiled to WebAssembly. No account, and nothing is sent anywhere.

_Планировщик дня, где каждый день — это Markdown: его одновременно правят человек в браузере и программы по MCP, и правки не затирают друг друга._

![The demo: the planner on the left, an MCP client on the right planning the day, completing a task, carrying one over and having a stale write refused](docs/demo.gif)

The right column of the demo plays an MCP client. Each button sends the JSON-RPC request a client would send to `/mcp`, and the page on the left redraws from the same database. In the recording the client plans the day, completes a task by its text, carries over yesterday's unfinished task, tries to save a copy of the day that is one version old, which is refused, and finally undoes the newest change. Below the buttons, a form sends any of the nine tools with any arguments, so you can read the schemas and see the refusals yourself.

## Try it locally

You need Node.js 22.19 or newer. No account and no keys.

```bash
git clone https://github.com/ka1nyy/task-planner && cd task-planner
npm install
npm run demo
```

Open <http://localhost:8787/#token=demo>. The made-up week is created again on every start. `PORT=8800 npm run demo` uses another port.

Any MCP client that can send a header can connect: the address is `http://localhost:8787/mcp` and the header is `Authorization: Bearer demo`. Without a client, the same request looks like this:

```bash
curl http://localhost:8787/mcp \
  -H "Authorization: Bearer demo" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "MCP-Protocol-Version: 2025-11-25" \
  -d '{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "plan_day", "arguments": {}}}'
```

The tool result is JSON inside the answer's text. On the demo day it was:

```json
{
  "change": { "id": 1, "summary": "Planned 4 tasks on Wed 30 Dec" },
  "placed": [
    { "task": "Essay on indexes", "time": "10:30-12:00" },
    { "task": "Reply to the landlord", "time": "12:00-12:15" },
    { "task": "Prepare slides for Thursday", "time": "12:15-13:15" },
    { "task": "Buy groceries", "time": "13:15-13:55" }
  ],
  "left": [{ "task": "Call grandma", "reason": "no estimate" }]
}
```

The page refreshes every ten seconds, lights up the lines an MCP client has just changed and shows who made the last change, with an Undo button.

## Deploy your own

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ka1nyy/task-planner)

The button copies the repository to your GitHub account, creates the Worker and a D1 database, and asks for `API_TOKEN`, the password for the page and for MCP clients (see [`.dev.vars.example`](.dev.vars.example)). Every deploy runs `npm run deploy`, which applies new database migrations before it uploads the code. Workers, D1 and static files all have a free plan.

From the command line:

```bash
npx wrangler login
npx wrangler deploy                 # the first deploy creates the D1 database
npm run db:migrate
npx wrangler secret put API_TOKEN   # a long random string, for example from: openssl rand -hex 32
```

After that, `npm run deploy` does both steps. Set `TIMEZONE` in [`wrangler.toml`](wrangler.toml) to yours: it decides what "today" is. `DAY_START` and `DAY_END` limit when tasks are planned. Until `API_TOKEN` is set, every request is refused.

## The format

```markdown
- 09:00-10:30 Algorithms
- [ ] !! Essay on indexes ~3h
  - [x] outline
- [ ] 18:00 Gym

Anything else is a note.
```

| You write                         | It means                                                             |
| --------------------------------- | -------------------------------------------------------------------- |
| a line that starts with a time    | an **event**. It happens whether you are ready or not                |
| a checkbox                        | a **task**. It waits for you                                         |
| `!` or `!!` in front              | priority                                                             |
| `~45m`, `~3h` or `~1h30m`         | an estimate. "Plan my day" turns it into a time, such as 14:00-15:30 |
| deeper lines below a task         | belong to the task and move with it                                  |
| anything else, and code in fences | a note. It is kept as it is                                          |

The difference between events and tasks drives the other two buttons. **Carry over** brings unfinished tasks from the last 14 days to the open day and turns their old times back into estimates. **Repeat week** copies events, such as a class timetable, to the next week.

## How a day is planned

"Plan my day" gives a time to every open task that has an estimate and no time yet:

1. Important tasks first, then short ones, each into the earliest free gap that holds it.
2. A task of 90 minutes or more that fits in no gap is split over the earliest gaps, in parts of at least 30 minutes. The parts become tasks of their own, `Essay (1/2)` and `Essay (2/2)`, and the subtasks stay under the first.
3. Events and tasks that already have a time are never moved. Everything left out comes with a reason: `no estimate` or `does not fit`.

Each rule can be checked by hand, so you can always tell why a task landed where it did. Splitting was added because it measurably fills more of the day. [`scripts/measure-planner.js`](scripts/measure-planner.js) makes up 2,000 days with random events and tasks (fixed seed), plans each with and without splitting, and compares both with an exhaustive search over every way to put the same tasks, whole, into the same gaps:

```console
$ node scripts/measure-planner.js
2000 random days, seed 20261230. Percentages are of the best whole-task packing.

                              tasks placed      minutes placed
whole tasks only              9573 (97.3%)      493815 (89.9%)
split from 90 min (current)   9772 (99.3%)      537805 (97.9%)
best whole-task packing       9838              549595

367 tasks were split, into 2.2 parts on average.
```

With splitting, 9% more planned minutes and 2% more tasks fit. The exhaustive search ignores priority, so it is an upper bound rather than a plan anyone would want. The numbers depend on the made-up mix of days: one to five events, three to eight tasks of 10 minutes to 3 hours. Two other ideas were tried and not adopted: putting each task into the smallest gap that holds it, because an urgent task could then land at 20:30 when 09:00 was free, and moving a placed task to make room for one that did not fit, because a plan that rearranges itself is harder to predict.

## Engineering decisions

**A task is addressed by its text, not by its position.** A client reads the day, takes half a minute to decide, then says "complete `Buy milk`". By then you may have added three lines above it. The server finds the task by its exact text in the current document. The line number is only used to choose between identical tasks. If the text is gone or ambiguous, the caller gets a 409 that says what to do, and nothing changes. So edits to different tasks never conflict, and edits to the same task never guess.

**The database rejects stale writes, not the application.** Each document has a version. A trigger aborts any update that does not raise it by exactly one, and D1 then rolls back the whole batch. Moving a task between two days is therefore all or nothing, even if two clients move it at the same moment. The server retries on the fresh document up to five times. Locks were not needed, and Durable Objects would add a second storage model for one user.

**One command table, two doors.** The nine commands in [`commands.js`](src/commands.js) are both the web API and the MCP tools, with one zod schema each. The page can do nothing that an MCP client cannot, and there is no second set of rules to keep in sync.

**Undo instead of confirmations.** Every change stores the previous text of the documents it touched, in the same transaction. Asking "are you sure?" does not help when the one acting is a program. Only the newest change can be undone, so the result is always a state you have already seen.

**The official MCP SDK, not a hand-written endpoint.** MCP has two incompatible generations: with a handshake (up to 2025-11-25) and stateless (2026-07-28). The SDK serves both from one definition. It is most of the bundle, which is 231 KiB gzipped.

**The demo runs the Worker, not a mock-up of it.** [`scripts/build-demo.js`](scripts/build-demo.js) bundles `src/worker.js` for the browser, and [`demo/d1.js`](demo/d1.js) implements the few D1 methods the store uses on top of [sql.js](https://github.com/sql-js/sql.js). The schema, the trigger, the retries and undo are the same code as in production. The database file is saved to `localStorage` after every write, so the demo survives a reload; it starts a fresh week when the week is over, or when the saved file cannot be read. Each time the page is opened, the demo picks a fixed-offset time zone where it is late morning, so that "Plan my day" has most of a day left to plan. The whole page is 1.4 MiB, most of it SQLite and the MCP SDK, and a Content Security Policy keeps it from loading anything from, or sending anything to, another site.

**Tests run on the real runtime.** `npm test` builds the bundle that would be deployed and runs it in workerd with a local D1, driven by the official MCP client. There is no fake database, so the trigger and the rollback are tested too. The demo's engine is tested in Node.js on the same sql.js build the page uses.

```mermaid
flowchart LR
    B[Browser] -- "POST /api/command" --> C
    A[MCP client] -- "MCP /mcp" --> C
    subgraph Worker
        C[commands.js<br/>validate, find, edit] --> S[store.js<br/>read, edit, commit or retry]
    end
    S --> D[(D1<br/>documents, changes)]
    L[public/lib<br/>Markdown parser, scheduler] -.-> B
    L -.-> C
```

The parser and the scheduler in [`public/lib`](public/lib) run in both the browser and the Worker, without a build step for the page.

![A planned day with a refused write from an old copy, explained in the MCP client's log](docs/planner.png)

## Commands

| Command       |                                                                      |
| ------------- | -------------------------------------------------------------------- |
| `get_plan`    | up to 14 days and the inbox as Markdown, with free time and overlaps |
| `add_items`   | add tasks and events                                                 |
| `update_task` | complete, reopen, reword or move a task                              |
| `delete_task` | delete a task and what is under it                                   |
| `plan_day`    | fit tasks with estimates into free time                              |
| `carry_over`  | bring unfinished tasks to a day                                      |
| `repeat_week` | copy a week's events to the next week                                |
| `write_day`   | replace a whole document, only if it is still the version you read   |
| `undo`        | undo the newest change                                               |

```bash
curl http://localhost:8787/api/add_items \
  -H "Authorization: Bearer demo" \
  -d '{"date": "inbox", "tasks": ["Water the plants ~10m"]}'
```

## Development

```bash
npm test                  # builds the Worker and runs every test
npm run lint
npm run build:demo        # writes the demo page to site/
python3 -m http.server -d site 8000
```

The demo page is published to GitHub Pages by [`.github/workflows/pages.yml`](.github/workflows/pages.yml) on every push to `main`.

## Similar projects

| Project                                                                                     | How it differs                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [obsidian-day-planner](https://github.com/ivan-lednev/obsidian-day-planner)                 | The best-known planner on Markdown lists, and richer: drag and drop, calendars, time tracking. It lives inside Obsidian. The `- [ ] 10:00 - 10:30 Task` lines from its README work here too |
| [mutker/mcp-todo-server](https://github.com/mutker/mcp-todo-server)                         | An MCP server for `TODO.md` files in a code repository, edited by line ranges. No calendar and no page for a person                                                                         |
| [chenjiahui-offical/mcp-todo-server](https://github.com/chenjiahui-offical/mcp-todo-server) | Also Workers and D1, with several users and email reminders. Tasks are database rows, and only MCP clients have an interface                                                                |

## Limitations

- One user, one token. Clients that support only OAuth cannot connect.
- No reminders, no calendar sync and no recurring tasks. Only events repeat, and only when you ask.
- Splitting assumes a long task can be done in sittings. To keep one whole, give it a time yourself.
- An event that runs past midnight blocks time on its first day only.
- Two people rewriting the same day in the Markdown editor have to merge by hand. The editor shows the other version and waits.
- Only the last 100 changes can be undone, one at a time.
- The page itself has no automated tests. Its parser, scheduler, layout and the demo's engine do, and the rest was checked by hand in Chrome, at 375 px and on a desktop, in light and dark.
- Each demo tab has its own copy of the database. Two tabs do not see each other's changes, and on reload the one that saved last wins.
- The Deploy to Cloudflare button and the automatic creation of the D1 database were checked with `wrangler deploy --dry-run` only, not with a real account.

## License

[MIT](LICENSE). The demo page bundles [zod](https://github.com/colinhacks/zod) (MIT), the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) and [@opentelemetry/api](https://github.com/open-telemetry/opentelemetry-js) (both Apache-2.0), and [sql.js](https://github.com/sql-js/sql.js) (MIT); `npm run build:demo` writes their licences to `site/LICENSES.txt`.
