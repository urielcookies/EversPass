import { useEffect, useState, type ReactNode } from 'react';
import { useReadiness } from '@/hooks/useReadiness';
import { getCaptionReadiness, getFollowReadiness } from '@/lib/videoEditor/readiness';
import { getVideoClipAt, getVideoClips, isEffectBlock } from '@/lib/videoEditor/timeline';
import { showTool } from '@/lib/videoEditor/toolChoice';
import type { Clip, Media, Timeline } from '@/lib/videoEditor/types';
import type { Tool } from './controls';
import { TOOL_CATALOG, type CatalogTool, type ToolNeed } from './toolCatalog';
import ToolSearch from './ToolSearch';
import type { ToolPage, ToolTab } from './ToolTabs';

interface ToolSearchOptions {
  timeline: Timeline;
  byId: Record<string, Media | undefined>;
  selected: Clip | undefined;
  isSimple: boolean;
  isCompact: boolean;
  /** The tab that shows, and every tool of it. */
  page: ToolPage;
  tools: Tool[];
  canExport: boolean;
  /** What the whole video is set to, shown in Settings. */
  videoRows: ReactNode;
  getTime: () => number;
  onSeek: (time: number) => void;
  onSelect: (id: string | null) => void;
  onTab: (tab: ToolTab) => void;
  onPro: () => void;
  onMessage: (message: string) => void;
}

/** Someone who has to turn the phone first gets this long, so the tool doesn't open much later by surprise. */
const LONGEST_WAIT_MS = 20_000;
const FOLLOWING_TOOLS = ['Behind something', 'Keep in place', 'Select an object'];
const MISSING: Partial<Record<ToolNeed, string>> = { clip: 'Add a clip first.', title: 'Add text first.', song: 'Add a song first.', sound: 'Add a clip first.' };

/** Finds a tool and opens it, with the right thing selected and in the mode that has it. */
export const useToolSearch = (options: ToolSearchOptions) => {
  const { timeline, byId, selected, isSimple, page, tools, getTime, onMessage, onPro } = options;
  const [isOpen, setIsOpen] = useState<'search' | 'choice' | null>(null);
  /** Opens as soon as its button is there. */
  const [asked, setAsked] = useState<{ tool: CatalogTool; at: number } | null>(null);
  const following = useReadiness(getFollowReadiness);
  const captions = useReadiness(getCaptionReadiness);

  const getNeed = (clip: Clip): ToolNeed => (clip.text ? 'title' : isEffectBlock(clip) ? 'effect' : clip.isSound ? 'sound' : byId[clip.mediaId]?.kind === 'music' ? 'song' : 'clip');
  const findFor = (need: ToolNeed): Clip | undefined => {
    const time = getTime();
    if (need === 'clip') {
      return getVideoClipAt(timeline, time) ?? getVideoClips(timeline)[0];
    }
    const clips = timeline.clips.filter((clip) => getNeed(clip) === need);
    return clips.find(({ start, duration }) => time >= start && time < start + duration) ?? clips[0];
  };

  /** Whether what the tool needs is selected now. */
  const prepare = ({ needs, pro, page: toolPage, mustChoose }: CatalogTool): boolean => {
    if (needs.includes('whole') && (!selected || toolPage === 'color')) {
      return true;
    }
    if (selected && needs.includes(getNeed(selected))) {
      return true;
    }
    if (needs[0] === 'whole') {
      options.onSelect(null);
      return true;
    }
    if (mustChoose) {
      onMessage('Tap what you want to change first.');
      return false;
    }
    const order = isSimple ? [...needs.filter((need) => !pro?.includes(need)), ...needs.filter((need) => pro?.includes(need))] : needs;
    const clip = order.map(findFor).find(Boolean);
    if (!clip) {
      onMessage(MISSING[order[0]] ?? 'Add a clip first.');
      return false;
    }
    options.onSelect(clip.id);
    if (getTime() < clip.start || getTime() >= clip.start + clip.duration) {
      options.onSeek(clip.start + clip.duration / 2);
    }
    return true;
  };

  const open = (tool: CatalogTool) => {
    setIsOpen(null);
    showTool(tool.name, true);
    if (tool.page === 'export') {
      if (options.canExport) {
        options.onTab('export');
      } else {
        onMessage('Add a clip first.');
      }
      return;
    }
    if (prepare(tool)) {
      options.onTab(tool.page);
      setAsked({ tool, at: Date.now() });
    }
  };

  /** Its button isn't there yet, but the pro mode has it. */
  const waitsForPro = ({ name, labels = [name], needs, pro }: CatalogTool): boolean => {
    const need = selected ? getNeed(selected) : 'whole';
    return isSimple && pro?.includes(needs.includes(need) ? need : needs[0]) === true && !tools.some(({ label }) => labels.includes(label));
  };

  useEffect(() => {
    if (!asked || page !== asked.tool.page) {
      return;
    }
    const { name, labels = [name], isTab } = asked.tool;
    const found = labels.map((label) => tools.find((tool) => tool.label === label)).find(Boolean);
    const isLate = Date.now() - asked.at > LONGEST_WAIT_MS;
    if (!isLate && waitsForPro(asked.tool)) {
      return;
    }
    setAsked(null);
    if (isLate) {
      return;
    }
    if (found && !found.isDisabled) {
      found.onClick();
    } else if (!isTab) {
      onMessage(timeline.clips.length === 0 ? 'Add a clip first.' : 'That tool can\'t be used here.');
    }
  }, [asked, page, tools, isSimple]);

  // Once for each time someone asks, because a phone has to be turned for it
  useEffect(() => {
    if (asked && waitsForPro(asked.tool)) {
      onPro();
    }
  }, [asked]);

  const listed = TOOL_CATALOG.filter(({ name }) => !(following === 'never' && FOLLOWING_TOOLS.includes(name)) && !(captions === 'never' && name === 'Captions'));
  return {
    openSearch: () => setIsOpen('search'),
    openChoice: () => setIsOpen('choice'),
    searchDialog: isOpen && <ToolSearch tools={listed} isSimple={isSimple} isCompact={options.isCompact} startsWithChoice={isOpen === 'choice'} videoRows={options.videoRows} onOpen={open} onClose={() => setIsOpen(null)} />,
  };
};
