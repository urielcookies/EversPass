import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';
import type { PhotoCommands } from '@/components/Editor/usePhotoCommands';
import type { createPhotoChat } from '@/lib/editor/ai/photoChat';
import { $aiKeyEnd } from '@/lib/editor/ai/key';
import type { ChatState, PhotoChat } from '@/lib/editor/ai/types';
import type { Edits } from '@/lib/editor/types';

interface PhotoChatOptions {
  commands: PhotoCommands;
  /** Every photo has its own talk, which ends when it's closed. */
  photoId: string | null;
  edits: Edits;
  undo: () => void;
}

declare global {
  interface Window {
    /** Only on a developer's own computer, for the automatic tests. */
    photoChat?: PhotoChat;
  }
}

type Engine = ReturnType<typeof createPhotoChat>;

const NOTHING_YET: ChatState = { phase: 'idle', messages: [], steps: [], canUndo: false, hasNewLook: false };

/** The talk with the AI about the open photo. Its code is only loaded for people with a key. */
export const usePhotoChat = (options: PhotoChatOptions): PhotoChat => {
  const { photoId, edits } = options;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const engineRef = useRef<Promise<Engine> | null>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [state, setState] = useState(NOTHING_YET);

  const load = useCallback((): Promise<Engine> => {
    engineRef.current ??= import('@/lib/editor/ai/photoChat').then(({ createPhotoChat }) => {
      const created = createPhotoChat({
        run: (calls, sample, steps) => optionsRef.current.commands.run(calls, sample, steps),
        getEdits: () => optionsRef.current.edits,
      });
      created.$state.subscribe((next) => setState(next));
      setEngine(created);
      return created;
    });
    // Without internet it can't load, so the next request tries again
    engineRef.current.catch(() => {
      engineRef.current = null;
    });
    return engineRef.current;
  }, []);

  const hasKey = useStore($aiKeyEnd) !== null;
  useEffect(() => {
    if (hasKey) {
      load().catch(() => undefined);
    }
  }, [hasKey, load]);

  useEffect(
    () => () => {
      void engineRef.current?.then(({ clear }) => clear());
    },
    [photoId],
  );

  const canUndo = engine?.isLastChange(edits) ?? false;
  const chat: PhotoChat = {
    ...state,
    canUndo,
    send: (text, sample) => {
      const { photoId: id } = optionsRef.current;
      void load().then(
        ({ send }) => {
          if (optionsRef.current.photoId === id) {
            send(text, sample);
          }
        },
        () => setState((now) => ({
          ...now,
          messages: [...now.messages, { id: -Date.now(), from: 'editor', kind: 'offline', hasChanged: false }],
        })),
      );
    },
    start: () => engine?.start(),
    cancel: () => engine?.cancel(),
    undo: () => canUndo && optionsRef.current.undo(),
    clear: () => (engine ? engine.clear() : setState(NOTHING_YET)),
  };

  useEffect(() => {
    if (window.location.hostname === 'localhost') {
      window.photoChat = chat;
    }
  });

  return chat;
};
