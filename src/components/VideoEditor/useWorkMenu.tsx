import { useEffect, useState, type ReactNode } from 'react';
import { useStore } from '@nanostores/react';
import { ChartSpline, Crosshair, FolderOpen, Images, ListOrdered, PaintRoller, Palette, SendToBack, SlidersHorizontal, Spline, SquareDashedMousePointer } from 'lucide-react';
import { usePageText } from '@/i18n/usePageText';
import { changeClipGrade, changeWholeGrade, readClipGrade, readWholeGrade } from '@/lib/videoEditor/quickGrade';
import { changeClip, getVideoClips, VIDEO_TRACK_ID } from '@/lib/videoEditor/timeline';
import { $hiddenTools } from '@/lib/videoEditor/toolChoice';
import type { Clip, Grade, Media, Timeline } from '@/lib/videoEditor/types';
import { GradeCurves, GradeDials, GradeWheels, MoreButton, MoreRow } from './AdjustPanel';
import ColorSteps from './ColorSteps';
import type { Tool } from './controls';
import { AtRedLine } from './MoveTools';
import { PartOverlay, PartPanel, type PartTap } from './PartTool';
import Scope from './Scope';
import type { HintedTool, ToolPage, ToolTray } from './ToolTabs';
import type { ColorTools } from './useColorTools';
import type { ChangeTimeline } from './useTimelineHistory';
import WorkPanel, { type WorkGroup, type WorkScope } from './WorkPanel';

const SHEETS = { wheels: 'Color wheels', curves: 'Curves', graph: 'Light graph', steps: 'Color steps' } as const;
type Sheet = keyof typeof SHEETS;

interface WorkMenuOptions {
  isPro: boolean;
  page: ToolPage;
  timeline: Timeline;
  byId: Record<string, Media | undefined>;
  /** The selected clip, when it has a picture. */
  target: Clip | undefined;
  /** Titles, songs, sounds and effects have their own tools. */
  isOther: boolean;
  /** There are buttons for these above the timeline already. */
  hasBar: boolean;
  splitTool: Tool;
  deleteTool: Tool;
  editGroups: Record<'whole' | 'clip', WorkGroup[]>;
  color: ColorTools;
  getCanvas: () => HTMLCanvasElement | null;
  getTime: () => number;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  isPlaying: boolean;
  change: ChangeTimeline;
  endStep: () => void;
  /** Selects the clip at the red line, or the first one, and says whether there is one. */
  onClip: () => Clip | undefined;
  onSelect: (id: string | null) => void;
  /** Goes to a moment again. */
  onSeek: (time: number) => void;
  onTab: (page: ToolPage) => void;
  closeTrays: () => void;
  /** These show next to the video on a computer. */
  onColorPart: (part: 'graph' | 'steps') => void;
  /** Missing where this device can't follow anything. */
  onThing?: (tap?: PartTap) => void;
  onKeep?: (tap?: PartTap) => void;
  onColor: (tap?: PartTap) => void;
  /** Puts a title behind what was tapped. */
  onBehind?: (title: Clip, tap: PartTap) => void;
  isFollowingAway: boolean;
}

/** The menus of Edit and Color in the pro mode. */
export const useWorkMenu = (options: WorkMenuOptions) => {
  const { isPro, page, timeline, byId, target, isOther, hasBar, splitTool, deleteTool, editGroups, color, getTime, subscribeTime, isPlaying, change, endStep, onClip, onSelect, closeTrays, isFollowingAway } = options;
  const { t } = usePageText();
  const hidden = useStore($hiddenTools);
  const isShown = ({ label, name = label }: Tool) => !hidden.includes(name);
  const [groups, setGroups] = useState<Record<string, string>>({});
  const [part, setPart] = useState<{ clipId: string; tap: PartTap | null } | null>(null);
  const [sheet, setSheet] = useState<{ name: Sheet; of: string } | null>(null);
  const isPart = part !== null && part.clipId === target?.id;
  const scope: WorkScope = isPart ? 'part' : target ? 'clip' : 'whole';
  const tap = isPart ? part.tap : null;
  // It begins again when someone comes back to the clip
  useEffect(() => {
    if (part && !isPart) {
      setPart(null);
    }
  }, [part, isPart]);

  const isEdit = page === 'edit';
  const isEmpty = getVideoClips(timeline).length === 0;
  const place = isEdit ? `edit ${scope}` : 'color';
  const openGroup = (name: string, at = place) => setGroups((current) => ({ ...current, [at]: name }));

  const chooseScope = (next: WorkScope) => {
    if (next === scope) {
      return;
    }
    closeTrays();
    setSheet(null);
    if (next === 'whole') {
      onSelect(null);
      return;
    }
    const clip = target ?? onClip();
    setPart(next === 'part' && clip ? { clipId: clip.id, tap: null } : null);
  };

  const saveGrade = (values: Partial<Grade>, group: string) =>
    target ? change((current) => changeClip(current, target.id, (now) => changeClipGrade(now, getTime(), values)), `grade-${group}-${target.id}`) : change((current) => changeWholeGrade(current, values), `grade-${group}`);
  const withGrade = (Part: typeof GradeWheels | typeof GradeDials) =>
    target ? (
      <AtRedLine clip={target} isPlaying={isPlaying} getTime={getTime} subscribeTime={subscribeTime}>
        {(held) => <Part grade={readClipGrade(held)} onChange={saveGrade} onDone={endStep} />}
      </AtRedLine>
    ) : (
      <Part grade={readWholeGrade(timeline)} onChange={saveGrade} onDone={endStep} />
    );

  /** Every clip has the steps of the whole video, so any of them can show them. */
  const model = target ?? color.pictured;
  const sheets: Record<Sheet, () => ReactNode> = {
    wheels: () => withGrade(GradeWheels),
    curves: () => withGrade(GradeCurves),
    graph: () => <Scope getCanvas={options.getCanvas} />,
    steps: () => {
      const media = model && byId[model.mediaId];
      return media && <ColorSteps isForWhole timeline={timeline} clip={model} media={media} tools={color} onChange={change} onDone={endStep} getTime={getTime} getKeyButton={() => null} />;
    },
  };
  const sheetOf = target?.id ?? '';
  const openSheet = (name: Sheet) => {
    if (target && (name === 'graph' || name === 'steps')) {
      options.onColorPart(name);
    } else {
      setSheet({ name, of: sheetOf });
    }
  };
  const isSheetOpen = isPro && page === 'color' && sheet !== null && sheet.of === sheetOf;
  const tray: ToolTray | null = isSheetOpen ? { title: t(SHEETS[sheet.name]), onClose: () => setSheet(null), content: <div data-tool-values>{sheets[sheet.name]()}</div> } : null;

  const toSheetTool = (label: string, icon: Tool['icon'], name: Sheet, isDisabled = isEmpty): Tool => ({ label, name: name === 'steps' ? 'Color steps' : label, icon, isDisabled, onClick: () => openSheet(name) });
  const adjustTools = [toSheetTool('Wheels', Palette, 'wheels'), toSheetTool('Curves', Spline, 'curves'), toSheetTool('Light graph', ChartSpline, 'graph'), toSheetTool('All steps', ListOrdered, 'steps')];
  const lutsTool: Tool = { label: 'My LUTs', icon: FolderOpen, onClick: color.openLuts };
  const { cameraTool, evenOutTool, copyTool, beforeTool, resetTool } = color.proTools;
  const matchTools = [cameraTool, ...(target ? [copyTool] : evenOutTool ? [evenOutTool] : [])];
  const colorGroups: WorkGroup[] = [
    { name: 'Match', tools: matchTools.filter(isShown) },
    {
      name: 'Adjust',
      content: (
        <>
          {isEmpty ? null : withGrade(GradeDials)}
          <MoreRow>
            {adjustTools.filter(isShown).map((tool) => (
              <MoreButton key={tool.label} {...tool} />
            ))}
          </MoreRow>
        </>
      ),
    },
    {
      name: 'Look',
      content: (
        <>
          {color.lookChoice}
          {isShown(lutsTool) && (
            <MoreRow>
              <MoreButton {...lutsTool} />
            </MoreRow>
          )}
        </>
      ),
    },
  ];

  const isMain = target?.trackId === VIDEO_TRACK_ID;
  const isMoving = target !== undefined && byId[target.mediaId]?.kind === 'video';
  const { onThing, onKeep, onBehind } = options;
  /** Its picture has to show again when someone chose something and then moved on. */
  const withTap = (run: (at: PartTap) => void) => () => {
    if (tap) {
      options.onSeek(tap.time);
      run(tap);
    }
  };
  const title = tap && timeline.clips.find(({ text, start, duration }) => text && tap.time >= start && tap.time < start + duration);
  const keepTool = { label: 'Keep in place', icon: Crosshair, hint: 'It stays in the middle while it moves', needsInternet: isFollowingAway && !target?.keep };
  const thingTool = { label: 'This thing', name: 'Select an object', icon: SquareDashedMousePointer, hint: 'Changes the light and color only there', needsInternet: isFollowingAway };
  const colorTool = { label: 'This color', name: 'Change a color', icon: PaintRoller, hint: 'Turns it into another color' };
  const partTools: HintedTool[] = isEdit
    ? [
        ...(isMain && isMoving && onKeep ? [{ ...keepTool, onClick: withTap(onKeep) }] : []),
        ...(isMain && title && onBehind ? [{ label: 'Text behind', name: 'Behind something', icon: SendToBack, hint: 'It stays in front of the title', needsInternet: isFollowingAway, onClick: withTap((at) => onBehind(title, at)) }] : []),
        { label: 'Change color', name: 'Change a color', icon: PaintRoller, hint: 'Of a thing, or one color everywhere', onClick: () => options.onTab('color') },
      ]
    : [...(isMain && onThing ? [{ ...thingTool, onClick: withTap(onThing) }] : []), { ...colorTool, onClick: withTap(options.onColor) }];
  /** What was chosen before can be changed without another tap. */
  const chosenTools: HintedTool[] = isEdit && target?.keep && onKeep ? [{ ...keepTool, onClick: () => onKeep() }] : [];

  const panel = (
    <WorkPanel
      scope={scope}
      onScope={chooseScope}
      groups={isEdit ? editGroups[target ? 'clip' : 'whole'].map(({ tools, ...group }) => ({ ...group, tools: tools?.filter(isShown) })).filter(({ tools }) => tools?.length) : colorGroups}
      group={groups[place] ?? ''}
      onGroup={openGroup}
      isNumbered={!isEdit}
      actions={isEdit ? (hasBar ? [] : [splitTool, ...(target ? [deleteTool] : [])]) : [beforeTool, resetTool]}
    >
      {isPart && <PartPanel isTapped={tap !== null} onAgain={() => setPart({ clipId: part.clipId, tap: null })} tools={partTools.filter(isShown)} chosen={chosenTools} />}
    </WorkPanel>
  );
  const isUsed = isPro && page !== 'media' && !(isEdit && isOther);

  /** For the search, which opens the right group too. */
  const listTools = (all: WorkGroup[], at: string): Tool[] =>
    all.flatMap(({ name: group, tools = [] }) =>
      tools.map((tool) => ({
        ...tool,
        label: tool.name ?? tool.label,
        onClick: () => {
          openGroup(group, at);
          tool.onClick();
        },
      })),
    );
  const getAllTools = (): Tool[] =>
    isEdit
      ? [...listTools(editGroups[target ? 'clip' : 'whole'], `edit ${target ? 'clip' : 'whole'}`), splitTool, ...(target ? [deleteTool] : []), ...(isMain && isMoving && onKeep ? [{ ...keepTool, onClick: () => onKeep() }] : [])]
      : [
          ...listTools([{ name: 'Match', tools: [cameraTool, copyTool, ...(evenOutTool ? [evenOutTool] : [])] }, { name: 'Adjust', tools: [{ label: 'Adjust', icon: SlidersHorizontal, onClick: () => undefined }, ...adjustTools] }, { name: 'Look', tools: [lutsTool, { label: 'Look', icon: Images, onClick: () => undefined }] }], 'color'),
          ...(onThing ? [{ ...thingTool, label: thingTool.name, isDisabled: isEmpty || (target !== undefined && !isMain), onClick: () => onThing() }] : []),
          { ...colorTool, label: colorTool.name, isDisabled: isEmpty, onClick: () => options.onColor() },
          beforeTool,
          resetTool,
        ];

  return {
    isUsed,
    isPart,
    panel: isUsed ? panel : null,
    tray,
    closeTray: () => setSheet(null),
    /** Lies over the video, so a tap doesn't play it. */
    overlay: isUsed && isPart && !isSheetOpen ? <PartOverlay tapped={tap} getTime={getTime} subscribeTime={subscribeTime} onTap={(next) => setPart({ clipId: part.clipId, tap: next })} /> : null,
    allTools: isUsed ? getAllTools() : null,
  };
};
