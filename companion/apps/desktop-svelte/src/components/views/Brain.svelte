<script lang="ts">
  import { Plus, Search, Users, LayoutGrid, List, ArrowUpDown, ExternalLink, Trash2, Globe, Lock, Play, ChevronDown, Check } from 'lucide-svelte';
  import { clsx } from 'clsx';
  import CreateWorkflowModal from './brain/CreateWorkflowModal.svelte';
  
  const { isDarkMode } = $props<{
    isDarkMode: boolean;
  }>();
  
  type ViewMode = 'list' | 'grid';
  type SortMode = 'newest' | 'oldest' | 'name';
  
  let viewMode = $state<ViewMode>('list');
  let sortMode = $state<SortMode>('newest');
  let isSortOpen = $state(false);
  let searchQuery = $state('');
  let isModalOpen = $state(false);
  let selectedWorkflow = $state<any>(null);
  
  let workflows = $state([
    { 
      id: 1, 
      title: 'My First Workflow', 
      description: 'Automated morning routine check',
      version: 'v1.0.0',
      steps: 2,
      lastModified: '1/27/2026, 4:16:05 AM',
      author: 'oogway290@gmail.com',
      isPublic: false
    },
    { 
      id: 2, 
      title: '(Important) Enable Mediar Terminator Extension', 
      description: 'Critical system safeguard protocol',
      version: 'v1.0.2',
      steps: 5,
      lastModified: '1/23/2026, 6:53:50 AM',
      author: 'matt@mediar.ai',
      isPublic: true
    },
    { 
      id: 3, 
      title: 'Weekly Report Generator', 
      description: 'Jira aggregation and email draft',
      version: 'v2.1.0',
      steps: 8,
      lastModified: '1/20/2026, 2:30:00 PM',
      author: 'oogway290@gmail.com',
      isPublic: false
    },
  ]);
  
  function handleCreateWorkflow(newWorkflow: any) {
    const id = workflows.length + 1;
    workflows = [{
        id,
        title: newWorkflow.title,
        description: newWorkflow.description || 'Custom automation workflow',
        version: 'v1.0.0',
        steps: newWorkflow.steps.length,
        lastModified: new Date().toLocaleString(),
        author: 'you@example.com',
        isPublic: false
    }, ...workflows];
    selectedWorkflow = null;
  }
  
  function handleOpenModal(workflow?: any) {
    selectedWorkflow = workflow || null;
    isModalOpen = true;
  }
  
  const filteredWorkflows = $derived(
    workflows.filter(w =>
      w.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      w.author.toLowerCase().includes(searchQuery.toLowerCase())
    )
  );
</script>

<div class="flex flex-col h-full w-full max-w-6xl mx-auto px-6 py-6">
  <!-- Header & Toolbar -->
  <div class="flex flex-col gap-6 mb-6">
    <div class="flex items-center justify-between">
      <h1 class={clsx("text-xl font-bold tracking-tight transition-colors", isDarkMode ? "text-neutral-200" : "text-neutral-800")}>Workflows</h1>
      <div class="flex items-center gap-2">
        <button class={clsx(
            "flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors",
            isDarkMode 
                ? "border-neutral-800 text-neutral-400 hover:text-neutral-200 hover:border-neutral-700" 
                : "border-neutral-200 text-neutral-600 hover:text-neutral-900 hover:border-neutral-300 bg-white"
        )}>
          <Users class="w-4 h-4" /> Community
        </button>
        <button 
          onclick={() => handleOpenModal()}
          class={clsx(
              "flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors",
              isDarkMode 
                ? "bg-neutral-100 text-neutral-950 hover:bg-neutral-200" 
                : "bg-neutral-900 text-white hover:bg-neutral-800"
          )}
        >
          <Plus class="w-4 h-4" /> New Workflow
        </button>
      </div>
    </div>

    <!-- Filter Bar -->
    <div class="flex items-center justify-between gap-4 p-1">
      <div class="flex items-center gap-3 flex-1">
        <div class="relative flex-1 max-w-md">
            <Search class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-500" />
            <input 
              type="text" 
              bind:value={searchQuery}
              placeholder="Search workflows..."
              class={clsx(
                  "w-full border rounded-lg py-2 pl-9 pr-4 text-sm focus:outline-none focus:ring-1 transition-all placeholder-neutral-500",
                  isDarkMode 
                    ? "bg-neutral-900 border-neutral-800 text-neutral-200 focus:ring-neutral-700" 
                    : "bg-white border-neutral-200 text-neutral-900 focus:ring-indigo-300"
              )}
            />
        </div>
        
        <div class={clsx("h-6 w-px mx-1", isDarkMode ? "bg-neutral-800" : "bg-neutral-200")}></div>

        <div class="relative">
            <button 
              onclick={() => isSortOpen = !isSortOpen}
              class={clsx(
                  "flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors",
                  isDarkMode 
                    ? "hover:bg-neutral-900 text-neutral-400" 
                    : "hover:bg-neutral-200 text-neutral-600"
              )}
            >
               <ArrowUpDown class="w-3.5 h-3.5" /> 
               Sort: {sortMode.charAt(0).toUpperCase() + sortMode.slice(1)}
               <ChevronDown class="w-3 h-3 ml-1 opacity-50" />
            </button>

            {#if isSortOpen}
                <div 
                    class={clsx(
                        "absolute top-full left-0 mt-1 w-40 border rounded-lg shadow-xl z-20 py-1 overflow-hidden",
                        isDarkMode 
                            ? "bg-neutral-900 border-neutral-800" 
                            : "bg-white border-neutral-200"
                    )}
                >
                    {#each [
                        { id: 'newest', label: 'Newest' },
                        { id: 'oldest', label: 'Oldest' },
                        { id: 'name', label: 'Name' }
                    ] as opt}
                        <button
                            onclick={() => {
                                sortMode = opt.id as SortMode;
                                isSortOpen = false;
                            }}
                            class={clsx(
                                "w-full flex items-center justify-between px-3 py-2 text-xs text-left transition-colors",
                                isDarkMode
                                    ? "hover:bg-white/5 text-neutral-300"
                                    : "hover:bg-neutral-100 text-neutral-700"
                            )}
                        >
                            {opt.label}
                            {#if sortMode === opt.id}
                              <Check class="w-3 h-3 text-indigo-400" />
                            {/if}
                        </button>
                    {/each}
                </div>
            {/if}
        </div>
      </div>

      <div class={clsx("flex p-0.5 rounded-lg border", isDarkMode ? "bg-neutral-900 border-neutral-800" : "bg-neutral-100 border-neutral-200")}>
        <button
          onclick={() => viewMode = 'list'}
          class={clsx(
            "p-1.5 rounded-md transition-all",
            viewMode === 'list' 
                ? (isDarkMode ? "bg-neutral-800 text-neutral-200 shadow-sm" : "bg-white text-neutral-900 shadow-sm") 
                : "text-neutral-500 hover:text-neutral-400"
          )}
        >
          <List class="w-4 h-4" />
        </button>
        <button
          onclick={() => viewMode = 'grid'}
          class={clsx(
            "p-1.5 rounded-md transition-all",
            viewMode === 'grid' 
                ? (isDarkMode ? "bg-neutral-800 text-neutral-200 shadow-sm" : "bg-white text-neutral-900 shadow-sm") 
                : "text-neutral-500 hover:text-neutral-400"
          )}
        >
          <LayoutGrid class="w-4 h-4" />
        </button>
      </div>
    </div>
  </div>

  <!-- Content Area -->
  <div class="flex-1 overflow-y-auto pr-2 scrollbar-thin scrollbar-thumb-neutral-800">
    
    {#if viewMode === 'list'}
        <!-- LIST VIEW -->
        <div class="space-y-2">
            <!-- List Header -->
            <div class={clsx(
                "grid grid-cols-12 gap-4 px-4 py-2 text-[10px] font-semibold uppercase tracking-wider border-b transition-colors",
                isDarkMode ? "text-neutral-500 border-white/5" : "text-neutral-400 border-neutral-200"
            )}>
                <div class="col-span-6">Workflow Name</div>
                <div class="col-span-4">Last Modified</div>
                <div class="col-span-2 text-right">Actions</div>
            </div>

            {#each filteredWorkflows as wf}
                <div
                    onclick={() => handleOpenModal(wf)}
                    onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { handleOpenModal(wf); e.preventDefault(); } }}
                    role="button"
                    tabindex="0"
                    class={clsx(
                        "group grid grid-cols-12 gap-4 items-center p-3 rounded-lg border border-transparent transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500/50",
                        isDarkMode
                            ? "hover:border-neutral-800 hover:bg-neutral-900/40"
                            : "hover:border-neutral-300 hover:bg-white shadow-sm"
                    )}
                >
                    <!-- Name & Meta -->
                    <div class="col-span-6">
                        <div class="flex items-center gap-3">
                            <div class={clsx(
                                "w-8 h-8 rounded border flex items-center justify-center font-bold text-xs shrink-0 transition-colors",
                                isDarkMode 
                                    ? "bg-neutral-900 border-neutral-800 text-neutral-400" 
                                    : "bg-neutral-100 border-neutral-200 text-neutral-500"
                            )}>
                                ⚡
                            </div>
                            <div>
                                <h3 class={clsx(
                                    "text-sm font-medium transition-colors",
                                    isDarkMode ? "text-neutral-200 group-hover:text-white" : "text-neutral-700 group-hover:text-neutral-900"
                                )}>
                                    {wf.title}
                                </h3>
                                <div class="flex items-center gap-2 mt-0.5">
                                    <span class={clsx(
                                        "text-[10px] px-1.5 py-0.5 rounded border transition-colors",
                                        isDarkMode ? "bg-neutral-800 text-neutral-400 border-neutral-700" : "bg-neutral-100 text-neutral-500 border-neutral-200"
                                    )}>ID: {wf.id}</span>
                                    <span class="text-[10px] text-neutral-500">• {wf.steps} steps</span>
                                    {#if wf.isPublic}
                                        <span class={clsx(
                                            "text-[9px] px-1 py-0 rounded font-bold uppercase tracking-wide",
                                            isDarkMode ? "bg-neutral-200 text-neutral-950" : "bg-neutral-900 text-white"
                                        )}>Public</span>
                                    {/if}
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Modified Info -->
                    <div class="col-span-4">
                        <div class="flex flex-col">
                            <span class="text-xs text-neutral-400">{wf.lastModified}</span>
                            <span class="text-[10px] text-neutral-600 truncate">{wf.author}</span>
                        </div>
                    </div>

                    <!-- Actions -->
                    <div class="col-span-2 flex items-center justify-end gap-2 opacity-60 group-hover:opacity-100 transition-opacity">
                        <button 
                            onclick={(e) => { e.stopPropagation(); handleOpenModal(wf); }}
                            class={clsx(
                                "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors shadow-sm border",
                                isDarkMode 
                                    ? "bg-indigo-600/10 hover:bg-indigo-600/20 text-indigo-400 hover:text-indigo-300 border-indigo-500/20" 
                                    : "bg-indigo-50 hover:bg-indigo-100 text-indigo-600 border-indigo-200"
                            )}
                        >
                            Run <Play class="w-3 h-3 fill-current" />
                        </button>
                        <button 
                            onclick={(e) => { e.stopPropagation(); handleOpenModal(wf); }}
                            class={clsx(
                                "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors shadow-sm",
                                isDarkMode 
                                    ? "bg-neutral-100 hover:bg-white text-neutral-950" 
                                    : "bg-white hover:bg-neutral-50 text-neutral-700 border border-neutral-200"
                            )}
                        >
                            Open <ExternalLink class="w-3 h-3" />
                        </button>
                        <button 
                            onclick={(e) => e.stopPropagation()}
                            class="p-2 rounded-md hover:bg-red-500/10 hover:text-red-500 text-neutral-600 transition-colors"
                        >
                            <Trash2 class="w-4 h-4" />
                        </button>
                    </div>
                </div>
            {/each}
        </div>
    {:else}
        <!-- GRID VIEW -->
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            <button
              onclick={() => handleOpenModal()}
              class={clsx(
                  "flex flex-col items-center justify-center p-6 h-48 rounded-xl border border-dashed transition-all group",
                  isDarkMode
                    ? "border-neutral-800 hover:border-neutral-600 hover:bg-neutral-900/30"
                    : "border-neutral-300 hover:border-neutral-400 hover:bg-neutral-50"
              )}
            >
                <div class={clsx(
                    "w-10 h-10 rounded-full border flex items-center justify-center mb-3 group-hover:scale-110 transition-transform",
                    isDarkMode ? "bg-neutral-900 border-neutral-800" : "bg-neutral-100 border-neutral-200"
                )}>
                    <Plus class={clsx("w-5 h-5", isDarkMode ? "text-neutral-500 group-hover:text-white" : "text-neutral-400 group-hover:text-neutral-900")} />
                </div>
                <span class="text-sm font-medium text-neutral-500 group-hover:text-neutral-300">Create Workflow</span>
            </button>

            {#each filteredWorkflows as wf}
                <div
                    onclick={() => handleOpenModal(wf)}
                    onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { handleOpenModal(wf); e.preventDefault(); } }}
                    role="button"
                    tabindex="0"
                    class={clsx(
                        "group flex flex-col justify-between p-4 h-48 rounded-xl border transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500/50",
                        isDarkMode
                            ? "bg-neutral-900/50 border-neutral-800 hover:border-neutral-600 hover:bg-neutral-900"
                            : "bg-white border-neutral-200 hover:border-neutral-300 hover:shadow-lg hover:-translate-y-1"
                    )}
                >
                    <div>
                        <div class="flex justify-between items-start mb-3">
                            <div class={clsx(
                                "w-8 h-8 rounded border flex items-center justify-center text-xs font-bold",
                                isDarkMode
                                    ? "bg-neutral-950 border-neutral-800 text-neutral-400"
                                    : "bg-neutral-100 border-neutral-200 text-neutral-500"
                            )}>
                                ⚡
                            </div>
                            {#if wf.isPublic}
                                <Globe class="w-3 h-3 text-neutral-500" />
                            {:else}
                                <Lock class="w-3 h-3 text-neutral-500" />
                            {/if}
                        </div>
                        <h3 class={clsx("text-sm font-medium line-clamp-1 mb-1", isDarkMode ? "text-neutral-200" : "text-neutral-900")}>{wf.title}</h3>
                        <p class="text-xs text-neutral-500 line-clamp-2">{wf.description}</p>
                    </div>

                    <div class={clsx("flex items-center justify-between pt-3 border-t", isDarkMode ? "border-white/5" : "border-neutral-100")}>
                        <span class="text-[10px] text-neutral-600">{wf.steps} steps</span>
                        <div class="flex items-center gap-2">
                            <button
                                onclick={(e) => { e.stopPropagation(); handleOpenModal(wf); }}
                                class="p-1.5 rounded-md text-neutral-400 hover:text-indigo-400 hover:bg-indigo-500/10 transition-colors" title="Run"
                            >
                                <Play class="w-3.5 h-3.5 fill-current" />
                            </button>
                            <button
                                onclick={(e) => { e.stopPropagation(); handleOpenModal(wf); }}
                                class={clsx(
                                    "text-xs font-medium transition-colors",
                                    isDarkMode ? "text-neutral-400 hover:text-white" : "text-neutral-500 hover:text-neutral-900"
                                )}
                            >
                                Open →
                            </button>
                        </div>
                    </div>
                </div>
            {/each}
        </div>
    {/if}
    </div>

    <!-- Create Workflow Modal -->
    <CreateWorkflowModal
        isOpen={isModalOpen}
        onClose={() => isModalOpen = false}
        onSave={handleCreateWorkflow}
        initialWorkflow={selectedWorkflow}
        isDarkMode={isDarkMode}
    />
</div>

