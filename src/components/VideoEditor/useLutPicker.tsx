import { useEffect, useRef } from 'react';
import { useStore } from '@nanostores/react';
import type { Lut } from '@/lib/videoEditor/cube';
import { isAppleTouch } from '@/lib/videoEditor/limits';
import { $luts, addLuts, loadLuts } from '@/lib/videoEditor/luts';

/** The color tables someone has, and a way to add more. */
export const useLutPicker = (onFailed: (names: string[]) => void) => {
  const luts = useStore($luts);
  const inputRef = useRef<HTMLInputElement>(null);
  const onAddedRef = useRef<(lut: Lut) => void>(() => undefined);

  useEffect(() => void loadLuts(), []);

  const add = async (files: readonly File[]): Promise<Lut[]> => {
    const { added, failed } = await addLuts(files);
    if (failed.length > 0) {
      onFailed(failed);
    }
    return added;
  };

  /** What was added first is used right away. */
  const pick = (onAdded: (lut: Lut) => void = () => undefined) => {
    onAddedRef.current = onAdded;
    inputRef.current?.click();
  };

  const input = (
    <input
      ref={inputRef}
      type="file"
      multiple
      // iPhones don't know this kind of file, and then nothing could be chosen
      accept={isAppleTouch ? undefined : '.cube'}
      onChange={(event) => {
        const files = [...(event.target.files ?? [])];
        event.target.value = '';
        void add(files).then(([first]) => first && onAddedRef.current(first));
      }}
      className="hidden"
    />
  );

  return { luts, add, pick, input };
};
