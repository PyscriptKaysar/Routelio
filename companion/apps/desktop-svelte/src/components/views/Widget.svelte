<script lang="ts">
  import { onMount } from 'svelte';
  import { clsx } from 'clsx';
  import { Loader2, Save, Sparkles, Play, StopCircle, Bot } from 'lucide-svelte';
  import {
    getLlmSettings,
    setLlmSettings,
    chatWithContext,
    getMemorySyncStatus,
    getAgentStatus,
    startAgent,
    stopAgent,
    agentChat,
    type LlmSettings,
    type ChatWithContextResponse,
    type MemorySyncStatus,
    type AgentStatus,
    type AgentChatResponse,
  } from '../../lib/tauri';

  const { isDarkMode = true } = $props<{
    isDarkMode?: boolean;
  }>();

  let isLoading = $state(true);
  let isSaving = $state(false);
  let errorMessage = $state<string | null>(null);
  let successMessage = $state<string | null>(null);

  let settings = $state<LlmSettings>({
    provider: 'openai',
    base_url: 'https://api.openai.com/v1',
    api_key: '',
    model: 'gpt-4o-mini',
    embedding_model: 'text-embedding-3-small',
    temperature: 0.2,
    max_context_chars: 12000,
  });

  let syncStatus = $state<MemorySyncStatus>({
    running: false,
    last_sync_at: null,
    last_frame_id: 0,
    last_rows_synced: 0,
    rows_scanned: 0,
    rows_kept: 0,
    rows_dropped_noise: 0,
    rows_dropped_duplicate: 0,
    vector_index_state: 'not_ready',
    engine_binary_path: null,
    engine_binary_mtime: null,
    schema_state: 'unknown',
    last_error: null,
  });
  let syncStatusError = $state<string | null>(null);
  let syncPoll: ReturnType<typeof setInterval> | null = null;

  let testPrompt = $state('');
  let response = $state<ChatWithContextResponse | null>(null);
  let isSending = $state(false);
  let sendError = $state<string | null>(null);
  let timeRangeMinutes = $state(120);

  // Pi Agent test state
  let agentStatus = $state<AgentStatus>({ state: 'idle', last_update: 0, port: null, error: null });
  let agentPrompt = $state('');
  let agentResponse = $state<AgentChatResponse | null>(null);
  let isAgentSending = $state(false);
  let agentError = $state<string | null>(null);
  let isAgentStarting = $state(false);
  let isAgentStopping = $state(false);

  onMount(() => {
    void initializeView();
    return () => {
      if (syncPoll) {
        clearInterval(syncPoll);
        syncPoll = null;
      }
    };
  });

  async function initializeView() {
    try {
      settings = await getLlmSettings();
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : 'Failed to load LLM settings';
    } finally {
      isLoading = false;
    }

    await refreshSyncStatus();
    syncPoll = setInterval(() => {
      void refreshSyncStatus();
    }, 3000);

    // Get initial agent status
    await refreshAgentStatus();
  }

  async function refreshAgentStatus() {
    try {
      agentStatus = await getAgentStatus();
    } catch (error) {
      console.error('Failed to get agent status:', error);
    }
  }

  async function refreshSyncStatus() {
    try {
      syncStatus = await getMemorySyncStatus();
      syncStatusError = null;
    } catch (error) {
      syncStatusError = error instanceof Error ? error.message : 'Failed to read memory sync status';
    }
  }

  async function handleSave() {
    errorMessage = null;
    successMessage = null;
    isSaving = true;
    try {
      settings = await setLlmSettings(settings);
      successMessage = 'Settings saved.';
      setTimeout(() => {
        successMessage = null;
      }, 2000);
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : 'Failed to save settings';
    } finally {
      isSaving = false;
    }
  }

  async function handleSend() {
    if (!testPrompt.trim()) return;
    sendError = null;
    response = null;
    isSending = true;
    try {
      response = await chatWithContext({
        question: testPrompt.trim(),
        time_range_minutes: timeRangeMinutes,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendError = message || 'Failed to call chat_with_context';
    } finally {
      isSending = false;
    }
  }

  async function handleStartAgent() {
    isAgentStarting = true;
    agentError = null;
    try {
      agentStatus = await startAgent();
      if (agentStatus.error) {
        agentError = agentStatus.error;
      }
    } catch (error) {
      agentError = error instanceof Error ? error.message : 'Failed to start agent';
    } finally {
      isAgentStarting = false;
    }
  }

  async function handleStopAgent() {
    isAgentStopping = true;
    agentError = null;
    try {
      agentStatus = await stopAgent();
    } catch (error) {
      agentError = error instanceof Error ? error.message : 'Failed to stop agent';
    } finally {
      isAgentStopping = false;
    }
  }

  async function handleAgentSend() {
    if (!agentPrompt.trim()) return;
    agentError = null;
    agentResponse = null;
    isAgentSending = true;
    try {
      agentResponse = await agentChat(agentPrompt.trim());
    } catch (error) {
      agentError = error instanceof Error ? error.message : 'Failed to send message to agent';
    } finally {
      isAgentSending = false;
    }
  }

  function updateNumberField(field: 'temperature' | 'max_context_chars', value: string) {
    const parsed = Number(value);
    settings = {
      ...settings,
      [field]: Number.isFinite(parsed) ? parsed : 0,
    };
  }

  function formatTime(value: string | null): string {
    if (!value) return 'Never';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value;
    return parsed.toLocaleTimeString();
  }
</script>

<div class="flex flex-col h-full w-full max-w-5xl mx-auto px-6 py-6 gap-6 overflow-y-auto">
  <div class="flex items-center justify-between">
    <div>
      <h1 class={clsx("text-xl font-semibold tracking-tight", isDarkMode ? "text-neutral-100" : "text-neutral-900")}>
        Memory Chat Test Console
      </h1>
      <p class={clsx("text-xs mt-1", isDarkMode ? "text-neutral-500" : "text-neutral-500")}>
        Chat-first test surface with direct SQLite memory queries while the engine runs.
      </p>
    </div>
  </div>

  <div class={clsx(
    "rounded-xl border px-4 py-3 text-xs flex flex-wrap items-center gap-3",
    isDarkMode ? "bg-neutral-950/70 border-white/10 text-neutral-300" : "bg-white border-neutral-200 text-neutral-700"
  )}>
    <span class={clsx(
      "inline-flex items-center rounded-md px-2 py-1 text-[11px] font-semibold",
      syncStatus.running
        ? (isDarkMode ? "bg-emerald-500/20 text-emerald-300" : "bg-emerald-100 text-emerald-700")
        : (isDarkMode ? "bg-neutral-800 text-neutral-300" : "bg-neutral-100 text-neutral-700")
    )}>
      {syncStatus.running ? 'Sync Running' : 'Sync Idle'}
    </span>
    <span>Last Sync: {formatTime(syncStatus.last_sync_at)}</span>
    <span>Watermark Frame: {syncStatus.last_frame_id}</span>
    <span>Last Rows Synced: {syncStatus.last_rows_synced}</span>
    <span>Scanned: {syncStatus.rows_scanned}</span>
    <span>Kept: {syncStatus.rows_kept}</span>
    <span>Dropped Noise: {syncStatus.rows_dropped_noise}</span>
    <span>Dropped Dup: {syncStatus.rows_dropped_duplicate}</span>
    <span>Vector Index: {syncStatus.vector_index_state}</span>
    <span>Schema: {syncStatus.schema_state}</span>
    {#if syncStatus.engine_binary_path}
      <span class="max-w-[380px] truncate">Engine: {syncStatus.engine_binary_path}</span>
    {/if}
    {#if syncStatus.last_error}
      <span class="text-red-500">Sync Error: {syncStatus.last_error}</span>
    {/if}
    {#if syncStatusError}
      <span class="text-red-500">Status Error: {syncStatusError}</span>
    {/if}
  </div>

  <!-- Pi Agent Test Section -->
  <div class={clsx(
    "rounded-2xl border p-6 space-y-4 shadow-sm",
    isDarkMode ? "bg-neutral-950/70 border-white/10" : "bg-white border-neutral-200"
  )}>
    <div class="flex items-center justify-between">
      <div>
        <h2 class={clsx("text-sm font-semibold flex items-center gap-2", isDarkMode ? "text-neutral-100" : "text-neutral-900")}>
          <Bot class="w-4 h-4" />
          Pi Agent Service (Tool-Enabled AI)
        </h2>
        <p class={clsx("text-xs mt-1", isDarkMode ? "text-neutral-500" : "text-neutral-500")}>
          Test the Pi Agent service with tool framework (DeepSeek-V3.2 + get_screen_context tool)
        </p>
      </div>
      <div class="flex items-center gap-2">
        <span class={clsx(
          "inline-flex items-center rounded-md px-2 py-1 text-[11px] font-semibold",
          agentStatus.state === 'running'
            ? (isDarkMode ? "bg-emerald-500/20 text-emerald-300" : "bg-emerald-100 text-emerald-700")
            : agentStatus.state === 'error'
            ? (isDarkMode ? "bg-red-500/20 text-red-300" : "bg-red-100 text-red-700")
            : (isDarkMode ? "bg-neutral-800 text-neutral-300" : "bg-neutral-100 text-neutral-700")
        )}>
          {agentStatus.state}
        </span>
        {#if agentStatus.state !== 'running'}
          <button
            onclick={handleStartAgent}
            disabled={isAgentStarting}
            class={clsx(
              "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors inline-flex items-center gap-1.5",
              isDarkMode
                ? "bg-emerald-600 text-white hover:bg-emerald-500 disabled:bg-neutral-800 disabled:text-neutral-500"
                : "bg-emerald-600 text-white hover:bg-emerald-500 disabled:bg-neutral-200 disabled:text-neutral-400"
            )}
          >
            {#if isAgentStarting}
              <Loader2 class="w-3 h-3 animate-spin" />
              Starting...
            {:else}
              <Play class="w-3 h-3" />
              Start Agent
            {/if}
          </button>
        {:else}
          <button
            onclick={handleStopAgent}
            disabled={isAgentStopping}
            class={clsx(
              "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors inline-flex items-center gap-1.5",
              isDarkMode
                ? "bg-red-600 text-white hover:bg-red-500 disabled:bg-neutral-800 disabled:text-neutral-500"
                : "bg-red-600 text-white hover:bg-red-500 disabled:bg-neutral-200 disabled:text-neutral-400"
            )}
          >
            {#if isAgentStopping}
              <Loader2 class="w-3 h-3 animate-spin" />
              Stopping...
            {:else}
              <StopCircle class="w-3 h-3" />
              Stop Agent
            {/if}
          </button>
        {/if}
      </div>
    </div>

    {#if agentStatus.error || agentError}
      <div class={clsx(
        "rounded-lg border px-3 py-2 text-xs",
        isDarkMode ? "bg-red-500/10 border-red-500/30 text-red-300" : "bg-red-50 border-red-200 text-red-700"
      )}>
        {agentStatus.error || agentError}
      </div>
    {/if}

    {#if agentStatus.state === 'running'}
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div class="space-y-3">
          <textarea
            rows={4}
            bind:value={agentPrompt}
            placeholder="Try: What's on my screen?"
            class={clsx(
              "w-full rounded-xl border px-3 py-2 text-sm focus:outline-none focus:ring-1 resize-none",
              isDarkMode
                ? "bg-neutral-900 border-white/10 text-neutral-100 placeholder-neutral-600 focus:ring-white/20"
                : "bg-white border-neutral-200 text-neutral-900 placeholder-neutral-400 focus:ring-indigo-300"
            )}
          ></textarea>

          <button
            onclick={handleAgentSend}
            disabled={isAgentSending || !agentPrompt.trim()}
            class={clsx(
              "w-full rounded-lg px-4 py-2 text-xs font-semibold transition-colors",
              isDarkMode
                ? "bg-white text-neutral-950 hover:bg-neutral-200 disabled:bg-neutral-800 disabled:text-neutral-500"
                : "bg-neutral-900 text-white hover:bg-neutral-800 disabled:bg-neutral-200 disabled:text-neutral-400"
            )}
          >
            {#if isAgentSending}
              <span class="inline-flex items-center gap-2">
                <Loader2 class="w-3.5 h-3.5 animate-spin" />
                Agent thinking...
              </span>
            {:else}
              <span class="inline-flex items-center gap-2">
                <Bot class="w-3.5 h-3.5" />
                Send to Agent
              </span>
            {/if}
          </button>
        </div>

        <div class="space-y-3">
          {#if agentResponse}
            <div class={clsx(
              "rounded-xl border p-4 space-y-2",
              isDarkMode ? "bg-neutral-900/70 border-white/10" : "bg-neutral-50 border-neutral-200"
            )}>
              <div class={clsx("text-[11px] uppercase tracking-wide", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
                Agent Response
              </div>
              <pre class={clsx("text-xs whitespace-pre-wrap", isDarkMode ? "text-neutral-200" : "text-neutral-800")}>
                {JSON.stringify(agentResponse, null, 2)}
              </pre>
            </div>
          {:else if !isAgentSending}
            <div class={clsx(
              "rounded-xl border border-dashed p-4 text-center text-xs",
              isDarkMode ? "border-white/10 text-neutral-500" : "border-neutral-200 text-neutral-400"
            )}>
              Agent response will appear here
            </div>
          {/if}
        </div>
      </div>
    {:else}
      <div class={clsx(
        "rounded-xl border border-dashed p-4 text-center text-xs",
        isDarkMode ? "border-white/10 text-neutral-500" : "border-neutral-200 text-neutral-400"
      )}>
        Start the agent to test tool-enabled chat with screen context
      </div>
    {/if}
  </div>

  <div class="grid grid-cols-1 lg:grid-cols-[1.1fr_0.9fr] gap-6 flex-1">
    <div class={clsx(
      "rounded-2xl border p-6 space-y-5 shadow-sm",
      isDarkMode ? "bg-neutral-950/70 border-white/10" : "bg-white border-neutral-200"
    )}>
      <div>
        <h2 class={clsx("text-sm font-semibold", isDarkMode ? "text-neutral-100" : "text-neutral-900")}>
          Provider Settings
        </h2>
        <p class={clsx("text-xs mt-1", isDarkMode ? "text-neutral-500" : "text-neutral-500")}>
          Stored locally in the app config directory.
        </p>
      </div>

      {#if isLoading}
        <div class="flex items-center gap-2 text-xs text-neutral-500">
          <Loader2 class="w-4 h-4 animate-spin" />
          Loading settings...
        </div>
      {:else}
        <div class="space-y-4">
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label class="space-y-1">
              <span class={clsx("text-[11px] uppercase tracking-wide", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
                Provider
              </span>
              <input
                type="text"
                bind:value={settings.provider}
                class={clsx(
                  "w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-1",
                  isDarkMode
                    ? "bg-neutral-900 border-white/10 text-neutral-100 focus:ring-white/20"
                    : "bg-white border-neutral-200 text-neutral-900 focus:ring-indigo-300"
                )}
              />
            </label>

            <label class="space-y-1">
              <span class={clsx("text-[11px] uppercase tracking-wide", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
                Model
              </span>
              <input
                type="text"
                bind:value={settings.model}
                class={clsx(
                  "w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-1",
                  isDarkMode
                    ? "bg-neutral-900 border-white/10 text-neutral-100 focus:ring-white/20"
                    : "bg-white border-neutral-200 text-neutral-900 focus:ring-indigo-300"
                )}
              />
            </label>

            <label class="space-y-1">
              <span class={clsx("text-[11px] uppercase tracking-wide", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
                Embedding Model
              </span>
              <input
                type="text"
                bind:value={settings.embedding_model}
                class={clsx(
                  "w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-1",
                  isDarkMode
                    ? "bg-neutral-900 border-white/10 text-neutral-100 focus:ring-white/20"
                    : "bg-white border-neutral-200 text-neutral-900 focus:ring-indigo-300"
                )}
              />
            </label>
          </div>

          <label class="space-y-1">
            <span class={clsx("text-[11px] uppercase tracking-wide", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
              Base URL
            </span>
            <input
              type="text"
              bind:value={settings.base_url}
              class={clsx(
                "w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-1",
                isDarkMode
                  ? "bg-neutral-900 border-white/10 text-neutral-100 focus:ring-white/20"
                  : "bg-white border-neutral-200 text-neutral-900 focus:ring-indigo-300"
              )}
            />
          </label>

          <label class="space-y-1">
            <span class={clsx("text-[11px] uppercase tracking-wide", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
              API Key
            </span>
            <input
              type="password"
              bind:value={settings.api_key}
              placeholder="sk-..."
              class={clsx(
                "w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-1",
                isDarkMode
                  ? "bg-neutral-900 border-white/10 text-neutral-100 placeholder-neutral-600 focus:ring-white/20"
                  : "bg-white border-neutral-200 text-neutral-900 placeholder-neutral-400 focus:ring-indigo-300"
              )}
            />
          </label>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label class="space-y-1">
              <span class={clsx("text-[11px] uppercase tracking-wide", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
                Temperature
              </span>
              <input
                type="number"
                min="0"
                max="2"
                step="0.1"
                value={settings.temperature}
                oninput={(e) => updateNumberField('temperature', (e.target as HTMLInputElement).value)}
                class={clsx(
                  "w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-1",
                  isDarkMode
                    ? "bg-neutral-900 border-white/10 text-neutral-100 focus:ring-white/20"
                    : "bg-white border-neutral-200 text-neutral-900 focus:ring-indigo-300"
                )}
              />
            </label>

            <label class="space-y-1">
              <span class={clsx("text-[11px] uppercase tracking-wide", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
                Max Context Chars
              </span>
              <input
                type="number"
                min="1000"
                step="1000"
                value={settings.max_context_chars}
                oninput={(e) => updateNumberField('max_context_chars', (e.target as HTMLInputElement).value)}
                class={clsx(
                  "w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-1",
                  isDarkMode
                    ? "bg-neutral-900 border-white/10 text-neutral-100 focus:ring-white/20"
                    : "bg-white border-neutral-200 text-neutral-900 focus:ring-indigo-300"
                )}
              />
            </label>
          </div>

          <div class="flex items-center gap-3">
            <button
              onclick={handleSave}
              disabled={isSaving}
              class={clsx(
                "inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors",
                isDarkMode
                  ? "bg-white text-neutral-950 hover:bg-neutral-200 disabled:bg-neutral-800 disabled:text-neutral-500"
                  : "bg-neutral-900 text-white hover:bg-neutral-800 disabled:bg-neutral-200 disabled:text-neutral-400"
              )}
            >
              {#if isSaving}
                <Loader2 class="w-3.5 h-3.5 animate-spin" />
                Saving...
              {:else}
                <Save class="w-3.5 h-3.5" />
                Save Settings
              {/if}
            </button>

            {#if successMessage}
              <span class="text-xs text-emerald-500">{successMessage}</span>
            {/if}
            {#if errorMessage}
              <span class="text-xs text-red-500">{errorMessage}</span>
            {/if}
          </div>
        </div>
      {/if}
    </div>

    <div class={clsx(
      "rounded-2xl border p-6 space-y-4 shadow-sm",
      isDarkMode ? "bg-neutral-950/70 border-white/10" : "bg-white border-neutral-200"
    )}>
      <div>
        <h2 class={clsx("text-sm font-semibold", isDarkMode ? "text-neutral-100" : "text-neutral-900")}>
          Ask Memory
        </h2>
        <p class={clsx("text-xs mt-1", isDarkMode ? "text-neutral-500" : "text-neutral-500")}>
          Uses `chat_with_context` + direct SQLite retrieval automatically.
        </p>
      </div>

      <textarea
        rows={6}
        bind:value={testPrompt}
        placeholder="Ask: What was I working on in the last hour?"
        class={clsx(
          "w-full rounded-xl border px-3 py-2 text-sm focus:outline-none focus:ring-1 resize-none",
          isDarkMode
            ? "bg-neutral-900 border-white/10 text-neutral-100 placeholder-neutral-600 focus:ring-white/20"
            : "bg-white border-neutral-200 text-neutral-900 placeholder-neutral-400 focus:ring-indigo-300"
        )}
      ></textarea>

      <label class="space-y-1">
        <span class={clsx("text-[11px] uppercase tracking-wide", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
          Time Range (minutes)
        </span>
        <input
          type="number"
          min="5"
          step="5"
          bind:value={timeRangeMinutes}
          class={clsx(
            "w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-1",
            isDarkMode
              ? "bg-neutral-900 border-white/10 text-neutral-100 focus:ring-white/20"
              : "bg-white border-neutral-200 text-neutral-900 focus:ring-indigo-300"
          )}
        />
      </label>

      <button
        onclick={handleSend}
        disabled={isSending || !testPrompt.trim()}
        class={clsx(
          "w-full rounded-lg px-4 py-2 text-xs font-semibold transition-colors",
          isDarkMode
            ? "bg-white text-neutral-950 hover:bg-neutral-200 disabled:bg-neutral-800 disabled:text-neutral-500"
            : "bg-neutral-900 text-white hover:bg-neutral-800 disabled:bg-neutral-200 disabled:text-neutral-400"
        )}
      >
        {#if isSending}
          <span class="inline-flex items-center gap-2">
            <Loader2 class="w-3.5 h-3.5 animate-spin" />
            Asking...
          </span>
        {:else}
          <span class="inline-flex items-center gap-2">
            <Sparkles class="w-3.5 h-3.5" />
            Send
          </span>
        {/if}
      </button>

      {#if sendError}
        <div class="text-xs text-red-500">{sendError}</div>
      {/if}

      {#if response}
        <div class={clsx(
          "rounded-xl border p-4 space-y-3",
          isDarkMode ? "bg-neutral-900/70 border-white/10" : "bg-neutral-50 border-neutral-200"
        )}>
          <div>
            <div class={clsx("text-[11px] uppercase tracking-wide", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
              Answer
            </div>
            <p class={clsx("text-sm mt-2 whitespace-pre-wrap", isDarkMode ? "text-neutral-200" : "text-neutral-800")}>
              {response.answer}
            </p>
            {#if response.retrieval}
              <div class="mt-2 text-[11px] text-neutral-500">
                Retrieval: {response.retrieval}
              </div>
            {/if}
            <div class="mt-1 text-[11px] text-neutral-500">
              Mode: {response.answer_mode}
              {#if response.freshest_context_ts}
                · Freshest: {response.freshest_context_ts}
              {/if}
              {#if response.freshest_context_age_ms !== undefined && response.freshest_context_age_ms !== null}
                · Age: {Math.round(response.freshest_context_age_ms / 1000)}s
              {/if}
            </div>
          </div>

          {#if response.sources?.length}
            <div>
              <div class={clsx("text-[11px] uppercase tracking-wide", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
                Sources
              </div>
              <div class="mt-2 space-y-2">
                {#each response.sources as source}
                  <div class={clsx(
                    "rounded-lg border px-3 py-2 text-xs",
                    isDarkMode ? "border-white/10 text-neutral-300 bg-neutral-900/40" : "border-neutral-200 text-neutral-700 bg-white"
                  )}>
                    <div class="flex items-center justify-between">
                      <span class="font-semibold">{source.app || 'Unknown'}</span>
                      <span class="text-[10px] text-neutral-500">{source.timestamp}</span>
                    </div>
                    <div class="mt-1 text-[11px] text-neutral-400">{source.snippet}</div>
                  </div>
                {/each}
              </div>
            </div>
          {/if}

          {#if response.context_preview}
            <details class="mt-3 rounded-lg border px-3 py-2 text-xs text-neutral-400 bg-transparent">
              <summary class="cursor-pointer text-[11px] uppercase tracking-wide text-neutral-500">
                Context preview
              </summary>
              <pre class="mt-2 whitespace-pre-wrap text-[11px] text-neutral-300">{response.context_preview}</pre>
            </details>
          {/if}
        </div>
      {/if}
    </div>
  </div>
</div>

