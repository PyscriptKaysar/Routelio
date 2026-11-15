import { writable, derived } from 'svelte/store';

// Engine status store
export interface EngineStatus {
  state: 'idle' | 'running' | 'error';
  last_update: number;
  error: string | null;
}

function createEngineStore() {
  const { subscribe, set, update } = writable<EngineStatus>({
    state: 'idle',
    last_update: Date.now(),
    error: null
  });

  return {
    subscribe,
    set,
    update,
    setRunning: () => update(status => ({ ...status, state: 'running', error: null })),
    setIdle: () => update(status => ({ ...status, state: 'idle', error: null })),
    setError: (error: string) => update(status => ({ ...status, state: 'error', error }))
  };
}

export const engineStatus = createEngineStore();

// Navigation store
export type View = 'hub' | 'chat' | 'brain' | 'widget' | 'rewind' | 'settings';

function createNavigationStore() {
  // Reason: Chat is the one view wired to the real backend, so it's where
  // the app opens. Hub, Workflows and Rewind still show placeholder data.
  const { subscribe, set, update } = writable<View>('chat');

  return {
    subscribe,
    set,
    update,
    navigate: (view: View) => set(view)
  };
}

export const currentView = createNavigationStore();

// Theme store
export type Theme = 'light' | 'dark' | 'system';

function createThemeStore() {
  const { subscribe, set, update } = writable<Theme>('system');

  return {
    subscribe,
    set,
    update,
    toggle: () => update(theme => theme === 'light' ? 'dark' : 'light')
  };
}

export const theme = createThemeStore();

// Derived stores
export const isEngineRunning = derived(
  engineStatus,
  $status => $status.state === 'running'
);

export const isEngineError = derived(
  engineStatus,
  $status => $status.state === 'error'
);

export const engineError = derived(
  engineStatus,
  $status => $status.error
);