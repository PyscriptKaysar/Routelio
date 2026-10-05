# Pi Agent Service

Tool-enabled AI agent runtime for Routelio.

## Architecture

- **Entry Point**: `src/index.ts` - JSON-RPC communication via stdin/stdout
- **Agent Runtime**: `src/agent.ts` - Pi Agent with DeepSeek-V3.2
- **Bridge**: `src/bridge.ts` - Protocol handling between Tauri and Node.js
- **Tools**: `src/tools/` - Tool implementations with TypeBox schemas

## Tools

### Phase 1: Screen Context
- `get_screen_context` - Query latest UIA tree from SQLite database

### Phase 2: Memory (planned)
- `search_memory` - Hybrid search (vector + FTS5)
- `recall_similar` - Find similar past interactions

### Phase 3: Actions (planned)
- `click_element` - Click UI element by selector
- `type_text` - Type text into focused element

## Development

```bash
# Install dependencies
npm install

# Run in dev mode with hot reload
npm run dev

# Build for production
npm run build

# Run production build
npm start
```

## Communication Protocol

JSON-RPC 2.0 over stdin/stdout:

**Request** (Tauri → Pi Agent):
```json
{
  "jsonrpc": "2.0",
  "id": "unique-id",
  "method": "chat",
  "params": {
    "message": "What's on my screen?",
    "conversationId": "conv-123"
  }
}
```

**Response** (Pi Agent → Tauri):
```json
{
  "jsonrpc": "2.0",
  "id": "unique-id",
  "result": {
    "message": "You have a Routelio window with a chat button at [1474,31]...",
    "toolCalls": [...]
  }
}
```

**Event** (Pi Agent → Tauri):
```json
{
  "jsonrpc": "2.0",
  "method": "event",
  "params": {
    "type": "tool_call",
    "data": {"tool": "get_screen_context", "status": "running"}
  }
}
```
