<script lang="ts">
  import { AlertTriangle, BadgeCheck, CircleX, Loader2, RotateCcw } from 'lucide-svelte';
  import { clsx } from 'clsx';
  import type { CheckItem } from '../../../lib/agent/turn';

  const { check, isDarkMode } = $props<{ check: CheckItem; isDarkMode: boolean }>();

  // Reason: this row is the only place the feed says "verified". It speaks
  // about the RESULT — the window compared with what the user asked for —
  // not about whether individual clicks landed.
  const view = $derived(
    {
      checking: {
        title: 'Checking the result against what you asked…',
        detail: '',
        cls: isDarkMode ? 'border-white/10 bg-white/[0.03] text-neutral-400' : 'border-neutral-200 bg-white text-neutral-500'
      },
      retrying: {
        title: "Didn't match what you asked — sent back to fix it",
        detail: check.problem,
        cls: 'border-amber-500/30 bg-amber-500/10 text-amber-300'
      },
      verified: {
        title: check.retried ? 'Verified — fixed, and now matches what you asked' : 'Verified — the result matches what you asked',
        detail: check.evidence,
        cls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
      },
      mismatch: {
        title: check.retried ? "Still doesn't match what you asked" : "Doesn't match what you asked",
        detail: check.problem || check.evidence,
        cls: 'border-rose-500/40 bg-rose-500/10 text-rose-300'
      },
      unclear: {
        title: "Couldn't confirm the result",
        detail: check.problem || 'Check the window yourself before relying on it.',
        cls: 'border-amber-500/30 bg-amber-500/10 text-amber-300'
      }
    }[check.state as CheckItem['state']]
  );
</script>

<div class={clsx('flex w-full items-start gap-2.5 rounded-xl border px-3.5 py-2.5', view.cls)}>
  <div class="mt-0.5 shrink-0">
    {#if check.state === 'checking'}
      <Loader2 class="h-4 w-4 animate-spin" />
    {:else if check.state === 'retrying'}
      <RotateCcw class="h-4 w-4" />
    {:else if check.state === 'verified'}
      <BadgeCheck class="h-4 w-4" />
    {:else if check.state === 'mismatch'}
      <CircleX class="h-4 w-4" />
    {:else}
      <AlertTriangle class="h-4 w-4" />
    {/if}
  </div>
  <div class="min-w-0">
    <p class="text-[13px] font-medium">{view.title}</p>
    {#if view.detail}
      <p class="mt-0.5 break-words text-[12px] leading-5 opacity-80">{view.detail}</p>
    {/if}
  </div>
</div>
