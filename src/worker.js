import { z } from "zod";
import { wallClock } from "../public/lib/dates.js";
import { commands } from "./commands.js";
import { invalid, PlannerError } from "./errors.js";
import { handleMcp } from "./mcp.js";

const MAX_BODY_BYTES = 256 * 1024;

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof PlannerError) return failure(error.status, error.message);
      console.error(error);
      return failure(500, "Internal error");
    }
  },
};

/** Files from public/ are served before the Worker runs, so only two kinds of paths get here. */
async function route(request, env) {
  const url = new URL(request.url);
  const command = url.pathname.match(/^\/api\/(\w+)$/)?.[1];
  const isMcp = url.pathname === "/mcp";
  if (!isMcp && !Object.hasOwn(commands, command ?? "")) return failure(404, "Not found");

  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return failure(403, "Requests from other sites are refused");
  if (!env.API_TOKEN) return failure(500, "API_TOKEN is not set");
  if (!(await isAuthorized(request, env.API_TOKEN))) return failure(401, "Wrong or missing token");

  const context = {
    db: env.DB,
    actor: isMcp ? "mcp" : "web",
    now: wallClock(env.TIMEZONE),
    dayStart: env.DAY_START,
    dayEnd: env.DAY_END,
  };
  if (isMcp) return handleMcp(request, context, MAX_BODY_BYTES);

  if (request.method !== "POST") return failure(405, "Use POST");
  const input = commands[command].input.safeParse(await readJson(request));
  if (!input.success) return failure(400, z.prettifyError(input.error));
  return json(200, await commands[command].run(input.data, context));
}

/** Comparing digests takes the same time wherever the first wrong character is. */
async function isAuthorized(request, token) {
  const given = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1] ?? "";
  const [a, b] = await Promise.all([given, token].map(sha256));
  return crypto.subtle.timingSafeEqual(a, b);
}

function sha256(text) {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
}

async function readJson(request) {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    throw new PlannerError(413, "The request is too large");
  }
  try {
    return await request.json();
  } catch {
    throw invalid("The request body must be JSON");
  }
}

function json(status, body) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

const failure = (status, error) => json(status, { error });
