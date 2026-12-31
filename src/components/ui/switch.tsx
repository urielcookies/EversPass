import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** Looks like the ones on the settings page. */
const Switch = ({ className, ...props }: Omit<ComponentProps<'input'>, 'type' | 'role'>) => (
  <input
    type="checkbox"
    role="switch"
    className={cn(
      "relative h-7 w-12 shrink-0 cursor-pointer appearance-none rounded-full bg-slate-500 transition-colors duration-150 checked:bg-sky-500 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none",
      "before:absolute before:left-[0.1875rem] before:top-[0.1875rem] before:size-[1.375rem] before:rounded-full before:bg-white before:transition-transform before:duration-200 before:content-[''] checked:before:translate-x-5 motion-reduce:before:transition-none",
      className,
    )}
    {...props}
  />
);

export { Switch };
