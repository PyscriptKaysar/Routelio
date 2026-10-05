<script lang="ts">
  import { clsx } from 'clsx';
  
  const { checked, onChange, className, variant: variantProp, size: sizeProp } = $props<{
    checked: boolean;
    onChange: () => void;
    className?: string;
    variant?: 'default' | 'outline';
    size?: 'default' | 'sm' | 'lg';
  }>();

  const variant = $derived((variantProp ?? 'default') as 'default' | 'outline');
  const size = $derived((sizeProp ?? 'default') as 'default' | 'sm' | 'lg');
  
  // Toggle variants based on original React component
  const toggleVariants = {
    default: 'bg-transparent',
    outline: 'border border-input bg-transparent hover:bg-accent hover:text-accent-foreground',
  };
  
  const sizeClasses = {
    default: 'h-9 px-2 min-w-9',
    sm: 'h-8 px-1.5 min-w-8',
    lg: 'h-10 px-2.5 min-w-10',
  };
</script>

<button
  type="button"
  role="switch"
  aria-checked={checked}
  onclick={onChange}
  class={clsx(
    'inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium',
    'hover:bg-muted hover:text-muted-foreground',
    'disabled:pointer-events-none disabled:opacity-50',
    'data-[state=on]:bg-accent data-[state=on]:text-accent-foreground',
    '[&_svg]:pointer-events-none [&_svg:not([class*="size-"])]:size-4 [&_svg]:shrink-0',
    'focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] outline-none',
    'transition-[color,box-shadow] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive',
    'whitespace-nowrap',
    toggleVariants[variant],
    sizeClasses[size],
    className
  )}
  data-state={checked ? 'on' : 'off'}
>
  <!-- Toggle knob -->
  <span
    class={clsx(
      'relative inline-flex h-6 w-11 items-center rounded-full transition-colors',
      checked ? 'bg-green-500' : 'bg-neutral-400'
    )}
  >
    <span
      class={clsx(
        'inline-block h-4 w-4 transform rounded-full bg-white transition-transform',
        checked ? 'translate-x-6' : 'translate-x-1'
      )}
    ></span>
  </span>
</button>
