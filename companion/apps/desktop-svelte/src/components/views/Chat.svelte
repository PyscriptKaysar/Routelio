<script lang="ts">
  import { onMount } from 'svelte';
  import { Mic, Send, Paperclip, Monitor, User, Bot, Sparkles, Sidebar, PanelLeft, BrainCircuit, StopCircle, ArrowUp, Command, ChevronRight } from 'lucide-svelte';
  import { clsx } from 'clsx';
  import ActionBlock from './chat/ActionBlock.svelte';
  import PlanPanel from './chat/PlanPanel.svelte';
  import SessionSidebar from './chat/SessionSidebar.svelte';
  import ChatSettings from './chat/ChatSettings.svelte';
  
  const { initialPrompt, isWatching, isDarkMode } = $props<{
    initialPrompt?: string;
    isWatching: boolean;
    isDarkMode: boolean;
  }>();
  
  type MessageType = 'user' | 'ai' | 'action';
  
  interface Message {
    id: string;
    type: MessageType;
    content?: string;
    actionData?: {
      title: string;
      steps: { id: string; text: string; status: 'pending' | 'running' | 'completed' }[];
    };
  }
  
  interface PlanStep {
    id: string;
    title: string;
    description?: string;
    status: 'completed' | 'in-progress' | 'pending';
  }
  
  interface Plan {
    title: string;
    steps: PlanStep[];
  }
  
  let input = $state('');
  let isPlanOpen = $state(true);
  let isSidebarOpen = $state(true);
  let mode = $state<'ask' | 'act'>('ask');
  
  // Mock Active Plan Data
  let activePlan = $state<Plan | null>({
    title: 'Setup Next.js Dashboard',
    steps: [
      { id: '1', title: 'Initialize Project Structure', description: 'Run create-next-app and setup base folders.', status: 'completed' },
      { id: '2', title: 'Configure Tailwind CSS', description: 'Setup content paths and custom theme tokens.', status: 'completed' },
      { id: '3', title: 'Install Dependencies', description: 'Adding framer-motion, lucide-react, and clsx.', status: 'in-progress' },
      { id: '4', title: 'Create App Shell', description: 'Implement Sidebar and Top Navigation.', status: 'pending' },
      { id: '5', title: 'Verify Deployment', status: 'pending' },
    ]
  });
  
  let messages = $state<Message[]>([
    { 
      id: '1', 
      type: 'user', 
      content: 'Can you help me setup a new Next.js project with Tailwind?' 
    },
    { 
      id: '2', 
      type: 'ai', 
      content: 'I\'ll help you initialize the project. I\'ll start by creating the directory structure and installing the necessary dependencies.' 
    },
    {
      id: '4',
      type: 'action',
      actionData: {
        title: 'npx create-next-app@latest dashboard-v1',
        steps: [
          { id: 's1', text: 'Initializing project...', status: 'completed' },
          { id: 's2', text: 'Installing react, react-dom, next...', status: 'completed' },
          { id: 's3', text: 'Configuring eslint...', status: 'completed' },
          { id: 's4', text: 'Success! Created dashboard-v1 at /Users/dev/dashboard-v1', status: 'completed' }
        ]
      }
    },
    {
      id: '5',
      type: 'action',
      actionData: {
        title: 'npm install lucide-react clsx tailwind-merge',
        steps: [
          { id: 's1', text: 'Resolving packages...', status: 'completed' },
          { id: 's2', text: 'Fetching manifests...', status: 'completed' },
          { id: 's3', text: 'Added 3 packages in 2.4s', status: 'completed' }
        ]
      }
    },
    { 
        id: '6', 
        type: 'ai', 
        content: 'I\'ve set up the project and installed the UI libraries. Would you like me to start the development server now?' 
    },
  ]);
  
  let messagesEndRef: HTMLDivElement;
  
  // Handle initial prompt
  onMount(() => {
    if (initialPrompt && !messages.find(m => m.content === initialPrompt)) {
      messages = [
        ...messages, 
        { id: Date.now().toString(), type: 'user', content: initialPrompt }
      ];
      setTimeout(() => {
        messages = [
          ...messages,
          { 
            id: (Date.now() + 1).toString(), 
            type: 'ai', 
            content: 'Processing your request...' 
          }
        ];
      }, 600);
    }
    scrollToBottom();
  });
  
  function scrollToBottom() {
    if (messagesEndRef) {
      messagesEndRef.scrollIntoView({ behavior: 'smooth' });
    }
  }
  
  $effect(() => {
    scrollToBottom();
  });
  
  function handleSend(e?: Event) {
    e?.preventDefault();
    if (!input.trim()) return;
  
    messages = [...messages, { id: Date.now().toString(), type: 'user', content: input }];
    input = '';
    
    // Simulate generic response
    setTimeout(() => {
      messages = [
        ...messages, 
        { 
          id: (Date.now() + 1).toString(), 
          type: 'ai', 
          content: 'I\'ve noted that. Is there anything else you need assistance with right now?' 
        }
      ];
    }, 1000);
  }
  
  function handleNewChat() {
    messages = []; 
    activePlan = null;
  }
  
  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }
</script>

<div class={clsx("flex h-full overflow-hidden font-sans selection:bg-indigo-500/30 transition-colors", isDarkMode ? "bg-neutral-950 text-neutral-200" : "bg-neutral-50 text-neutral-900")}>
  <!-- LEFT: Session Sidebar -->
  <SessionSidebar isOpen={isSidebarOpen} onNewChat={handleNewChat} {isDarkMode} />

  <!-- CENTER: Main Chat Area -->
  <div class="flex-1 flex flex-col min-w-0 relative">
    
    <!-- Minimal Header -->
    <div class={clsx(
        "absolute top-0 left-0 right-0 h-14 flex items-center justify-between px-6 z-10 transition-all",
        isDarkMode 
            ? "bg-gradient-to-b from-neutral-950 to-transparent" 
            : "bg-gradient-to-b from-neutral-50 to-transparent"
    )}>
         <button 
            onclick={() => isSidebarOpen = !isSidebarOpen}
            class={clsx("transition-colors p-2", isDarkMode ? "text-neutral-500 hover:text-white" : "text-neutral-400 hover:text-neutral-800")}
        >
            <PanelLeft class="w-5 h-5" />
        </button>
        <button 
            onclick={() => isPlanOpen = !isPlanOpen}
            class={clsx("transition-colors p-2", isDarkMode ? "text-neutral-500 hover:text-white" : "text-neutral-400 hover:text-neutral-800")}
        >
            <Sidebar class="w-5 h-5" />
        </button>
    </div>

    <!-- 1. Conversation Stream -->
    <div class="flex-1 overflow-y-auto px-4 pt-20 pb-32 scrollbar-thin scrollbar-thumb-neutral-800 scrollbar-track-transparent">
      <div class="max-w-3xl mx-auto flex flex-col gap-8">
        {#each messages as msg}
          <div class={clsx("flex flex-col", msg.type === 'user' ? 'items-end' : 'items-start')}>
            
            <!-- User Message: White/Dark Pill -->
            {#if msg.type === 'user'}
              <div class={clsx(
                  "px-5 py-2.5 rounded-[20px] text-[15px] font-medium max-w-[85%] shadow-sm",
                  isDarkMode ? "bg-neutral-100 text-neutral-950" : "bg-indigo-600 text-white"
              )}>
                {msg.content}
              </div>
            {/if}

            <!-- AI Message: Plain Text -->
            {#if msg.type === 'ai'}
              <div class={clsx(
                  "text-[15px] leading-7 px-1 max-w-3xl w-full transition-colors",
                  isDarkMode ? "text-neutral-300" : "text-neutral-800"
              )}>
                {msg.content}
              </div>
            {/if}

            <!-- Action Block: Collapsible Row -->
            {#if msg.type === 'action' && msg.actionData}
              <div class="w-full">
                <ActionBlock title={msg.actionData.title} steps={msg.actionData.steps} {isDarkMode} />
              </div>
            {/if}
            
          </div>
        {/each}
        <div bind:this={messagesEndRef}></div>
      </div>
    </div>

    <!-- 2. Floating Input Dock -->
    <div class="absolute bottom-6 left-0 right-0 px-4">
      <div class="max-w-3xl mx-auto flex flex-col gap-2">
        <!-- Input Bar -->
        <div class={clsx(
            "backdrop-blur-xl border rounded-[24px] shadow-2xl p-2 flex items-center gap-2 transition-all focus-within:ring-1",
            isDarkMode 
                ? "bg-neutral-900/90 border-white/10 focus-within:ring-white/20" 
                : "bg-white/90 border-neutral-200 focus-within:ring-indigo-300 shadow-xl"
        )}>
          
          <button class={clsx(
              "p-2.5 transition-colors rounded-full",
              isDarkMode ? "text-neutral-500 hover:text-white hover:bg-white/5" : "text-neutral-400 hover:text-neutral-800 hover:bg-neutral-100"
          )}>
            <Paperclip class="w-5 h-5" />
          </button>

          <textarea
            bind:value={input}
            onkeydown={handleKeyDown}
            placeholder={mode === 'act' ? "Describe a task to execute..." : "Ask me anything about workflows..."}
            class={clsx(
                "flex-1 bg-transparent border-none px-2 py-3 max-h-32 min-h-[44px] focus:ring-0 focus:outline-none resize-none text-[15px]",
                isDarkMode ? "text-neutral-200 placeholder-neutral-500" : "text-neutral-900 placeholder-neutral-400"
            )}
            rows={1}
          ></textarea>

          {#if isWatching}
             <div class="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-500/10 rounded-full border border-indigo-500/20 mr-1">
                <Monitor class="w-3.5 h-3.5 text-indigo-400" />
                <span class="text-[10px] font-medium text-indigo-300">Context On</span>
             </div>
          {/if}

          <button 
            onclick={() => handleSend()}
            disabled={!input.trim()}
            class={clsx(
                "p-2.5 rounded-full transition-all disabled:opacity-50",
                isDarkMode 
                    ? "bg-white text-black hover:bg-neutral-200 disabled:bg-neutral-800 disabled:text-neutral-500" 
                    : "bg-neutral-900 text-white hover:bg-neutral-800 disabled:bg-neutral-200 disabled:text-neutral-400"
            )}
          >
            <ArrowUp class="w-5 h-5" />
          </button>
        </div>
        
        <!-- Footer with Mode Toggle (Left) and Version Info (Right) -->
        <div class="flex items-center justify-between px-2">
            <!-- Mode Toggle Pills - Moved here -->
            <div class={clsx(
                "backdrop-blur-md p-0.5 rounded-full border flex gap-1 shadow-sm transition-colors",
                isDarkMode ? "bg-neutral-900/50 border-white/5" : "bg-white/50 border-neutral-200"
            )}>
                <button 
                    onclick={() => mode = 'ask'}
                    class={clsx(
                        "px-3 py-1 rounded-full text-[10px] font-bold transition-all",
                        mode === 'ask' 
                            ? (isDarkMode ? "bg-white text-black shadow-sm" : "bg-neutral-900 text-white shadow-sm") 
                            : (isDarkMode ? "text-neutral-500 hover:text-white" : "text-neutral-500 hover:text-neutral-900")
                    )}
                >
                    Ask
                </button>
                <button 
                    onclick={() => mode = 'act'}
                    class={clsx(
                        "px-3 py-1 rounded-full text-[10px] font-bold transition-all",
                        mode === 'act' 
                            ? (isDarkMode ? "bg-indigo-600 text-white shadow-sm" : "bg-indigo-600 text-white shadow-sm")
                            : (isDarkMode ? "text-neutral-500 hover:text-white" : "text-neutral-500 hover:text-neutral-900")
                    )}
                >
                    Act
                </button>
            </div>

            <ChatSettings {isDarkMode} />
        </div>
      </div>
    </div>
  </div>

  <!-- RIGHT: Plan Panel -->
  {#if isPlanOpen}
    <div class="shrink-0 overflow-hidden w-80 h-full">
        <PlanPanel plan={activePlan} {isDarkMode} />
    </div>
  {/if}
</div>
