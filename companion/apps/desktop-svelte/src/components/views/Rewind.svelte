<script lang="ts">
  import { onMount } from 'svelte';
  import { Search, Filter, Calendar, Clock, ChevronLeft, ChevronRight, Play, Pause, Monitor, Chrome, Hash, Code, Image as ImageIcon, FileText, Music, Layout, Mic, Type } from 'lucide-svelte';
  import { clsx } from 'clsx';

  const { isDarkMode } = $props<{
    isDarkMode: boolean;
  }>();

  // Mock Data Types
  interface TimelineChunk {
    id: string;
    timestamp: number; // unix timestamp
    duration: number; // seconds
    appIcon: any; // Component type
    appName: string;
    windowTitle: string;
    thumbnail?: string; // in a real app this would be a blob or url
    tags: string[];
    active?: boolean;
  }

  // Generate some mock timeline data
  const generateMockTimeline = (): TimelineChunk[] => {
    const chunks: TimelineChunk[] = [];
    const baseTime = Date.now() - 3600 * 1000 * 24; // Start 24 hours ago
    
    const apps = [
      { name: 'VS Code', icon: Code, titles: ['App.tsx - companion-os', 'Rewind.tsx - companion-os', 'server.rs - rust-backend'] },
      { name: 'Chrome', icon: Chrome, titles: ['Stack Overflow - React Performance', 'GitHub - Pull Request #12', 'Figma - Design System'] },
      { name: 'Slack', icon: Hash, titles: ['#general', '#engineering', 'DM with Sarah'] },
      { name: 'Figma', icon: ImageIcon, titles: ['Dashboard Design', 'Mobile View'] },
      { name: 'Spotify', icon: Music, titles: ['Deep Focus Playlist', 'Discover Weekly'] },
      { name: 'Terminal', icon: Monitor, titles: ['npm run dev', 'cargo build'] },
    ];

    for (let i = 0; i < 50; i++) {
      const randomApp = apps[Math.floor(Math.random() * apps.length)];
      const randomTitle = randomApp.titles[Math.floor(Math.random() * randomApp.titles.length)];
      
      chunks.push({
        id: `chunk-${i}`,
        timestamp: baseTime + (i * 1000 * 60 * 15), // 15 min increments
        duration: 900,
        appIcon: randomApp.icon,
        appName: randomApp.name,
        windowTitle: randomTitle,
        tags: ['productivity', 'work'],
        active: false
      });
    }
    return chunks;
  };

  let timeline = $state<TimelineChunk[]>(generateMockTimeline());
  let selectedIndex = $state(timeline.length - 1); // Start at the end
  let isPlaying = $state(false);
  let searchQuery = $state('');
  let activeFilter = $state<'all' | 'app' | 'text' | 'audio'>('all');
  let scrollContainerRef: HTMLDivElement | undefined = $state();

  // Auto-scroll to selected item
  $effect(() => {
    if (scrollContainerRef) {
      const selectedElement = scrollContainerRef.children[selectedIndex] as HTMLElement;
      if (selectedElement) {
        selectedElement.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      }
    }
  });

  // Playback logic
  $effect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    if (isPlaying) {
      interval = setInterval(() => {
        if (selectedIndex >= timeline.length - 1) {
          isPlaying = false;
          return;
        }
        selectedIndex = selectedIndex + 1;
      }, 1000);
    }
    return () => {
      if (interval) {
        clearInterval(interval);
      }
    };
  });

  const currentChunk = $derived(timeline[selectedIndex]);
  const CurrentAppIcon = $derived(currentChunk.appIcon);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') selectedIndex = Math.max(0, selectedIndex - 1);
    if (e.key === 'ArrowRight') selectedIndex = Math.min(timeline.length - 1, selectedIndex + 1);
    if (e.key === ' ') isPlaying = !isPlaying;
  };

  onMount(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });
</script>

<div
  class={clsx("flex flex-col h-full focus:outline-none transition-colors", isDarkMode ? "bg-neutral-950" : "bg-neutral-50")}
>
<!-- Main Content Area -->
<div class="flex-1 flex flex-col items-center justify-center relative p-8">
     
    <!-- Screen Preview (The "Work" View) -->
    <div class={clsx(
        "relative w-full max-w-5xl aspect-video rounded-lg border shadow-2xl overflow-hidden group transition-all",
        isDarkMode ? "bg-neutral-900 border-white/10" : "bg-white border-neutral-200"
    )}>
       
       <!-- Mock Screen Content -->
       <div class="absolute inset-0 flex flex-col items-center justify-center opacity-30 group-hover:opacity-20 transition-opacity">
           <Layout class={clsx("w-24 h-24", isDarkMode ? "text-neutral-700" : "text-neutral-300")} />
           <p class="mt-4 text-neutral-600 font-mono text-sm">Screen Recording unavailable in preview</p>
       </div>

       <!-- Simulated Content Overlay -->
       <div class="absolute inset-0 flex flex-col p-8 pointer-events-none">
          <div class="mt-auto flex justify-center">
             <div class={clsx(
                 "inline-flex items-center gap-2 px-4 py-2 rounded-full backdrop-blur-md border shadow-lg transition-colors",
                 isDarkMode ? "bg-black/60 border-white/10 text-neutral-200" : "bg-white/80 border-neutral-200 text-neutral-800"
             )}>
                 <CurrentAppIcon class={clsx("w-4 h-4", isDarkMode ? "text-indigo-400" : "text-indigo-600")} />
                 <span class="font-semibold">{currentChunk.appName}</span>
                 <span class="text-neutral-500">/</span>
                 <span class="opacity-90">{currentChunk.windowTitle}</span>
             </div>
          </div>
       </div>

       <!-- Play/Pause Overlay -->
       <div class="absolute inset-0 flex items-center justify-center pointer-events-none">
           {#if isPlaying}
               <div
                   class="w-20 h-20 rounded-full bg-black/40 backdrop-blur-sm flex items-center justify-center border border-white/10 animate-scale-in"
               >
                   <Play class="w-8 h-8 text-white fill-white ml-1" />
               </div>
           {/if}
       </div>
    </div>
 </div>

  <!-- Bottom Control & Timeline Area -->
  <div class="flex flex-col shrink-0 z-10">
     
     <!-- 1. Control Bar (Time + Search + Playback) -->
     <div class={clsx(
         "h-14 backdrop-blur-md border-t flex items-center px-4 justify-between gap-4 transition-colors",
         isDarkMode ? "bg-neutral-900/80 border-white/5" : "bg-white/80 border-neutral-200"
     )}>
         
         <!-- Left: Time & Date -->
         <div class="flex flex-col min-w-[140px]">
             <span class={clsx("text-sm font-mono font-bold leading-none", isDarkMode ? "text-indigo-400" : "text-indigo-600")}>
                {new Date(currentChunk.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
             </span>
             <span class="text-[10px] text-neutral-500 font-medium mt-1 leading-none">
                {new Date(currentChunk.timestamp).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}
             </span>
         </div>

         <!-- Middle: Integrated Search Bar -->
         <div class="flex-1 max-w-xl mx-auto flex items-center gap-2">
            <div class="relative flex-1 group">
                <Search class="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-500 group-focus-within:text-indigo-400 transition-colors" />
                <input
                    type="text"
                    bind:value={searchQuery}
                    placeholder="Search timeline..."
                    class={clsx(
                        "w-full border rounded-lg py-1.5 pl-9 pr-2 text-xs focus:outline-none transition-all placeholder-neutral-500",
                        isDarkMode
                            ? "bg-black/20 border-white/5 text-neutral-300 focus:bg-black/40 focus:border-indigo-500/30"
                            : "bg-neutral-100 border-neutral-200 text-neutral-900 focus:bg-white focus:border-indigo-300"
                    )}
                />
            </div>
            
            <!-- Compact Filters -->
            <div class={clsx("flex items-center gap-1 p-1 rounded-lg border", isDarkMode ? "bg-black/20 border-white/5" : "bg-neutral-100 border-neutral-200")}>
                {#each [
                    { id: 'all', icon: Layout, title: 'All' },
                    { id: 'app', icon: Monitor, title: 'Apps' },
                    { id: 'text', icon: Type, title: 'Text' },
                ] as filter}
                    {@const Icon = filter.icon}
                    <button
                        onclick={() => activeFilter = filter.id as any}
                        title={filter.title}
                        class={clsx(
                            "p-1.5 rounded-md transition-all",
                            activeFilter === filter.id
                                ? (isDarkMode ? "bg-indigo-500/20 text-indigo-300" : "bg-white text-indigo-600 shadow-sm")
                                : (isDarkMode ? "text-neutral-500 hover:text-neutral-300 hover:bg-white/5" : "text-neutral-400 hover:text-neutral-600 hover:bg-neutral-200")
                        )}
                    >
                        <Icon class="w-3.5 h-3.5" />
                    </button>
                {/each}
            </div>
         </div>

         <!-- Right: Playback Controls -->
         <div class="flex items-center gap-2 min-w-[140px] justify-end">
            <button
                onclick={() => selectedIndex = Math.max(0, selectedIndex - 1)}
                class={clsx("p-2 rounded-full transition-colors", isDarkMode ? "hover:bg-white/5 text-neutral-400 hover:text-white" : "hover:bg-neutral-200 text-neutral-500 hover:text-neutral-900")}
            >
                <ChevronLeft class="w-4 h-4" />
            </button>
            <button
                onclick={() => isPlaying = !isPlaying}
                class={clsx(
                    "w-8 h-8 flex items-center justify-center rounded-full transition-all shadow-lg shadow-indigo-500/20",
                    isDarkMode
                        ? "bg-white text-black hover:bg-neutral-200"
                        : "bg-neutral-900 text-white hover:bg-neutral-800"
                )}
            >
                {#if isPlaying}
                  <Pause class="w-3.5 h-3.5 fill-current" />
                {:else}
                  <Play class="w-3.5 h-3.5 fill-current ml-0.5" />
                {/if}
            </button>
            <button
                onclick={() => selectedIndex = Math.min(timeline.length - 1, selectedIndex + 1)}
                class={clsx("p-2 rounded-full transition-colors", isDarkMode ? "hover:bg-white/5 text-neutral-400 hover:text-white" : "hover:bg-neutral-200 text-neutral-500 hover:text-neutral-900")}
            >
                <ChevronRight class="w-4 h-4" />
            </button>
         </div>
     </div>

     <!-- 2. Visual Timeline -->
     <div class={clsx("h-32 border-t relative flex flex-col transition-colors", isDarkMode ? "bg-neutral-900/30 border-white/5" : "bg-neutral-50 border-neutral-200")}>
        <div
            bind:this={scrollContainerRef}
            class="flex-1 overflow-x-auto flex items-end gap-1 px-[50vw] py-4 scrollbar-hide cursor-grab active:cursor-grabbing relative z-0"
        >
            <!-- Center Line Indicator -->
            <div class="fixed bottom-0 left-1/2 -translate-x-1/2 w-0.5 h-32 bg-indigo-500 z-50 pointer-events-none shadow-[0_0_10px_rgba(99,102,241,0.5)]"></div>

            {#each timeline as chunk, index}
              {@const AppIcon = chunk.appIcon}
              <button
                  onclick={() => selectedIndex = index}
                  class="group relative flex flex-col items-center gap-2 min-w-[40px] transition-all duration-300"
              >
                  <!-- The "Bar" -->
                  <div
                      class={clsx(
                      "w-1.5 rounded-full transition-all duration-300",
                      index === selectedIndex
                          ? (isDarkMode ? "bg-indigo-400 h-[60px]" : "bg-indigo-600 h-[60px]")
                          : Math.abs(index - selectedIndex) < 5
                              ? (isDarkMode ? "bg-neutral-700 hover:bg-neutral-600 h-[40px]" : "bg-neutral-300 hover:bg-neutral-400 h-[40px]")
                              : (isDarkMode ? "bg-neutral-800 hover:bg-neutral-700 h-[24px]" : "bg-neutral-200 hover:bg-neutral-300 h-[24px]")
                      )}
                      style={`height: ${index === selectedIndex ? '60px' : Math.abs(index - selectedIndex) < 5 ? `${Math.max(20, Math.random() * 80) * 0.8}px` : `${Math.max(20, Math.random() * 80) * 0.5}px`}`}
                  ></div>
                  
                  <!-- App Icon (Only show for active or periodically) -->
                  {#if (index === selectedIndex || index % 5 === 0)}
                      <div class={clsx(
                      "absolute -bottom-8 transition-opacity duration-300 flex items-center justify-center",
                      index === selectedIndex ? "opacity-100 scale-110 z-10" : "opacity-30 scale-90"
                      )}>
                      <AppIcon class={clsx(
                        "w-3.5 h-3.5",
                        index === selectedIndex
                          ? (isDarkMode ? "text-indigo-400" : "text-indigo-600")
                          : "text-neutral-600"
                      )} />
                      </div>
                  {/if}
              </button>
            {/each}
        </div>
     </div>
  </div>
</div>

