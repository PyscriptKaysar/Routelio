<script lang="ts">
  import { clsx } from 'clsx';
  import { Settings2, Cpu, Brain, LayoutTemplate, Database, ToggleRight, ToggleLeft } from 'lucide-svelte';
  import { onMount } from 'svelte';

  const { isDarkMode } = $props<{
    isDarkMode: boolean;
  }>();

  type Model = 'claude-3-5-sonnet' | 'gpt-4o' | 'local-llama' | 'deepseek-coder';

  let isOpen = $state(false);
  let container: HTMLElement | undefined = $state();

  let mainModel = $state<Model>('claude-3-5-sonnet');
  let enableSpecializedAgents = $state(false);
  let frontendModel = $state<Model>('claude-3-5-sonnet');
  let backendModel = $state<Model>('gpt-4o');

  const models: { id: Model; label: string }[] = [
    { id: 'claude-3-5-sonnet', label: 'Claude 3.5 Sonnet' },
    { id: 'gpt-4o', label: 'GPT-4o' },
    { id: 'local-llama', label: 'Local (Llama 3)' },
  ];

  function handleClickOutside(event: MouseEvent) {
    if (container && !container.contains(event.target as Node)) {
      isOpen = false;
    }
  }

  onMount(() => {
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  });
</script>

<div class="relative" bind:this={container}>
  <button
    onclick={() => isOpen = !isOpen}
    class={clsx(
      "flex items-center gap-2 px-3 py-1.5 rounded-full transition-all text-[10px] font-medium border",
      isOpen
        ? (isDarkMode ? "bg-neutral-800 border-neutral-700 text-white" : "bg-neutral-100 border-neutral-300 text-neutral-900")
        : (isDarkMode ? "bg-transparent border-transparent text-neutral-500 hover:text-neutral-300 hover:bg-neutral-900" : "bg-transparent border-transparent text-neutral-500 hover:text-neutral-700 hover:bg-neutral-100")
    )}
  >
    <Settings2 class="w-3 h-3" />
    <span>Config</span>
  </button>

  {#if isOpen}
    <div class={clsx(
      "absolute bottom-full right-0 mb-2 w-72 rounded-xl border shadow-2xl overflow-hidden backdrop-blur-xl animate-in fade-in zoom-in-95 duration-100 origin-bottom-right",
      isDarkMode ? "bg-neutral-900/95 border-white/10" : "bg-white/95 border-neutral-200"
    )}>
      <div class={clsx("px-4 py-3 border-b flex justify-between items-center", isDarkMode ? "border-white/5" : "border-neutral-100")}>
        <span class={clsx("text-xs font-semibold", isDarkMode ? "text-white" : "text-neutral-900")}>Agent Configuration</span>
      </div>

      <div class="p-3 space-y-4 max-h-[400px] overflow-y-auto scrollbar-thin scrollbar-thumb-neutral-700">
        <!-- Primary Model -->
        <div class="group">
          <div class="flex items-center gap-2 mb-1.5 px-1">
            <Brain class={clsx("w-3 h-3", isDarkMode ? "text-neutral-400" : "text-neutral-500")} />
            <span class={clsx("text-[10px] font-bold uppercase tracking-wider", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
              Primary Model
            </span>
          </div>
          <div class="space-y-0.5">
            {#each models as m}
              <button
                onclick={() => mainModel = m.id}
                class={clsx(
                  "w-full flex items-center justify-between px-2 py-1.5 rounded-md text-xs transition-colors",
                  mainModel === m.id
                    ? (isDarkMode ? "bg-white/10 text-white" : "bg-neutral-100 text-neutral-900")
                    : (isDarkMode ? "text-neutral-500 hover:text-neutral-300 hover:bg-white/5" : "text-neutral-500 hover:text-neutral-700 hover:bg-neutral-50")
                )}
              >
                <span class="truncate">{m.label}</span>
                {#if mainModel === m.id}
                  <div class={clsx("w-1.5 h-1.5 rounded-full", isDarkMode ? "bg-indigo-400" : "bg-indigo-600")}></div>
                {/if}
              </button>
            {/each}
          </div>
        </div>

        <div class={clsx("h-px w-full", isDarkMode ? "bg-white/5" : "bg-neutral-100")}></div>

        <!-- Coding Agents Header with Toggle -->
        <div class="space-y-3">
          <button
            onclick={() => enableSpecializedAgents = !enableSpecializedAgents}
            class="w-full flex items-center justify-between px-1"
          >
            <div class="flex items-center gap-2">
              <span class={clsx("text-xs font-medium", isDarkMode ? "text-white" : "text-neutral-900")}>Coding Agents</span>
              <span class={clsx(
                "text-[10px] px-1.5 py-0.5 rounded border transition-colors",
                enableSpecializedAgents
                  ? (isDarkMode ? "bg-indigo-500/10 border-indigo-500/20 text-indigo-300" : "bg-indigo-50 border-indigo-200 text-indigo-700")
                  : (isDarkMode ? "bg-neutral-800 border-neutral-700 text-neutral-500" : "bg-neutral-100 border-neutral-200 text-neutral-500")
              )}>
                {enableSpecializedAgents ? "Specialized" : "Unified"}
              </span>
            </div>
            {#if enableSpecializedAgents}
              <ToggleRight class={clsx("w-5 h-5", isDarkMode ? "text-indigo-400" : "text-indigo-600")} />
            {:else}
              <ToggleLeft class="w-5 h-5 text-neutral-500" />
            {/if}
          </button>

          {#if enableSpecializedAgents}
            <div class="space-y-3 animate-in fade-in slide-in-from-top-2 duration-200">
              <!-- Frontend Specialist -->
              <div class={clsx("p-2 rounded-lg border transition-colors", isDarkMode ? "bg-white/5 border-white/5" : "bg-neutral-50 border-neutral-100")}>
                <div class="group">
                  <div class="flex items-center gap-2 mb-1.5 px-1">
                    <LayoutTemplate class="w-3 h-3 text-pink-500" />
                    <span class={clsx("text-[10px] font-bold uppercase tracking-wider", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
                      Frontend Specialist
                    </span>
                  </div>
                  <div class="space-y-0.5">
                    {#each models as m}
                      <button
                        onclick={() => frontendModel = m.id}
                        class={clsx(
                          "w-full flex items-center justify-between px-2 py-1.5 rounded-md text-xs transition-colors",
                          frontendModel === m.id
                            ? (isDarkMode ? "bg-white/10 text-white" : "bg-neutral-100 text-neutral-900")
                            : (isDarkMode ? "text-neutral-500 hover:text-neutral-300 hover:bg-white/5" : "text-neutral-500 hover:text-neutral-700 hover:bg-neutral-50")
                        )}
                      >
                        <span class="truncate">{m.label}</span>
                        {#if frontendModel === m.id}
                          <div class={clsx("w-1.5 h-1.5 rounded-full", isDarkMode ? "bg-indigo-400" : "bg-indigo-600")}></div>
                        {/if}
                      </button>
                    {/each}
                  </div>
                </div>
              </div>

              <!-- Backend Specialist -->
              <div class={clsx("p-2 rounded-lg border transition-colors", isDarkMode ? "bg-white/5 border-white/5" : "bg-neutral-50 border-neutral-100")}>
                <div class="group">
                  <div class="flex items-center gap-2 mb-1.5 px-1">
                    <Database class="w-3 h-3 text-cyan-500" />
                    <span class={clsx("text-[10px] font-bold uppercase tracking-wider", isDarkMode ? "text-neutral-500" : "text-neutral-400")}>
                      Backend Specialist
                    </span>
                  </div>
                  <div class="space-y-0.5">
                    {#each models as m}
                      <button
                        onclick={() => backendModel = m.id}
                        class={clsx(
                          "w-full flex items-center justify-between px-2 py-1.5 rounded-md text-xs transition-colors",
                          backendModel === m.id
                            ? (isDarkMode ? "bg-white/10 text-white" : "bg-neutral-100 text-neutral-900")
                            : (isDarkMode ? "text-neutral-500 hover:text-neutral-300 hover:bg-white/5" : "text-neutral-500 hover:text-neutral-700 hover:bg-neutral-50")
                        )}
                      >
                        <span class="truncate">{m.label}</span>
                        {#if backendModel === m.id}
                          <div class={clsx("w-1.5 h-1.5 rounded-full", isDarkMode ? "bg-indigo-400" : "bg-indigo-600")}></div>
                        {/if}
                      </button>
                    {/each}
                  </div>
                </div>
              </div>
            </div>
          {/if}
        </div>
      </div>
    </div>
  {/if}
</div>
