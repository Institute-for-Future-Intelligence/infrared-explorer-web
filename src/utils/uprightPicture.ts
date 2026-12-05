// A stored picture stood upright.
//
// A capture is filed as the sensor saw it, with the turn that stands it upright beside it
// (measure/core/pictureRotation.ts). The player turns the frame box; a picture made off the page — a
// thumbnail rebuilt from a stored frame — has to be turned itself before a person is shown it.
import { isQuarterTurn, type PictureRotation } from '../measure/core/pictureRotation';

const decode = (url: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The picture could not be read.'));
    img.src = url;
  });

/**
 * `url` (a data URL of a stored frame's picture) turned `rotation` degrees clockwise, as a data URL of
 * the same kind (PNG stays PNG; anything else comes back a JPEG). At 0 it is `url` itself. Rejects when
 * the picture cannot be decoded or drawn.
 */
export async function uprightDataUrl(url: string, rotation: PictureRotation): Promise<string> {
  if (rotation === 0) return url;
  const img = await decode(url);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = isQuarterTurn(rotation) ? h : w;
  canvas.height = isQuarterTurn(rotation) ? w : h;
  const ctx = canvas.getContext('2d');
  if (!ctx || !w || !h) throw new Error('The picture could not be turned.');
  // (The canvas's y runs down, so a positive angle is a clockwise turn on screen.)
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(img, -w / 2, -h / 2);
  return url.startsWith('data:image/png') ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.92);
}
