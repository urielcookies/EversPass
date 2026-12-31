import { useCallback, useEffect, useReducer, useRef } from 'react';
import { isEqual } from 'lodash-es';
import { DEFAULT_EDITS, type Edits } from '@/lib/editor/types';

const MAX_HISTORY = 100;

interface HistoryState {
  present: Edits;
  past: Edits[];
  future: Edits[];
  /** Changes that share a group, such as one slider drag, become a single undo step. */
  group: string | null;
}

type HistoryAction =
  | { type: 'change'; update: (current: Edits) => Edits; group: string | null }
  | { type: 'endStep' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset'; edits: Edits };

const createState = (edits: Edits): HistoryState => ({
  present: edits,
  past: [],
  future: [],
  group: null,
});

const reducer = (state: HistoryState, action: HistoryAction): HistoryState => {
  const { present, past, future, group } = state;

  switch (action.type) {
    case 'change': {
      const next = action.update(present);
      if (isEqual(next, present)) {
        return state;
      }
      const isSameStep = action.group !== null && action.group === group;
      // Sliding back to where it started, or scrolling over a slider, isn't an edit to undo
      if (isSameStep && isEqual(next, past.at(-1))) {
        return { present: next, past: past.slice(0, -1), future: [], group: null };
      }
      return {
        present: next,
        past: isSameStep ? past : [...past, present].slice(-MAX_HISTORY),
        future: [],
        group: action.group,
      };
    }
    case 'endStep':
      return group === null ? state : { ...state, group: null };
    case 'undo': {
      const previous = past.at(-1);
      return previous
        ? { present: previous, past: past.slice(0, -1), future: [present, ...future], group: null }
        : state;
    }
    case 'redo': {
      const [next, ...rest] = future;
      return next ? { present: next, past: [...past, present], future: rest, group: null } : state;
    }
    case 'reset':
      return createState(action.edits);
  }
};

export const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement && target.type !== 'range';

type StepListener = (kind: 'undo' | 'redo', before: Edits, after: Edits) => void;

/** The listener hears what an undo or a redo goes back and forth between, in the order it happened. */
export const useEditHistory = (isEnabled: boolean, onStep?: StepListener) => {
  const [state, dispatch] = useReducer(reducer, DEFAULT_EDITS, createState);
  const latestRef = useRef({ state, onStep });
  latestRef.current = { state, onStep };

  const change = useCallback(
    (update: (current: Edits) => Edits, group: string | null = null) =>
      dispatch({ type: 'change', update, group }),
    [],
  );
  const endStep = useCallback(() => dispatch({ type: 'endStep' }), []);
  const undo = useCallback(() => {
    const { state: now, onStep: tell } = latestRef.current;
    const before = now.past.at(-1);
    if (before) {
      dispatch({ type: 'undo' });
      tell?.('undo', before, now.present);
    }
  }, []);
  const redo = useCallback(() => {
    const { state: now, onStep: tell } = latestRef.current;
    const [after] = now.future;
    if (after) {
      dispatch({ type: 'redo' });
      tell?.('redo', now.present, after);
    }
  }, []);
  const reset = useCallback(
    (edits: Edits) => dispatch({ type: 'reset', edits }),
    [],
  );

  useEffect(() => {
    if (!isEnabled) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const isShortcut = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z';
      if (!isShortcut || isTyping(event.target)) {
        return;
      }
      event.preventDefault();
      if (event.shiftKey) {
        redo();
      } else {
        undo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isEnabled, redo, undo]);

  return {
    edits: state.present,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    change,
    endStep,
    undo,
    redo,
    reset,
  };
};
