import type { Dimensions, Point } from '@/lib/editor/crop';

interface ObjectLineProps {
  points: Point[];
  isFinding: boolean;
  photo: Dimensions;
}

/** Lines keep their thickness at any zoom, so a line with no length is a dot of that size. */
const Dot = ({ at, isClosed }: { at: string; isClosed: boolean }) => (
  <>
    <path d={`M${at}h0`} stroke="rgb(0 0 0 / 0.5)" strokeWidth={isClosed ? 20 : 14} vectorEffect="non-scaling-stroke" />
    <path d={`M${at}h0`} stroke="white" strokeWidth={isClosed ? 18 : 12} vectorEffect="non-scaling-stroke" />
    <path d={`M${at}h0`} className="stroke-sky-600" strokeWidth={isClosed ? 12 : 6} vectorEffect="non-scaling-stroke" />
  </>
);

/** The line someone is drawing around an object, with a dashed one showing how it will close. */
const ObjectLine = ({ points, isFinding, photo }: ObjectLineProps) => {
  const toText = ({ x, y }: Point): string => `${x * photo.width} ${y * photo.height}`;
  const isClosed = points.length > 2 && points[0].x === points[points.length - 1].x && points[0].y === points[points.length - 1].y;
  const shape = `M${points.map(toText).join('L')}`;
  const line = `${shape}${isFinding || isClosed ? 'Z' : ''}`;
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
      <path d={`${shape}Z`} fill="rgb(239 68 68 / 0.22)" />
      <path d={line} stroke="rgb(0 0 0 / 0.5)" strokeWidth={isClosed ? 6 : 4} vectorEffect="non-scaling-stroke" />
      <path d={line} stroke="white" strokeWidth={isClosed ? 4 : 2} vectorEffect="non-scaling-stroke" />
      {isClosed && <path d={line} className="stroke-sky-600" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
      {!isFinding && !isClosed && (
        <path d={closing} stroke="white" strokeWidth={1.25} strokeDasharray="4 5" opacity={0.7} vectorEffect="non-scaling-stroke" />
      )}
      {!isFinding && <Dot at={toText(points[0])} isClosed={isClosed} />}
    </svg>
  );
};

export default ObjectLine;
