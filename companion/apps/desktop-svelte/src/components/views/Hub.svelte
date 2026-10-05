<script lang="ts">
  import { onMount } from 'svelte';
  import { ArrowRight, Activity, Terminal, Hash, Zap, Command, Cpu, HardDrive, GitCommit, Search, Layers, Clock } from 'lucide-svelte';
  import { clsx } from 'clsx';
  import PhysicalToggle from '../ui/Toggle.svelte';
  
  const { isWatching, onToggleWatch, onSubmit, isDarkMode } = $props<{
    isWatching: boolean;
    onToggleWatch: () => void;
    onSubmit: (text: string) => void;
    isDarkMode: boolean;
  }>();
  
  let input = $state('');
  let elapsed = $state(0);
  let lastRun = $state<string | null>(null);
  let greeting = $state('Welcome back');
  let timer: ReturnType<typeof setInterval> | null = $state(null);
  
  // Set greeting based on time of day
  onMount(() => {
    const hour = new Date().getHours();
    if (hour < 12) greeting = 'Good morning';
    else if (hour < 18) greeting = 'Good afternoon';
    else greeting = 'Good evening';
  });
  
  // Timer Logic - matches original React implementation
  $effect(() => {
    if (isWatching) {
      const startTime = Date.now() - (elapsed * 1000);
      timer = setInterval(() => {
        elapsed = Math.floor((Date.now() - startTime) / 1000);
      }, 1000);
    } else {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (elapsed > 0) {
        lastRun = formatDuration(elapsed);
        elapsed = 0;
      }
    }
    
    return () => {
      if (timer) clearInterval(timer);
    };
  });
  
  function formatDuration(seconds: number) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  }
  
  function handleSubmit(e: Event) {
    e.preventDefault();
    if (input.trim()) {
      onSubmit(input);
      input = '';
    }
  }
  
  // Activity log
  const activityLog = [
    { id: 1, type: 'exec', text: 'Executed: "Daily Summary"', time: '2m ago', icon: Terminal, code: '0x1A' },
    { id: 2, type: 'sys', text: 'System Update: v1.0.4 patch', time: '14m ago', icon: Cpu, code: 'SYS' },
    { id: 3, type: 'net', text: 'Synced 12 Jira tickets', time: '1h ago', icon: Zap, code: 'NET' },
    { id: 4, type: 'git', text: 'Commit: "Fix sidebar layout"', time: '3h ago', icon: GitCommit, code: 'GIT' },
    { id: 5, type: 'db', text: 'Database backup completed', time: '5h ago', icon: HardDrive, code: 'DB' },
  ];
  
  const suggestions = ['Summarize meetings', 'Plan my week', 'Research topic', 'Draft email'];
</script>

<div class="flex flex-col h-full w-full max-w-5xl mx-auto px-6 lg:px-12 py-10">
  
  <!-- 1. Greeting & Status Header -->
  <div class="flex items-end justify-between mb-16">
    <div>
        <h1 class={clsx("text-3xl font-light tracking-tight mb-2 transition-colors", isDarkMode ? "text-white" : "text-neutral-900")}>
            {greeting}, <span class="font-medium text-neutral-400">Operator</span>
        </h1>
        <p class="text-neutral-500 text-sm">
            System is {isWatching ? 'active and monitoring' : 'ready for instructions'}.
        </p>
    </div>
    
    <div class={clsx("flex items-center gap-4 p-1.5 pr-4 rounded-full border transition-all", isDarkMode ? "bg-neutral-900/80 border-white/5" : "bg-white border-neutral-200 shadow-sm")}>
        <PhysicalToggle checked={isWatching} onChange={onToggleWatch} />
        <div class="flex flex-col items-start leading-none">
            <span class={clsx("text-[10px] font-bold tracking-wider", isWatching ? "text-green-500" : "text-neutral-500")}>
                {isWatching ? 'ONLINE' : 'OFFLINE'}
            </span>
            {#if isWatching}
                <span class="text-[10px] font-mono text-neutral-400 mt-0.5">{formatDuration(elapsed)}</span>
            {:else if lastRun}
                <span class="text-[10px] font-mono text-neutral-500 mt-0.5">Last: {lastRun}</span>
            {/if}
        </div>
    </div>
  </div>

  <!-- 2. Main Input (Command Center) -->
  <div class="flex-1 flex flex-col justify-center items-center -mt-20">
    <form onsubmit={handleSubmit} class="w-full max-w-2xl relative group">
      
      <div class={clsx(
          "relative flex flex-col border rounded-2xl shadow-2xl transition-all duration-300 overflow-hidden",
          isDarkMode 
            ? "bg-neutral-900 border-white/10 group-focus-within:border-white/20 group-focus-within:shadow-[0_0_40px_-10px_rgba(79,70,229,0.2)]" 
            : "bg-white border-neutral-200 group-focus-within:border-indigo-300 group-focus-within:shadow-[0_0_40px_-10px_rgba(79,70,229,0.15)]"
      )}>
        <div class="flex items-center p-2">
            <div class={clsx("flex items-center justify-center w-10 h-10 rounded-xl ml-1 transition-colors", isDarkMode ? "bg-white/5 text-neutral-400" : "bg-neutral-100 text-neutral-500")}>
                <Search class="w-5 h-5" />
            </div>
            <input
                type="text"
                bind:value={input}
                placeholder="Describe a task or ask a question..."
                class={clsx(
                    "flex-1 bg-transparent border-none text-lg px-4 py-4 focus:ring-0 focus:outline-none font-light placeholder-neutral-500",
                    isDarkMode ? "text-neutral-200" : "text-neutral-900"
                )}
            />
            <button
                type="submit"
                disabled={!input.trim()}
                class={clsx(
                    "p-3 rounded-xl transition-all disabled:opacity-0 disabled:translate-x-4",
                    isDarkMode ? "bg-white text-black hover:bg-neutral-200" : "bg-neutral-900 text-white hover:bg-neutral-800"
                )}
            >
                <ArrowRight class="w-5 h-5" />
            </button>
        </div>
        
        <!-- Quick Actions / Suggestions -->
        {#if !input}
            <div class="flex items-center gap-2 px-4 pb-3 pt-1 overflow-x-auto scrollbar-none">
                {#each suggestions as suggestion}
                    <button
                        type="button"
                        onclick={() => onSubmit(suggestion)}
                        class={clsx(
                            "whitespace-nowrap px-3 py-1.5 rounded-lg text-xs border border-transparent transition-all",
                            isDarkMode
                                ? "bg-white/5 hover:bg-white/10 text-neutral-400 hover:text-neutral-200 hover:border-white/5"
                                : "bg-neutral-100 hover:bg-neutral-200 text-neutral-600 hover:text-neutral-900 hover:border-neutral-200"
                        )}
                    >
                        {suggestion}
                    </button>
                {/each}
            </div>
        {/if}
      </div>
      
      <div class="flex justify-center mt-4 gap-6 opacity-60">
        <div class="flex items-center gap-2 text-xs text-neutral-500">
           <div class="w-1.5 h-1.5 rounded-full bg-green-500/50"></div>
           <span>Memory: 12%</span>
        </div>
        <div class="flex items-center gap-2 text-xs text-neutral-500">
           <div class="w-1.5 h-1.5 rounded-full bg-indigo-500/50"></div>
           <span>Latency: 24ms</span>
        </div>
        <div class="flex items-center gap-2 text-xs text-neutral-500">
           <div class="w-1.5 h-1.5 rounded-full bg-blue-500/50"></div>
           <span>Context: Active</span>
        </div>
      </div>

    </form>
  </div>

  <!-- 3. Activity Log Stream -->
  <div class="mt-auto pt-10">
    <div class="flex items-center justify-between mb-4 px-1">
        <h3 class="text-xs font-semibold text-neutral-500 uppercase tracking-widest flex items-center gap-2">
        <Activity class="w-3.5 h-3.5" /> System Log
        </h3>
        <button class="text-[10px] text-neutral-600 hover:text-neutral-400 transition-colors">View Full Log</button>
    </div>
    
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
      {#each activityLog as event}
        {@const Icon = event.icon}
        <div 
          class={clsx(
              "group relative overflow-hidden border rounded-lg p-3 transition-all cursor-default",
              isDarkMode 
                ? "bg-neutral-900/40 hover:bg-neutral-900/80 border-white/5 hover:border-white/10" 
                : "bg-white/60 hover:bg-white border-neutral-200 hover:border-neutral-300 shadow-sm"
          )}
        >
          <div class="flex items-center justify-between mb-2">
             <div class="flex items-center gap-2">
                <div class={clsx(
                    "p-1.5 rounded transition-colors",
                    isDarkMode ? "bg-neutral-800 text-neutral-400 group-hover:text-indigo-400 group-hover:bg-indigo-400/10" : "bg-neutral-100 text-neutral-500 group-hover:text-indigo-600 group-hover:bg-indigo-50"
                )}>
                    <Icon class="w-3.5 h-3.5" />
                </div>
                <span class={clsx(
                    "text-[10px] font-mono px-1.5 py-0.5 rounded border",
                    isDarkMode ? "text-neutral-600 bg-neutral-950 border-neutral-800" : "text-neutral-500 bg-neutral-100 border-neutral-200"
                )}>
                    {event.code}
                </span>
             </div>
             <span class="text-[10px] text-neutral-500">{event.time}</span>
          </div>
          <p class={clsx("text-xs font-medium pl-1 truncate", isDarkMode ? "text-neutral-300" : "text-neutral-700")}>
            {event.text}
          </p>
        </div>
      {/each}
    </div>
  </div>
</div>
