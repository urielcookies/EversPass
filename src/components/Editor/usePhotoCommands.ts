import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { CommandError } from '@/lib/editor/commands/check';
import { listCommands, runCommands, type CommandAnswer, type CommandCall } from '@/lib/editor/commands';
import type { CommandContext } from '@/lib/editor/commands/types';
import type { RequestSteps } from '@/lib/editor/ai/photoChat';
import { isSamePerspective } from '@/lib/editor/perspective';
import { developPhoto, type EditorImage } from '@/lib/editor/rawDecoder';
import type { LensFix } from '@/lib/editor/lens';
import type { Edits } from '@/lib/editor/types';

interface OpenedPhoto {
  /** As it was taken, before the camera settings. */
  preview: EditorImage;
  lensFix: LensFix | null;
  file: Blob;
  size: CommandContext['size'];
}

interface PhotoCommandsOptions {
  photo: OpenedPhoto | null;
  /** The photo as every tool works on it, which fits the edits below. */
  image: EditorImage | null;
  edits: Edits;
  presets: CommandContext['presets'];
  isCropping: boolean;
  change: (update: (current: Edits) => Edits, group?: string | null) => void;
  undo: () => void;
}

export interface PhotoCommands {
  list: typeof listCommands;
  /** With steps, everything until the end of a request is one undo step. */
  run: (calls: CommandCall[], reference?: Blob, steps?: RequestSteps) => Promise<CommandAnswer>;
}

declare global {
  interface Window {
    /** Only on a developer's own computer, for the automatic tests. */
    photoCommands?: PhotoCommands;
  }
}

/** Lets a list of commands work on the open photo the way a person would, with the same undo. */
export const usePhotoCommands = (options: PhotoCommandsOptions): PhotoCommands => {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  /** States of the photo that a command left. The history gives the same ones back, so it's clear who made the last step. */
  const madeRef = useRef(new WeakSet<Edits>());

  const run: PhotoCommands['run'] = async (calls, reference, steps) => {
    const made: EditorImage[] = [];
    try {
      return await runCommands(() => {
        const { photo, presets, isCropping } = optionsRef.current;
        if (!photo || !optionsRef.current.image) {
          throw new CommandError('No photo is open. Ask the person to open one.');
        }
        if (isCropping) {
          throw new CommandError('The person is cropping right now. Ask them to finish first.');
        }
        // A photo that was closed must not get the changes of the one before it
        const getNow = () => {
          if (steps?.signal.aborted) {
            throw new CommandError('The person stopped you.');
          }
          if (optionsRef.current.photo !== photo) {
            throw new CommandError('The person opened another photo. Start over with get_settings.');
          }
          return optionsRef.current;
        };
        let developed: { edits: Edits; image: EditorImage } | null = null;
        return {
          presets,
          size: photo.size,
          file: photo.file,
          reference: reference ?? null,
          getEdits: () => getNow().edits,
          getImage: (edits) => {
            const fits = (other: Edits): boolean =>
              other.camera.hasCameraColors === edits.camera.hasCameraColors &&
              other.camera.hasLensFix === edits.camera.hasLensFix &&
              isSamePerspective(other.crop, edits.crop);
            const now = getNow();
            if (now.image && fits(now.edits)) {
              return now.image;
            }
            if (!developed || !fits(developed.edits)) {
              const { vertical, horizontal } = edits.crop;
              developed = { edits, image: developPhoto(photo.preview, photo.lensFix, edits.camera, { vertical, horizontal }) };
              if (developed.image !== photo.preview) {
                made.push(developed.image);
              }
            }
            return developed.image;
          },
          commit: (edits) => {
            const now = getNow();
            madeRef.current.add(edits);
            steps?.before.push(now.edits);
            // Right away, so the next list already starts from it
            flushSync(() => now.change(() => edits, steps?.group));
          },
          undo: () => {
            const now = getNow();
            if (!madeRef.current.has(now.edits)) {
              return false;
            }
            if (!steps) {
              flushSync(now.undo);
              return true;
            }
            // The editor's own undo would take back the whole request
            const before = steps.before.pop();
            if (!before) {
              return false;
            }
            madeRef.current.add(before);
            flushSync(() => now.change(() => before, steps.group));
            return true;
          },
        };
      }, calls);
    } finally {
      made.forEach((image) => image.close());
    }
  };

  const commandsRef = useRef<PhotoCommands>({ list: listCommands, run });
  commandsRef.current.run = run;

  useEffect(() => {
    if (window.location.hostname !== 'localhost') {
      return;
    }
    const commands = commandsRef.current;
    window.photoCommands = commands;
    return () => {
      delete window.photoCommands;
    };
  }, []);

  return commandsRef.current;
};
