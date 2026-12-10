/** Client-side exporters (CSV is dependency-free; PNG uses html2canvas). */

import html2canvas from 'html2canvas';
import dayjs from 'dayjs';

/** A filesystem-safe timestamped filename, e.g. "lineplot-06-23-2026-14-08-31.png". */
export function timestampedName(prefix: string, ext: string): string {
  return `${prefix}-${dayjs().format('MM-DD-YYYY-HH-mm-ss')}.${ext}`;
}

function triggerDownload(href: string, filename: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

const escapeCSV = (value: unknown): string => {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Download an array of row objects as a CSV file (columns taken from the first row, or `headers`). */
export function downloadCSV(filename: string, rows: Record<string, unknown>[], headers?: string[]) {
  if (!rows.length) return;
  const cols = headers ?? Object.keys(rows[0]);
  const lines = [cols.map(escapeCSV).join(',')];
  for (const row of rows) {
    lines.push(cols.map((c) => escapeCSV(row[c])).join(','));
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, filename);
  URL.revokeObjectURL(url);
}

/** Download a data-URL (e.g. the current thermal frame) as a file. */
export function downloadDataURL(filename: string, dataURL: string) {
  triggerDownload(dataURL, filename);
}

/** Download what is at `url` (an object URL the caller keeps, and revokes when it is done with it) as a file. */
export function downloadURL(filename: string, url: string) {
  triggerDownload(url, filename);
}

/** How a capture is produced: shared by the PNG downloads and the data-URL capture below. */
interface CaptureOptions {
  /** Longest edge of the produced bitmap, in CSS pixels. Omitted = html2canvas's own default, which
   *  rasterizes at devicePixelRatio (what a downloaded screenshot wants on a HiDPI screen). */
  maxEdge?: number;
  /** The raster scale itself (bitmap px per CSS px), whatever the screen's: a video's frames must all be
   *  one size. Wins over `maxEdge`. */
  scale?: number;
  /** Data URL swapped in for a cross-origin <video> inside the element (see captureElementImage). */
  replaceVideoWith?: string;
  /** Canvas background painted under the element. null = transparent (the PNG download's behaviour). */
  background?: string | null;
  /** CSS selector of descendants to leave out of this capture, on top of the always-excluded
   *  `data-html2canvas-ignore` ones — for something a download should keep but this capture should not. */
  ignoreSelector?: string;
  /**
   * Clone no more of the page than the element needs (see `outsideOf`): for a capture made over and over,
   * a video's frames. Off, the whole page is cloned, as html2canvas does on its own.
   */
  isolate?: boolean;
}

/**
 * ISOLATED CAPTURE. html2canvas clones the WHOLE document for every capture, reading the computed style of
 * each element on the way and copying all of it onto each SVG node — so the charts beside the player
 * (recharts: SVG, thousands of nodes), which are no part of a capture of the player, were most of what a
 * capture cost. An isolated capture leaves out of the clone everything the element does not need:
 *
 *  - kept whole: the element itself, and the <head> (the stylesheets);
 *  - kept as they are, but for their other children: the element's ancestors;
 *  - kept EMPTY: the ancestors' other children — so a rule that goes by an element's siblings (`a + b`,
 *    `:first-child`, `:nth-child`) still finds them — except a stylesheet among them, kept whole;
 *  - left out: everything inside those.
 *
 * The page around the element is then laid out anew with most of it gone, so each ancestor is held at the
 * size it has on the page (`pinAncestors`, in the clone): the element keeps its own size, and whatever in
 * it goes by an ancestor's (a percentage, a container query) reads the same.
 */
const outsideOf = (element: Element) => (el: Element) => {
  if (el.contains(element) || element.contains(el)) return false;
  if (el.tagName === 'STYLE' || el.tagName === 'LINK' || el.closest('head')) return false;
  // (A child of an ancestor is kept, empty; what is in it is not.)
  return !el.parentElement?.contains(element);
};
const pinAncestors = (element: HTMLElement, clonedElement: HTMLElement) => {
  let live: HTMLElement | null = element;
  let clone: HTMLElement | null = clonedElement;
  while (live && clone && live !== document.body && live !== document.documentElement) {
    const { offsetWidth: w, offsetHeight: h } = live;
    // (One without a box of its own — display: contents — has no size to hold.)
    if (w > 0 && h > 0) {
      for (const [name, value] of [
        ['box-sizing', 'border-box'],
        ['width', `${w}px`],
        ['min-width', `${w}px`],
        ['max-width', `${w}px`],
        ['height', `${h}px`],
        ['min-height', `${h}px`],
        ['max-height', `${h}px`],
        ['flex', 'none'],
      ]) {
        clone.style.setProperty(name, value, 'important');
      }
    }
    live = live.parentElement;
    clone = clone.parentElement;
  }
};

/**
 * Rasterize a DOM element (image + thermometer / annotation / isotherm overlays, or a chart) to a canvas.
 * Elements marked `data-html2canvas-ignore` (e.g. the chart menu button) are excluded. Throws if the
 * element's content is cross-origin tainted (e.g. a CORS-blocked <video>) — `replaceVideoWith` is the way
 * out of that: in html2canvas's CLONE only (the live DOM is never touched, so there's no flicker) the
 * <video> is swapped for that data URL — a false-colour render of the same frame — so the capture keeps
 * the frame plus every untainted overlay. The replacement fills the video's box (the media box is already
 * sized to the frame aspect, so there is no letterboxing to correct).
 */
async function renderElementToCanvas(element: HTMLElement, options: CaptureOptions = {}): Promise<HTMLCanvasElement> {
  const { maxEdge, scale, replaceVideoWith, background = null, ignoreSelector, isolate = false } = options;
  const outside = isolate ? outsideOf(element) : null;
  const longEdge = Math.max(element.clientWidth || element.offsetWidth, element.clientHeight || element.offsetHeight);
  // Pin the raster scale only when a cap was asked for, and never above 1 — upscaling is bytes without
  // information. With no cap the key is left OUT entirely, which is what keeps html2canvas's
  // devicePixelRatio default (its options are assigned over the defaults, so an explicit
  // `scale: undefined` would blank it and give a NaN-sized canvas) — a download wants those retina pixels.
  const scaled =
    scale !== undefined && scale > 0
      ? { scale }
      : maxEdge === undefined
        ? {}
        : { scale: Math.min(1, maxEdge / longEdge) };
  // The flat SVGs this capture will clone (the ones not left out), in document order — the order the
  // clone lists them in, which is how onclone pairs each clone with its original.
  const flatSvgs = [...element.querySelectorAll(FLAT_SVG)].filter(
    (svg) => !svg.closest('[data-html2canvas-ignore]') && !(ignoreSelector && svg.closest(ignoreSelector)),
  );
  return html2canvas(element, {
    backgroundColor: background,
    useCORS: true,
    logging: false,
    ...scaled,
    // A flat SVG's drawing is left out of html2canvas's clone, and put back in onclone below.
    ignoreElements: (el: Element) =>
      !!el.parentElement?.matches(FLAT_SVG) || (!!ignoreSelector && el.matches(ignoreSelector)) || !!outside?.(el),
    onclone: (_doc, clonedElement) => {
      if (isolate) pinAncestors(element, clonedElement);
      // Each flat SVG's drawing as a plain deep copy. Its presentation attributes are all it is drawn
      // with, and html2canvas paints an SVG by serializing its clone into an image, so the copy paints the
      // same — without the computed style copied onto every node (see FLAT_SVG).
      const clones = clonedElement.querySelectorAll(FLAT_SVG);
      if (clones.length === flatSvgs.length) {
        clones.forEach((svg, i) => {
          const drawing = [...flatSvgs[i].childNodes].map((n) => svg.ownerDocument.importNode(n, true));
          svg.replaceChildren(...drawing);
        });
      }
      if (replaceVideoWith) {
        const video = clonedElement.querySelector('video');
        if (!video) return;
        const img = clonedElement.ownerDocument.createElement('img');
        img.src = replaceVideoWith;
        img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:fill;';
        video.replaceWith(img);
      }
    },
  });
}

/**
 * Marks an overlay SVG drawn purely with presentation attributes (stroke / fill / width on each shape,
 * nothing from a stylesheet or a class) — the isotherm contours. html2canvas copies the whole computed
 * style onto every SVG node it clones, a few milliseconds each, so a frame's contours (often well over a
 * thousand line segments) froze the page for seconds on every capture. A flat SVG's children skip that
 * clone and come back as a plain deep copy (renderElementToCanvas), which paints the same.
 */
const FLAT_SVG_ATTR = 'data-capture-flat';
const FLAT_SVG = `svg[${FLAT_SVG_ATTR}]`;

/**
 * An element as a canvas at `scale` bitmap px per CSS px, on `background` — one frame of a video with the
 * overlays drawn in (the player box as its screenshot saves it). `ignoreSelector` as in the captures below.
 * Isolated (see `outsideOf`) unless told not to be: it is made once for every frame.
 */
export function captureElementCanvas(
  element: HTMLElement,
  options: { scale: number; background?: string; ignoreSelector?: string; isolate?: boolean },
): Promise<HTMLCanvasElement> {
  return renderElementToCanvas(element, {
    scale: options.scale,
    background: options.background ?? '#000',
    ignoreSelector: options.ignoreSelector,
    isolate: options.isolate ?? true,
  });
}

/** One element captured over and over, as the frames of a video are (createElementCapturer). */
export interface ElementCapturer {
  /**
   * Reads the element as it is now. Resolves once it has been read — the element may change from then on —
   * with the picture of it, which is still being drawn.
   */
  take: () => Promise<{ canvas: Promise<HTMLCanvasElement> }>;
  /** How the captures are made: `fast` (the browser's own rendering) or `slow` (html2canvas). */
  way: () => 'fast' | 'slow';
  dispose: () => void;
}

/**
 * A capturer of one element for a run of captures — a video's frames, a few hundred to a few thousand of
 * the player box. What captureElementCanvas makes, far quicker where it can be:
 *
 *  - FAST (Chromium): the element is copied with what it computes to (modern-screenshot: each node's
 *    style as far as it departs from a bare element's, the web fonts in use) into an SVG <foreignObject>,
 *    which the browser itself then draws — its own text, shadows, blurs and transforms, so the capture is
 *    the box as it shows, where html2canvas only approximates it (it has no backdrop blur). No iframe and
 *    no page cloned, and only the copying needs the element: the drawing goes on while the element moves
 *    to its next state (`take`).
 *  - SLOW (anything else, and where the first fast capture fails or its canvas cannot be read): the
 *    isolated html2canvas capture. Safari taints a canvas an SVG <foreignObject> was drawn on, and Firefox
 *    and Safari need the image drawn several times over a wait before it is whole; neither was tried.
 *
 * `scale`, `background` and `ignoreSelector` as captureElementCanvas has them.
 */
export async function createElementCapturer(
  element: HTMLElement,
  options: { scale: number; background?: string; ignoreSelector?: string },
): Promise<ElementCapturer> {
  const { scale, background = '#000', ignoreSelector } = options;
  const slow = async () => ({ canvas: Promise.resolve(await captureElementCanvas(element, options)) });
  let fast: { read: () => Promise<SVGElement>; draw: (svg: SVGElement) => Promise<HTMLCanvasElement> } | null = null;
  let dispose = () => {};
  if (navigator.userAgent.includes('Chrome/')) {
    try {
      const { createContext, destroyContext, domToForeignObjectSvg } = await import('modern-screenshot');
      const left = (node: Element) =>
        node.hasAttribute('data-html2canvas-ignore') || (!!ignoreSelector && node.matches(ignoreSelector));
      // THE STYLES OF A KIND OF NODE. Copying a node is, nearly all of it, reading each of the four
      // hundred properties it computes to and keeping the few that depart from a bare element's — a
      // millisecond a node, so a chart on the player (a hundred SVG nodes and more) cost more than all
      // the rest. But a node of a kind met before — the same tag and class, the same properties set on
      // it, under the same kind of parent — keeps the same properties as the first of its kind did. So
      // the first is read in full and the names it kept are remembered (`kept`); the others are asked for
      // those alone (the library's includeStyleProperties, which it reads afresh at every node: `filter`
      // is called just before a node is copied, onCloneEachNode just after it and its children are).
      // The two calls are paired on a stack; should they ever not pair, every node is read in full again.
      const kept = new Map<string, string[]>();
      const open: { kind: string; names: Set<string> | null }[] = [];
      let lean = true;
      const kindOf = (node: Element) => {
        let set = '';
        const style = (node as HTMLElement).style as CSSStyleDeclaration | undefined;
        if (style) for (let i = 0; i < style.length; i++) set += `${style[i]};`;
        const parent = node === element ? null : node.parentElement;
        return `${node.tagName}.${node.getAttribute('class') ?? ''}|${set}|${parent?.tagName}.${parent?.getAttribute('class') ?? ''}`;
      };
      const enter = (node: Element) => {
        if (!lean) return;
        const kind = kindOf(node);
        const names = kept.get(kind);
        context.includeStyleProperties = names ?? null;
        open.push({ kind, names: names ? null : new Set() });
      };
      const leave = (cloned: Node) => {
        if (!lean || !(cloned instanceof Element)) return;
        const mine = open.pop();
        if (!mine) {
          lean = false;
          return;
        }
        if (!mine.names) return;
        // The names this first of its kind kept: on itself, and in the rules made for its ::before and
        // ::after (context.svgStyles: a rule's text, to the classes it is for).
        const style = (cloned as HTMLElement).style as CSSStyleDeclaration | undefined;
        if (style) for (let i = 0; i < style.length; i++) mine.names.add(style[i]);
        context.svgStyles.forEach((classes, cssText) => {
          if (!classes.some((selector) => cloned.classList.contains(selector.slice(1).split(':')[0]))) return;
          for (const rule of cssText.matchAll(/(?:^|\n)\s*([\w-]+):/g)) mine.names?.add(rule[1]);
        });
        // (Seen twice in one capture, the kind keeps what both kept.)
        kept.set(mine.kind, [...new Set([...(kept.get(mine.kind) ?? []), ...mine.names])]);
      };
      const context = await createContext(element, {
        scale,
        backgroundColor: background,
        filter: (node) => {
          // (A flat SVG's drawing — the isotherms, thousands of segments — is not copied node by node: it
          // is put into the copy whole, below, as the slow way does it. See FLAT_SVG.)
          if (node.parentElement?.matches(FLAT_SVG)) return false;
          if (!(node instanceof Element)) return true;
          if (left(node)) return false;
          enter(node);
          return true;
        },
        onCloneEachNode: leave,
      });
      const doc = element.ownerDocument;
      const { width, height } = context;
      fast = {
        async read() {
          open.length = 0;
          // (The element itself is not offered to `filter`.)
          enter(element);
          const svg = await domToForeignObjectSvg(context);
          const flats = [...element.querySelectorAll(FLAT_SVG)].filter(
            (flat) => !flat.closest('[data-html2canvas-ignore]') && !(ignoreSelector && flat.closest(ignoreSelector)),
          );
          const copies = svg.querySelectorAll(FLAT_SVG);
          if (copies.length === flats.length) {
            // (One deep copy of the whole drawing, not one of each of its thousands of nodes.)
            copies.forEach((copy, i) => copy.replaceChildren(...flats[i].cloneNode(true).childNodes));
          }
          if (open.length > 0) lean = false;
          if (!lean) context.includeStyleProperties = null;
          // (What the library's own domToCanvas does between two captures made with one context: each
          // capture's style rules and defs are its own.)
          context.svgStyleElement = doc.createElement('style');
          context.svgDefsElement = doc.createElementNS('http://www.w3.org/2000/svg', 'defs');
          context.svgStyles.clear();
          return svg as SVGElement;
        },
        async draw(svg) {
          const image = new Image();
          image.src = svgDataUrl(svg);
          await image.decode();
          const canvas = doc.createElement('canvas');
          canvas.width = Math.floor(width * scale);
          canvas.height = Math.floor(height * scale);
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('The capture could not be drawn.');
          ctx.fillStyle = background;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          return canvas;
        },
      };
      dispose = () => destroyContext(context);
    } catch (e) {
      console.warn('fast capture unavailable', e);
    }
  }
  let proven = false;
  return {
    way: () => (fast ? 'fast' : 'slow'),
    async take() {
      if (!fast) return slow();
      if (proven) {
        const drawing = fast.draw(await fast.read());
        // (One that fails leaves its frame out — the video holds the frame before — and the captures after
        // it are made the slow way: the element has moved on, so this one cannot be made again.)
        drawing.catch((e) => {
          console.warn('fast capture failed; capturing the slow way from here', e);
          fast = null;
        });
        return { canvas: drawing };
      }
      // The first one whole, while the element is still as it was read: where it fails, the slow way
      // captures the same thing. (A canvas that cannot be read cannot be a video's frame either:
      // getImageData throws on one.)
      try {
        const canvas = await fast.draw(await fast.read());
        canvas.getContext('2d')?.getImageData(0, 0, 1, 1);
        proven = true;
        return { canvas: Promise.resolve(canvas) };
      } catch (e) {
        console.warn('fast capture failed; capturing the slow way', e);
        fast = null;
        dispose();
        dispose = () => {};
        return slow();
      }
    },
    dispose() {
      fast = null;
      dispose();
      dispose = () => {};
    },
  };
}

/**
 * An SVG as a data: URL for an <img> in Chromium (the fast capture's only browser). Not a blob: URL: a
 * canvas an SVG <foreignObject> was drawn on from one cannot be read (tried, Chrome 158), from a data: URL
 * it can. And not encodeURIComponent, which writes three characters for every `<`, `"`, `=` and space of
 * it — a fifth of a capture's time with a megabyte of picture in it, and more than all the rest with the
 * isotherms' thousands of segments. A data: URL needs far less: `%` and `#` would be read as its own
 * syntax, and a tab or a line break is dropped from any URL; everything else stands for itself (what is
 * not ASCII goes in as UTF-8, which is the charset named).
 */
const DATA_URL_ESCAPES: Record<string, string> = { '%': '%25', '#': '%23', '\n': '%0A', '\r': '%0D', '\t': '%09' };
function svgDataUrl(svg: SVGElement): string {
  const xml = new XMLSerializer()
    .serializeToString(svg)
    // (Characters XML has no place for — an odd one in a note's text would make the whole image unreadable.)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\v\f\u000E-\u001F\uFFFE\uFFFF]/g, '');
  return `data:image/svg+xml;charset=utf-8,${xml.replace(/[%#\n\r\t]/g, (c) => DATA_URL_ESCAPES[c])}`;
}

/**
 * Rasterize a DOM element (image + thermometer/annotation/isotherm overlays, or a chart) to a PNG
 * and download it. Elements marked `data-html2canvas-ignore` (e.g. the chart menu button) are
 * excluded. Throws if the element's content is cross-origin tainted (e.g. a CORS-blocked <video>).
 */
export async function exportElementToPNG(element: HTMLElement, filename: string): Promise<void> {
  const canvas = await renderElementToCanvas(element);
  triggerDownload(canvas.toDataURL('image/png'), filename);
}

/**
 * Like exportElementToPNG, but for a container whose <video> is cross-origin tainted (a direct capture
 * throws): in html2canvas's clone the <video> is swapped for `replacementDataURL` (a false-colour render
 * of the same frame), so the export keeps the frame plus every untainted overlay (thermometers /
 * annotations / isotherms).
 */
export async function exportElementReplacingVideoToPNG(
  element: HTMLElement,
  filename: string,
  replacementDataURL: string,
): Promise<void> {
  const canvas = await renderElementToCanvas(element, { replaceVideoWith: replacementDataURL });
  triggerDownload(canvas.toDataURL('image/png'), filename);
}

/** Long edge of a capture headed for an AI model. The thermal grid behind it is 120x160, so the pixels
 *  above this carry overlay text and nothing else — and every one of them is upload size and prompt cost. */
const AI_CAPTURE_MAX_EDGE = 768;
/** Above this many data-URL characters (~600 KB) a PNG capture is re-encoded as JPEG: up to three of these
 *  ride on one Q&A request, and a false-colour frame is photographic enough that PNG barely compresses it. */
const AI_CAPTURE_MAX_PNG_CHARS = 800_000;

/**
 * Capture an element to a data URL, sized for upload rather than for download — used to hand the AI the
 * player exactly as the user sees it (the frame WITH its probe markers, annotation callouts and transect
 * lines) instead of the bare stored frame the server would otherwise load on its own.
 *
 * PNG keeps the overlay text crisp; an oversized one falls back to JPEG rather than pushing a multi-megabyte
 * string through a callable. Throws like the exporters above when the content is cross-origin tainted —
 * pass `replaceVideoWith` (a rendered frame) for a container holding a tainted <video>. `ignoreSelector`
 * leaves out what sits over the frame without being about it (the charts laid over the player).
 */
export async function captureElementImage(
  element: HTMLElement,
  options: { replaceVideoWith?: string; ignoreSelector?: string } = {},
): Promise<string> {
  const canvas = await renderElementToCanvas(element, {
    maxEdge: AI_CAPTURE_MAX_EDGE,
    replaceVideoWith: options.replaceVideoWith,
    ignoreSelector: options.ignoreSelector,
    // Opaque, unlike the download: a transparent PNG goes black wherever the JPEG fallback flattens it,
    // and the model should see the same backdrop the player shows.
    background: '#000',
  });
  const png = canvas.toDataURL('image/png');
  return png.length <= AI_CAPTURE_MAX_PNG_CHARS ? png : canvas.toDataURL('image/jpeg', 0.9);
}

/** Long edge of a card thumbnail. Cards draw it a few hundred CSS pixels wide (the home hero somewhat
 *  larger), and every list reads each one whole into memory, so it stays well under the AI capture. */
const THUMBNAIL_MAX_EDGE = 640;

/**
 * Capture an element as an experiment's card thumbnail: the player as displayed (the frame WITH its
 * thermometers, annotations, lines, isotherms and any charts laid over it), as a JPEG data URL small
 * enough for a list of cards. Opaque for the same reason as captureElementImage; same `replaceVideoWith`
 * option, and it throws the same way on cross-origin tainted content.
 */
export async function captureElementThumbnail(
  element: HTMLElement,
  options: { replaceVideoWith?: string } = {},
): Promise<string> {
  const canvas = await renderElementToCanvas(element, {
    maxEdge: THUMBNAIL_MAX_EDGE,
    replaceVideoWith: options.replaceVideoWith,
    background: '#000',
  });
  return canvas.toDataURL('image/jpeg', 0.9);
}
