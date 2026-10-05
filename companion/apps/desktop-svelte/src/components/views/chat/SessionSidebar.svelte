<script lang="ts">
  import { clsx } from 'clsx';
  import { MessageSquarePlus, Search, MoreHorizontal } from 'lucide-svelte';
  
  const { isOpen, onNewChat, isDarkMode } = $props<{
    isOpen: boolean;
    onNewChat: () => void;
    isDarkMode: boolean;
  }>();
  
  // Mock session data
  const sessions = [
    { id: '1', title: 'Next.js Setup', date: 'Today', preview: 'Initialize project dashboard-v1...', active: true },
    { id: '2', title: 'Fixing API Routes', date: 'Yesterday', preview: 'Error 500 in /api/auth...' },
    { id: '3', title: 'Tailwind Config', date: 'Yesterday', preview: 'How to extend theme colors?' },
    { id: '4', title: 'Marketing Copy', date: 'Previous 7 Days', preview: 'Drafting landing page header...' },
    { id: '5', title: 'Rust Tauri Setup', date: 'Previous 7 Days', preview: 'Understanding tauri.conf.json...' },
  ];

  const sections = ['Today', 'Yesterday', 'Previous 7 Days'] as const;
</script>

<div class={clsx(
  "h-full border-r shrink-0 overflow-hidden flex flex-col transition-colors",
  isOpen ? "w-[260px]" : "w-0 overflow-hidden",
  isDarkMode ? "bg-neutral-900/20 border-white/5" : "bg-neutral-50 border-neutral-200"
)}>
  {#if isOpen}
    <!-- Header / New Chat -->
    <div class={clsx("p-4 border-b", isDarkMode ? "border-white/5" : "border-neutral-200")}>
      <div class="flex items-center justify-between mb-3">
        <h3 class={clsx("text-sm font-semibold", isDarkMode ? "text-white" : "text-neutral-900")}>
          Sessions
        </h3>
        <button 
          onclick={onNewChat}
          class={clsx(
            "p-1.5 rounded transition-colors",
            isDarkMode 
              ? "bg-neutral-100 text-neutral-950 hover:bg-neutral-200" 
              : "bg-neutral-900 text-white hover:bg-neutral-800"
          )}
          title="New Session"
        >
          <MessageSquarePlus class="w-4 h-4" />
        </button>
      </div>
    </div>

    <!-- Search -->
    <div class="px-4 py-3">
      <div class="relative">
        <Search class="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-600" />
        <input 
          type="text" 
          placeholder="Search history..." 
          class={clsx(
            "w-full border rounded-md py-1.5 pl-8 pr-3 text-xs focus:outline-none focus:ring-1 transition-colors",
            isDarkMode 
              ? "bg-neutral-900 border-neutral-800 text-neutral-300 focus:ring-indigo-500/50 placeholder-neutral-600" 
              : "bg-white border-neutral-200 text-neutral-900 focus:ring-indigo-500/50 placeholder-neutral-400"
          )}
        />
      </div>
    </div>

    <!-- Session List -->
    <div class="flex-1 overflow-y-auto px-2 py-2 scrollbar-thin scrollbar-thumb-neutral-800">
      <div class="flex flex-col gap-1">
        {#each sections as section}
          <div class="px-3 py-2 text-[10px] font-semibold text-neutral-600 uppercase tracking-wider {section !== 'Today' ? 'mt-2' : ''}">
            {section}
          </div>
          {#each sessions.filter((s) => s.date === section) as session}
            <button 
              class={clsx(
                "group flex flex-col items-start w-full p-2.5 rounded-lg transition-all text-left relative",
                session.active 
                  ? (isDarkMode ? "bg-indigo-500/10 text-indigo-100" : "bg-indigo-50 text-indigo-900")
                  : (isDarkMode ? "text-neutral-400 hover:bg-white/5 hover:text-neutral-200" : "text-neutral-600 hover:bg-neutral-200/50 hover:text-neutral-900")
              )}
            >
              <div class="flex items-center justify-between w-full mb-0.5">
                <span class={clsx(
                  "text-xs font-medium truncate",
                  session.active ? (isDarkMode ? "text-indigo-300" : "text-indigo-700") : (isDarkMode ? "text-neutral-300" : "text-neutral-700")
                )}>
                  {session.title}
                </span>
                {#if session.active}
                  <div class={clsx("w-1.5 h-1.5 rounded-full", isDarkMode ? "bg-indigo-500" : "bg-indigo-600")}></div>
                {/if}
              </div>
              <div class="text-[11px] opacity-70 truncate w-full pr-4">
                {session.preview}
              </div>
              
              <div class="absolute right-1 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity">
                <div class={clsx("p-1 rounded", isDarkMode ? "hover:bg-neutral-800" : "hover:bg-neutral-300")}>
                  <MoreHorizontal class="w-3 h-3 text-neutral-500" />
                </div>
              </div>
            </button>
          {/each}
        {/each}
      </div>
    </div>
  {/if}
</div>
