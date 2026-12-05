import { invoke } from '@tauri-apps/api/core';
import { engineStatus } from './stores';

// Engine status types matching Rust backend
export interface EngineStatusResponse {
  state: string;
  last_update: number;
  error: string | null;
}

export interface AgentStatus {
  state: string;
  last_update: number;
  port: number | null;
  error: string | null;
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

// Pi Agent service commands
export async function getAgentStatus(): Promise<AgentStatus> {
  return invoke<AgentStatus>('agent_status');
}

export async function startAgent(): Promise<AgentStatus> {
  return invoke<AgentStatus>('agent_start');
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
