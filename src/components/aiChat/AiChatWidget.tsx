import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router-dom';
import { Button, ConfigProvider, Input, Tooltip, type GetRef } from 'antd';
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  DeleteOutlined,
  LoadingOutlined,
  MinusOutlined,
  RobotOutlined,
  SendOutlined,
} from '@ant-design/icons';
import Draggable, { type DraggableData, type DraggableEvent, type DraggableProps } from 'react-draggable';
import styled from 'styled-components';
import useCommonStore from '../../stores/common';
import { isStaff } from '../../utils/staff';
import { markdownToHtml } from '../../utils/markdown';
import { useIsMobile, useIsPhone } from '../../hooks/useIsMobile';
import { useAgentChat } from './useAgentChat';

// react-draggable's props are all flagged required under this TS setup; the codebase casts to a partial
// component type (mirrors thermometer.tsx) so only the props we pass are required.
const DraggableBox = Draggable as unknown as ComponentType<Partial<DraggableProps>>;

// Default width/height of the floating panel (also used to seed its bottom-right start position).
const PANEL_W = 380;
const PANEL_H = 560;
// Floor for a user resize — mirrored by the panel's min-width/min-height below.
const PANEL_MIN_W = 300;
const PANEL_MIN_H = 340;

// On the desktop Experiment Analyzer the workspace fills the right column all the way into the bottom-right
// corner, so the Ask AI composer's Send button lands right under the FAB's default spot (bottom:24). Lift
// the collapsed FAB a little there so it clears that Send button. Only the desktop side-by-side layout is
// affected — on mobile the workspace stacks below the player, so the FAB keeps its normal corner. backToTop
// mirrors this value so the back-to-top button still stacks above the lifted FAB (see backToTop.tsx).
const ANALYZER_FAB_BOTTOM = 64;

// The collapsed FAB docks to any of the four viewport edges. It rests tucked half off-screen (a semicircle
// peeking in from the edge) and slides fully into view while hovered / focused / dragged. Dragging moves
// it freely; on release it snaps to the nearest edge. The dock (edge + offset along it) is remembered in
// localStorage so it survives navigation + reloads; until the user drags it, the button rests on the right
// edge at the route-aware default height above. FAB_SIZE / FAB_EDGE_GAP bound the offset so the button
// never clips past a corner.
const FAB_SIZE = 52;
const FAB_EDGE_GAP = 12;
const FAB_DOCK_KEY = 'labAssistantFabDock';
// Pre-edge-docking key: just a height on the right edge. Still read, so a spot chosen before survives.
const FAB_BOTTOM_KEY = 'labAssistantFabBottom';
// Grace period before a revealed FAB tucks away again, so a pointer grazing past it doesn't make it flicker.
const FAB_HIDE_DELAY = 250;

type FabEdge = 'left' | 'right' | 'top' | 'bottom';
// `offset` runs along the edge: px from the viewport bottom on the left/right edges, px from the viewport
// left on the top/bottom edges.
type FabDock = { edge: FabEdge; offset: number };
const FAB_EDGES: FabEdge[] = ['left', 'right', 'top', 'bottom'];

// The layout viewport (excludes a classic scrollbar, which innerWidth/innerHeight include), matching what
// position:fixed right/bottom anchor to. SSR-safe.
const viewportSize = () =>
  typeof document === 'undefined'
    ? { w: 1280, h: 800 }
    : { w: document.documentElement.clientWidth, h: document.documentElement.clientHeight };

// Keep an offset within [gap, edgeLength - size - gap] so the button never clips off either end of its edge.
const clampFabDock = ({ edge, offset }: FabDock): FabDock => {
  const { w, h } = viewportSize();
  const length = edge === 'left' || edge === 'right' ? h : w;
  const max = Math.max(FAB_EDGE_GAP, length - FAB_SIZE - FAB_EDGE_GAP);
  return { edge, offset: Math.min(Math.max(offset, FAB_EDGE_GAP), max) };
};
const readStoredFabDock = (): FabDock | null => {
  try {
    const raw = localStorage.getItem(FAB_DOCK_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FabDock> | null;
      if (parsed && FAB_EDGES.includes(parsed.edge as FabEdge) && Number.isFinite(parsed.offset))
        return { edge: parsed.edge as FabEdge, offset: parsed.offset as number };
      return null;
    }
    const legacy = localStorage.getItem(FAB_BOTTOM_KEY);
    if (legacy == null) return null;
    const n = Number(legacy);
    return Number.isFinite(n) ? { edge: 'right', offset: n } : null;
  } catch {
    return null;
  }
};
const writeStoredFabDock = (dock: FabDock) => {
  try {
    localStorage.setItem(FAB_DOCK_KEY, JSON.stringify({ edge: dock.edge, offset: Math.round(dock.offset) }));
  } catch (e) {
    console.error('failed to persist Lab Assistant position', e);
  }
};

// Snap a free-dragged button (its top-left corner, in viewport px) to whichever edge its centre is nearest.
const snapFabToEdge = (x: number, y: number): FabDock => {
  const { w, h } = viewportSize();
  const cx = x + FAB_SIZE / 2;
  const cy = y + FAB_SIZE / 2;
  const dist: Record<FabEdge, number> = { left: cx, right: w - cx, top: cy, bottom: h - cy };
  const edge = FAB_EDGES.reduce((a, b) => (dist[b] < dist[a] ? b : a));
  const offset = edge === 'left' || edge === 'right' ? h - y - FAB_SIZE : x;
  return clampFabDock({ edge, offset });
};

// Fixed-position style for a docked button: anchored flush on its edge, then translated half off-screen
// (tucked) or one gap in from the edge (revealed). Transform-only, so the slide animates smoothly.
const fabDockStyle = ({ edge, offset }: FabDock, revealed: boolean) => {
  const d = revealed ? FAB_EDGE_GAP : -FAB_SIZE / 2; // how far the button's outer side sits inside the edge
  switch (edge) {
    case 'left':
      return { left: 0, bottom: offset, transform: `translateX(${d}px)` };
    case 'right':
      return { right: 0, bottom: offset, transform: `translateX(${-d}px)` };
    case 'top':
      return { top: 0, left: offset, transform: `translateY(${d}px)` };
    case 'bottom':
      return { bottom: 0, left: offset, transform: `translateY(${-d}px)` };
  }
};

// The tooltip opens away from the docked edge, into the page.
const FAB_TOOLTIP_PLACEMENT: Record<FabEdge, FabEdge> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };

// The open panel is resized by its native bottom-right grip (CSS `resize: both`), which writes the chosen
// size onto the node as an inline style. That inline style dies with the node — minimizing unmounts the
// panel — so the size is mirrored into localStorage and re-applied on the next open. Deliberately local:
// it's a per-device window preference, nothing to sync to the account.
const PANEL_SIZE_KEY = 'labAssistantPanelSize';
type PanelSize = { width: number; height: number };

// Sanity bounds only. What actually keeps the window usable on the current screen is its CSS
// (min-width/min-height + max-width: 96vw / max-height: 90dvh), which caps an oversized stored value
// without overwriting it — so a size chosen on a big monitor survives a session on a small one.
const PANEL_MAX_STORED = 4000;
const clampPanelSize = ({ width, height }: PanelSize): PanelSize => ({
  width: Math.round(Math.min(Math.max(width, PANEL_MIN_W), PANEL_MAX_STORED)),
  height: Math.round(Math.min(Math.max(height, PANEL_MIN_H), PANEL_MAX_STORED)),
});
const readStoredPanelSize = (): PanelSize | null => {
  try {
    const raw = localStorage.getItem(PANEL_SIZE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PanelSize> | null;
    if (!parsed || !Number.isFinite(parsed.width) || !Number.isFinite(parsed.height)) return null;
    return clampPanelSize(parsed as PanelSize);
  } catch {
    return null;
  }
};
const writeStoredPanelSize = (size: PanelSize) => {
  try {
    localStorage.setItem(PANEL_SIZE_KEY, JSON.stringify(size));
  } catch (e) {
    console.error('failed to persist Lab Assistant size', e);
  }
};

// The window's dragged position, remembered next to its size (react-draggable only holds it for as long
// as the node lives, and minimizing unmounts it). Stored as the user left it — clamping happens when the
// window opens, against that moment's viewport, so a spot picked on a wide monitor isn't lost by one
// session on a laptop.
const PANEL_POS_KEY = 'labAssistantPanelPos';
type PanelPos = { x: number; y: number };
const PANEL_EDGE_GAP = 12;

// What the window will actually occupy once the CSS has its say: a remembered size still yields to
// max-width: 96vw / max-height: 90dvh, and the default height is itself viewport-relative.
const effectivePanelSize = (size: PanelSize | null): PanelSize => {
  const viewportW = typeof window === 'undefined' ? 1280 : window.innerWidth;
  const viewportH = typeof window === 'undefined' ? 800 : window.innerHeight;
  return {
    width: Math.min(size?.width ?? PANEL_W, viewportW * 0.96),
    height: Math.min(size?.height ?? Math.min(PANEL_H, viewportH - 120), viewportH * 0.9),
  };
};

// Pull a position back on-screen, leaving the whole window visible when it fits and its top-left corner
// reachable (so the drag handle stays grabbable) when it doesn't.
const clampPanelPos = ({ x, y }: PanelPos, size: PanelSize): PanelPos => {
  const viewportW = typeof window === 'undefined' ? 1280 : window.innerWidth;
  const viewportH = typeof window === 'undefined' ? 800 : window.innerHeight;
  const maxX = Math.max(PANEL_EDGE_GAP, viewportW - size.width - PANEL_EDGE_GAP);
  const maxY = Math.max(PANEL_EDGE_GAP, viewportH - size.height - PANEL_EDGE_GAP);
  return {
    x: Math.round(Math.min(Math.max(x, PANEL_EDGE_GAP), maxX)),
    y: Math.round(Math.min(Math.max(y, PANEL_EDGE_GAP), maxY)),
  };
};
const readStoredPanelPos = (): PanelPos | null => {
  try {
    const raw = localStorage.getItem(PANEL_POS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PanelPos> | null;
    if (!parsed || !Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null;
    return { x: parsed.x as number, y: parsed.y as number };
  } catch {
    return null;
  }
};
const writeStoredPanelPos = (pos: PanelPos) => {
  try {
    localStorage.setItem(PANEL_POS_KEY, JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }));
  } catch (e) {
    console.error('failed to persist Lab Assistant position', e);
  }
};

// Stacking context for the widget. The collapsed FAB (.ai-fab-dock) and the open panel are each
// position:fixed and place themselves, so this box has no geometry of its own. z-index sits above the
// page/header (10) but at the sidebar/cookie tier so app modals still stack over it.
const Root = styled.div`
  position: fixed;
  top: 0;
  left: 0;
  z-index: 1000;

  .ai-fab-dock {
    position: fixed;
    width: ${FAB_SIZE}px;
    height: ${FAB_SIZE}px;
    transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .ai-fab-dock.dragging {
    transition: none;
  }
  /* Invisible bridge between the revealed button and its edge, so a pointer resting right at the edge
     (where the tucked half was) still counts as over the button and it doesn't tuck back from under it. */
  .ai-fab-dock::after {
    content: '';
    position: absolute;
  }
  .ai-fab-dock[data-edge='left']::after {
    top: 0;
    bottom: 0;
    right: 100%;
    width: ${FAB_EDGE_GAP + 2}px;
  }
  .ai-fab-dock[data-edge='right']::after {
    top: 0;
    bottom: 0;
    left: 100%;
    width: ${FAB_EDGE_GAP + 2}px;
  }
  .ai-fab-dock[data-edge='top']::after {
    left: 0;
    right: 0;
    bottom: 100%;
    height: ${FAB_EDGE_GAP + 2}px;
  }
  .ai-fab-dock[data-edge='bottom']::after {
    left: 0;
    right: 0;
    top: 100%;
    height: ${FAB_EDGE_GAP + 2}px;
  }

  .ai-fab {
    width: ${FAB_SIZE}px;
    height: ${FAB_SIZE}px;
    border-radius: 50%;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 22px;
    cursor: grab;
    transition: box-shadow 0.25s;
    /* Let the pointer drag the button without the browser claiming the gesture (touch scroll) or
       selecting text mid-drag. */
    touch-action: none;
    user-select: none;
  }
  .ai-fab:active {
    cursor: grabbing;
  }
  .ai-fab .anticon {
    transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  /* Tucked: a lighter shadow, and the icon shrunk + shifted into the visible half so the semicircle reads
     as the assistant. */
  .ai-fab-dock.tucked .ai-fab {
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
  }
  .ai-fab-dock.tucked[data-edge='left'] .ai-fab .anticon {
    transform: translateX(${FAB_SIZE / 4 - 2}px) scale(0.8);
  }
  .ai-fab-dock.tucked[data-edge='right'] .ai-fab .anticon {
    transform: translateX(${-(FAB_SIZE / 4 - 2)}px) scale(0.8);
  }
  .ai-fab-dock.tucked[data-edge='top'] .ai-fab .anticon {
    transform: translateY(${FAB_SIZE / 4 - 2}px) scale(0.8);
  }
  .ai-fab-dock.tucked[data-edge='bottom'] .ai-fab .anticon {
    transform: translateY(${-(FAB_SIZE / 4 - 2)}px) scale(0.8);
  }
  @media (prefers-reduced-motion: reduce) {
    .ai-fab-dock,
    .ai-fab .anticon {
      transition: none;
    }
  }

  .ai-panel {
    position: fixed;
    display: flex;
    flex-direction: column;
    width: ${PANEL_W}px;
    height: min(${PANEL_H}px, calc(100dvh - 120px));
    min-width: ${PANEL_MIN_W}px;
    min-height: ${PANEL_MIN_H}px;
    max-width: 96vw;
    max-height: 90dvh;
    background: var(--ifi-panel);
    border: 1px solid #ededed;
    border-radius: 14px;
    box-shadow: 0 14px 40px rgba(0, 0, 0, 0.2);
    overflow: hidden;
  }
  /* Desktop/tablet: draggable (by the header) + resizable from the bottom-right corner. Draggable's
     transform positions it, so anchor at top-left and let resize grow it down-right. */
  .ai-panel.floating {
    top: 0;
    left: 0;
    resize: both;
  }
  /* Phone: a fixed bottom sheet filling most of the screen — no drag/resize. */
  .ai-panel.mobile {
    left: 12px;
    bottom: 12px;
    width: calc(100vw - 24px);
    height: calc(100dvh - 90px);
  }

  .ai-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    background: var(--ifi-teal-fill); /* white text on it: the solid fill (AA), as a solid button */
    color: #fff;
    cursor: move;
  }
  .ai-head .ai-title {
    flex: 1;
    font-weight: 600;
    font-size: 14px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .ai-head .ant-btn {
    color: #fff;
    cursor: pointer;
  }
  .ai-head .ant-btn:hover {
    color: #eafafa;
  }

  .ai-thread {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    font-size: 14px;
    color: var(--ifi-ink);
  }
  .ai-empty {
    color: #999;
    font-size: 13px;
    margin: auto 4px;
    text-align: center;
  }

  .ai-msg {
    max-width: 85%;
    padding: 8px 11px;
    border-radius: 12px;
    line-height: 1.45;
    word-break: break-word;
  }
  .ai-msg.user {
    align-self: flex-end;
    background: #e6f4f4;
    border-bottom-right-radius: 4px;
    white-space: pre-wrap;
  }
  .ai-msg.assistant {
    align-self: flex-start;
    background: #f5f5f5;
    border-bottom-left-radius: 4px;
  }
  .ai-msg.error {
    background: #fff1f0;
    color: #cf1322;
  }
  /* Markdown answer body — tightened so it reads cleanly in the narrow column (matches qaPanel). */
  .ai-msg.assistant p {
    margin: 4px 0;
  }
  .ai-msg.assistant p:first-child {
    margin-top: 0;
  }
  .ai-msg.assistant p:last-child {
    margin-bottom: 0;
  }
  .ai-msg.assistant ul,
  .ai-msg.assistant ol {
    margin: 4px 0;
    padding-left: 20px;
  }
  /* markdownToHtml emits h4/h5/h6 for #/##/###+ — size them down the scale explicitly so h6 doesn't
     fall back to the browser default (0.67em bold, smaller than the body text it introduces). */
  .ai-msg.assistant h4,
  .ai-msg.assistant h5,
  .ai-msg.assistant h6 {
    margin: 8px 0 4px;
  }
  .ai-msg.assistant h4 {
    font-size: 16px;
  }
  .ai-msg.assistant h5 {
    font-size: 15px;
  }
  .ai-msg.assistant h6 {
    font-size: 14px;
  }
  .ai-msg.assistant code {
    background: #ececec;
    padding: 0 4px;
    border-radius: 4px;
  }
  .ai-msg.assistant a {
    color: var(--ifi-teal-dark);
    text-decoration: underline;
    cursor: pointer;
  }

  /* Tool-activity chip: what the assistant is doing (open experiment, read data, …). */
  .ai-tool {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--ifi-text-tertiary);
    padding: 0 2px;
  }
  .ai-tool.done .ai-tool-ic {
    color: var(--ifi-teal);
  }
  .ai-tool.error {
    color: #cf1322;
  }

  .ai-thinking {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: #999;
    font-size: 13px;
  }

  .ai-foot {
    display: flex;
    align-items: flex-end;
    gap: 6px;
    padding: 8px;
    border-top: 1px solid #f0f0f0;
  }
  .ai-foot .ant-input {
    border-radius: 8px;
  }
  .ai-cmd-btn {
    flex: 0 0 auto;
    height: 32px;
    min-width: 30px;
    padding: 0 8px;
    font-weight: 700;
    color: var(--ifi-text-secondary);
  }

  /* Slash-command menu, floating above the input. */
  .ai-foot-wrap {
    position: relative;
  }
  .ai-cmd-menu {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: calc(100% - 2px);
    max-height: 240px;
    overflow-y: auto;
    background: var(--ifi-panel);
    border: 1px solid #e6e6e6;
    border-radius: 10px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
    padding: 4px;
    z-index: 5;
  }
  .ai-cmd-item {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 6px;
    cursor: pointer;
  }
  .ai-cmd-item.active {
    background: #e6f4f4;
  }
  .ai-cmd-name {
    font-weight: 600;
    color: var(--ifi-teal-dark);
    font-size: 13px;
    white-space: nowrap;
  }
  .ai-cmd-desc {
    color: var(--ifi-text-tertiary);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Section header inside the command menu (e.g. "Model", "Commands"), mirroring the app's palette. */
  .ai-cmd-group {
    padding: 6px 8px 2px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--ifi-text-tertiary);
  }
  .ai-cmd-group:not(:first-child) {
    border-top: 1px solid #f0f0f0;
    margin-top: 4px;
  }
`;

const GREETING =
  'Hi! I’m your Lab Assistant. Ask me about thermal physics or tell me what to do — e.g. “open the ice-cube recording”, “does the mug cool exponentially?”, “draw a line across the pan” or “show the histogram”. Type / for commands.';

// Slash commands (Claude-Code style): quick shortcuts shown when the user types "/" or clicks the button.
// `send` fires a fixed prompt immediately; `fill` drops a prompt prefix in the input to complete; `action`
// runs a local widget action. These are natural-language shortcuts the agent handles with its tools.
interface SlashCommand {
  name: string;
  description: string;
  group?: string; // section header shown above the first command of each group
  send?: string;
  fill?: string;
  action?: 'clear';
}
const COMMANDS: SlashCommand[] = [
  {
    name: 'help',
    description: 'What can the Lab Assistant do?',
    group: 'Commands',
    send: 'What can you help me with? List your main abilities briefly.',
  },
  { name: 'search', description: 'Search recordings by keyword', fill: 'Find recordings about ' },
  { name: 'open', description: 'Open a recording by name', fill: 'Open the recording ' },
  { name: 'home', description: 'Go to Home (the Showcase)', send: 'Go to the home page.' },
  { name: 'community', description: 'Go to the Community feed', send: 'Go to the Community page.' },
  { name: 'streetview', description: 'Go to Street View', send: 'Go to Street View.' },
  { name: 'me', description: 'Go to my hub (Me)', send: 'Go to my Me page.' },
  { name: 'my-recordings', description: 'Go to my recordings', send: 'Go to my recordings.' },
  { name: 'my-experiments', description: 'Go to my experiments', send: 'Go to my experiments.' },
  { name: 'recent', description: 'Go to History (recently viewed)', send: 'Go to recently viewed recordings.' },
  { name: 'classroom', description: 'Go to My Classes', send: 'Go to the classroom.' },
  {
    name: 'data',
    description: 'Summarize this recording’s data',
    send: 'Summarize how the temperatures changed in this recording, with the key numbers.',
  },
  {
    name: 'fit',
    description: 'Does it cool / heat exponentially?',
    send: 'Does any probe in this recording follow Newton’s law of cooling or heating? Quote the fitted time constant and r² if so.',
  },
  { name: 'thermometers', description: 'List the thermometers', send: 'List the thermometers on this recording.' },
  { name: 'add-thermometer', description: 'Add a thermometer', fill: 'Add a thermometer ' },
  { name: 'add-thermoruler', description: 'Draw a thermoruler (a T(r) line probe)', fill: 'Draw a thermoruler ' },
  { name: 'thermorulers', description: 'List the thermorulers', send: 'List the thermorulers on this recording.' },
  { name: 'key-moment', description: 'Mark a key moment', fill: 'Mark a key moment at ' },
  { name: 'key-moments', description: 'List the key moments', send: 'List the key moments on this recording.' },
  { name: 'chart', description: 'Show a chart (T(t), T(x), T(y), T(r), N(T))', fill: 'Show the ' },
  { name: 'isotherms', description: 'Set isotherm levels', fill: 'Draw isotherms at ' },
  { name: 'seek', description: 'Jump to a time (or photo)', fill: 'Jump to ' },
  { name: 'play', description: 'Play', send: 'Play.' },
  { name: 'pause', description: 'Pause playback', send: 'Pause.' },
  { name: 'unit', description: 'Switch temperature unit (°C / °F)', fill: 'Switch the temperature unit to ' },
  { name: 'annotate', description: 'Add an annotation', fill: 'Add an annotation: ' },
  { name: 'annotations', description: 'List the annotations', send: 'List the annotations.' },
  { name: 'undo', description: 'Undo the last edit', send: 'Undo my last edit.' },
  { name: 'clear', description: 'Clear this conversation', action: 'clear' },
];

/**
 * Lab Assistant chat widget, mounted once in the app Layout so it floats on every page. It runs an agent
 * turn loop (useAgentChat) that can navigate + read data via client-side tools and render Markdown
 * answers. On desktop/tablet the panel is a draggable (by its header) + resizable (bottom-right corner)
 * floating window whose size + position are remembered on the device; on phones it's a fixed bottom sheet.
 * Staff-gated (intofuture.org) — renders nothing for everyone else. The conversation lives in the hook's
 * state/ref; the Layout stays mounted across navigation, so the thread survives route changes (e.g. when
 * the assistant opens an experiment).
 */
const AiChatWidget = () => {
  const user = useCommonStore((state) => state.user);
  const navigate = useNavigate();
  const location = useLocation();
  const isPhone = useIsPhone();
  const isMobile = useIsMobile();
  // Default resting height of the collapsed FAB: on the desktop analyzer it lifts clear of the Ask AI
  // composer's Send button (ANALYZER_FAB_BOTTOM); elsewhere it sits near the corner. A user drag overrides
  // this everywhere (see fabDock / effectiveFabDock below). The open panel places itself independently.
  const onDesktopAnalyzer = !isMobile && !!matchPath('/experiments/:expId', location.pathname);
  const { items, busy, send, clear } = useAgentChat();

  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  // Dragged position of the floating panel: null → start bottom-right, until the user moves it. Seeded
  // from localStorage, so a move survives minimize/restore, navigation, and reloads.
  const [pos, setPos] = useState<PanelPos | null>(readStoredPanelPos);
  // Size of the floating window: null → the CSS default, until the user drags the corner grip. Seeded
  // from localStorage, so a resize survives minimize/restore, navigation, and reloads.
  const [panelSize, setPanelSize] = useState<PanelSize | null>(readStoredPanelSize);
  const nodeRef = useRef<HTMLDivElement>(null);

  // Collapsed-FAB dock (edge + offset along it). null → the right edge at the route-aware default
  // height; otherwise the spot the user dragged it to (persisted).
  const [fabDock, setFabDock] = useState<FabDock | null>(readStoredFabDock);
  const effectiveFabDock = clampFabDock(
    fabDock ?? { edge: 'right', offset: onDesktopAnalyzer ? ANALYZER_FAB_BOTTOM : 24 },
  );
  // Revealed (slid fully on-screen) vs tucked half off the edge. Hover/focus reveal it; leaving tucks it
  // away after a short grace period.
  const [fabPeek, setFabPeek] = useState(false);
  const fabHideTimer = useRef(0);
  // Free position (top-left, viewport px) while being dragged; null when docked.
  const [fabDragPos, setFabDragPos] = useState<PanelPos | null>(null);
  // In-flight drag session: `moved` gates the click that follows pointerup (a real drag must not open the
  // panel); the grab offset keeps the button from jumping to centre itself on the cursor.
  const fabDrag = useRef<{ startX: number; startY: number; grabX: number; grabY: number; moved: boolean } | null>(null);
  const fabJustDragged = useRef(false);

  // Slash-command menu state.
  const [cmdIndex, setCmdIndex] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState(false); // closed by an outside click until re-opened
  const inputRef = useRef<GetRef<typeof Input.TextArea>>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Keep the newest item in view as the thread grows / a reply lands.
  const threadRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items, busy, open]);

  // Re-render on viewport resize so the dock is re-clamped (effectiveFabDock) and can never end up
  // stranded off-screen. The stored offset is left alone, so a spot picked on a big window survives.
  const [, setViewportTick] = useState(0);
  useEffect(() => {
    const onResize = () => setViewportTick((n) => n + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  useEffect(() => () => window.clearTimeout(fabHideTimer.current), []);

  // Mirror a corner-resize of the open panel into state + localStorage, debounced so a drag stores once
  // at rest (and flushed on close, so resize-then-minimize still sticks). Read the *inline* size the grip
  // writes, not the rendered box: an empty inline size means the panel is simply mounted at its CSS
  // default (nothing to remember), and a viewport-driven max-width/max-height cap leaves it untouched, so
  // shrinking the browser never rewrites the user's chosen size.
  useEffect(() => {
    const el = nodeRef.current;
    if (!open || isPhone || !el) return;
    let timer = 0;
    let pending: PanelSize | null = null;
    const flush = () => {
      const size = pending;
      pending = null;
      if (!size) return;
      writeStoredPanelSize(size);
      setPanelSize((prev) => (prev && prev.width === size.width && prev.height === size.height ? prev : size));
    };
    const observer = new ResizeObserver(() => {
      const width = parseFloat(el.style.width);
      const height = parseFloat(el.style.height);
      if (!Number.isFinite(width) || !Number.isFinite(height)) return;
      pending = clampPanelSize({ width, height });
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, 200);
    });
    observer.observe(el);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      flush();
    };
  }, [open, isPhone]);

  // Slash-command menu: shows when the input starts with "/", filtering the command list by what follows.
  const inSlash = input.startsWith('/');
  const query = inSlash ? input.slice(1).toLowerCase().trim() : '';
  const commands = inSlash
    ? COMMANDS.filter((c) => c.name.includes(query) || c.description.toLowerCase().includes(query))
    : [];
  const showMenu = inSlash && commands.length > 0 && !menuDismissed;
  const highlighted = Math.min(cmdIndex, Math.max(0, commands.length - 1));

  // Keep the highlighted command scrolled into view during keyboard navigation.
  useEffect(() => {
    if (showMenu) menuRef.current?.querySelector('.ai-cmd-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [cmdIndex, showMenu]);

  // Close the command menu on a click outside it (and outside the input row); typing / refocusing / the
  // "/" button re-open it. Deferred so the same click that opened it doesn't immediately close it.
  useEffect(() => {
    if (!showMenu) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t?.closest?.('.ai-cmd-menu, .ai-foot')) return;
      setMenuDismissed(true);
    };
    const id = window.setTimeout(() => document.addEventListener('pointerdown', onDown), 0);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [showMenu]);

  // Staff-only for now (mirrors the server gate). Rendering nothing avoids a dead FAB for other users.
  if (!isStaff(user)) return null;

  const onSend = () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    void send(text);
  };

  // ---- Collapsed FAB: peek on hover, free drag, snap to the nearest edge on release ----
  const revealFab = () => {
    window.clearTimeout(fabHideTimer.current);
    setFabPeek(true);
  };
  const tuckFab = () => {
    window.clearTimeout(fabHideTimer.current);
    fabHideTimer.current = window.setTimeout(() => {
      if (!fabDrag.current) setFabPeek(false);
    }, FAB_HIDE_DELAY);
  };
  const onFabPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    // Start a *potential* drag; we only commit (and swallow the click) once the pointer clears a small
    // threshold, so a plain click still opens the panel. Capture so moves keep coming if the pointer
    // slips off the button. Reset the gate up front so a prior drag that ended without a trailing click
    // can't swallow this interaction's click.
    fabJustDragged.current = false;
    const rect = e.currentTarget.getBoundingClientRect();
    fabDrag.current = {
      startX: e.clientX,
      startY: e.clientY,
      grabX: e.clientX - rect.left,
      grabY: e.clientY - rect.top,
      moved: false,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    revealFab();
  };
  const onFabPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const s = fabDrag.current;
    if (!s) return;
    if (!s.moved && Math.hypot(e.clientX - s.startX, e.clientY - s.startY) < 4) return; // click tolerance
    s.moved = true;
    const { w, h } = viewportSize();
    setFabDragPos({
      x: Math.min(Math.max(e.clientX - s.grabX, 0), w - FAB_SIZE),
      y: Math.min(Math.max(e.clientY - s.grabY, 0), h - FAB_SIZE),
    });
  };
  const onFabPointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    const s = fabDrag.current;
    fabDrag.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    fabJustDragged.current = !!s?.moved;
    if (s?.moved && fabDragPos) {
      const dock = snapFabToEdge(fabDragPos.x, fabDragPos.y);
      setFabDock(dock);
      writeStoredFabDock(dock);
    }
    setFabDragPos(null);
  };
  const onFabPointerCancel = () => {
    fabDrag.current = null;
    setFabDragPos(null);
    tuckFab();
  };
  const onFabClick = () => {
    // Ignore the click synthesized at the end of a drag; a genuine click (no drag) opens the panel.
    if (fabJustDragged.current) {
      fabJustDragged.current = false;
      return;
    }
    // The FAB unmounts while the panel is open, so no pointerleave will arrive — start it tucked on return.
    window.clearTimeout(fabHideTimer.current);
    setFabPeek(false);
    setOpen(true);
  };

  // Run a slash command: send a fixed prompt, drop a prompt prefix in the input to complete, or a local action.
  const pickCommand = (c: SlashCommand) => {
    if (c.action === 'clear') {
      clear();
      setInput('');
    } else if (c.send) {
      setInput('');
      void send(c.send);
    } else if (c.fill != null) {
      setInput(c.fill);
      setCmdIndex(0);
      inputRef.current?.focus();
    }
  };

  // The "/" button: open the command menu by seeding the input with a slash and focusing it.
  const openCommandMenu = () => {
    setInput('/');
    setCmdIndex(0);
    setMenuDismissed(false);
    inputRef.current?.focus();
  };

  // Experiment links in answers ([Title](/experiments/<id>), or the pre-migration #/experiments/<id>
  // form in saved threads) open in-app via the router, keeping the SPA state (and the widget) intact
  // rather than doing a full page load.
  const onThreadClick = (e: MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement).closest('a');
    const match = anchor?.getAttribute('href')?.match(/\/experiments\/([^/?#]+)/);
    if (match) {
      e.preventDefault();
      navigate(`/experiments/${match[1]}`);
    }
  };

  // Show a "Thinking…" line only while waiting for the next output — hide it once the answer is
  // streaming into an assistant bubble or a tool chip is already spinning.
  const last = items[items.length - 1];
  const showThinking = busy && (!last || last.kind === 'user' || (last.kind === 'tool' && last.state !== 'running'));

  // Where the window opens: the spot the user left it, or the bottom-right corner the first time — pulled
  // back on-screen against the size it will actually render at, so a position saved on a wide monitor
  // can't open the panel off the edge of a laptop screen.
  const openPosition = () => {
    const size = effectivePanelSize(panelSize);
    const corner = { x: window.innerWidth - size.width - 24, y: window.innerHeight - size.height - 24 };
    return clampPanelPos(pos ?? corner, size);
  };

  const panel = (
    <div
      className={`ai-panel ${isPhone ? 'mobile' : 'floating'}`}
      ref={nodeRef}
      style={!isPhone && panelSize ? { width: panelSize.width, height: panelSize.height } : undefined}
    >
      <div className="ai-head">
        <span className="ai-title">
          <RobotOutlined />
          Lab Assistant
        </span>
        {items.length > 0 && (
          <Tooltip title="Clear conversation">
            <Button type="text" size="small" icon={<DeleteOutlined />} onClick={clear} />
          </Tooltip>
        )}
        <Tooltip title="Minimize">
          <Button type="text" size="small" icon={<MinusOutlined />} onClick={() => setOpen(false)} />
        </Tooltip>
      </div>

      <div className="ai-thread" ref={threadRef} onClick={onThreadClick}>
        {items.length === 0 && !busy ? (
          <div className="ai-empty">{GREETING}</div>
        ) : (
          items.map((it) => {
            if (it.kind === 'user')
              return (
                <div className="ai-msg user" key={it.id}>
                  {it.text}
                </div>
              );
            if (it.kind === 'assistant')
              return (
                <div
                  className="ai-msg assistant"
                  key={it.id}
                  dangerouslySetInnerHTML={{ __html: markdownToHtml(it.text) }}
                />
              );
            if (it.kind === 'error')
              return (
                <div className="ai-msg assistant error" key={it.id}>
                  {it.text}
                </div>
              );
            // tool chip
            return (
              <div className={`ai-tool ${it.state}`} key={it.id}>
                <span className="ai-tool-ic">
                  {it.state === 'running' ? (
                    <LoadingOutlined spin />
                  ) : it.state === 'error' ? (
                    <CloseCircleOutlined />
                  ) : (
                    <CheckCircleOutlined />
                  )}
                </span>
                {it.label}
              </div>
            );
          })
        )}
        {showThinking && (
          <div className="ai-thinking">
            <LoadingOutlined spin />
            Thinking…
          </div>
        )}
      </div>

      <div className="ai-foot-wrap">
        {showMenu && (
          <div className="ai-cmd-menu" ref={menuRef}>
            {commands.map((c, i) => {
              // A section header shows above the first (visible) command of each named group.
              const showHeader = !!c.group && (i === 0 || commands[i - 1].group !== c.group);
              return (
                <Fragment key={c.name}>
                  {showHeader && <div className="ai-cmd-group">{c.group}</div>}
                  <div
                    className={`ai-cmd-item ${i === highlighted ? 'active' : ''}`}
                    onMouseEnter={() => setCmdIndex(i)}
                    onMouseDown={(e) => {
                      // Pick on mousedown + preventDefault so a `fill` command keeps input focus for typing.
                      e.preventDefault();
                      pickCommand(c);
                    }}
                  >
                    <span className="ai-cmd-name">/{c.name}</span>
                    <span className="ai-cmd-desc">{c.description}</span>
                  </div>
                </Fragment>
              );
            })}
          </div>
        )}
        <div className="ai-foot">
          <Tooltip title="Commands (/)">
            <Button className="ai-cmd-btn" size="small" onClick={openCommandMenu}>
              /
            </Button>
          </Tooltip>
          <Input.TextArea
            ref={inputRef}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setCmdIndex(0);
              setMenuDismissed(false);
            }}
            onFocus={() => setMenuDismissed(false)}
            placeholder="Ask me anything, or type / for commands…"
            autoSize={{ minRows: 1, maxRows: 4 }}
            onKeyDown={(e) => {
              const composing = (e.nativeEvent as { isComposing?: boolean }).isComposing;
              // While the command menu is open, the arrows navigate it and Enter/Tab picks (Esc closes).
              if (showMenu && !composing) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setCmdIndex((i) => (i + 1) % commands.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setCmdIndex((i) => (i - 1 + commands.length) % commands.length);
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  pickCommand(commands[highlighted]);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setInput('');
                  return;
                }
              }
              // Enter sends; Shift+Enter is a newline. Ignore Enter mid-IME-composition (e.g. Chinese).
              if (e.key === 'Enter' && !e.shiftKey && !composing) {
                e.preventDefault();
                onSend();
              }
            }}
          />
          <Button type="primary" icon={<SendOutlined />} loading={busy} disabled={!input.trim()} onClick={onSend} />
        </div>
      </div>
    </div>
  );

  return (
    // Tint antd's primary colour to the brand teal (matches --ifi-teal in index.css) so the FAB, the
    // send button, and the input focus ring match the app instead of antd's default blue.
    <ConfigProvider theme={{ token: { colorPrimary: 'rgba(0, 140, 140, 1)' } }}>
      <Root>
        {!open ? (
          <div
            className={`ai-fab-dock${fabDragPos ? ' dragging' : ''}${!fabPeek && !fabDragPos ? ' tucked' : ''}`}
            data-edge={effectiveFabDock.edge}
            style={fabDragPos ? { left: fabDragPos.x, top: fabDragPos.y } : fabDockStyle(effectiveFabDock, fabPeek)}
            onPointerEnter={revealFab}
            onPointerLeave={tuckFab}
            onFocus={revealFab}
            onBlur={tuckFab}
          >
            <Tooltip
              title="Lab Assistant · drag to move"
              placement={FAB_TOOLTIP_PLACEMENT[effectiveFabDock.edge]}
              // Wait out the slide-in so the tooltip anchors where the button lands, not mid-slide.
              mouseEnterDelay={0.35}
              open={fabDragPos ? false : undefined}
            >
              <Button
                type="primary"
                className="ai-fab"
                aria-label="Lab Assistant"
                icon={<RobotOutlined />}
                onPointerDown={onFabPointerDown}
                onPointerMove={onFabPointerMove}
                onPointerUp={onFabPointerUp}
                onPointerCancel={onFabPointerCancel}
                onClick={onFabClick}
              />
            </Tooltip>
          </div>
        ) : isPhone ? (
          panel
        ) : (
          // Drag by the header (not its buttons); keep the window within the viewport.
          <DraggableBox
            handle=".ai-head"
            cancel=".ai-head .ant-btn"
            bounds="body"
            nodeRef={nodeRef}
            defaultPosition={openPosition()}
            onStop={(_e: DraggableEvent, d: DraggableData) => {
              setPos({ x: d.x, y: d.y });
              writeStoredPanelPos({ x: d.x, y: d.y });
            }}
          >
            {panel}
          </DraggableBox>
        )}
      </Root>
    </ConfigProvider>
  );
};

export default AiChatWidget;
