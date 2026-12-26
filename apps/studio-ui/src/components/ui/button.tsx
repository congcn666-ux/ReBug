import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '../../lib/utils';

const variants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors disabled:opacity-45 disabled:pointer-events-none [&_svg]:size-4',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:brightness-110',
        outline: 'border border-line bg-panel text-foreground hover:bg-muted',
        ghost: 'text-secondary hover:bg-muted hover:text-foreground',
      },
      size: { default: 'h-9 px-3', icon: 'size-8', sm: 'h-8 px-2.5 text-xs' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);
export function Button({
  variant,
  size,
  asChild = false,
  className,
  ...props
}: ComponentProps<'button'> & VariantProps<typeof variants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp data-slot="button" className={cn(variants({ variant, size }), className)} {...props} />
  );
}
