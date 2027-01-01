/** What a tool is for. The timeline has the same colors. */
export type ToolKind = 'words' | 'sound' | 'clip' | 'effect';

interface KindColors {
  icon: string;
  /** Behind a tool that is switched on. */
  on: string;
}

const COLORS: Record<ToolKind, KindColors> = {
  words: { icon: 'text-[#8f6312] dark:text-[#e8c36a]', on: 'bg-[#8f6312]/15 dark:bg-[#e8c36a]/20' },
  sound: { icon: 'text-[#2f6a48] dark:text-[#8fcf9f]', on: 'bg-[#2f6a48]/15 dark:bg-[#8fcf9f]/20' },
  clip: { icon: 'text-[#2a6396] dark:text-[#86b8e0]', on: 'bg-[#2a6396]/15 dark:bg-[#86b8e0]/20' },
  effect: { icon: 'text-[#7d4b94] dark:text-[#cfa3dc]', on: 'bg-[#7d4b94]/15 dark:bg-[#cfa3dc]/20' },
};

export const KIND_COLORS = {
  ...COLORS,
  /** For its blocks in the timeline. */
  effect: { ...COLORS.effect, block: 'bg-[#e6d3ee] text-[#4a2b5a] dark:bg-[#4a2f57] dark:text-[#e6d3ee]' },
};

const KIND_TOOLS: Record<ToolKind, readonly string[]> = {
  words: ['Title', 'Captions', 'Edit words', 'Highlight', 'Font', 'Text color', 'Design', 'Behind something', 'Text behind', 'Save as text template', 'My text templates'],
  sound: ['Song', 'Change song', 'Voice', 'Tap your cuts', 'Volume', 'Song volume', 'Mute clips', 'Turn clips on', 'Clean voice', 'Hear this clip', 'Separate sound', 'Auto align', 'Choose the part', 'Make it shorter'],
  clip: [
    'On top', 'Split', 'Cut silences', 'Quick Pick', 'Sort clips', 'Shape', 'Duplicate', 'Speed', 'Length', 'Freeze', 'Other moment', 'Position', 'Place', 'Crop', 'Stabilize', 'Keep in place',
    'Look', 'Same look for all', 'Base LUT', 'Adjust', 'Wheels', 'Curves', 'Color steps', 'Color change', 'Change color', 'This color', 'This thing', 'Light graph', 'Copy color', 'Even out clips', 'Select an object', 'My LUTs',
  ],
  effect: ['Style', 'Styles', 'Transition', 'Effect', 'Effects', 'Blur', 'Zoom', 'Movement', 'In and out', 'Fades', 'Opacity and fades'],
};
const KINDS = new Map(Object.entries(KIND_TOOLS).flatMap(([kind, tools]) => tools.map((tool) => [tool, kind as ToolKind] as const)));

/** By its English name. Tools like Reset and Before have no color, because they belong to no kind. */
export const getToolColors = (label: string): KindColors | undefined => {
  const kind = KINDS.get(label);
  return kind && KIND_COLORS[kind];
};
