<script lang="ts">
  import { clsx } from 'clsx';
  import { CheckCircle2, Circle, Loader2, ListTodo, MoreHorizontal } from 'lucide-svelte';

  export interface PlanStep {
    id: string;
    title: string;
    description?: string;
    status: 'completed' | 'in-progress' | 'pending';
  }

  export interface Plan {
    title: string;
    steps: PlanStep[];
  }

  const { plan, isDarkMode } = $props<{
    plan: Plan | null;
    isDarkMode: boolean;
  }>();

  const completedCount = $derived(plan ? plan.steps.filter((s: PlanStep) => s.status === 'completed').length : 0);
  const progress = $derived(plan && plan.steps.length > 0 ? Math.round((completedCount / plan.steps.length) * 100) : 0);
</script>

{#if !plan}
  <div class={clsx(
    "h-full flex flex-col items-center justify-center text-center border-l transition-colors p-4",
    isDarkMode ? "border-white/5 bg-neutral-900/20 text-neutral-500" : "border-neutral-200 bg-neutral-50 text-neutral-400"
  )}>
    <div class={clsx("w-10 h-10 rounded-lg flex items-center justify-center mb-3", isDarkMode ? "bg-neutral-800/50" : "bg-neutral-200")}>
      <ListTodo class="w-5 h-5 opacity-50" />
    </div>
    <h3 class={clsx("text-xs font-medium mb-1", isDarkMode ? "text-neutral-400" : "text-neutral-600")}>No Active Plan</h3>
    <p class="text-[10px] text-neutral-600 max-w-[150px]">
      Ask the AI to start a project or define a workflow.
    </p>
  </div>
{:else}
  <div class={clsx(
    "h-full flex flex-col border-l transition-colors",
    isDarkMode ? "border-white/5 bg-neutral-900/20" : "border-neutral-200 bg-neutral-50"
  )}>
    <!-- Header -->
    <div class={clsx("p-4 border-b", isDarkMode ? "border-white/5" : "border-neutral-200")}>
      <div class="flex items-start justify-between mb-3">
        <div>
          <h2 class="text-[10px] font-bold text-neutral-500 uppercase tracking-widest mb-1">Current Mission</h2>
          <h3 class={clsx("text-sm font-semibold leading-tight", isDarkMode ? "text-neutral-200" : "text-neutral-800")}>{plan.title}</h3>
        </div>
        <button class="text-neutral-500 hover:text-neutral-300">
          <MoreHorizontal class="w-4 h-4" />
        </button>
      </div>

      <!-- Progress Bar -->
      <div class="flex items-center gap-2 mb-1">
        <div class={clsx("flex-1 h-1.5 rounded-full overflow-hidden", isDarkMode ? "bg-neutral-800" : "bg-neutral-200")}>
          <div
            style={`width: ${progress}%`}
            class="h-full bg-indigo-500 transition-all duration-300"
          ></div>
        </div>
        <span class="text-[10px] font-mono text-indigo-400">{progress}%</span>
      </div>
    </div>

    <!-- Steps List -->
    <div class="flex-1 overflow-y-auto p-3 scrollbar-thin scrollbar-thumb-neutral-800">
      <div class="space-y-2">
        {#each plan.steps as step, index}
          <div
            class={clsx(
              "relative p-3 rounded-lg border transition-all",
              step.status === 'in-progress'
                ? (isDarkMode ? "bg-indigo-500/5 border-indigo-500/20 shadow-sm" : "bg-indigo-50 border-indigo-200 shadow-sm")
                : (isDarkMode ? "bg-neutral-900/40 border-white/5" : "bg-white border-neutral-200")
            )}
          >
            {#if index !== plan.steps.length - 1}
              <div class={clsx("absolute left-[19px] top-[32px] bottom-[-10px] w-px z-0", isDarkMode ? "bg-white/5" : "bg-neutral-200")}></div>
            {/if}

            <div class="relative z-10 flex gap-3">
              <div class="mt-0.5 shrink-0">
                {#if step.status === 'completed'}
                  <CheckCircle2 class="w-3.5 h-3.5 text-emerald-500" />
                {:else if step.status === 'in-progress'}
                  <Loader2 class="w-3.5 h-3.5 text-indigo-500 animate-spin" />
                {:else}
                  <Circle class="w-3.5 h-3.5 text-neutral-600" />
                {/if}
              </div>

              <div class="flex-1 min-w-0">
                <h4 class={clsx(
                  "text-xs font-medium mb-0.5 truncate",
                  step.status === 'completed'
                    ? "text-neutral-400 line-through decoration-neutral-700"
                    : step.status === 'in-progress'
                      ? (isDarkMode ? "text-indigo-200" : "text-indigo-800")
                      : (isDarkMode ? "text-neutral-300" : "text-neutral-700")
                )}>
                  {step.title}
                </h4>
                {#if step.description}
                  <p class="text-[10px] text-neutral-500 leading-relaxed line-clamp-3">
                    {step.description}
                  </p>
                {/if}
              </div>
            </div>
          </div>
        {/each}
      </div>
    </div>
  </div>
{/if}
