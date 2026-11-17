<script lang="ts">
  import { AlertTriangle, Ban, Check, ChevronRight, Eye, Loader2, X } from 'lucide-svelte';
  import { clsx } from 'clsx';
  import type { Step } from '../../../lib/agent/turn';

  const { step, isDarkMode } = $props<{ step: Step; isDarkMode: boolean }>();

  let open = $state(false);

  // Reason: a refusal or a failure is the thing the user most needs to read,
  // so those rows open themselves. Verified steps stay folded.
  $effect(() => {
    if (step.tone === 'blocked' || step.tone === 'error') open = true;
  });

  const hasDetail = $derived(!!step.summary || step.changes.length > 0 || step.subSteps.length > 0);

  // Colour comes from the tone, and the tone comes from the engine's verdict.
  // Reason: a step that landed is neutral, not green. Green is kept for one
  // thing — the result check saying the outcome matches the request.
  const tone = $derived(
    {
      running: { text: 'text-indigo-400', ring: 'border-indigo-500/40 bg-indigo-500/10' },
      done: step.acts
        ? { text: isDarkMode ? 'text-neutral-300' : 'text-neutral-600', ring: isDarkMode ? 'border-white/20 bg-white/5' : 'border-neutral-300 bg-neutral-100' }
        : { text: 'text-neutral-500', ring: isDarkMode ? 'border-white/10 bg-white/5' : 'border-neutral-200 bg-neutral-100' },
      caution: { text: 'text-amber-400', ring: 'border-amber-500/40 bg-amber-500/10' },
      blocked: { text: 'text-rose-400', ring: 'border-rose-500/40 bg-rose-500/10' },
      error: { text: 'text-red-400', ring: 'border-red-500/40 bg-red-500/10' }
    }[step.tone as Step['tone']]
  );

  function changeClass(line: string): string {
    if (line.startsWith('+')) return 'text-emerald-400/90';
    if (line.startsWith('-')) return 'text-rose-400/90';
    if (line.startsWith('~')) return 'text-amber-300/90';
    return 'text-neutral-500';
  }

  function seconds(ms: number): string {
    return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
  }
</script>

<div class="relative pl-9">
  <!-- Node on the rail -->
  <div class={clsx('absolute left-0 top-[7px] flex h-6 w-6 items-center justify-center rounded-full border', tone.ring, tone.text)}>
    {#if step.tone === 'running'}
      <Loader2 class="h-3.5 w-3.5 animate-spin" />
    {:else if step.tone === 'done' && step.acts}
      <Check class="h-3.5 w-3.5" strokeWidth={3} />
    {:else if step.tone === 'done'}
      <Eye class="h-3.5 w-3.5" />
    {:else if step.tone === 'caution'}
      <AlertTriangle class="h-3.5 w-3.5" />
    {:else if step.tone === 'blocked'}
      <Ban class="h-3.5 w-3.5" />
    {:else}
      <X class="h-3.5 w-3.5" strokeWidth={3} />
    {/if}
  </div>

  <button
    type="button"
    disabled={!hasDetail}
    onclick={() => (open = !open)}
    class={clsx(
      'group flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors',
      hasDetail && (isDarkMode ? 'hover:bg-white/5' : 'hover:bg-neutral-100'),
      !hasDetail && 'cursor-default'
    )}
  >
    <span
      class={clsx(
        'min-w-0 flex-1 truncate text-[13.5px]',
        step.acts ? (isDarkMode ? 'text-neutral-200' : 'text-neutral-800') : 'text-neutral-500'
      )}
    >
      {step.label}
    </span>

    {#if step.verdict}
      <span class={clsx('shrink-0 text-[11px] font-medium', step.acts || step.tone !== 'done' ? tone.text : 'text-neutral-500')}>
        {step.verdict}
      </span>
    {/if}

    <!-- Where it ran. Only shown once known, and only for steps that act. -->
    {#if step.acts && step.foreground === true}
      <span class="shrink-0 rounded-full border border-amber-500/40 px-2 py-0.5 text-[10px] font-medium text-amber-400">
        took focus
      </span>
    {:else if step.acts && step.foreground === false && step.tone !== 'blocked' && step.tone !== 'error'}
      <span
        class={clsx(
          'shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium',
          isDarkMode ? 'border-white/10 text-neutral-500' : 'border-neutral-200 text-neutral-500'
        )}
      >
        background
      </span>
    {/if}

    {#if step.tookMs}
      <span class="w-10 shrink-0 text-right font-mono text-[10px] text-neutral-600">{seconds(step.tookMs)}</span>
    {/if}

    {#if hasDetail}
      <ChevronRight class={clsx('h-3.5 w-3.5 shrink-0 text-neutral-600 transition-transform', open && 'rotate-90')} />
    {/if}
  </button>

  {#if open && hasDetail}
    <div class="pb-2 pl-2 pr-2">
      {#if step.summary}
        <p
          class={clsx(
            'text-[12.5px] leading-5',
            step.acts ? (isDarkMode ? 'text-neutral-400' : 'text-neutral-600') : 'whitespace-pre-wrap font-mono text-[11px] text-neutral-500'
          )}
        >
          {step.summary}
        </p>
      {/if}
      {#if step.subSteps.length > 0}
        <ol class="mt-1.5 space-y-0.5 text-[12px] leading-5">
          {#each step.subSteps as sub, i}
            <li class="flex gap-2">
              <span class="w-5 shrink-0 text-right font-mono text-[10px] leading-5 text-neutral-600">{i + 1}</span>
              <span class={clsx('shrink-0', isDarkMode ? 'text-neutral-300' : 'text-neutral-700')}>{sub.name}</span>
              <span class="text-neutral-600">→</span>
              <span
                class={clsx(
                  'min-w-0 break-words',
                  sub.tone === 'blocked' || sub.tone === 'error'
                    ? 'text-rose-400'
                    : sub.tone === 'caution'
                      ? 'text-amber-400/90'
                      : 'text-neutral-500'
                )}
              >
                {sub.effect || '—'}
              </span>
            </li>
          {/each}
          {#each step.notAttempted as name}
            <li class="flex gap-2 text-neutral-600">
              <span class="w-5 shrink-0"></span>
              <span class="line-through">{name}</span>
              <span>not attempted</span>
            </li>
          {/each}
        </ol>
      {:else if step.changes.length > 0}
        <ul class="mt-1.5 space-y-0.5 font-mono text-[11px] leading-5">
          {#each step.changes as line}
            <li class={clsx('break-words', changeClass(line))}>{line}</li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</div>
