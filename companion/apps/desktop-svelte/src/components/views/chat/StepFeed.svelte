<script lang="ts">
  import { MousePointerClick } from 'lucide-svelte';
  import { clsx } from 'clsx';
  import type { Step } from '../../../lib/agent/turn';
  import StepRow from './StepRow.svelte';

  const { steps, isDarkMode } = $props<{ steps: Step[]; isDarkMode: boolean }>();

  // The line under a finished run: did it work behind the user's back, or
  // did it have to borrow the foreground? Derived from what each step
  // reported — never assumed.
  const footer = $derived.by(() => {
    if (steps.some((s: Step) => s.tone === 'running')) return null;
    const acted = steps.filter((s: Step) => s.acts && s.foreground !== null && s.tone !== 'blocked' && s.tone !== 'error');
    if (acted.length === 0) return null;
    const borrowed = acted.filter((s: Step) => s.foreground).length;
    if (borrowed === 0) {
      return { calm: true, text: 'Ran in the background — your mouse and keyboard were never touched.' };
    }
    return {
      calm: false,
      text:
        borrowed === acted.length
          ? 'These steps needed the real keyboard or mouse; the window was brought forward and focus handed back.'
          : `${borrowed} of ${acted.length} steps needed the real keyboard or mouse; the rest ran in the background.`
    };
  });
</script>

<div
  class={clsx(
    'relative w-full rounded-2xl border px-3 py-2',
    isDarkMode ? 'border-white/10 bg-neutral-900/50' : 'border-neutral-200 bg-white/70'
  )}
>
  <!-- The rail the step nodes sit on -->
  <div class={clsx('absolute bottom-5 left-[23px] top-5 w-px', isDarkMode ? 'bg-white/10' : 'bg-neutral-200')}></div>

  {#each steps as step (step.id)}
    <StepRow {step} {isDarkMode} />
  {/each}

  {#if footer}
    <div class={clsx('mt-1 flex items-center gap-2 border-t py-2 pl-9 pr-2 text-[11.5px]', isDarkMode ? 'border-white/5' : 'border-neutral-100')}>
      <MousePointerClick class={clsx('h-3.5 w-3.5 shrink-0', footer.calm ? 'text-emerald-500/80' : 'text-amber-500/80')} />
      <span class="text-neutral-500">{footer.text}</span>
    </div>
  {/if}
</div>
