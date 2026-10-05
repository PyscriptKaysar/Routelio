<script lang="ts">
  import { clsx } from 'clsx';
  import { 
    Settings as SettingsIcon, 
    Play, 
    Layout, 
    User, 
    Sliders 
  } from 'lucide-svelte';

  const { isDarkMode, initialTab = 'general' } = $props<{
    isDarkMode: boolean;
    initialTab?: string;
  }>();

  type TabId = 'general' | 'appearance' | 'account' | 'advanced';
  let activeTab = $state<TabId>('general');
  
  $effect(() => {
    activeTab = (initialTab as TabId) || 'general';
  });

  const tabs = [
    { id: 'general', label: 'General', icon: Play },
    { id: 'appearance', label: 'Appearance', icon: Layout },
    { id: 'account', label: 'Account', icon: User },
    { id: 'advanced', label: 'Advanced', icon: Sliders },
  ] as const;
</script>

<div class="h-full flex flex-col overflow-hidden max-w-5xl mx-auto w-full">
  <!-- Header -->
  <div class="px-8 pt-8 pb-4 shrink-0">
    <div class="flex items-center gap-3 mb-6">
      <SettingsIcon class={clsx("w-6 h-6", isDarkMode ? "text-neutral-400" : "text-neutral-600")} />
      <h1 class={clsx("text-2xl font-semibold tracking-tight", isDarkMode ? "text-white" : "text-neutral-900")}>
        Settings
      </h1>
    </div>

    <!-- Tab Navigation -->
    <div class="flex items-center gap-1 border-b">
      {#each tabs as { id, label, icon: Icon }}
        <button
          onclick={() => activeTab = id}
          class={clsx(
            "relative flex items-center gap-2 px-6 py-3 text-sm font-medium transition-colors select-none",
            activeTab === id
              ? (isDarkMode ? "text-white" : "text-neutral-900")
              : (isDarkMode ? "text-neutral-500 hover:text-neutral-300" : "text-neutral-500 hover:text-neutral-700")
          )}
          aria-label={label}
        >
          {#if activeTab === id}
            <div
              class={clsx("absolute bottom-0 left-0 right-0 h-0.5", isDarkMode ? "bg-white" : "bg-neutral-900")}
            ></div>
          {/if}
          <Icon class="w-4 h-4" />
          {label}
        </button>
      {/each}
    </div>
  </div>

  <!-- Content Area -->
  <div class="flex-1 overflow-y-auto px-8 pb-12">
    <div class="max-w-3xl space-y-8 py-4">
      
      {#if activeTab === 'general'}
        <!-- General Settings -->
        <div class={clsx(
          "rounded-lg border p-6 space-y-6",
          isDarkMode ? "bg-white/[0.02] border-white/5" : "bg-white border-neutral-200"
        )}>
          <div class="flex items-center gap-2">
            <div>
              <h3 class={clsx("text-sm font-semibold", isDarkMode ? "text-white" : "text-neutral-900")}>
                General Settings
              </h3>
              <p class={clsx("text-xs mt-1", isDarkMode ? "text-neutral-400" : "text-neutral-500")}>
                Configure general application settings
              </p>
            </div>
          </div>
          <div class="space-y-4">
            <div class="flex items-center justify-between">
              <div class="pr-8">
                <div class={clsx("text-sm font-medium", isDarkMode ? "text-neutral-200" : "text-neutral-800")}>
                  Auto-start
                </div>
                <div class={clsx("text-xs mt-0.5", isDarkMode ? "text-neutral-500" : "text-neutral-500")}>
                  Start app automatically on system login
                </div>
              </div>
              <button
                onclick={() => {}}
                class={clsx(
                  "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none",
                  isDarkMode ? "bg-neutral-700" : "bg-neutral-300"
                )}
                aria-label="Toggle auto-start"
              >
                <span
                  class={clsx(
                    "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out translate-x-0"
                  )}
                ></span>
              </button>
            </div>
          </div>
        </div>

      {:else if activeTab === 'appearance'}
        <!-- Appearance Settings -->
        <div class={clsx(
          "rounded-lg border p-6 space-y-6",
          isDarkMode ? "bg-white/[0.02] border-white/5" : "bg-white border-neutral-200"
        )}>
          <div class="flex items-center gap-2">
            <div>
              <h3 class={clsx("text-sm font-semibold", isDarkMode ? "text-white" : "text-neutral-900")}>
                Appearance
              </h3>
              <p class={clsx("text-xs mt-1", isDarkMode ? "text-neutral-400" : "text-neutral-500")}>
                Customize the look and feel
              </p>
            </div>
          </div>
          <div class="space-y-4">
            <div class="flex items-center justify-between">
              <div class="pr-8">
                <div class={clsx("text-sm font-medium", isDarkMode ? "text-neutral-200" : "text-neutral-800")}>
                  Dark Mode
                </div>
                <div class={clsx("text-xs mt-0.5", isDarkMode ? "text-neutral-500" : "text-neutral-500")}>
                  Toggle between light and dark themes
                </div>
              </div>
              <button
                onclick={() => {}}
                class={clsx(
                  "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none",
                  isDarkMode ? "bg-indigo-600" : "bg-neutral-300"
                )}
                aria-label="Toggle dark mode"
              >
                <span
                  class={clsx(
                    "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out",
                    isDarkMode ? "translate-x-5" : "translate-x-0"
                  )}
                ></span>
              </button>
            </div>
          </div>
        </div>

      {:else if activeTab === 'account'}
        <!-- Account Settings -->
        <div class={clsx(
          "rounded-lg border p-6 space-y-6",
          isDarkMode ? "bg-white/[0.02] border-white/5" : "bg-white border-neutral-200"
        )}>
          <div class="flex items-center gap-2">
            <div>
              <h3 class={clsx("text-sm font-semibold", isDarkMode ? "text-white" : "text-neutral-900")}>
                Account
              </h3>
              <p class={clsx("text-xs mt-1", isDarkMode ? "text-neutral-400" : "text-neutral-500")}>
                Manage your account settings
              </p>
            </div>
          </div>
          <div class="space-y-4">
            <div class="flex items-center gap-4 mb-4">
              <div class="w-16 h-16 rounded-full bg-gradient-to-tr from-indigo-500 to-purple-500 flex items-center justify-center text-white text-xl font-bold">
                JD
              </div>
              <div>
                <div class={clsx("font-medium", isDarkMode ? "text-white" : "text-neutral-900")}>John Doe</div>
                <div class={clsx("text-sm", isDarkMode ? "text-neutral-400" : "text-neutral-500")}>john.doe@example.com</div>
              </div>
            </div>
          </div>
        </div>

      {:else if activeTab === 'advanced'}
        <!-- Advanced Settings -->
        <div class={clsx(
          "rounded-lg border p-6 space-y-6",
          isDarkMode ? "bg-white/[0.02] border-white/5" : "bg-white border-neutral-200"
        )}>
          <div class="flex items-center gap-2">
            <div>
              <h3 class={clsx("text-sm font-semibold", isDarkMode ? "text-white" : "text-neutral-900")}>
                Advanced
              </h3>
              <p class={clsx("text-xs mt-1", isDarkMode ? "text-neutral-400" : "text-neutral-500")}>
                Advanced configuration options
              </p>
            </div>
          </div>
          <div class="space-y-4">
            <div class="flex items-center justify-between">
              <div class="pr-8">
                <div class={clsx("text-sm font-medium", isDarkMode ? "text-neutral-200" : "text-neutral-800")}>
                  Debug Mode
                </div>
                <div class={clsx("text-xs mt-0.5", isDarkMode ? "text-neutral-500" : "text-neutral-500")}>
                  Enable detailed logging for troubleshooting
                </div>
              </div>
              <button
                onclick={() => {}}
                class={clsx(
                  "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none",
                  isDarkMode ? "bg-neutral-700" : "bg-neutral-300"
                )}
                aria-label="Toggle debug mode"
              >
                <span
                  class={clsx(
                    "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out translate-x-0"
                  )}
                ></span>
              </button>
            </div>
          </div>
        </div>
      {/if}
    </div>
  </div>
</div>
