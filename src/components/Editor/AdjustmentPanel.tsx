import { useRef } from 'react';
import AdjustmentSlider from './AdjustmentSlider';
import { SLIDER_GROUPS, type AdjustmentKey, type Adjustments } from '@/lib/editor/types';
import { cn } from '@/lib/utils';

interface AdjustmentPanelProps {
  adjustments: Adjustments;
  /** The only group phones show; larger screens always show every group. */
  phoneGroup: string;
  onChange: (key: AdjustmentKey, value: number) => void;
  onStepEnd: () => void;
}

const DOUBLE_CLICK_MS = 500;

const AdjustmentPanel = ({ adjustments, phoneGroup, onChange, onStepEnd }: AdjustmentPanelProps) => {
  const lastPressRef = useRef(0);

  // The second press of a double-click stays in the same undo step as the first.
  const handlePress = () => {
    const now = performance.now();
    if (now - lastPressRef.current > DOUBLE_CLICK_MS) {
      onStepEnd();
    }
    lastPressRef.current = now;
  };

  return (
    <div
      className="space-y-6"
      onPointerDownCapture={handlePress}
      onKeyDownCapture={(event) => {
        if (!event.repeat) {
          onStepEnd();
        }
      }}
    >
      {SLIDER_GROUPS.map(({ title, sliders }) => (
        <section key={title} className={cn('space-y-2', title !== phoneGroup && 'hidden lg:block')}>
          <h2 className="hidden text-sm font-semibold text-slate-900 dark:text-slate-100 lg:block">
            {title}
          </h2>
          {sliders.map((config) => (
            <AdjustmentSlider
              key={config.key}
              config={config}
              value={adjustments[config.key]}
              onChange={(value) => onChange(config.key, value)}
            />
          ))}
        </section>
      ))}
    </div>
  );
};

export default AdjustmentPanel;
