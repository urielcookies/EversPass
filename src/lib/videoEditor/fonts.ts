import { clamp, isEqual } from 'lodash-es';
import { atom } from 'nanostores';
import { deleteOwnFont, listOwnFonts, saveOwnFont } from './storage';
import { createId } from './timeline';

export type FontGroup = 'basic' | 'elegant' | 'bold' | 'handwritten' | 'typewriter';

interface Font {
  family: string;
  name: string;
  group: FontGroup;
  source: string;
  weight: string;
}

const HOST = 'https://fonts.gstatic.com/s/';
const FONTS = {
  inter: { family: 'Editor Inter', name: 'Inter', group: 'basic', source: 'inter/v21/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7W0Q5nw.woff2', weight: '400 800' },
  roboto: { family: 'Editor Roboto', name: 'Roboto', group: 'basic', source: 'roboto/v51/KFO7CnqEu92Fr1ME7kSn66aGLdTylUAMa3yUBHMdazQ.woff2', weight: '400 800' },
  montserrat: { family: 'Editor Montserrat', name: 'Montserrat', group: 'basic', source: 'montserrat/v31/JTUSjIg1_i6t8kCHKm459WlhyyTh89Y.woff2', weight: '400 800' },
  poppins: { family: 'Editor Poppins', name: 'Poppins', group: 'basic', source: 'poppins/v24/pxiByp8kv8JHgFVrLEj6Z1xlFd2JQEk.woff2', weight: '600' },
  nunito: { family: 'Editor Nunito', name: 'Nunito', group: 'basic', source: 'nunito/v32/XRXV3I6Li01BKofINeaBTMnFcQ.woff2', weight: '400 800' },
  josefin: { family: 'Editor Josefin', name: 'Josefin Sans', group: 'basic', source: 'josefinsans/v34/Qw3aZQNVED7rKGKxtqIqX5EUDXx4Vn8sig.woff2', weight: '400 700' },
  playfair: { family: 'Editor Playfair', name: 'Playfair', group: 'elegant', source: 'playfairdisplay/v40/nuFiD-vYSZviVYUb_rj3ij__anPXDTzYgEM86xQ.woff2', weight: '400 800' },
  playfairItalic: { family: 'Editor Playfair Italic', name: 'Playfair Italic', group: 'elegant', source: 'playfairdisplay/v40/nuFkD-vYSZviVYUb_rj3ij__anPXDTnogkk7yRZrPA.woff2', weight: '400 800' },
  lora: { family: 'Editor Lora', name: 'Lora', group: 'elegant', source: 'lora/v37/0QIvMX1D_JOuMwr7I_FMl_E.woff2', weight: '400 700' },
  garamond: { family: 'Editor Garamond', name: 'EB Garamond', group: 'elegant', source: 'ebgaramond/v33/SlGUmQSNjdsmc35JDF1K5GR1SDk_YAPI.woff2', weight: '400 800' },
  cormorant: { family: 'Editor Cormorant', name: 'Cormorant', group: 'elegant', source: 'cormorantgaramond/v21/co3bmX5slCNuHLi8bLeY9MK7whWMhyjYqXtKky2F7g.woff2', weight: '400 700' },
  cinzel: { family: 'Editor Cinzel', name: 'Cinzel', group: 'elegant', source: 'cinzel/v26/8vIJ7ww63mVu7gt79mT7PkRXMw.woff2', weight: '400 800' },
  abril: { family: 'Editor Abril', name: 'Abril Fatface', group: 'elegant', source: 'abrilfatface/v25/zOL64pLDlL1D99S8g8PtiKchq-dmjcDidBc.woff2', weight: '400' },
  anton: { family: 'Editor Anton', name: 'Anton', group: 'bold', source: 'anton/v27/1Ptgg87LROyAm3Kz-C8CSKlv.woff2', weight: '400' },
  bebas: { family: 'Editor Bebas', name: 'Bebas Neue', group: 'bold', source: 'bebasneue/v16/JTUSjIg69CK48gW7PXoo9WlhyyTh89Y.woff2', weight: '400' },
  oswald: { family: 'Editor Oswald', name: 'Oswald', group: 'bold', source: 'oswald/v57/TK3IWkUHHAIjg75cFRf3bXL8LICs1_Fv40pKlN4NNSeSASz7FmlWHYjMdZwl.woff2', weight: '400 700' },
  archivoBlack: { family: 'Editor Archivo Black', name: 'Archivo Black', group: 'bold', source: 'archivoblack/v23/HTxqL289NzCGg4MzN6KJ7eW6CYyF_jzx13E.woff2', weight: '400' },
  alfaSlab: { family: 'Editor Alfa Slab', name: 'Alfa Slab', group: 'bold', source: 'alfaslabone/v21/6NUQ8FmMKwSEKjnm5-4v-4Jh2dJhe_escmA.woff2', weight: '400' },
  bangers: { family: 'Editor Bangers', name: 'Bangers', group: 'bold', source: 'bangers/v25/FeVQS0BTqb0h60ACH55Q2J5hm24.woff2', weight: '400' },
  caveat: { family: 'Editor Caveat', name: 'Caveat', group: 'handwritten', source: 'caveat/v23/Wnz6HAc5bAfYB2Q7ZjYYiAzcPA.woff2', weight: '500 700' },
  dancing: { family: 'Editor Dancing', name: 'Dancing Script', group: 'handwritten', source: 'dancingscript/v29/If2RXTr6YS-zF4S-kcSWSVi_szLgiuEHiC4W.woff2', weight: '400 700' },
  pacifico: { family: 'Editor Pacifico', name: 'Pacifico', group: 'handwritten', source: 'pacifico/v23/FwZY7-Qmy14u9lezJ-6H6MmBp0u-.woff2', weight: '400' },
  lobster: { family: 'Editor Lobster', name: 'Lobster', group: 'handwritten', source: 'lobster/v32/neILzCirqoswsqX9zoKmM4MwWJU.woff2', weight: '400' },
  shadows: { family: 'Editor Shadows', name: 'Shadows Into Light', group: 'handwritten', source: 'shadowsintolight/v22/UqyNK9UOIntux_czAvDQx_ZcHqZXBNQzdcD55TecYQ.woff2', weight: '400' },
  marker: { family: 'Editor Marker', name: 'Permanent Marker', group: 'handwritten', source: 'permanentmarker/v16/Fh4uPib9Iyv2ucM6pGQMWimMp004La2Cf5b6jlg.woff2', weight: '400' },
  vibes: { family: 'Editor Vibes', name: 'Great Vibes', group: 'handwritten', source: 'greatvibes/v21/RWmMoKWR9v4ksMfaWd_JN9XFiaQoDmlr.woff2', weight: '400' },
  mono: { family: 'Editor Mono', name: 'Space Mono', group: 'typewriter', source: 'spacemono/v17/i7dMIFZifjKcF5UAWdDRaPpZUFWaHi6WZ3Q.woff2', weight: '700' },
  courier: { family: 'Editor Courier', name: 'Courier Prime', group: 'typewriter', source: 'courierprime/v11/u-4k0q2lgwslOqpF_6gQ8kELY7pMT-Dfq9PrNX0.woff2', weight: '700' },
  elite: { family: 'Editor Elite', name: 'Special Elite', group: 'typewriter', source: 'specialelite/v20/XLYgIZbkc4JPUL5CVArUVL0ntnAOSFNuQsI.woff2', weight: '400' },
} satisfies Record<string, Font>;
export type FontName = keyof typeof FONTS;

const PREFIX = 'own:';
/** One of the ready-made fonts, or one that someone added. */
export type FontId = FontName | `${typeof PREFIX}${string}`;

export interface OwnFont {
  id: string;
  name: string;
  /** The file as it was added. */
  bytes: Uint8Array<ArrayBuffer>;
}

/** The fonts someone added, for all of their videos. */
export const $ownFonts = atom<OwnFont[]>([]);

export const toFontId = ({ id }: OwnFont): FontId => `${PREFIX}${id}`;
const isOwn = (id: string): id is `${typeof PREFIX}${string}` => id.startsWith(PREFIX);
const findOwn = (id: string): OwnFont | undefined => $ownFonts.get().find((font) => toFontId(font) === id);

export const FONT_GROUPS: FontGroup[] = ['basic', 'elegant', 'bold', 'handwritten', 'typewriter'];
export const getFontsOf = (group: FontGroup): { id: FontId; name: string }[] =>
  (Object.keys(FONTS) as FontName[]).filter((id) => FONTS[id].group === group).map((id) => ({ id, name: FONTS[id].name }));

const isReadyMade = (id: string): id is FontName => id in FONTS;
export const getFontGroup = (id: string): FontGroup | null => (isReadyMade(id) ? FONTS[id].group : null);

/** The font someone chose, or null when there is none, or it was removed. */
export const findFont = (id: string | undefined): FontId | null => (id && (isReadyMade(id) || (isOwn(id) && findOwn(id))) ? (id as FontId) : null);

const getFamily = (id: FontId): string => (isOwn(id) ? `Editor ${id.replace(':', ' ')}` : FONTS[id].family);

/** From here on, letters look bold. */
export const BOLD = 700;

/** The closest weight a font has. With any other, browsers would make up a thicker one, which is only right where someone wants it bold. */
const getWeight = (id: FontId, weight: number, isBold = false): number => {
  const [least, most = least] = isOwn(id) ? [400] : FONTS[id].weight.split(' ').map(Number);
  return isBold && most < BOLD ? BOLD : clamp(weight, least, most);
};

export interface Letters {
  font: FontId;
  weight: number;
  isBold?: boolean;
  isItalic?: boolean;
}

/** With a size in any unit. */
export const getFontAt = ({ font, weight, isBold, isItalic }: Letters, size: string): string =>
  `${isItalic ? 'italic ' : ''}${getWeight(font, weight, isBold)} ${size} "${getFamily(font)}", Archivo, "Helvetica Neue", Arial, sans-serif`;
export const getFont = (letters: Letters, size: number): string => getFontAt(letters, `${size}px`);

const loading = new Map<FontId, Promise<void>>();
const loaded = new Map<FontId, FontFace>();
let hasOwnFonts = false;
let loadingOwn: Promise<void> | null = null;

export const loadOwnFonts = (): Promise<void> => {
  loadingOwn ??= listOwnFonts()
    .then((fonts) => {
      hasOwnFonts = true;
      $ownFonts.set(fonts);
    })
    .catch(() => {
      loadingOwn = null;
    });
  return loadingOwn;
};

const makeFace = (id: FontId): FontFace | null => {
  const own = findOwn(id);
  if (isOwn(id)) {
    return own ? new FontFace(getFamily(id), own.bytes) : null;
  }
  return new FontFace(getFamily(id), `url(${HOST}${FONTS[id].source})`, { weight: FONTS[id].weight });
};

export const loadFont = (id: FontId): Promise<void> => {
  const known = loading.get(id);
  if (known) {
    return known;
  }
  const face = makeFace(id);
  if (!face) {
    return Promise.resolve();
  }
  const promise = face.load().then(() => {
    document.fonts.add(face);
    loaded.set(id, face);
  });
  loading.set(id, promise);
  // Without a connection it can try again later
  promise.catch(() => loading.delete(id));
  return promise;
};

export const isFontLoaded = (id: FontId): boolean => loaded.has(id);

/** Whether it's known if this font is here. Own ones have to be read first. */
export const isFontKnown = (id: string | undefined): boolean => !id || !isOwn(id) || hasOwnFonts;

/** Letters that English and Spanish need. */
const NEEDED = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789ñÑáéíóúüÁÉÍÓÚ¿¡.,!?'];

/** Letters a font doesn't have, which show in another one. Those are as wide as in whichever font comes after it. */
export const findMissing = (id: FontId): string[] => {
  const context = document.createElement('canvas').getContext('2d');
  if (!context) {
    return [];
  }
  const measure = (letter: string, next: string): number => {
    context.font = `400 100px "${getFamily(id)}", ${next}`;
    return context.measureText(letter).width;
  };
  return NEEDED.filter((letter) => measure(letter, 'monospace') !== measure(letter, 'serif') || measure(letter, 'monospace') !== measure(letter, 'sans-serif'));
};

/** Adds a font, unless the same one is already here. Null means the browser can't read it. */
export const adoptFont = async (name: string, bytes: Uint8Array<ArrayBuffer>): Promise<OwnFont | null> => {
  await loadOwnFonts();
  const same = $ownFonts.get().find((font) => font.name === name && isEqual(font.bytes, bytes));
  if (same) {
    return same;
  }
  const font: OwnFont = { id: createId(), name, bytes };
  $ownFonts.set([...$ownFonts.get(), font]);
  try {
    await loadFont(toFontId(font));
  } catch {
    $ownFonts.set($ownFonts.get().filter(({ id }) => id !== font.id));
    return null;
  }
  // It works until the page closes, even without room to keep it
  await saveOwnFont(font).catch(() => undefined);
  return font;
};

/** Adds font files, and says which ones couldn't be read. */
export const addFonts = async (files: readonly File[]): Promise<{ added: OwnFont[]; failed: string[] }> => {
  const added: OwnFont[] = [];
  const failed: string[] = [];
  for (const file of files) {
    const bytes = await file.arrayBuffer().catch(() => null);
    const font = bytes && (await adoptFont(file.name.replace(/\.[^.]+$/, ''), new Uint8Array(bytes)));
    if (font) {
      added.push(font);
    } else {
      failed.push(file.name);
    }
  }
  return { added, failed };
};

export const removeOwnFont = async (font: OwnFont): Promise<void> => {
  const id = toFontId(font);
  $ownFonts.set($ownFonts.get().filter((other) => other.id !== font.id));
  const face = loaded.get(id);
  if (face) {
    document.fonts.delete(face);
  }
  loaded.delete(id);
  loading.delete(id);
  await deleteOwnFont(font.id).catch(() => undefined);
};
