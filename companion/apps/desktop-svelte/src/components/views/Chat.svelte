<script lang="ts">
  import { tick } from 'svelte';
  import { AlertCircle, ArrowUp, Plus, RotateCw, Square } from 'lucide-svelte';
  import { clsx } from 'clsx';
  import { backend, busy, ensureBackend, items, newChat, send, stop } from '../../lib/agent/session';
  import { engineStatus, isEngineRunning } from '../../lib/stores';
  import type { CheckItem, Item, Step } from '../../lib/agent/turn';
  import { renderMarkdown } from '../../lib/markdown';
  import StepFeed from './chat/StepFeed.svelte';
  import CheckRow from './chat/CheckRow.svelte';

  const { isDarkMode } = $props<{ isDarkMode: boolean }>();

  let input = $state('');
  let scroller: HTMLDivElement | undefined = $state();
  let textarea: HTMLTextAreaElement | undefined = $state();

  // Things Routelio can genuinely do today — each of these works.
  const examples = [
    'What’s on my screen right now?',
    'What was I working on in the last 30 minutes?',
    'Open Calculator and work out 128 × 46',
    'Which windows do I have open?'
  ];

  type Block =
    | { kind: 'steps'; id: string; steps: Step[] }
    | { kind: 'check'; item: CheckItem }
    | { kind: 'text'; item: Exclude<Item, Step | CheckItem> };

  // Consecutive steps are drawn as one feed, so a task reads as a single
  // timeline instead of a stack of separate cards.
  const blocks = $derived.by(() => {
    const out: Block[] = [];
    for (const item of $items) {
      if (item.kind === 'step') {
        const last = out[out.length - 1];
        if (last?.kind === 'steps') last.steps.push(item);
        else out.push({ kind: 'steps', id: item.id, steps: [item] });
      } else if (item.kind === 'check') {
        out.push({ kind: 'check', item });
      } else {
        out.push({ kind: 'text', item });
      }
    }
    return out;
  });

  const ready = $derived($backend.phase === 'ready');
  // Reason: read the engine's live status (polled every 5s, and set at once
  // by the Watch toggle), not the snapshot taken at startup — after Watch was
  // turned off, Chat kept saying "watching your screen".
  const notWatchingWhy = $derived($engineStatus.error ?? $backend.error);

  // Reason: follow new content only while the reader is already at the
  // bottom. Yanking the view down while they scroll back through a long
  // change list is the kind of thing that makes a tool feel hostile.
  let pinned = true;
  function onScroll() {
    if (!scroller) return;
    pinned = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  }
  $effect(() => {
    void $items;
    if (pinned) void tick().then(() => scroller?.scrollTo({ top: scroller.scrollHeight }));
  });

  function submit(text = input) {
    if (!text.trim() || $busy) return;
    input = '';
    pinned = true;
    void send(text);
    void tick().then(resize);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }

  function resize() {
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }
</script>

<div class={clsx('flex h-full flex-col', isDarkMode ? 'text-neutral-200' : 'text-neutral-900')}>
  <!-- Status strip: is it actually running? -->
  <div class="flex h-11 shrink-0 items-center justify-between px-5">
    <div class="flex min-w-0 items-center gap-2 text-xs">
      {#if $backend.phase === 'starting'}
        <span class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber-400"></span>
        <span class="text-neutral-500">Starting Routelio…</span>
      {:else if $backend.phase === 'error'}
        <AlertCircle class="h-3.5 w-3.5 shrink-0 text-red-400" />
        <span class="truncate text-red-400" title={$backend.error ?? ''}>{$backend.error}</span>
        <button
          onclick={() => ensureBackend()}
          class={clsx(
            'flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition-colors',
            isDarkMode ? 'border-white/10 text-neutral-300 hover:bg-white/5' : 'border-neutral-300 text-neutral-700 hover:bg-neutral-100'
          )}
        >
          <RotateCw class="h-3 w-3" /> Retry
        </button>
      {:else if !$isEngineRunning}
        <span class="h-2 w-2 shrink-0 rounded-full bg-amber-400"></span>
        <span class="truncate text-amber-400" title={notWatchingWhy ?? ''}>
          Ready, but not watching the screen{notWatchingWhy ? ` — ${notWatchingWhy}` : ''}
        </span>
      {:else}
        <span class="h-2 w-2 shrink-0 rounded-full bg-emerald-400"></span>
        <span class="text-neutral-500">Ready · watching your screen</span>
      {/if}
    </div>

    {#if $items.length > 0}
      <button
        onclick={() => newChat()}
        class={clsx(
          'flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors',
          isDarkMode ? 'text-neutral-400 hover:bg-white/5 hover:text-neutral-200' : 'text-neutral-500 hover:bg-neutral-200/60 hover:text-neutral-800'
        )}
      >
        <Plus class="h-3.5 w-3.5" /> New chat
      </button>
    {/if}
  </div>

  <!-- Conversation -->
  <div bind:this={scroller} onscroll={onScroll} class="scrollbar-thin flex-1 overflow-y-auto px-5">
    <div class="mx-auto flex min-h-full max-w-2xl flex-col gap-5 pb-6 pt-2">
      {#if $items.length === 0}
        <div class="my-auto flex flex-col items-start pb-10">
          <h1 class={clsx('text-[28px] font-light tracking-tight', isDarkMode ? 'text-white' : 'text-neutral-900')}>
            What should I do?
          </h1>
          <p class="mt-2 max-w-md text-sm leading-6 text-neutral-500">
            I can read what's on your screen, remember what you worked on, and click and type in your apps — in the
            background, while you keep using your PC. You'll see every step and whether it really worked.
          </p>
          <div class="mt-7 flex w-full flex-col gap-2">
            {#each examples as example}
              <button
                onclick={() => submit(example)}
                disabled={!ready}
                class={clsx(
                  'w-full rounded-xl border px-4 py-2.5 text-left text-sm transition-colors disabled:opacity-40',
                  isDarkMode
                    ? 'border-white/10 bg-white/[0.03] text-neutral-300 hover:border-white/20 hover:bg-white/[0.06]'
                    : 'border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50'
                )}
              >
                {example}
              </button>
            {/each}
          </div>
        </div>
      {/if}

      {#each blocks as block (block.kind === 'steps' ? block.id : block.item.id)}
        {#if block.kind === 'steps'}
          <StepFeed steps={block.steps} {isDarkMode} />
        {:else if block.kind === 'check'}
          <CheckRow check={block.item} {isDarkMode} />
        {:else if block.item.kind === 'user'}
          <div
            class={clsx(
              'max-w-[85%] self-end whitespace-pre-wrap rounded-[20px] px-4 py-2.5 text-[15px] font-medium',
              isDarkMode ? 'bg-neutral-100 text-neutral-950' : 'bg-neutral-900 text-white'
            )}
          >
            {block.item.text}
          </div>
        {:else if block.item.kind === 'assistant'}
          <div class={clsx('prose-reply w-full px-1 text-[15px] leading-7', isDarkMode ? 'text-neutral-300' : 'text-neutral-800')}>
            <!-- Safe: renderMarkdown escapes everything before adding its few tags. -->
            {@html renderMarkdown(block.item.text)}
          </div>
        {:else}
          <div class="flex w-full items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-300">
            <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" />
            <span>{block.item.text}</span>
          </div>
        {/if}
      {/each}

      {#if $busy && $items[$items.length - 1]?.kind === 'user'}
        <div class="flex items-center gap-2 px-1 text-sm text-neutral-500">
          <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-400"></span> Thinking…
        </div>
      {/if}
    </div>
  </div>

  <!-- Input dock -->
  <div class="shrink-0 px-5 pb-5">
    <div
      class={clsx(
        'mx-auto flex max-w-2xl items-end gap-2 rounded-[22px] border p-2 shadow-xl transition-colors',
        isDarkMode ? 'border-white/10 bg-neutral-900 focus-within:border-white/25' : 'border-neutral-200 bg-white focus-within:border-indigo-300'
      )}
    >
      <textarea
        bind:this={textarea}
        bind:value={input}
        oninput={resize}
        onkeydown={onKeyDown}
        rows={1}
        placeholder={ready ? 'Ask about your screen, or tell me what to do…' : 'Starting…'}
        class={clsx(
          'max-h-40 min-h-[40px] flex-1 resize-none border-none bg-transparent px-3 py-2 text-[15px] focus:outline-none focus:ring-0',
          isDarkMode ? 'text-neutral-100 placeholder-neutral-600' : 'text-neutral-900 placeholder-neutral-400'
        )}
      ></textarea>

      {#if $busy}
        <button
          onclick={() => stop()}
          title="Stop"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-500 text-white transition-colors hover:bg-rose-400"
        >
          <Square class="h-4 w-4 fill-current" />
        </button>
      {:else}
        <button
          onclick={() => submit()}
          disabled={!input.trim() || !ready}
          title="Send"
          class={clsx(
            'flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed',
            isDarkMode
              ? 'bg-white text-black hover:bg-neutral-200 disabled:bg-neutral-800 disabled:text-neutral-600'
              : 'bg-neutral-900 text-white hover:bg-neutral-700 disabled:bg-neutral-200 disabled:text-neutral-400'
          )}
        >
          <ArrowUp class="h-5 w-5" />
        </button>
      {/if}
    </div>
  </div>
</div>

<style>
  /* Spacing for the handful of tags renderMarkdown emits. */
  .prose-reply :global(p + p),
  .prose-reply :global(p + ul),
  .prose-reply :global(p + ol),
  .prose-reply :global(ul + p),
  .prose-reply :global(ol + p),
  .prose-reply :global(pre + p),
  .prose-reply :global(p + pre) {
    margin-top: 0.65rem;
  }
  .prose-reply :global(ul),
  .prose-reply :global(ol) {
    padding-left: 1.25rem;
  }
  .prose-reply :global(ul) {
    list-style: disc;
  }
  .prose-reply :global(ol) {
    list-style: decimal;
  }
  .prose-reply :global(li) {
    margin: 0.15rem 0;
  }
  .prose-reply :global(.nested) {
    padding-left: 2.5rem;
  }
  .prose-reply :global(ol + ul),
  .prose-reply :global(ul + ol) {
    margin-top: 0.15rem;
  }
  .prose-reply :global(strong) {
    font-weight: 600;
    color: inherit;
    filter: brightness(1.25);
  }
  .prose-reply :global(code) {
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.86em;
    padding: 0.1em 0.35em;
    border-radius: 0.35rem;
    background: rgba(127, 127, 127, 0.18);
  }
  .prose-reply :global(pre) {
    overflow-x: auto;
    padding: 0.75rem 0.9rem;
    border-radius: 0.6rem;
    background: rgba(127, 127, 127, 0.14);
  }
  .prose-reply :global(pre code) {
    padding: 0;
    background: none;
  }
  .prose-reply :global(a) {
    color: #818cf8;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
</style>
