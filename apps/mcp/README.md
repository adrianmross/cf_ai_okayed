# @okayed/mcp

An MCP server that lets an agent ask your [okayed](https://github.com/adrianmross/okayed) before it acts. The agent
sees what it may do and never holds a credential.

```json
{
  "mcpServers": {
    "okayed": {
      "command": "npx",
      "args": ["-y", "@okayed/mcp"],
      "env": { "OKAYED_API": "https://okayed.example.com", "OKAYED_USER": "<user id>", "OKAYED_TOKEN": "agt_…" }
    }
  }
}
```

If your client supports remote MCP servers, add `https://<your okayed>/mcp` instead and skip the token.
