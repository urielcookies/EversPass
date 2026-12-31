import { useEffect, useMemo, useRef } from 'react';
import { useStore } from '@nanostores/react';
import type { Lut } from '@/lib/videoEditor/cube';
import { isAppleTouch } from '@/lib/videoEditor/limits';
import { $luts, addLuts, isForProject, loadLuts } from '@/lib/videoEditor/luts';

/** The color tables a project has, and a way to add more. */
export const useLutPicker = (projectId: string, onFailed: (names: string[]) => void) => {
  const all = useStore($luts);
  const luts = useMemo(() => all.filter((lut) => isForProject(lut, projectId)), [all, projectId]);
  const inputRef = useRef<HTMLInputElement>(null);
  const isCameraRef = useRef(false);
  const onAddedRef = useRef<(lut: Lut) => void>(() => undefined);

  useEffect(() => void loadLuts(), []);

  const add = async (files: readonly File[], isCamera = false): Promise<Lut[]> => {
    const { added, failed } = await addLuts(files, projectId, isCamera ? 'cameraLuts' : 'lookLuts');
    if (failed.length > 0) {
      onFailed(failed);
    }
    return added;
  };

  /** What was added first is used right away. */
  const pick = (onAdded: (lut: Lut) => void = () => undefined, isCamera = false) => {
    onAddedRef.current = onAdded;
    isCameraRef.current = isCamera;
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
        void add(files, isCameraRef.current).then(([first]) => first && onAddedRef.current(first));
      }}
      className="hidden"
    />
  );

  return { luts, allLuts: all, add, pick, input };
};
