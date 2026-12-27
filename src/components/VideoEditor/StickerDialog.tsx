import { useEffect, useRef, useState } from 'react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { usePageText } from '@/i18n/usePageText';
import { drawSticker, EMOJIS, getShape, SHAPES } from '@/lib/videoEditor/stickers';
import type { TitleText } from '@/lib/videoEditor/types';
import { Chips } from './controls';
import { ColorDots } from './TitleDialog';

const SIDE = 96;

const ShapePicture = ({ id, color }: { id: string; color: string }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const drawn = drawSticker({ sticker: id, color }, 320, 320);
    const context = ref.current?.getContext('2d');
    context?.clearRect(0, 0, SIDE, SIDE);
    if (drawn) {
      context?.drawImage(drawn.canvas, 0, 0, SIDE, SIDE);
    }
  }, [color, id]);
  return <canvas ref={ref} width={SIDE} height={SIDE} className="h-12 w-12" aria-hidden />;
};

interface StickerDialogProps {
  /** A sticker that is there already, or null for a new one. */
  text: TitleText | null;
  onChoose: (text: TitleText) => void;
  onClose: () => void;
}

const CELL_CLASS =
  'grid h-14 place-items-center rounded-md transition active:scale-90 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 dark:hover:bg-slate-800';

const StickerDialog = ({ text, onChoose, onClose }: StickerDialogProps) => {
  const { t } = usePageText();
  const isEmoji = text !== null && !getShape(text.sticker ?? '');
  const [kind, setKind] = useState<'emojis' | 'shapes'>(isEmoji || !text ? 'emojis' : 'shapes');
  /** Every shape has a color of its own until someone chooses one. */
  const [color, setColor] = useState<string | null>(text && !isEmoji ? text.color : null);
  const choose = (sticker: string, name: string, own: string) =>
    onChoose({ subtitle: '', design: 'sticker', motion: 'pop', ...text, title: name, sticker, color: color ?? own });

  return (
    <EditorDialog title={text ? t('Change the sticker') : t('Add a sticker')} description={t('Tap one to put it on your video. Drag it to its place and pinch it larger there.')} onClose={onClose}>
      <div className="space-y-4">
        <Chips<'emojis' | 'shapes'>
          label={t('Kind')}
          items={[
            { value: 'emojis', name: t('Emojis') },
            { value: 'shapes', name: t('Shapes') },
          ]}
          value={kind}
          onChange={setKind}
        />
        {kind === 'shapes' && <ColorDots color={color} onChange={setColor} />}
        <div className="grid max-h-[46vh] grid-cols-5 gap-1 overflow-y-auto sm:grid-cols-7">
          {kind === 'emojis'
            ? EMOJIS.map((emoji) => (
                <button key={emoji} type="button" onClick={() => choose(emoji, emoji, '#ffffff')} className={`${CELL_CLASS} text-[2rem] leading-none`}>
                  {emoji}
                </button>
              ))
            : SHAPES.map((shape) => (
                <button key={shape.id} type="button" aria-label={t(shape.name)} title={t(shape.name)} onClick={() => choose(shape.id, t(shape.name), shape.color)} className={CELL_CLASS}>
                  <ShapePicture id={shape.id} color={color ?? shape.color} />
                </button>
              ))}
        </div>
      </div>
    </EditorDialog>
  );
};

export default StickerDialog;
