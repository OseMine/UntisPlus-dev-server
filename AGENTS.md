## Engram (Local Knowledge Graph)

This project has a knowledge graph at **.engram/** (built with `@sentropic/engram`).

**Always use the local graph** — it's faster, works offline, and has your exact code.

### Rules
- When **.engram/graph.json** exists, use it before grep/search for codebase questions
- After modifying code, run: `npx engram update . --no-description --no-label`
- Read **.engram/GRAPH_REPORT.md** for architecture overview (god nodes, bridges, gaps)
- **.engram/** is gitignored (global gitignore)

### Quick Commands
```bash
npx engram update . --no-description --no-label  # Fast AST-only update
npx engram query "how does X work?"              # Query the graph
npx engram def SymbolName                        # Find definition
npx engram callers SymbolName                    # Find callers
```

### In OpenCode
- Engram MCP server (`engram`) is configured globally
- Co-Engram plugin (`@co-engram/opencode`) provides memory tools
- Graphify skill uses local `.engram/` per AGENTS.md rules