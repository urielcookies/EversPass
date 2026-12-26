import type { Dimensions, Point } from '@/lib/editor/crop';

interface ObjectLineProps {
  points: Point[];
  isFinding: boolean;
  photo: Dimensions;
}

/** The line someone is drawing around an object, with a dashed one showing how it will close. */
const ObjectLine = ({ points, isFinding, photo }: ObjectLineProps) => {
  const toText = ({ x, y }: Point): string => `${x * photo.width} ${y * photo.height}`;
  const line = `M${points.map(toText).join('L')}${isFinding ? 'Z' : ''}`;
  const closing = `M${toText(points[points.length - 1])}L${toText(points[0])}`;

  return (
    <svg
      aria-hidden
      data-object-line
      viewBox={`0 0 ${photo.width} ${photo.height}`}
      preserveAspectRatio="none"
      className={`pointer-events-none absolute inset-0 h-full w-full ${isFinding ? 'animate-pulse motion-reduce:animate-none' : ''}`}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={line} stroke="rgb(0 0 0 / 0.5)" strokeWidth={4} vectorEffect="non-scaling-stroke" />
      <path d={line} stroke="white" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      {!isFinding && (
        <path d={closing} stroke="white" strokeWidth={1.25} strokeDasharray="4 5" opacity={0.7} vectorEffect="non-scaling-stroke" />
      )}
    </svg>
  );
};

export default ObjectLine;
