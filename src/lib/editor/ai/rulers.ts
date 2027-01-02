import type { Box } from '../crop';

const EDGE = 34;
const MAX_MARKS = 11;
const STEPS = [0.005, 0.01, 0.02, 0.05, 0.1];
const WHOLE: Box = { left: 0, top: 0, right: 1, bottom: 1 };

/** Places from one end to the other with round numbers, and where they are on a side of this length. */
const getMarks = (from: number, to: number, length: number): { place: number; label: string }[] => {
  const step = STEPS.find((size) => (to - from) / size <= MAX_MARKS) ?? 0.1;
  const digits = step < 0.01 ? 3 : step < 0.1 ? 2 : 1;
  const first = Math.ceil(from / step - 1e-6);
  const last = Math.floor(to / step + 1e-6);
  return Array.from({ length: last - first + 1 }, (_, index) => {
    const value = (first + index) * step;
    return { place: EDGE + ((value - from) / (to - from)) * length, label: value.toFixed(digits) };
  });
};

/** Rulers around a picture, and thin lines on it if asked for. Without them the AI guesses places too far off. */
export const addRulers = async (picture: Blob, { left, top, right, bottom }: Box = WHOLE, hasLines = false): Promise<Blob> => {
  const image = await createImageBitmap(picture);
  const canvas = document.createElement('canvas');
  canvas.width = image.width + EDGE;
  canvas.height = image.height + EDGE;
  try {
    const context = canvas.getContext('2d');
    if (!context) {
      return picture;
    }
    const line = (x1: number, y1: number, x2: number, y2: number, color: string) => {
      context.strokeStyle = color;
      context.beginPath();
      context.moveTo(x1, y1);
      context.lineTo(x2, y2);
      context.stroke();
    };
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, EDGE, EDGE);
    context.fillStyle = '#000';
    context.font = '12px sans-serif';
    context.textBaseline = 'middle';
    context.textAlign = 'center';
    getMarks(left, right, image.width).forEach(({ place, label }) => {
      context.fillText(label, Math.min(place, canvas.width - 14), 12);
      line(place, 22, place, EDGE, '#000');
      if (hasLines) {
        line(place, EDGE, place, canvas.height, '#ffffff70');
      }
    });
    getMarks(top, bottom, image.height).forEach(({ place, label }) => {
      context.fillText(label, 14, Math.min(place, canvas.height - 8));
      line(28, place, EDGE, place, '#000');
      if (hasLines) {
        line(EDGE, place, canvas.width, place, '#ffffff70');
      }
    });
    return await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))), 'image/jpeg', 0.9);
    });
  } finally {
    image.close();
    canvas.width = 0;
    canvas.height = 0;
  }
};
