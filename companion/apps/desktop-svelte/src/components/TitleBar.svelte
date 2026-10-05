<script lang="ts">
  import { LayoutGrid, MessageSquare, BrainCircuit, History, Sun, Moon, Zap } from 'lucide-svelte';
  import SettingsMenu from './SettingsMenu.svelte';
  import { clsx } from 'clsx';
  
  export let currentView: 'hub' | 'chat' | 'brain' | 'widget' | 'rewind' | 'settings';
  export let onNavigate: (view: 'hub' | 'chat' | 'brain' | 'widget' | 'rewind' | 'settings', tab?: string) => void;
  export let isDarkMode: boolean;
  export let onToggleTheme: () => void;
  
  const navItems = [
    { id: 'hub', icon: LayoutGrid, label: 'Hub' },
    { id: 'chat', icon: MessageSquare, label: 'Chat' },
    { id: 'brain', icon: BrainCircuit, label: 'Workflows' },
    { id: 'rewind', icon: History, label: 'Rewind' },
  ] as const;
</script>

<header class={clsx(
  "relative z-50 h-12 border-b flex items-center justify-between px-4 shrink-0 select-none drag-region backdrop-blur-md transition-colors duration-300",
  isDarkMode 
    ? "border-white/5 bg-white/5" 
    : "border-neutral-200 bg-white/60"
)}>
  <!-- Left: App Identity -->
  <div class="flex items-center gap-3">
    <div class="w-6 h-6 rounded-md bg-gradient-to-br from-indigo-500 to-blue-600 flex items-center justify-center shadow-lg shadow-indigo-500/20">
      <Zap class="w-3.5 h-3.5 text-white fill-white" />
    </div>
    <span class={clsx(
      "font-semibold text-sm tracking-wide transition-colors",
      isDarkMode ? "text-neutral-200" : "text-neutral-800"
    )}>
      Companion OS
    </span>
  </div>

  <!-- Right: Navigation -->
  <nav class="flex items-center gap-1">
    {#each navItems as item}
      <button
        onclick={() => onNavigate(item.id)}
        class={clsx(
          "relative flex items-center justify-center w-9 h-8 rounded-md transition-all duration-200 group no-drag",
          currentView === item.id
            ? (isDarkMode ? "text-white bg-white/10 shadow-inner" : "text-neutral-900 bg-neutral-200/50 shadow-inner")
            : (isDarkMode ? "text-neutral-500 hover:text-neutral-300 hover:bg-white/5" : "text-neutral-500 hover:text-neutral-700 hover:bg-neutral-200/50")
        )}
        title={item.label}
      >
        <svelte:component this={item.icon} class={clsx("w-4.5 h-4.5", currentView === item.id && "stroke-[2.5px]")} />
        {#if currentView === item.id}
          <span class="absolute -bottom-[9px] w-1 h-1 rounded-full bg-indigo-500"></span>
        {/if}
      </button>
    {/each}
    
    <div class={clsx("w-px h-4 mx-2 transition-colors", isDarkMode ? "bg-white/10" : "bg-neutral-200")}></div>
    
    <button 
      onclick={onToggleTheme}
      class={clsx(
        "flex items-center justify-center w-9 h-8 rounded-md transition-colors no-drag",
        isDarkMode 
          ? "text-neutral-500 hover:text-neutral-300 hover:bg-white/5" 
          : "text-neutral-500 hover:text-neutral-700 hover:bg-neutral-200/50"
      )}
      title={isDarkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
    >
      {#if isDarkMode}
        <Sun class="w-4.5 h-4.5" />
      {:else}
        <Moon class="w-4.5 h-4.5" />
      {/if}
    </button>
    
    <SettingsMenu {isDarkMode} {onNavigate} />
  </nav>
</header>
