import {
  ArrowDownWideNarrow, Blend, Bookmark, Camera, Captions, CaseSensitive, ChartSpline, ClipboardCopy, Copy, Crop, Crosshair, Drum, Droplets, Ear, Equal, Eye, FolderOpen, GalleryHorizontal, Gauge, Images, Layers, LayoutTemplate, ListMusic, ListOrdered, Mic, MicVocal, MonitorPlay, Moon, Move, Music, PaintRoller, Palette, Pencil, RotateCcw, Route, Scissors, ScissorsLineDashed, SendToBack, Snowflake, Sparkle, Sparkles, SquareDashedMousePointer, SquareSplitHorizontal, Sticker, Trash2, Type, Unlink, Upload, Vibrate, Volume2, VolumeX, Wand, Wand2, WandSparkles, Zap, ZoomIn, type LucideIcon, AudioLines,
} from 'lucide-react';
import { deburr } from 'lodash-es';
import type { ToolTab } from './ToolTabs';

/** What has to be selected before a tool shows. */
export type ToolNeed = 'whole' | 'clip' | 'title' | 'song' | 'sound' | 'effect';

export interface CatalogTool {
  /** In English. Usually also what its button says. */
  name: string;
  /** What its button can say instead, the best one first. */
  labels?: string[];
  icon: LucideIcon;
  page: ToolTab;
  /** The first one is where most people want it. */
  needs: ToolNeed[];
  /** For these it's only in the pro mode. */
  pro?: ToolNeed[];
  /** Most people rarely use it, so it can be turned off. */
  isOptional?: boolean;
  /** It changes something right away, so someone has to choose what. */
  mustChoose?: boolean;
  /** Opening its tab is enough where it has no button. */
  isTab?: boolean;
  /** Other words people look for, in English and Spanish. */
  words: string;
}

const pro = (...needs: ToolNeed[]) => ({ needs, pro: needs });

export const TOOL_CATALOG: readonly CatalogTool[] = [
  { name: 'Title', icon: Type, page: 'edit', needs: ['whole'], words: 'text words write letters titulo texto palabras escribir letras' },
  { name: 'Stickers', icon: Sticker, page: 'edit', needs: ['whole'], isOptional: true, words: 'emoji arrow shape flecha forma pegatina' },
  { name: 'Song', icon: Music, page: 'edit', needs: ['whole'], words: 'music audio mp3 sound cancion musica sonido' },
  { name: 'Voice', icon: Mic, page: 'edit', needs: ['whole'], isOptional: true, words: 'record microphone talk narration voz grabar microfono hablar narracion' },
  { name: 'Captions', icon: Captions, page: 'edit', needs: ['whole'], isOptional: true, words: 'subtitles lyrics speech transcribe subtitulos letra transcribir' },
  { name: 'On top', icon: Layers, page: 'edit', ...pro('whole'), isOptional: true, words: 'layer overlay picture in picture logo pip encima capa sobreponer' },
  { name: 'Split', icon: SquareSplitHorizontal, page: 'edit', needs: ['whole', 'clip', 'title', 'song', 'sound'], words: 'cut trim blade divide dividir cortar partir' },
  { name: 'Styles', labels: ['Styles', 'Style'], icon: Sparkles, page: 'edit', needs: ['whole'], isOptional: true, words: 'automatic template montage estilos automatico plantilla' },
  { name: 'Quick Pick', icon: Zap, page: 'edit', ...pro('whole'), isOptional: true, words: 'choose fast best parts seleccion rapida elegir rapido' },
  { name: 'Beat', icon: Drum, page: 'edit', ...pro('whole', 'song'), isOptional: true, words: 'rhythm music tempo ritmo compas' },
  { name: 'Fades', icon: Moon, page: 'edit', ...pro('whole', 'song', 'sound'), words: 'black fade in out desvanecer negro' },
  { name: 'Shaky video', icon: Vibrate, page: 'edit', ...pro('clip', 'whole'), isOptional: true, words: 'stabilize steady smooth gyro estabilizar estable temblor movido' },
  { name: 'Mute clips', labels: ['Mute clips', 'Turn clips on'], icon: VolumeX, page: 'edit', ...pro('whole'), isOptional: true, words: 'silence sound off silenciar sin sonido' },
  { name: 'Preview plays', icon: MonitorPlay, page: 'edit', ...pro('whole'), isOptional: true, words: 'proxy lighter copies choppy quality vista previa calidad trabado copias' },
  { name: 'Duplicate', icon: Copy, page: 'edit', needs: ['clip', 'title', 'song', 'sound', 'effect'], pro: ['clip', 'song', 'sound'], mustChoose: true, words: 'copy double duplicar copiar' },
  { name: 'Delete', icon: Trash2, page: 'edit', needs: ['clip', 'title', 'song', 'sound', 'effect'], mustChoose: true, words: 'remove trash borrar eliminar quitar' },
  { name: 'Speed', labels: ['Speed', 'Length'], icon: Gauge, page: 'edit', needs: ['clip'], words: 'slow motion fast timelapse backwards reverse ramp velocidad lento rapido camara lenta al reves' },
  { name: 'Freeze', icon: Snowflake, page: 'edit', ...pro('clip'), isOptional: true, words: 'still frame stop pause congelar pausa detener' },
  { name: 'Other moment', icon: GalleryHorizontal, page: 'edit', ...pro('clip'), isOptional: true, words: 'slip slide part otro momento parte' },
  { name: 'Transition', icon: Blend, page: 'edit', needs: ['clip'], words: 'dissolve crossfade wipe between transicion disolver entre' },
  { name: 'Position', labels: ['Position', 'Place'], icon: Move, page: 'edit', needs: ['clip', 'title'], pro: ['title'], words: 'keyframe point fotograma clave move scale rotate size turn place posicion mover tamano girar rotar lugar' },
  { name: 'Crop', icon: Crop, page: 'edit', ...pro('clip'), isOptional: true, words: 'cut edges trim recortar recorte bordes' },
  { name: 'Opacity and fades', icon: Moon, page: 'edit', ...pro('clip'), words: 'keyframe point fotograma clave transparent transparency fade in out transparencia desvanecer opacidad' },
  { name: 'Blur', icon: Droplets, page: 'edit', ...pro('clip', 'title'), isOptional: true, words: 'soft out of focus hide desenfoque borroso difuminar' },
  { name: 'Zoom', icon: ZoomIn, page: 'edit', ...pro('clip'), isOptional: true, words: 'closer ken burns pan dynamic frame start end acercar alejar dinamico cuadro inicio final' },
  { name: 'Movement', icon: Route, page: 'edit', needs: ['clip', 'title'], pro: ['clip'], words: 'keyframe point fotograma clave animate animation path movimiento animar animacion puntos clave' },
  { name: 'Effects', icon: WandSparkles, page: 'edit', needs: ['whole', 'clip'], pro: ['clip'], isOptional: true, words: 'effect shake flash glitch old film vhs light leak pulse cinema bars efecto efectos temblor interferencia cine antiguo' },
  { name: 'Keep in place', icon: Crosshair, page: 'edit', ...pro('clip'), isOptional: true, words: 'track follow object center seguir objeto centrar mantener' },
  { name: 'Reset', icon: RotateCcw, page: 'edit', needs: ['clip'], mustChoose: true, words: 'original undo all restablecer reiniciar' },
  { name: 'Volume', icon: Volume2, page: 'edit', needs: ['clip', 'song', 'sound'], words: 'loud quiet sound audio volumen sonido fuerte bajo' },
  { name: 'Clean voice', icon: MicVocal, page: 'edit', ...pro('clip', 'sound'), isOptional: true, words: 'noise wind hum denoise ruido viento limpiar voz' },
  { name: 'Hear this clip', icon: Ear, page: 'edit', ...pro('clip', 'sound'), isOptional: true, words: 'duck solo listen oir escuchar' },
  { name: 'Song under it', icon: ArrowDownWideNarrow, page: 'edit', ...pro('clip', 'song', 'sound'), isOptional: true, words: 'duck ducking quieter music background cancion fondo bajar' },
  { name: 'Separate sound', icon: Unlink, page: 'edit', ...pro('clip'), isOptional: true, mustChoose: true, words: 'detach unlink audio extract separar sonido quitar' },
  { name: 'Cut silences', icon: ScissorsLineDashed, page: 'edit', ...pro('whole', 'clip'), isOptional: true, words: 'silence quiet pause gap jump cut dead air remove silencio pausa cortar quitar callado' },
  { name: 'Auto align', icon: AudioLines, page: 'edit', ...pro('sound', 'song'), isOptional: true, words: 'sync synchronize microphone recorder two cameras multicam match sincronizar alinear microfono grabadora camaras' },
  { name: 'Choose the part', icon: ListMusic, page: 'edit', needs: ['song'], words: 'song start begin parte cancion empezar inicio' },
  { name: 'Make it shorter', icon: Scissors, page: 'edit', needs: ['song'], words: 'song end length cancion corta acortar final' },
  { name: 'Edit words', labels: ['Edit words', 'Another sticker'], icon: Pencil, page: 'edit', needs: ['title'], words: 'text change write texto cambiar escribir palabras' },
  { name: 'Font', labels: ['Style'], icon: CaseSensitive, page: 'edit', needs: ['title'], words: 'letters typeface bold italic negrita cursiva letra fuente tipografia' },
  { name: 'Text color', labels: ['Style'], icon: Palette, page: 'edit', needs: ['title'], words: 'title letters color outline shadow background texto letras contorno sombra fondo' },
  { name: 'Design', labels: ['Style'], icon: LayoutTemplate, page: 'edit', needs: ['title'], words: 'title look style template diseno plantilla' },
  { name: 'In and out', labels: ['In and out'], icon: Wand, page: 'edit', needs: ['title'], words: 'title animation appear entrada salida aparecer animacion' },
  { name: 'Behind something', icon: SendToBack, page: 'edit', needs: ['title'], isOptional: true, words: 'person mask depth detras persona' },
  { name: 'Save as template', icon: Bookmark, page: 'edit', ...pro('title'), isOptional: true, words: 'title keep reuse plantilla guardar titulo' },
  { name: 'Look', labels: ['Color steps'], icon: Images, page: 'color', needs: ['clip'], isTab: true, words: 'filter film lut creative aspecto filtro pelicula' },
  { name: 'Fix light', icon: Wand2, page: 'color', needs: ['whole'], words: 'automatic exposure bright dark correct luz brillo oscuro corregir automatico exposicion' },
  { name: 'Camera', labels: ['Camera', 'Color steps'], icon: Camera, page: 'color', needs: ['clip'], isTab: true, words: 'log slog s-log lut sony camara' },
  { name: 'Color steps', icon: ListOrdered, page: 'color', ...pro('clip'), words: 'nodes grade contrast warmth saturation wheels curves save color pasos nodos contraste saturacion temperatura curvas' },
  { name: 'Light graph', icon: ChartSpline, page: 'color', ...pro('clip'), isOptional: true, words: 'scope waveform histogram parade grafica histograma' },
  { name: 'Copy color', icon: ClipboardCopy, page: 'color', ...pro('clip'), isOptional: true, isTab: true, words: 'paste grade copiar pegar' },
  { name: 'Even out clips', icon: Equal, page: 'color', ...pro('whole'), isOptional: true, words: 'match same shot emparejar igualar' },
  { name: 'Less grain', icon: Sparkle, page: 'color', ...pro('whole'), isOptional: true, words: 'noise denoise iso dark grano ruido' },
  { name: 'Select an object', icon: SquareDashedMousePointer, page: 'color', ...pro('clip'), isOptional: true, words: 'mask person background part only objeto mascara persona fondo' },
  { name: 'Change a color', icon: PaintRoller, page: 'color', ...pro('clip'), isOptional: true, words: 'wall paint replace hue recolor swap pared pintar pintura cambiar reemplazar tono' },
  { name: 'My LUTs', icon: FolderOpen, page: 'color', ...pro('whole'), isOptional: true, words: 'cube import color file importar archivo' },
  { name: 'Before', icon: Eye, page: 'color', needs: ['whole'], words: 'compare after original comparar antes despues' },
  { name: 'Reset color', labels: ['Reset'], icon: RotateCcw, page: 'color', needs: ['clip'], mustChoose: true, words: 'remove lut look grade undo original quitar lut borrar color restablecer' },
  { name: 'Export', icon: Upload, page: 'export', needs: ['whole'], words: 'save download mp4 share finish exportar guardar descargar compartir terminar' },
];

/** What people type, without accents and capitals. */
const simplify = (text: string): string => deburr(text).toLowerCase().trim();

/** The best ones first: the name begins with it, then a word of the name, then one of the other words. */
export const findTools = (query: string, tools: readonly CatalogTool[], translate: (text: string) => string): CatalogTool[] => {
  const asked = simplify(query);
  if (!asked) {
    return [...tools];
  }
  const parts = asked.split(/\s+/);
  const rank = (tool: CatalogTool): number => {
    const names = [tool.name, translate(tool.name)].map(simplify);
    if (names.some((name) => name.startsWith(asked))) {
      return 0;
    }
    const begins = (text: string, part: string) => text.split(/[\s-]+/).some((word) => word.startsWith(part));
    if (names.some((name) => parts.every((part) => begins(name, part)))) {
      return 1;
    }
    const all = `${names.join(' ')} ${tool.words}`;
    return parts.every((part) => begins(all, part) || all.includes(` ${part}`)) ? 2 : 3;
  };
  return [0, 1, 2].flatMap((wanted) => tools.filter((tool) => rank(tool) === wanted));
};
