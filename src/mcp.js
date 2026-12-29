import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { commands } from "./commands.js";
import { PlannerError } from "./errors.js";

/** Exposes every planner command as an MCP tool. */
export function handleMcp(request, context, maxRequestBodySize) {
  const handler = createMcpHandler(() => createServer(context), { maxRequestBodySize });
  return handler.fetch(request);
}

function createServer(context) {
  const server = new McpServer({ name: "task-planner", version: "1.0.0" });
  for (const [name, command] of Object.entries(commands)) {
    const { description, input, readOnly = false, destructive = false } = command;
    server.registerTool(
      name,
      {
        description,
        inputSchema: input,
        annotations: {
          readOnlyHint: readOnly,
          destructiveHint: destructive,
          openWorldHint: false,
        },
      },
      (args) => callTool(name, args, context),
    );
  }
  return server;
}

async function callTool(name, args, context) {
  try {
    return textResult(JSON.stringify(await commands[name].run(args, context)));
  } catch (error) {
    if (error instanceof PlannerError) return { ...textResult(error.message), isError: true };
    console.error(name, error);
    return { ...textResult("Internal error"), isError: true };
  }
}

const textResult = (text) => ({ content: [{ type: "text", text }] });
