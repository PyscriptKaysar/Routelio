<script lang="ts">
  import { Bolt, User, CreditCard, HelpCircle, Bug, LogOut, ExternalLink, Globe, Shield, Keyboard, Settings, Sparkles } from 'lucide-svelte';
  import { clsx } from 'clsx';
  import { onMount } from 'svelte';
  
  const { isDarkMode, onNavigate } = $props<{
    isDarkMode: boolean;
    onNavigate: (view: 'hub' | 'chat' | 'brain' | 'widget' | 'rewind' | 'settings', tab?: string) => void;
  }>();
  
  let isOpen = $state(false);
  let container: HTMLElement;
  
  // Close on click outside
  function handleClickOutside(event: MouseEvent) {
    if (container && !container.contains(event.target as Node)) {
      isOpen = false;
    }
  }
  
  onMount(() => {
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  });
  
  type MenuItem = {
    icon: any;
    label: string;
    action?: () => void;
    isExternal?: boolean;
  };

  const menuGroups: { label: string; items: MenuItem[] }[] = [
    {
      label: 'Account',
      items: [
        { icon: User, label: 'Profile', action: () => onNavigate('settings', 'account'), isExternal: false },
        { icon: CreditCard, label: 'Billing', action: () => onNavigate('settings', 'account'), isExternal: false },
      ]
    },
    {
      label: 'App',
      items: [
        { icon: Settings, label: 'Settings', action: () => onNavigate('settings', 'general'), isExternal: false },
        { icon: Globe, label: 'Language', action: () => onNavigate('settings', 'general'), isExternal: false },
        { icon: Keyboard, label: 'Shortcuts', action: () => onNavigate('settings', 'general'), isExternal: false },
        { icon: Shield, label: 'Privacy', action: () => onNavigate('settings', 'advanced'), isExternal: false },
        { icon: Sparkles, label: 'LLM Test', action: () => onNavigate('widget'), isExternal: false },
      ]
    },
    {
      label: 'Support',
      items: [
        { icon: HelpCircle, label: 'Help Center', isExternal: false },
        { 
          icon: Bug, 
          label: 'Report a Bug', 
          action: () => window.open('https://companion-os.com/feedback', '_blank'),
          isExternal: true
        },
      ]
    }
  ];
</script>

<div bind:this={container} class="relative">
  <button
   onclick={() => isOpen = !isOpen}
   class={clsx(
     "flex items-center justify-center w-9 h-8 rounded-md transition-colors no-drag",
     isOpen
       ? (isDarkMode ? "bg-white/10 text-white" : "bg-neutral-200/50 text-neutral-900")
       : (isDarkMode ? "text-neutral-500 hover:text-neutral-300 hover:bg-white/5" : "text-neutral-500 hover:text-neutral-700 hover:bg-neutral-200/50")
   )}
   title="Settings"
 >
    <Bolt class="w-4.5 h-4.5" />
  </button>

  {#if isOpen}
    <div class={clsx(
      "absolute top-full right-0 mt-2 w-56 rounded-xl border shadow-2xl overflow-hidden backdrop-blur-xl animate-in fade-in zoom-in-95 duration-100 origin-top-right z-50",
      isDarkMode ? "bg-neutral-900/95 border-white/10" : "bg-white/95 border-neutral-200"
    )}>
       <!-- Header -->
       <div class={clsx("px-4 py-3 border-b flex items-center gap-3", isDarkMode ? "border-white/5" : "border-neutral-100")}>
            <div class="w-8 h-8 rounded-full bg-gradient-to-tr from-indigo-500 to-purple-500 flex items-center justify-center text-white font-bold text-xs shadow-inner">
                JD
            </div>
            <div class="flex-1 min-w-0">
                <div class={clsx("text-xs font-semibold truncate", isDarkMode ? "text-white" : "text-neutral-900")}>
                    John Doe
                </div>
                <div class={clsx("text-[10px] truncate", isDarkMode ? "text-neutral-400" : "text-neutral-500")}>
                    Pro Plan
                </div>
            </div>
       </div>

       <div class="p-1.5 overflow-y-auto max-h-[calc(100vh-150px)]">
            {#each menuGroups as group}
                <div class="mb-2 last:mb-0">
                    <div class={clsx(
                      "px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider",
                      isDarkMode ? "text-neutral-500" : "text-neutral-400"
                    )}>
                        {group.label}
                    </div>
                    <div class="space-y-0.5">
                        {#each group.items as item}
                            {@const Icon = item.icon}
                            <button
                                onclick={() => {
                                    if (item.action) item.action();
                                    isOpen = false;
                                }}
                                class={clsx(
                                  "w-full flex items-center justify-between px-2 py-1.5 rounded-md text-xs transition-colors group",
                                  isDarkMode ? "text-neutral-300 hover:bg-white/5 hover:text-white" : "text-neutral-700 hover:bg-neutral-100 hover:text-neutral-900"
                                )}
                            >
                                <div class="flex items-center gap-2.5">
                                    <Icon class={clsx("w-3.5 h-3.5 opacity-70 group-hover:opacity-100 transition-opacity")} />
                                    <span>{item.label}</span>
                                </div>
                                {#if item.isExternal}
                                  <ExternalLink class="w-3 h-3 opacity-40" />
                                {/if}
                            </button>
                        {/each}
                    </div>
                </div>
            {/each}
            
            <div class={clsx("h-px w-full my-1", isDarkMode ? "bg-white/5" : "bg-neutral-100")}></div>

            <button class={clsx(
              "w-full flex items-center gap-2.5 px-2 py-1.5 rounded-md text-xs transition-colors group",
              isDarkMode ? "text-red-400 hover:bg-red-500/10" : "text-red-600 hover:bg-red-50"
            )}>
                <LogOut class="w-3.5 h-3.5 opacity-70" />
                <span>Sign Out</span>
            </button>
       </div>
       
       <div class={clsx("px-3 py-2 border-t text-[10px] text-center", isDarkMode ? "border-white/5 text-neutral-600" : "border-neutral-100 text-neutral-400")}>
            Companion OS v1.0.4
       </div>
    </div>
  {/if}
</div>
