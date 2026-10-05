<script lang="ts">
  import { clsx } from 'clsx';
  import { ChevronDown, ChevronUp, CheckCircle, Circle, Loader } from 'lucide-svelte';
  
  type Step = { id: string; text: string; status: 'pending' | 'running' | 'completed' };

  const { title, steps, isDarkMode } = $props<{
    title: string;
    steps: Step[];
    isDarkMode: boolean;
  }>();
  
  let isExpanded = $state(true);
</script>

<div class={clsx(
  "border rounded-lg overflow-hidden transition-all",
  isDarkMode ? "border-white/10 bg-neutral-900/40" : "border-neutral-200 bg-white/60"
)}>
  <!-- Header -->
  <div 
    class={clsx(
      "flex items-center justify-between p-3 cursor-pointer transition-colors",
      isDarkMode ? "hover:bg-white/5" : "hover:bg-neutral-100"
    )}
    onclick={() => isExpanded = !isExpanded}
    onkeydown={(e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        isExpanded = !isExpanded;
      }
    }}
    role="button"
    tabindex="0"
  >
    <div class="flex items-center gap-2">
      <div class={clsx(
        "w-2 h-2 rounded-full",
        steps.every((s: Step) => s.status === 'completed') ? "bg-green-500" :
        steps.some((s: Step) => s.status === 'running') ? "bg-yellow-500" :
        "bg-neutral-500"
      )}></div>
      <span class={clsx("text-sm font-mono", isDarkMode ? "text-neutral-300" : "text-neutral-700")}>
        {title}
      </span>
    </div>
    <button class="p-1">
      {#if isExpanded}
        <ChevronUp class="w-4 h-4 text-neutral-500" />
      {:else}
        <ChevronDown class="w-4 h-4 text-neutral-500" />
      {/if}
    </button>
  </div>
  
  <!-- Steps -->
  {#if isExpanded}
    <div class={clsx("border-t p-3 space-y-2", isDarkMode ? "border-white/5" : "border-neutral-100")}>
      {#each steps as step}
        <div class="flex items-center gap-3">
          {#if step.status === 'completed'}
            <CheckCircle class="w-4 h-4 text-green-500" />
          {:else if step.status === 'running'}
            <Loader class="w-4 h-4 text-yellow-500 animate-spin" />
          {:else}
            <Circle class="w-4 h-4 text-neutral-500" />
          {/if}
          <span class={clsx("text-sm", isDarkMode ? "text-neutral-400" : "text-neutral-600")}>
            {step.text}
          </span>
        </div>
      {/each}
    </div>
  {/if}
</div>
