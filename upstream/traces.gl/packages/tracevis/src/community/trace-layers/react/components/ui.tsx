import * as SelectPrimitive from '@radix-ui/react-select';
import { Slot } from '@radix-ui/react-slot';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { cva } from 'class-variance-authority';
import { clsx } from 'clsx';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import { forwardRef } from 'react';
import { twMerge } from 'tailwind-merge';

import type { VariantProps } from 'class-variance-authority';
import type { ClassValue } from 'clsx';
import type {
  ButtonHTMLAttributes,
  ComponentPropsWithoutRef,
  ElementRef,
  HTMLAttributes,
  InputHTMLAttributes,
} from 'react';

/** Merges conditional Tailwind class fragments without retaining conflicting utilities. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** Shared visual variants and sizes for traces.gl actions. */
export const buttonVariants = cva(
  'inline-flex shrink-0 appearance-none items-center justify-center gap-2 whitespace-nowrap rounded-[var(--ui-control-radius)] border border-transparent bg-transparent p-0 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus-outline)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--ui-surface)] disabled:pointer-events-none disabled:opacity-40',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-[var(--ui-brand)] text-white hover:brightness-110',
        outline:
          'border border-[var(--ui-line)] bg-[var(--ui-surface)] text-[var(--ui-ink)] shadow-[var(--ui-panel-shadow)] hover:bg-[var(--ui-brand-soft)]',
        secondary:
          'border-transparent bg-[var(--ui-brand-soft)] text-[var(--ui-brand)] hover:bg-[var(--ui-brand-soft)] hover:brightness-95',
        ghost:
          'border-transparent bg-transparent text-[var(--ui-muted)] hover:bg-[var(--ui-brand-soft)] hover:text-[var(--ui-ink)]',
        destructive:
          'border-transparent bg-[var(--ui-danger)] text-white hover:brightness-110 dark:text-[var(--ui-canvas)]',
      },
      size: {
        default: 'h-8 px-3',
        sm: 'h-7 px-2',
        icon: 'h-8 w-8',
        'icon-sm': 'h-6 w-6',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

/** Props for the shared shadcn-style traces.gl button. */
export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants> & {
    /** Renders button styles onto one child element through Radix Slot. */
    readonly asChild?: boolean;
  };

/** Renders one consistently styled traces.gl action. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ asChild = false, className, size, variant, ...props }, ref) => {
    const Component = asChild ? Slot : 'button';
    return (
      <Component
        ref={ref}
        className={cn(buttonVariants({ size, variant }), className)}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';

/** Props for the shared traces.gl text or numeric input. */
export type InputProps = InputHTMLAttributes<HTMLInputElement>;

/** Renders one inset, theme-aware traces.gl input. */
export const Input = forwardRef<HTMLInputElement, InputProps>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'h-8 w-full rounded-sm border border-input bg-card px-2 text-sm text-foreground shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';

/** Props for the shared traces.gl range slider. */
export type SliderProps = InputHTMLAttributes<HTMLInputElement>;

/** Renders a theme-aware compact range slider. */
export const Slider = forwardRef<HTMLInputElement, SliderProps>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[var(--ui-line)] accent-[var(--ui-brand)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus-outline)] disabled:cursor-not-allowed disabled:opacity-50 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-[var(--ui-surface)] [&::-moz-range-thumb]:bg-[var(--ui-brand)] [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-[var(--ui-surface)] [&::-webkit-slider-thumb]:bg-[var(--ui-brand)]',
      className,
    )}
    type="range"
    {...props}
  />
));
Slider.displayName = 'Slider';

/** Props for the shared native traces.gl select fallback. */
export type NativeSelectProps = ComponentPropsWithoutRef<'select'>;

/**
 * Renders a native dropdown with the same control tokens as Radix Select.
 *
 * Native selects remain useful for compact forms that do not need a portal or custom option
 * content, while richer menus can use the Radix Select composition below.
 */
export const NativeSelect = forwardRef<HTMLSelectElement, NativeSelectProps>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        'h-7 min-w-0 rounded-sm border border-input bg-card px-2 text-xs text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  ),
);
NativeSelect.displayName = 'NativeSelect';

/** Radix Select root used by the shared traces.gl dropdown composition. */
export const Select = SelectPrimitive.Root;

/** Radix Select value used by the shared traces.gl dropdown composition. */
export const SelectValue = SelectPrimitive.Value;

/** Props for the shared traces.gl Select trigger. */
export type SelectTriggerProps = ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>;

/** Renders the compact trigger for a Radix-backed traces.gl dropdown. */
export const SelectTrigger = forwardRef<
  ElementRef<typeof SelectPrimitive.Trigger>,
  SelectTriggerProps
>(({ children, className, ...props }, ref) => (
  <SelectPrimitive.Trigger
    ref={ref}
    className={cn(
      'flex h-7 min-w-0 items-center justify-between gap-2 rounded-sm border border-input bg-card px-2 text-xs text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
      className,
    )}
    {...props}
  >
    {children}
    <SelectPrimitive.Icon asChild>
      <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
    </SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
));
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

/** Props for the shared traces.gl Select menu surface. */
export type SelectContentProps = ComponentPropsWithoutRef<typeof SelectPrimitive.Content>;

/** Renders the portal-backed menu for a Radix-backed traces.gl dropdown. */
export const SelectContent = forwardRef<
  ElementRef<typeof SelectPrimitive.Content>,
  SelectContentProps
>(({ children, className, position = 'popper', ...props }, ref) => (
  <SelectPrimitive.Portal>
    <SelectPrimitive.Content
      ref={ref}
      className={cn(
        'z-50 max-h-80 min-w-32 overflow-hidden rounded-sm border border-border bg-popover text-popover-foreground shadow-md',
        position === 'popper' &&
          'data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1',
        className,
      )}
      position={position}
      {...props}
    >
      <SelectScrollUpButton />
      <SelectPrimitive.Viewport
        className={cn(
          'p-1',
          position === 'popper' && 'w-full min-w-[var(--radix-select-trigger-width)]',
        )}
      >
        {children}
      </SelectPrimitive.Viewport>
      <SelectScrollDownButton />
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>
));
SelectContent.displayName = SelectPrimitive.Content.displayName;

/** Props for one shared traces.gl Select option. */
export type SelectItemProps = ComponentPropsWithoutRef<typeof SelectPrimitive.Item>;

/** Renders one keyboard-accessible option in a traces.gl dropdown. */
export const SelectItem = forwardRef<ElementRef<typeof SelectPrimitive.Item>, SelectItemProps>(
  ({ children, className, ...props }, ref) => (
    <SelectPrimitive.Item
      ref={ref}
      className={cn(
        'relative flex cursor-default select-none items-center rounded-sm py-1.5 pl-7 pr-2 text-xs outline-none focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
        className,
      )}
      {...props}
    >
      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <Check aria-hidden="true" className="h-3.5 w-3.5" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  ),
);
SelectItem.displayName = SelectPrimitive.Item.displayName;

/** Renders the optional upward scroll affordance in a long Select menu. */
export const SelectScrollUpButton = forwardRef<
  ElementRef<typeof SelectPrimitive.ScrollUpButton>,
  ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollUpButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollUpButton
    ref={ref}
    className={cn('flex cursor-default items-center justify-center py-1', className)}
    {...props}
  >
    <ChevronUp aria-hidden="true" className="h-3.5 w-3.5" />
  </SelectPrimitive.ScrollUpButton>
));
SelectScrollUpButton.displayName = SelectPrimitive.ScrollUpButton.displayName;

/** Renders the optional downward scroll affordance in a long Select menu. */
export const SelectScrollDownButton = forwardRef<
  ElementRef<typeof SelectPrimitive.ScrollDownButton>,
  ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollDownButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollDownButton
    ref={ref}
    className={cn('flex cursor-default items-center justify-center py-1', className)}
    {...props}
  >
    <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
  </SelectPrimitive.ScrollDownButton>
));
SelectScrollDownButton.displayName = SelectPrimitive.ScrollDownButton.displayName;

/** Radix Tabs root used by the shared traces.gl tab composition. */
export const Tabs = TabsPrimitive.Root;

/** Props for the shared traces.gl tab-list surface. */
export type TabsListProps = ComponentPropsWithoutRef<typeof TabsPrimitive.List>;

/** Renders the compact segmented track that contains traces.gl tabs. */
export const TabsList = forwardRef<ElementRef<typeof TabsPrimitive.List>, TabsListProps>(
  ({ className, ...props }, ref) => (
    <TabsPrimitive.List
      ref={ref}
      className={cn(
        'inline-flex h-8 items-center rounded-sm bg-muted p-0.5 text-muted-foreground',
        className,
      )}
      {...props}
    />
  ),
);
TabsList.displayName = TabsPrimitive.List.displayName;

/** Props for one shared traces.gl tab trigger. */
export type TabsTriggerProps = ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>;

/** Renders one keyboard-accessible tab in a traces.gl segmented group. */
export const TabsTrigger = forwardRef<ElementRef<typeof TabsPrimitive.Trigger>, TabsTriggerProps>(
  ({ className, ...props }, ref) => (
    <TabsPrimitive.Trigger
      ref={ref}
      className={cn(
        'inline-flex h-7 items-center justify-center rounded-sm px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm',
        className,
      )}
      {...props}
    />
  ),
);
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

/** Minimal badge primitive used by traces.gl cards and labels. */
export function Badge({
  children,
  className,
  variant: _variant,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { variant?: 'default' | 'outline' | 'destructive' }) {
  return (
    <span className={className} {...props}>
      {children}
    </span>
  );
}

/** Minimal checkbox primitive with a framework-neutral change callback shape. */
export function Checkbox({
  checked,
  onCheckedChange,
  onChange,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> & {
  onChange?: InputHTMLAttributes<HTMLInputElement>['onChange'];
  onCheckedChange?: (checked: boolean) => void;
}) {
  return (
    <input
      {...props}
      type="checkbox"
      checked={Boolean(checked)}
      onChange={(event) => {
        onChange?.(event);
        onCheckedChange?.(event.currentTarget.checked);
      }}
    />
  );
}

/** Minimal uncontrolled accordion container. */
export function Accordion({
  children,
  type: _type,
  defaultValue: _defaultValue,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  type?: 'single' | 'multiple';
  defaultValue?: string | string[];
}) {
  return <div {...props}>{children}</div>;
}

/** Minimal accordion item wrapper. */
export function AccordionItem({
  children,
  value: _value,
  ...props
}: HTMLAttributes<HTMLDivElement> & { value?: string }) {
  return <div {...props}>{children}</div>;
}

/** Minimal accordion trigger that preserves traces.gl panel styling hooks. */
export function AccordionTrigger({
  children,
  type: _type,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...props}>
      {children}
    </button>
  );
}

/** Minimal accordion content wrapper. */
export function AccordionContent(props: HTMLAttributes<HTMLDivElement>) {
  return <div {...props}>{props.children}</div>;
}
