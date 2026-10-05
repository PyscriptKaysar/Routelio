<script lang="ts">
  import { X, Plus, ChevronRight, Save, Wand2, Send, Bot, User, Terminal, Sparkles, CheckCircle2, Play, Layout, Video, Disc, ArrowUp, Paperclip } from 'lucide-svelte';
  import { clsx } from 'clsx';
  import ActionBlock from '../chat/ActionBlock.svelte';

  const { isOpen, onClose, onSave, initialWorkflow, isDarkMode = true } = $props<{
    isOpen: boolean;
    onClose: () => void;
    onSave: (workflow: any) => void;
    initialWorkflow?: any;
    isDarkMode?: boolean;
  }>();

  type Message = {
    id: string;
    role: 'user' | 'assistant' | 'action';
    text?: string;
    actionData?: {
      title: string;
      steps: { id: string; text: string; status: 'pending' | 'running' | 'completed' }[];
    };
  };

  let step = $state<1 | 2>(1);
  let title = $state('');
  
  // Chat State
  let input = $state('');
  let messages = $state<Message[]>([
    { id: '1', role: 'assistant', text: "I'm ready to learn. Ensure recording is on, then tell me what to do." }
  ]);
  let isTyping = $state(false);
  let mode = $state<'ask' | 'act'>('act');
  let isRecording = $state(false);
  let messagesEndRef: HTMLDivElement | undefined = $state();

  // Live "Memory" State (The summarized steps)
  let detectedSteps = $state<string[]>([]);

  // Initialize state when opening an existing workflow
  $effect(() => {
    if (isOpen) {
      if (initialWorkflow) {
        step = 2;
        title = initialWorkflow.title;
        // Mock existing steps based on count since we don't have the actual data structure
        const steps = Array(initialWorkflow.steps).fill(0).map((_, i) => `Execute Step ${i + 1}: ${['Initialize', 'Fetch Data', 'Process Logic', 'Save Output'][i % 4]}`);
        detectedSteps = steps;
        messages = [
          { id: 'init-1', role: 'assistant', text: `Loaded workflow "${initialWorkflow.title}". ready for modifications or execution.` }
        ];
        isRecording = false; // Default to off for existing workflows
      } else {
        step = 1;
        title = '';
        detectedSteps = [];
        messages = [{ id: '1', role: 'assistant', text: "I'm ready to learn. Ensure recording is on, then tell me what to do." }];
        isRecording = false;
      }
    }
  });

  const scrollToBottom = () => {
    messagesEndRef?.scrollIntoView({ behavior: "smooth" });
  };

  $effect(() => {
    scrollToBottom();
  });

  const handleSendMessage = () => {
    if (!input.trim()) return;
    
    // Safety check for teaching mode
    if (!isRecording && !initialWorkflow && mode === 'act') {
      messages = [...messages, { 
        id: Date.now().toString(), 
        role: 'assistant', 
        text: "Please enable recording first so I can see what you're doing." 
      }];
      return;
    }

    const userMsg: Message = { id: Date.now().toString(), role: 'user', text: input };
    messages = [...messages, userMsg];
    input = '';
    isTyping = true;

    // Mock AI Response Logic
    setTimeout(() => {
      isTyping = false;
      let responseText = "I've noted that.";
      let newStep = "";
      let actionBlock: Message | null = null;
      const lowerInput = input.toLowerCase();

      // Tool Call Simulation
      if (lowerInput.includes("search") || lowerInput.includes("google") || lowerInput.includes("find")) {
        responseText = "I've found some relevant results. Would you like to process the first link?";
        actionBlock = {
          id: 'act-' + Date.now(),
          role: 'action',
          actionData: {
            title: `browser_tool.search("${input}")`,
            steps: [
              { id: 's1', text: 'Initializing browser session...', status: 'completed' },
              { id: 's2', text: `Navigating to google.com/search?q=${encodeURIComponent(input)}`, status: 'completed' },
              { id: 's3', text: 'Parsing top 5 SERP results', status: 'completed' },
              { id: 's4', text: 'Extracting metadata', status: 'completed' }
            ]
          }
        };
      } else if (lowerInput.includes("email") || lowerInput.includes("gmail")) {
        responseText = "I'm watching you navigate Gmail. I've recorded the authentication and navigation steps.";
        newStep = "Check Email Inbox";
        actionBlock = {
          id: 'act-' + Date.now(),
          role: 'action',
          actionData: {
            title: 'Recording Browser Interaction',
            steps: [
              { id: 's1', text: 'Navigate to https://gmail.com', status: 'completed' },
              { id: 's2', text: 'Wait for element #inbox-table', status: 'completed' },
              { id: 's3', text: 'Captured screenshot frame', status: 'completed' }
            ]
          }
        };
      } else if (lowerInput.includes("scrape") || lowerInput.includes("website")) {
        responseText = "I'm analyzing the structure of this page to identify the data tables.";
        newStep = "Scrape Website Data";
        actionBlock = {
          id: 'act-' + Date.now(),
          role: 'action',
          actionData: {
            title: 'Parsing DOM Structure',
            steps: [
              { id: 's1', text: 'Identify table.data-grid', status: 'completed' },
              { id: 's2', text: 'Extract headers: [Name, Date, Value]', status: 'completed' },
              { id: 's3', text: 'Generate selector map', status: 'completed' }
            ]
          }
        };
      } else {
        responseText = "Understood. I've added that custom action to the protocol.";
        newStep = "Execute Custom Action";
      }

      const newMessages = [...messages, userMsg]; 
      
      if (actionBlock) {
        messages = [...messages, actionBlock!, { id: (Date.now() + 1).toString(), role: 'assistant', text: responseText }];
      } else {
        messages = [...messages, { id: (Date.now() + 1).toString(), role: 'assistant', text: responseText }];
      }
      
      if (newStep && isRecording) {
        detectedSteps = [...detectedSteps, newStep];
      }
    }, 1000);
  };

  const handleDeploy = () => {
    onSave({
      title,
      steps: detectedSteps.length > 0 ? detectedSteps : ["Custom Workflow"]
    });
    onClose();
    // Reset
    setTimeout(() => {
      step = 1;
      title = '';
      messages = [{ id: '1', role: 'assistant', text: "I'm ready to learn. Ensure recording is on, then tell me what to do." }];
      detectedSteps = [];
      isRecording = false;
    }, 300);
  };
</script>

{#if isOpen}
<div
  onclick={(e) => {
    if (e.currentTarget === e.target) {
      onClose();
    }
  }}
  onkeydown={(e) => {
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onClose();
    }
  }}
  role="button"
  tabindex="0"
  class="fixed inset-0 bg-neutral-950/80 z-50 flex items-center justify-center backdrop-blur-sm"
>
  <!-- Modal Container -->
  <div 
    class={clsx(
      "border shadow-2xl overflow-hidden flex flex-col transition-colors",
      step === 2 ? "fixed inset-0 w-full h-full rounded-none" : "w-full max-w-md h-auto rounded-2xl m-4",
      isDarkMode ? "bg-neutral-900 border-white/10" : "bg-white border-neutral-200"
    )}
  >
    
    <!-- Step 1: Naming (Compact) -->
    {#if step === 1}
      <div class="p-8 flex flex-col gap-6">
        <div class="flex justify-between items-start">
          <div>
            <h2 class={clsx("text-xl font-bold mb-1", isDarkMode ? "text-white" : "text-neutral-900")}>New Workflow</h2>
            <p class="text-sm text-neutral-400">Give your new automated employee a name.</p>
          </div>
          <button onclick={onClose} class={clsx("transition-colors", isDarkMode ? "text-neutral-500 hover:text-white" : "text-neutral-400 hover:text-neutral-900")}>
            <X class="w-5 h-5" />
          </button>
        </div>
        
        <div>
          <input 
            type="text" 
            bind:value={title}
            onkeydown={(e) => {
              if (e.key === 'Enter' && title) {
                step = 2;
              }
            }}
            placeholder="e.g., Invoice Processor"
            class={clsx(
              "w-full border rounded-xl px-5 py-4 text-lg focus:outline-none focus:ring-2 transition-all",
              isDarkMode 
                ? "bg-neutral-950 border-neutral-800 text-white placeholder-neutral-600 focus:ring-indigo-500/50" 
                : "bg-neutral-50 border-neutral-200 text-neutral-900 placeholder-neutral-400 focus:ring-indigo-500/20"
            )}
          />
        </div>

        <div class="flex justify-end pt-2">
          <button 
            onclick={() => step = 2}
            disabled={!title}
            class={clsx(
              "flex items-center gap-2 px-6 py-3 rounded-xl font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed",
              isDarkMode 
                ? "bg-white text-black hover:bg-neutral-200" 
                : "bg-neutral-900 text-white hover:bg-neutral-800"
            )}
          >
            Start Teaching <ChevronRight class="w-4 h-4" />
          </button>
        </div>
      </div>
    {/if}

    <!-- Step 2: Training Interface (Full Screen) -->
    {#if step === 2}
      <div class={clsx("flex flex-col h-full w-full", isDarkMode ? "bg-neutral-950" : "bg-neutral-50")}>
        
        <!-- Top Bar -->
        <div class={clsx("h-16 border-b px-6 flex items-center justify-between shrink-0 transition-colors", isDarkMode ? "bg-neutral-900 border-white/5" : "bg-white border-neutral-200")}>
          <div class="flex items-center gap-4">
            <div class="flex items-center gap-3">
              <div class={clsx("w-10 h-10 rounded-lg border flex items-center justify-center font-bold", isDarkMode ? "bg-neutral-800 border-white/5 text-white" : "bg-neutral-100 border-neutral-200 text-neutral-900")}>
                ⚡
              </div>
              <div>
                <h3 class={clsx("text-sm font-semibold", isDarkMode ? "text-white" : "text-neutral-900")}>{title}</h3>
                <p class="text-xs text-neutral-500">Workflow Definition</p>
              </div>
            </div>
            <!-- Recording Toggle -->
            <div class={clsx("h-8 w-px mx-2", isDarkMode ? "bg-white/10" : "bg-neutral-200")}></div>
            
            <button 
              onclick={() => isRecording = !isRecording}
              class={clsx(
                "flex items-center gap-2 px-3 py-1.5 rounded-full border transition-all text-xs font-medium",
                isRecording 
                  ? "bg-red-500/10 border-red-500/50 text-red-500" 
                  : (isDarkMode ? "bg-neutral-800 border-neutral-700 text-neutral-400 hover:text-white" : "bg-white border-neutral-200 text-neutral-500 hover:text-neutral-900")
              )}
            >
              <div class={clsx("w-2 h-2 rounded-full", isRecording ? "bg-red-500" : "bg-neutral-500")}></div>
              {isRecording ? "Recording Active" : "Recording Paused"}
            </button>
          </div>

          <div class="flex items-center gap-4">
            <button 
              onclick={() => step = 1}
              class={clsx("text-xs font-medium transition-colors", isDarkMode ? "text-neutral-500 hover:text-white" : "text-neutral-400 hover:text-neutral-900")}
            >
              Rename
            </button>
            <button 
              onclick={onClose}
              class={clsx("p-2 rounded-lg transition-colors", isDarkMode ? "bg-white/5 hover:bg-white/10 text-white" : "bg-neutral-100 hover:bg-neutral-200 text-neutral-900")}
            >
              <X class="w-5 h-5" />
            </button>
          </div>
        </div>

        <div class="flex flex-1 overflow-hidden">
          <!-- Main Chat Area -->
          <div class={clsx("flex-1 flex flex-col relative", isDarkMode ? "bg-neutral-900/30" : "bg-neutral-50")}>
            
            <!-- Messages -->
            <div class="flex-1 overflow-y-auto px-4 pt-10 pb-32 space-y-8 scrollbar-thin scrollbar-thumb-neutral-800">
              {#each messages as msg}
                <div 
                  class={clsx(
                    "flex flex-col w-full max-w-4xl mx-auto",
                    msg.role === 'user' ? "items-end" : "items-start"
                  )}
                >
                  <!-- User Message -->
                  {#if msg.role === 'user'}
                    <div class={clsx(
                      "px-5 py-2.5 rounded-[20px] text-[15px] font-medium max-w-[85%] shadow-sm leading-relaxed",
                      isDarkMode ? "bg-neutral-100 text-neutral-950" : "bg-indigo-600 text-white"
                    )}>
                      {msg.text}
                    </div>
                  {/if}

                  <!-- AI Message -->
                  {#if msg.role === 'assistant'}
                    <div class={clsx("text-[15px] leading-7 px-1 max-w-3xl w-full", isDarkMode ? "text-neutral-300" : "text-neutral-800")}>
                      {msg.text}
                    </div>
                  {/if}

                  <!-- Action Block -->
                  {#if msg.role === 'action' && msg.actionData}
                    <div class="w-full">
                      <ActionBlock title={msg.actionData.title} steps={msg.actionData.steps} isDarkMode={isDarkMode} />
                    </div>
                  {/if}
                </div>
              {/each}
              {#if isTyping}
                <div class="flex flex-col w-full max-w-4xl mx-auto items-start">
                  <div class="text-neutral-500 text-sm animate-pulse px-1">Thinking...</div>
                </div>
              {/if}
              <div bind:this={messagesEndRef}></div>
            </div>

            <!-- Floating Input Dock -->
            <div class="absolute bottom-6 left-0 right-0 px-8 pointer-events-none">
              <div class="max-w-4xl mx-auto pointer-events-auto flex flex-col gap-2">
                
                <!-- Input Container -->
                <div class={clsx(
                  "backdrop-blur-xl border rounded-[24px] shadow-2xl p-2 flex items-center gap-2 transition-all focus-within:ring-1",
                  isDarkMode 
                    ? "bg-neutral-900/90 border-white/10 focus-within:ring-white/20" 
                    : "bg-white/90 border-neutral-200 focus-within:ring-indigo-300"
                )}>
                  
                  <button class={clsx("p-2.5 rounded-full transition-colors", isDarkMode ? "text-neutral-500 hover:text-white hover:bg-white/5" : "text-neutral-400 hover:text-neutral-900 hover:bg-neutral-100")}>
                    <Paperclip class="w-5 h-5" />
                  </button>

                  <textarea 
                    bind:value={input}
                    onkeydown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSendMessage();
                      }
                    }}
                    disabled={!isRecording && !initialWorkflow && messages.length > 1}
                    placeholder={isRecording ? "Describe the step you're performing..." : "Start recording to begin teaching..."}
                    class={clsx(
                      "flex-1 bg-transparent border-none px-2 py-3 max-h-32 min-h-[44px] focus:ring-0 focus:outline-none resize-none text-[15px]",
                      isDarkMode ? "text-neutral-200 placeholder-neutral-500" : "text-neutral-900 placeholder-neutral-400"
                    )}
                    rows={1}
                  ></textarea>

                  {#if !isRecording && messages.length > 1 && !initialWorkflow}
                    <button
                      onclick={() => isRecording = true}
                      class="hidden sm:flex items-center gap-2 px-3 py-1.5 bg-red-600/10 text-red-500 rounded-full border border-red-500/20 text-xs font-semibold hover:bg-red-600/20 mr-1"
                    >
                      <Disc class="w-3 h-3" /> Record
                    </button>
                  {/if}

                  <button
                    onclick={handleSendMessage}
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

                  <div class="text-center">
                    <p class="text-[10px] text-neutral-600 font-medium tracking-wide">
                      TEACH MODE • {isRecording ? "RECORDING ACTIONS" : "WAITING FOR INPUT"}
                    </p>
                  </div>
                </div>

              </div>
            </div>
          </div>

          <!-- Right Sidebar: Protocol -->
          <div class={clsx("w-80 border-l flex flex-col hidden lg:flex transition-colors", isDarkMode ? "bg-neutral-950 border-white/5" : "bg-white border-neutral-200")}>
            <div class={clsx("h-16 flex items-center justify-between px-6 border-b", isDarkMode ? "border-white/5" : "border-neutral-200")}>
              <span class="text-sm font-bold text-neutral-400 uppercase tracking-wider flex items-center gap-2">
                <Terminal class="w-4 h-4" /> Protocol
              </span>
            </div>

            <div class="flex-1 p-6 overflow-y-auto">
              {#if detectedSteps.length === 0}
                <div class="h-full flex flex-col items-center justify-center text-center opacity-40">
                  <Sparkles class="w-12 h-12 text-neutral-600 mb-4" />
                  <p class="text-sm text-neutral-400">No steps recorded.</p>
                  <p class="text-xs text-neutral-600 mt-2 max-w-[200px]">Turn on recording and describe your actions to build the protocol.</p>
                </div>
              {:else}
                <div class="space-y-6">
                  {#each detectedSteps as step, idx}
                    <div
                      class="relative pl-8"
                    >
                      <div class={clsx(
                        "absolute left-0 top-0.5 w-6 h-6 rounded-full border flex items-center justify-center text-[10px] font-mono z-10",
                        isDarkMode ? "bg-neutral-900 border-neutral-700 text-neutral-500" : "bg-white border-neutral-300 text-neutral-500"
                      )}>
                        {idx + 1}
                      </div>
                      <div class={clsx("absolute left-3 top-6 bottom-[-24px] w-px -z-0 last:hidden", isDarkMode ? "bg-neutral-800" : "bg-neutral-200")}></div>
                      
                      <div class={clsx(
                        "border rounded-lg p-4 transition-colors cursor-pointer group",
                        isDarkMode
                          ? "bg-neutral-900 border-neutral-800 hover:border-neutral-600"
                          : "bg-neutral-50 border-neutral-200 hover:border-neutral-300"
                      )}>
                        <div class={clsx("text-sm font-medium transition-colors", isDarkMode ? "text-neutral-200 group-hover:text-white" : "text-neutral-700 group-hover:text-neutral-900")}>{step}</div>
                      </div>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>

            <div class={clsx("p-6 border-t", isDarkMode ? "border-white/5 bg-neutral-900" : "border-neutral-200 bg-neutral-50")}>
              <button
                onclick={handleDeploy}
                disabled={detectedSteps.length === 0}
                class="w-full flex items-center justify-center gap-2 px-4 py-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold transition-all shadow-lg shadow-indigo-500/20 disabled:opacity-50 disabled:shadow-none"
              >
                <Play class="w-4 h-4 fill-current" /> Deploy Workflow
              </button>
            </div>
          </div>
        </div>

      </div>
    {/if}

  </div>
</div>
{/if}


