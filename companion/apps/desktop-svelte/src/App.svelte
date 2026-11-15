<script lang="ts">
  import { onMount } from 'svelte';
  import { currentView, isEngineRunning } from './lib/stores';
  import { startPollingEngineStatus, startEngine, stopEngine } from './lib/tauri';
  import { ensureBackend, send } from './lib/agent/session';
  import TitleBar from './components/TitleBar.svelte';
  import Hub from './components/views/Hub.svelte';
  import Chat from './components/views/Chat.svelte';
  import Brain from './components/views/Brain.svelte';
  import Widget from './components/views/Widget.svelte';
  import Rewind from './components/views/Rewind.svelte';
  import Settings from './components/views/Settings.svelte';
  import { clsx } from 'clsx';

  // App state
  let isDarkMode = $state(true);
  let activeSettingsTab = $state('general');

  // Initialize app
  onMount(() => {
    // Start polling engine status
    startPollingEngineStatus();
    // Reason: bring the engine and the agent up on launch. They used to need
    // switching on by hand in the developer panel before anything worked.
    void ensureBackend();
  });

  // Navigation handlers
  function handleNavigate(
    view: 'hub' | 'chat' | 'brain' | 'widget' | 'rewind' | 'settings',
    tab?: string
  ) {
    if (tab) {
      activeSettingsTab = tab;
    }
    currentView.set(view);
  }

  function handleHubSubmit(text: string) {
    currentView.set('chat');
    void send(text);
  }

  function handleToggleTheme() {
    isDarkMode = !isDarkMode;
  }

  async function handleToggleWatch() {
    if ($isEngineRunning) {
      await stopEngine();
    } else {
      await startEngine();
    }
  }
</script>

<div class:dark={isDarkMode} class={clsx(
  "flex flex-col h-screen overflow-hidden font-sans selection:bg-indigo-500/30 transition-colors duration-300",
  isDarkMode ? "bg-neutral-950 text-neutral-100" : "bg-neutral-50 text-neutral-900"
)}>
  <!-- Background ambient gradient -->
  <div class="fixed inset-0 pointer-events-none z-0">
    <div class={clsx(
      "absolute top-[-20%] right-[-10%] w-[50%] h-[50%] rounded-full blur-[120px] transition-colors duration-500",
      isDarkMode ? "bg-indigo-900/10" : "bg-indigo-500/10"
    )}></div>
    <div class={clsx(
      "absolute bottom-[-10%] left-[-10%] w-[40%] h-[40%] rounded-full blur-[100px] transition-colors duration-500",
      isDarkMode ? "bg-blue-900/10" : "bg-blue-500/10"
    )}></div>
  </div>

  <div class="relative z-10 flex flex-col h-full">
    <TitleBar 
      currentView={$currentView}
      onNavigate={handleNavigate}
      {isDarkMode}
      onToggleTheme={handleToggleTheme}
    />
    
    <main class="flex-1 overflow-hidden relative">
      {#if $currentView === 'hub'}
        <Hub 
          isWatching={$isEngineRunning}
          onToggleWatch={handleToggleWatch}
          onSubmit={handleHubSubmit}
          {isDarkMode}
        />
      {:else if $currentView === 'chat'}
        <Chat {isDarkMode} />
      {:else if $currentView === 'brain'}
        <Brain {isDarkMode} />
      {:else if $currentView === 'rewind'}
        <Rewind {isDarkMode} />
      {:else if $currentView === 'widget'}
        <Widget {isDarkMode} />
      {:else if $currentView === 'settings'}
        <Settings {isDarkMode} initialTab={activeSettingsTab} />
      {/if}
    </main>
  </div>
</div>

