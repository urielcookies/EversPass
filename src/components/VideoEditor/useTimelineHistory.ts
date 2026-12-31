import { useCallback, useReducer } from 'react';
import type { Timeline } from '@/lib/videoEditor/types';

const MAX_HISTORY = 100;

interface HistoryState {
  present: Timeline;
  past: Timeline[];
  future: Timeline[];
  /** Changes that share a group, such as one drag, become a single undo step. */
  group: string | null;
}

type HistoryAction =
  | { type: 'change'; update: (current: Timeline) => Timeline; group: string | null }
  | { type: 'endStep' }
  | { type: 'undo' }
  | { type: 'redo' };

const reducer = (state: HistoryState, action: HistoryAction): HistoryState => {
  const { present, past, future, group } = state;

  switch (action.type) {
    case 'change': {
      const next = action.update(present);
      if (next === present) {
        return state;
      }
      const isSameStep = action.group !== null && action.group === group;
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
      return previous ? { present: previous, past: past.slice(0, -1), future: [present, ...future], group: null } : state;
    }
    case 'redo': {
      const [next, ...rest] = future;
      return next ? { present: next, past: [...past, present], future: rest, group: null } : state;
    }
  }
};

export type ChangeTimeline = (update: (current: Timeline) => Timeline, group?: string | null) => void;

export const useTimelineHistory = (timeline: Timeline) => {
  const [state, dispatch] = useReducer(reducer, timeline, (present): HistoryState => ({ present, past: [], future: [], group: null }));

  const change: ChangeTimeline = useCallback((update, group = null) => dispatch({ type: 'change', update, group }), []);
  const endStep = useCallback(() => dispatch({ type: 'endStep' }), []);
  const undo = useCallback(() => dispatch({ type: 'undo' }), []);
  const redo = useCallback(() => dispatch({ type: 'redo' }), []);

  return { timeline: state.present, before: state.past.at(-1), after: state.future.at(0), canUndo: state.past.length > 0, canRedo: state.future.length > 0, change, endStep, undo, redo };
};
