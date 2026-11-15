import { invoke } from '@tauri-apps/api/core';
import { engineStatus } from './stores';

// Engine status types matching Rust backend
export interface EngineStatusResponse {
  state: string;
  last_update: number;
  error: string | null;
}

export interface MemorySyncStatus {
  running: boolean;
  last_sync_at: string | null;
  last_frame_id: number;
  last_rows_synced: number;
  rows_scanned: number;
  rows_kept: number;
  rows_dropped_noise: number;
  rows_dropped_duplicate: number;
  vector_index_state: string;
  engine_binary_path: string | null;
  engine_binary_mtime: string | null;
  schema_state: string;
  last_error: string | null;
}

export interface LlmSettings {
  provider: string;
  base_url: string;
  api_key: string;
  model: string;
  embedding_model: string;
  temperature: number;
  max_context_chars: number;
}

export interface ChatSource {
  timestamp: string;
  app: string | null;
  snippet: string;
  kind: string;
}

export interface ChatWithContextResponse {
  answer: string;
  sources: ChatSource[];
  context_preview?: string | null;
  retrieval?: string | null;
  answer_mode: string;
  freshest_context_ts?: string | null;
  freshest_context_age_ms?: number | null;
}

export interface ChatWithContextRequest {
  question: string;
  start_time?: string | null;
  end_time?: string | null;
  content_type?: string | null;
  limit?: number | null;
  time_range_minutes?: number | null;
}

export interface AgentStatus {
  state: string;
  last_update: number;
  port: number | null;
  error: string | null;
}

export interface AgentChatResponse {
  message: any;
  conversationId: string;
}

// Tauri IPC commands
export async function getEngineStatus(): Promise<EngineStatusResponse> {
  try {
    const status = await invoke<EngineStatusResponse>('engine_status');
    engineStatus.set({
      state: status.state as 'idle' | 'running' | 'error',
      last_update: status.last_update,
      error: status.error
    });
    return status;
  } catch (error) {
    console.error('Failed to get engine status:', error);
    engineStatus.setError(error instanceof Error ? error.message : 'Unknown error');
    throw error;
  }
}

export async function startEngine(): Promise<EngineStatusResponse> {
  try {
    const status = await invoke<EngineStatusResponse>('engine_start');
    engineStatus.set({
      state: status.state as 'idle' | 'running' | 'error',
      last_update: status.last_update,
      error: status.error
    });
    return status;
  } catch (error) {
    console.error('Failed to start engine:', error);
    engineStatus.setError(error instanceof Error ? error.message : 'Failed to start engine');
    throw error;
  }
}

export async function stopEngine(): Promise<EngineStatusResponse> {
  try {
    const status = await invoke<EngineStatusResponse>('engine_stop');
    engineStatus.set({
      state: status.state as 'idle' | 'running' | 'error',
      last_update: status.last_update,
      error: status.error
    });
    return status;
  } catch (error) {
    console.error('Failed to stop engine:', error);
    engineStatus.setError(error instanceof Error ? error.message : 'Failed to stop engine');
    throw error;
  }
}

export async function getMemorySyncStatus(): Promise<MemorySyncStatus> {
  return invoke<MemorySyncStatus>('get_memory_sync_status');
}

export async function getMemoryRetrievalDebug(lastN = 50): Promise<string[]> {
  return invoke<string[]>('get_memory_retrieval_debug', { last_n: lastN });
}

export async function getLlmSettings(): Promise<LlmSettings> {
  return invoke<LlmSettings>('get_llm_settings');
}

export async function setLlmSettings(settings: LlmSettings): Promise<LlmSettings> {
  return invoke<LlmSettings>('set_llm_settings', { settings });
}

export async function chatWithContext(
  request: ChatWithContextRequest
): Promise<ChatWithContextResponse> {
  return invoke<ChatWithContextResponse>('chat_with_context', { request });
}

// Pi Agent service commands
export async function getAgentStatus(): Promise<AgentStatus> {
  return invoke<AgentStatus>('agent_status');
}

export async function startAgent(): Promise<AgentStatus> {
  return invoke<AgentStatus>('agent_start');
}

export async function stopAgent(): Promise<AgentStatus> {
  return invoke<AgentStatus>('agent_stop');
}

export async function agentChat(
  message: string,
  conversationId?: string
): Promise<AgentChatResponse> {
  return invoke<AgentChatResponse>('agent_chat', { 
    message, 
    conversationId: conversationId || 'default' 
  });
}

// Poll engine status periodically
let pollInterval: ReturnType<typeof setInterval> | null = null;

export function startPollingEngineStatus(intervalMs = 5000): void {
  if (pollInterval) {
    clearInterval(pollInterval);
  }
  
  // Get initial status
  getEngineStatus().catch(console.error);
  
  pollInterval = setInterval(() => {
    getEngineStatus().catch(console.error);
  }, intervalMs);
}

export function stopPollingEngineStatus(): void {
  if (pollInterval) {
    clearInterval(pollInterval);
    pollInterval = null;
  }
}

// Tauri app utilities
export async function getAppVersion(): Promise<string> {
  try {
    const { getVersion } = await import('@tauri-apps/api/app');
    return await getVersion();
  } catch (error) {
    console.error('Failed to get app version:', error);
    return '0.0.0';
  }
}
