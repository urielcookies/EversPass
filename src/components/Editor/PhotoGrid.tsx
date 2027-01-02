import { useStore } from '@nanostores/react';
import { Icon, type IconNode, type LucideProps } from 'lucide-react';
import { DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu';
import { usePageText } from '@/i18n/usePageText';
import { $grids, changeGrids, GRID_LABELS, GRIDS, type Grid } from '@/lib/editor/grid';

const LINES: Record<Exclude<Grid, 'off'>, string> = {
  thirds: 'M1 0V3M2 0V3M0 1H3M0 2H3',
  diagonals: 'M0 0L3 3M3 0L0 3M1.5 0V3M0 1.5H3',
};

/** Only lies on top on the screen, so it never ends up in a download. Fills whatever it is in. */
export const PhotoGrid = ({ place }: { place: 'crop' | 'edit' }) => {
  const grid = useStore($grids)[place];
  if (grid === 'off') {
    return null;
  }
  const line = { d: LINES[grid], vectorEffect: 'non-scaling-stroke' } as const;
  return (
    <svg
      aria-hidden
      data-grid={grid}
      viewBox="0 0 3 3"
      preserveAspectRatio="none"
      fill="none"
      className="pointer-events-none absolute inset-0 h-full w-full"
    >
      {/* The dark edge keeps the white line visible on bright photos. */}
      <path {...line} stroke="rgb(0 0 0 / 0.3)" strokeWidth={3} />
      <path {...line} stroke="rgb(255 255 255 / 0.7)" strokeWidth={1} />
    </svg>
  );
};

const DiagonalsNode: IconNode = [
  ['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2', key: 'frame' }],
  ['path', { d: 'm4 4 16 16M20 4 4 20M12 3v18M3 12h18', key: 'lines' }],
];
export const DiagonalsIcon = (props: LucideProps) => <Icon iconNode={DiagonalsNode} {...props} />;

/** For inside a menu. */
export const GridChoices = () => {
  const { t } = usePageText('editor');
  return (
    <>
      <DropdownMenuLabel>{t('Grid')}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={useStore($grids).edit} aria-label={t('Grid')}>
        {GRIDS.map((grid) => (
          <DropdownMenuRadioItem key={grid} value={grid} className="h-11" onSelect={() => changeGrids({ edit: grid })}>
            {t(GRID_LABELS[grid])}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
};
