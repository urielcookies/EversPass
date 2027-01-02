import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isEqual } from 'lodash-es';
import { prefersLessMotion } from '@/lib/preferences';
import { SLIDER_GROUPS, TOOL_KEYS, type AdjustmentKey, type Adjustments, type AdjustmentTool, type Edits } from '@/lib/editor/types';
import type { Tool } from './ToolRail';

/** What the AI changed last. */
export interface AiMove {
  from: Adjustments;
  /** The slider it moved, if it was one that has a place in the tools. */
  key: AdjustmentKey | null;
}

const GLIDE_MS = 500;
const ADJUSTMENT_TOOLS = Object.keys(TOOL_KEYS) as AdjustmentTool[];
const SLIDER_KEYS = SLIDER_GROUPS.flatMap(({ sliders }) => sliders.map(({ key }) => key));

const findTool = (last: Edits, edits: Edits): Tool | null => {
  if (!isEqual(last.masks, edits.masks)) {
    return 'Masks';
  }
  if (!isEqual(last.spots, edits.spots)) {
    return 'Retouch';
  }
  const tools = ADJUSTMENT_TOOLS.filter((tool) => TOOL_KEYS[tool].some((key) => !isEqual(last.adjustments[key], edits.adjustments[key])));
  // A preset changes several at once
  return tools.length > 1 ? 'Presets' : (tools[0] ?? null);
};

/** While the AI works, shows the tool it uses. */
export const useAiMoves = (isWorking: boolean, edits: Edits, showTool: (tool: Tool) => void): AiMove | null => {
  const lastRef = useRef(edits);
  const showToolRef = useRef(showTool);
  showToolRef.current = showTool;
  const [move, setMove] = useState<AiMove | null>(null);
  useLayoutEffect(() => {
    const last = lastRef.current;
    lastRef.current = edits;
    if (!isWorking) {
      setMove(null);
      return;
    }
    if (last === edits) {
      return;
    }
    const tool = findTool(last, edits);
    if (tool) {
      showToolRef.current(tool);
    }
    setMove({ from: last.adjustments, key: SLIDER_KEYS.find((key) => last.adjustments[key] !== edits.adjustments[key]) ?? null });
  }, [edits, isWorking]);
  return move;
};

const mix = (from: Adjustments, to: Adjustments, share: number): Adjustments => {
  const mixed = { ...to };
  for (const key of SLIDER_KEYS) {
    if (from[key] !== to[key]) {
      const digits = Number.isInteger(from[key]) && Number.isInteger(to[key]) ? 1 : 100;
      mixed[key] = Math.round((from[key] + (to[key] - from[key]) * share) * digits) / digits;
    }
  }
  return mixed;
};

/** Lets the sliders glide to what the AI set. Only what they show, the photo changes at once. */
export const useGlidingSliders = (adjustments: Adjustments, move: AiMove | null): Adjustments => {
  const [shown, setShown] = useState<Adjustments | null>(null);
  const targetRef = useRef(adjustments);
  targetRef.current = adjustments;
  useLayoutEffect(() => {
    if (!move || prefersLessMotion()) {
      setShown(null);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const draw = (now: number) => {
      const share = Math.min(1, Math.max(0, now - start) / GLIDE_MS);
      setShown(share < 1 ? mix(move.from, targetRef.current, 1 - (1 - share) ** 3) : null);
      if (share < 1) {
        frame = requestAnimationFrame(draw);
      }
    };
    draw(start);
    return () => cancelAnimationFrame(frame);
  }, [move]);
  return shown ?? adjustments;
};

/** Nothing else may change the photo while the AI works, or its request would be more than one undo step. */
export const useNoShortcuts = (isOn: boolean): void => {
  useEffect(() => {
    if (!isOn) {
      return;
    }
    // Only keeps the keys from the editor. Tab, Enter on a button and reloading still work.
    const stop = (event: KeyboardEvent) => event.stopImmediatePropagation();
    window.addEventListener('keydown', stop, true);
    return () => window.removeEventListener('keydown', stop, true);
  }, [isOn]);
};
