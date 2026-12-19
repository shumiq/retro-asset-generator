#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { assetTools } from "./tools.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.resolve(here, "../package.json"), "utf8")) as {
  name: string;
  version: string;
};

const tools = assetTools(path.resolve(here, "../skills"));

const server = new Server(
  { name: pkg.name, version: pkg.version },
  {
    capabilities: { tools: {} },
    instructions:
      "Retro pixel-art asset generator: PNG sprites and WAV sound effects from JSON specs. " +
      "Call get_guide first (then read the relevant guide), create one spec file per asset at specs/assets/<category>/<name>.json, " +
      "call validate_asset, then generate_asset (or generate_sprite / generate_sfx for one entry), and mark the spec status done. " +
      "Call list_conventions for palette, grids, naming, categories and spec rules.",
  },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.input,
  })),
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const tool = tools.find((entry) => entry.name === request.params.name);
  if (!tool) {
    return {
      content: [{ type: "text", text: `Unknown tool: ${request.params.name}` }],
      isError: true,
    };
  }
  try {
    const result = await tool.execute(request.params.arguments ?? {});
    return { content: [{ type: "text", text: JSON.stringify(result) }] };
  } catch (err) {
    return {
      content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
      isError: true,
    };
  }
});

process.stdin.on("end", () => process.exit(0));
process.stdin.on("close", () => process.exit(0));

await server.connect(new StdioServerTransport());
