import { announceShared } from './shared-channel';
import { announceAgents, useObjectActions } from './object-actions';
import { announceDebates, useDebates } from './debates';
import { DebateFrame, debateNodes } from './debate-overlay';
import { BoardEffectOverlay, announceEffect, triggerEffect } from './board-effects';
import { BoardTitle } from './board-title';
import { EditorContext, TypingContext, DiscussionContext, nodeTypes, canEditObjectTextAt, cellAt, type ObjectNode } from './canvas-object';
import { nodesFor, edgesFor } from './canvas-adapter';
import { ImageSizeContext, type ImageSize } from './image-crop';
import { assetUrl, rememberPreview, imageSize, fileType, isBoardFile, objectMediaType, uploadAsset } from './board-assets';
import { useEffect, useLayoutEffect, useCallback, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlow, ControlButton, Controls, ConnectionMode, getViewportForBounds, type ReactFlowInstance } from '@xyflow/react';
import { titleVersion, type Board, ASSET_TYPES, isAssetObjectType, objectName, objectTypeName, versionOf, isFillTransparency, isDocumentType, isImageType, MARKDOWN_TYPE, parseBoard, shapeKind, type Area, type BoardObject, type Geometry, type Handle, type ShapeKind, type StrokePoint } from '../domain/board';
import { Editor, newObject } from './editor';
import { BOARD_PALETTE, OBJECT_DEFAULTS, objectSize } from '../domain/object-defaults';
import { snapPosition } from './geometry';
import { BoardGrid } from './board-grid';
import { fitPadding } from './fit-padding';
import { sectionsToRead, useKeyboardRoom, useLongPress, usePhone, usePhoneView, useTouchMove } from './phone';
import { sectionAt } from './phone-view';
import { PhonePeople, PhonePlaces } from './phone-top';
import { PhoneBar, type ObjectCommands, type PhoneTray } from './phone-bar';
import { bounds, drawnGeometry, regionOf } from '../domain/board-region';
import { areaRegion } from '../domain/board-area';
import { historyMark } from '../domain/board-update';
import { readBoardAnswer } from './board-answers';
import { CLIP_TYPE, copyObjects, readClip, writeClip, type Clip } from './clipboard';
import { Choices, ContextMenu, MenuItem, ObjectMenu, QuickAction, Separator, Slider, Swatches } from './menu';
import { readTable } from './table';
import { requestLinkPreview } from './link-card';
import { restLiveViews, wakeLiveViews } from './link-live-navigation';
import { useLiveLinks } from './link-live-state';
import { spanLinks, unspanLinks } from './link-pan-layers';
import { droppedLinkUrl, parseLinkUrl, pastedLinkUrl } from '../domain/link';

import { Icon } from './icon';
import { ShareButton } from './share-button';
import { dialogOwnsInput, openShortcuts, pressed, SHORTCUTS } from './shortcuts';
import { ShortcutsList } from './shortcuts-list';
import { BOARD_TOOLS, BoardToolbar, type BoardTool, type BoardMode, type BoardPicker } from './board-toolbar';
import { DEFAULT_STROKE, PenDrawing, PenFormatting, strokeAppearance, type StrokeAppearance } from './pen';
import { ToolColorSwatches } from './tool-color-swatches';
import { TextBoxFormatting, TextFormatting, hasEditableText } from './text-formatting';
import { TextBoxDrawing } from './text-box-drawing';
import { DiscussionPanel } from './discussion-panel';
import { CircleOverlay, useCircleArea } from './circle-area';
import { areaLabel, hiddenMessages, mentionList, messageCount, type MentionedMessage } from './discussion';
import { useMessageMarks } from './message-marks';
import { useNotificationsMenu } from './notifications';
import { JoinMenu } from './join-menu';
import { ParticipantIcon } from './participant-icon';
import { usePreferencesMenu } from './preferences-panel';
import { announceOnline, announcePast } from './poll-ids';
import { PresenceRow } from './presence-row';
import { preferences, usePreferences } from './preferences';
import { hasNewMentionFor, playMentionSound, unlockMentionSound } from './mention-sound';
import { markdownSource, matchImages, rememberSource } from './document';
import '@xyflow/react/dist/style.css';
import { LEGACY_INK } from './theme';
import './theme.css';
import './style.css';
import './phone.css';

const FILLS: [string, string][] = [
  [BOARD_PALETTE.mint, 'Mint'], [BOARD_PALETTE.lilac, 'Lilac'], [BOARD_PALETTE.amber, 'Amber'],
  ['#f6e8a6', 'Yellow'], ['#e2eee6', 'Green'], [BOARD_PALETTE.paper, 'White'],
  ['#f5dcd6', 'Rose'], ['#dce8f5', 'Blue'], ['#f3f5f1', 'Mist'],
];
const TOOL_FILLS = FILLS.filter(([, name]) => ['Mint', 'Lilac', 'Amber', 'White', 'Rose'].includes(name));
const STROKES: [string, string][] = [
  [BOARD_PALETTE.boundary, 'Slate'], [BOARD_PALETTE.ink, 'Ink'], ['#4f6357', 'Moss'],
  [LEGACY_INK, 'Forest ink'], ['#a23c2c', 'Red'], ['#2f5f8f', 'Blue'],
];
const flowNodeTypes = { ...nodeTypes, debate: DebateFrame };
const brandMark = new URL('./assets/frames-mark.svg', import.meta.url).href;
const MIN_BOARD_ZOOM = 0.15;
/** A visual read opens the canvas on one board region, without the application around it. */
const region = regionOf(location.search);
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const OBJECT_PULSE_MS = 2200;
const STATIC_RING_MS = 800;
function viewportTransition(duration = 160) {
  return matchMedia(REDUCED_MOTION_QUERY).matches ? 0 : duration;
}

function Brand() {
  return <strong className="wordmark"><img src={brandMark} width="26" height="26" alt=""/><span>FRAMES</span></strong>;
}

type MenuTarget = { type: 'objects'; ids: string[]; cell?: [number, number] | undefined; origin?: string } | { type: 'connector'; id: string } | { type: 'canvas' };
function App({ editor, me, host, savedCleared, savedRead }: { editor: Editor; me: string; host: boolean; savedCleared: string[]; savedRead: string[] }) {
  const [imageSizes, setImageSizes] = useState<ReadonlyMap<string, ImageSize>>(new Map());
  const imageLoaded = useCallback((assetId: string, size: ImageSize) => setImageSizes(current => {
    const old = current.get(assetId);
    return old?.width === size.width && old.height === size.height ? current : new Map(current).set(assetId, size);
  }), []);
  const surface = useRef<HTMLElement>(null);
  const state = useSyncExternalStore(editor.subscribe, editor.getSnapshot), { board, connected, status } = state;
  const [cleared, clearMessages] = useMessageMarks('/api/cleared', board.id, savedCleared);
  const [read, markRead] = useMessageMarks('/api/read-mentions', board.id, savedRead);
  const mentions = useMemo(() => mentionList(board, me, { cleared, read }), [board, me, cleared, read]);
  const { wheel, showGrid, snapToGrid, commentCounts } = usePreferences(), phone = usePhone() && !region, preferencesMenu = usePreferencesMenu(host, board.id, board.participants, phone);
  // The board as it loaded and as it last changed, so only mentions that arrive afterwards chime.
  const heard = useRef<Board | null>(null);
  useEffect(() => {
    if (preferences().mentionSound && hasNewMentionFor(me, heard.current, board)) playMentionSound();
    heard.current = board;
  }, [board, me]);
  const saveStatus = status === 'saved' ? editor.documentStatus : status;
  const [selected, select] = useState<string[]>([]), [editing, startTyping] = useState<string | null>(null), [edge, selectEdge] = useState<string | null>(null), [notice, setNotice] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null), [editingMe, setEditingMe] = useState(false), myself = board.participants[me];
  const originName = (type: string, o?: BoardObject) => o ? objectName(board, o) : objectTypeName(type);
  const [mode, setMode] = useState<BoardMode>('select');
  const [pen, setPen] = useState<StrokeAppearance>(DEFAULT_STROKE);
  const [textStyle, setTextStyle] = useState(OBJECT_DEFAULTS.text.style);
  const [openTray, setOpenTray] = useState<{ tray: PhoneTray; of: string } | null>(null);
  const [openPicker, setOpenPicker] = useState<BoardPicker | null>(null);
  const closePicker = useCallback(() => setOpenPicker(null), []);
  const isSelecting = mode === 'select';
  const boardPointers = useRef(new Set<number>());
  const flow = useRef<ReactFlowInstance<ObjectNode>>(null), picker = useRef<HTMLInputElement>(null), drawingSurface = useRef<HTMLDivElement>(null);
  const drawStroke = useCallback((geometry: Geometry, points: StrokePoint[], appearance: StrokeAppearance) => {
    const stroke = newObject(editor.getSnapshot().board, crypto.randomUUID(), 'stroke', geometry, null);
    editor.add({ ...stroke, content: { ...stroke.content, points }, style: { ...stroke.style, fill: 'transparent', ...appearance } });
  }, [editor]);
  const liveLinks = useLiveLinks(), debates = useDebates();
  const live = selected.filter(id => board.objects.some(o => o.id === id));
  const selectedObject = live.length === 1 ? board.objects.find(o => o.id === live[0]) : undefined;
  const selectedStroke = selectedObject?.type === 'stroke' ? selectedObject : undefined;
  const selectedFill = selectedObject?.type === 'note' || selectedObject?.type === 'section' ? selectedObject : undefined;
  const textObject = selectedObject && hasEditableText(selectedObject) ? selectedObject : undefined;
  const formattingText = isSelecting && textObject && textObject.type !== 'text' && editing === textObject.id ? textObject : undefined;
  /** On a phone, whether a tap adds to the selection instead of replacing it. */
  const [picking, setPicking] = useState(false), gathering = phone && picking && live.length > 0;
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; target: MenuTarget } | null>(null);
  /** The open discussion or the list of object discussions. A null object ID opens the board chat. */
  // `selection` is what a Discuss on a selection sends with each message; any other way in sends none.
  const [discussionView, setDiscussionView] = useState<{ objectId: string | null; requestId?: string | undefined; revealKey?: string; selection?: string[]; listed?: 'open' | 'behind' | undefined } | null>(null);
  const [compactDiscussions, setCompactDiscussions] = useState(false);
  const circle = useCircleArea(board, discussionView?.objectId);
  // While circling, a drag on the canvas draws the loop instead of moving or selecting what is under it.
  const canSelect = isSelecting && !circle.circling;
  useKeyboardRoom(phone);
  const phoneView = usePhoneView({ surface, flow, editor, duration: viewportTransition });
  useTouchMove({ surface, flow, editor, movable: phone && canSelect && !editing && live.length === 1 ? live[0] : undefined });
  // A conversation someone else deleted while it was open leads back to the board chat, on a phone to the list.
  const openGone = discussionView !== null && discussionView.objectId !== null &&
    !board.discussions.some(d => d.origin.objectId === discussionView.objectId) && !board.objects.some(o => o.id === discussionView.objectId);
  useEffect(() => { if (openGone) setDiscussionView({ objectId: null, listed: phone ? 'open' : undefined }); }, [openGone, phone]);
  // Keep the draft mounted while drawing, including when the options wrap or the panel is resized.
  useLayoutEffect(() => {
    const canvas = surface.current;
    const panel = canvas?.querySelector<HTMLElement>('.discussion-panel');
    if (!canvas || !panel) return;
    const options = [...canvas.querySelectorAll<HTMLElement>('.tool-options')];
    const fitDiscussion = () => {
      const chat = panel.getBoundingClientRect();
      const height = Math.max(0, ...options.map(option => {
        const box = option.getBoundingClientRect();
        return box.right > chat.left && box.left < chat.right ? box.height : 0;
      }));
      panel.style.setProperty('--options-clearance', height ? `calc(${height}px + var(--dock-gap))` : '0px');
    };
    const observer = new ResizeObserver(fitDiscussion);
    [canvas, panel, ...options].forEach(element => observer.observe(element));
    fitDiscussion();
    return () => { observer.disconnect(); panel.style.removeProperty('--options-clearance'); };
  }, [discussionView, mode, menu, openPicker]);
  const openDiscussion = useCallback((objectId: string | null, requestId?: string) => {
    setMenu(null); setDiscussionView(view => ({ objectId, requestId, revealKey: crypto.randomUUID(), listed: view?.listed && 'behind' }));
  }, []);
  useObjectActions({ board, joined: !!myself, connected, selected: live, stage: surface, post: (objectId, text) => editor.post(objectId, text), openDiscussion: objectId => openDiscussion(objectId) });
  /** The phone bar's choices belong to what the bar is for, so they go when that changes. */
  const trayOf = (ids: string[]) => ids.join();
  const choose = (ids: string[]) => { select(ids); setPicking(false); if (ids.length) selectEdge(null); };
  /** Brings an object into view and selects it. */
  const reveal = (id: string) => { choose([id]); void flow.current?.fitView({ nodes: [{ id }], maxZoom: 1, padding: clearOfBars(0.1), duration: viewportTransition() }); };
  // A debate the person asked for opens in view once its section is on the board; debates already there when the page opened stay where they are.
  // When its turns are over and the vote opens, the whole debate comes into view again, because by then it has grown past the edge of the window.
  const shownDebates = useRef<Set<string> | null>(null);
  const debateStatus = useRef(new Map<string, string>());
  useEffect(() => {
    if (!debates) return;
    const before = debateStatus.current;
    const voting = debates.filter(debate => before.get(debate.id) === 'running' && debate.status === 'voting' && debate.askerId === me);
    for (const debate of debates) before.set(debate.id, debate.status);
    const shown = shownDebates.current;
    if (!shown) { shownDebates.current = new Set(debates.map(debate => debate.id)); return; }
    const fresh = debates.find(debate => !shown.has(debate.id) && debate.askerId === me && board.objects.some(object => object.id === debate.sectionId));
    const opened = fresh ?? voting.find(debate => board.objects.some(object => object.id === debate.sectionId));
    if (fresh) shown.add(fresh.id);
    if (opened) void flow.current?.fitView({ nodes: [{ id: opened.sectionId }], maxZoom: 1, padding: clearOfBars(0.1), duration: viewportTransition() });
  });
  /** Fitting leaves the bottom of what is shown clear of the toolbars that float over it, so a vote at the bottom of a debate stays within reach. */
  const clearOfBars = (margin: number) => {
    const stage = document.querySelector('.react-flow')?.getBoundingClientRect();
    if (!stage) { const all: `${number}%` = `${margin * 100}%`; return { top: all, right: all, bottom: all, left: all }; }
    return fitPadding(stage, margin, [...document.querySelectorAll('.board-tools, .tool-options, .edit-actions, .react-flow__controls, .phone-tools')].map(bar => bar.getBoundingClientRect().top - stage.top));
  };
  const [objectPulse, setObjectPulse] = useState<{ id: string; key: number }>();
  const pulseKey = useRef(0);
  const pulseTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const arrivalTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => {
    clearTimeout(pulseTimer.current);
    clearTimeout(arrivalTimer.current);
  }, []);
  function pulseObject(id: string) {
    if (!editor.getSnapshot().board.objects.some(object => object.id === id)) return;
    const duration = matchMedia(REDUCED_MOTION_QUERY).matches ? STATIC_RING_MS : OBJECT_PULSE_MS;
    clearTimeout(pulseTimer.current);
    setObjectPulse({ id, key: ++pulseKey.current });
    pulseTimer.current = setTimeout(() => setObjectPulse(undefined), duration);
  }
  function followObject(id: string) {
    const instance = flow.current;
    const canvas = surface.current?.getBoundingClientRect();
    if (!instance || !canvas || !editor.getSnapshot().board.objects.some(object => object.id === id)) return;
    const panel = surface.current?.querySelector('.discussion-panel')?.getBoundingClientRect();
    // A narrow view needs the canvas back; wider views retain the reply beside the target.
    const collapse = panel && panel.left < canvas.left + canvas.width / 2;
    if (collapse) setDiscussionView(null);
    const width = panel && !collapse ? panel.left - canvas.left : canvas.width;
    const duration = viewportTransition(500);
    const target = getViewportForBounds(instance.getNodesBounds([id]), width, canvas.height, MIN_BOARD_ZOOM, 1,
      { left: '24px', right: '24px', top: '100px', bottom: '100px' });
    void instance.setViewport(target, { duration, ease: t => 1 - (1 - t) ** 3 });
    clearTimeout(arrivalTimer.current);
    if (duration === 0) {
      pulseObject(id);
    } else {
      clearTimeout(pulseTimer.current);
      setObjectPulse(undefined);
      arrivalTimer.current = setTimeout(() => pulseObject(id), 380);
    }
  }
  /** Shows the area sent with a message again, moving the view only when the loop is out of sight. */
  function showArea(area: Area) {
    circle.show(area);
    // Measured once the discussion has made way, which it does on a narrow screen.
    requestAnimationFrame(() => {
      const instance = flow.current, canvas = surface.current?.getBoundingClientRect(), panel = surface.current?.querySelector('.discussion-panel')?.getBoundingClientRect();
      if (!instance || !canvas) return;
      // The room beside a side panel, or above a panel along the bottom.
      const beside = panel && panel.left > canvas.left + canvas.width / 4;
      const width = panel && beside ? panel.left - canvas.left : canvas.width, height = panel && !beside ? panel.top - canvas.top : canvas.height;
      const corners = area.points.map(([x, y]) => instance.flowToScreenPosition({ x, y }));
      if (corners.every(({ x, y }) => x >= canvas.left && x <= canvas.left + width && y >= canvas.top && y <= canvas.top + height)) return;
      const zoom = Math.max(MIN_BOARD_ZOOM, instance.getZoom());
      const target = getViewportForBounds(areaRegion(editor.getSnapshot().board, area), width, height, MIN_BOARD_ZOOM, zoom,
        { left: '24px', right: '24px', top: '80px', bottom: '24px' });
      void instance.setViewport(target, { duration: viewportTransition(500), ease: t => 1 - (1 - t) ** 3 });
    });
  }
  const notifications = useNotificationsMenu({ board, me, mentions, onOpen: openMention });
  function openMention({ message, objectId }: MentionedMessage) {
    openDiscussion(objectId, message.id);
    if (objectId !== null && board.objects.some(o => o.id === objectId)) { setBoardMode('select'); reveal(objectId); }
    markRead([message.id]).catch(() => setNotice('That mention could not be marked as read.'));
  }
  function setBoardMode(next: BoardMode) {
    setMode(next);
    if (next !== 'select') {
      select([]); selectEdge(null); startTyping(null);
    }
  }
  /** Circling takes the canvas over, so whatever was being done there ends first. */
  function toggleCircle() {
    if (!circle.circling) { setBoardMode('select'); choose([]); selectEdge(null); startTyping(null); setMenu(null); closePicker(); }
    circle.toggle();
  }
  function runTool(id: BoardTool) {
    setMenu(null);
    circle.cancel();
    if (id === 'shape' || id === 'stickers' || id === 'link') {
      setOpenPicker(open => open === id ? null : id);
      return;
    }
    closePicker();
    switch (id) {
      case 'select': case 'hand': case 'pen': case 'text': setBoardMode(id); break;
      case 'note': setBoardMode('select'); add(id); break;
      case 'section': setBoardMode('select'); section(); break;
      case 'file': picker.current?.click(); break;
      case 'discussion': openDiscussion(null); break;
    }
  }
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => { if (editor.hasUnsaved()) e.preventDefault(); };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sync() {
      const held = editor.confirmed, signal = AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]);
      let reachable = false, online: string | null = null;
      try {
        const query = new URLSearchParams({ board: held.id, after: String(held.revision), history: historyMark(held) });
        const response = await fetch(`/api/board?${query}`, { signal });
        if (response.status === 200 || response.status === 204) {
          announceAgents(response.headers.get('X-Frames-Agents'));
          announcePast(response.headers.get('X-Frames-Past'));
          online = response.headers.get('X-Frames-Online');
        }
        announceShared(response.headers.get('X-Frames-Shared'));
        announceEffect(response.headers.get('X-Frames-Effect'));
        announceDebates(response.headers.get('X-Frames-Debates'));
        reachable = response.status === 204 || (response.status === 200 && editor.receive(await readBoardAnswer(response, held, signal)));
      } catch { /* A timeout, invalid board or network failure leaves the draft disconnected. */ }
      if (!controller.signal.aborted) {
        editor.setConnected(reachable);
        // Without the host, nobody knows who is here.
        announceOnline(reachable ? online : null);
        timer = setTimeout(() => { void sync(); }, 750);
      }
    }
    timer = setTimeout(() => { void sync(); }, 750);
    window.addEventListener('beforeunload', before);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('beforeunload', before);
      editor.dispose();
    };
  }, [editor]);
  useEffect(() => {
    const release = (e: PointerEvent) => { boardPointers.current.delete(e.pointerId); };
    const clear = () => boardPointers.current.clear();
    const recover = (e: PointerEvent) => { if (!e.buttons) release(e); };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('pointermove', recover, true);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('pointermove', recover, true);
      window.removeEventListener('blur', clear);
    };
  }, []);
  /** Each paste of the same copy lands one step further along, so copies never hide each other. */
  const pastes = useRef(0), lastClip = useRef<Clip | null>(null);
  function place(clip: Clip, step: number) {
    const { roots, missing } = editor.paste(clip, { x: 24 * step, y: 24 * step });
    if (roots.length) choose(roots);
    if (missing) setNotice(`${missing === 1 ? 'A picture' : `${missing} pictures`} from another board could not be pasted.`);
  }
  useLayoutEffect(() => {
    // Board shortcuts are available when the ready interface is first painted.
    // Editable fields keep the browser's own copy and paste.
    const editableText = (target: EventTarget | null) => !!(target as HTMLElement | null)?.closest?.('input:not([readonly],[type=color]), textarea:not([readonly]), [contenteditable]:not([contenteditable=false])');
    const typing = (target: EventTarget | null) => editableText(target) || !!(target as HTMLElement | null)?.closest?.('select, input[type=color]');
    const boardInputBlocked = (target: EventTarget | null) => !myself || dialogOwnsInput(target);
    const copy = (e: ClipboardEvent) => {
      if (boardInputBlocked(e.target)) return;
      // Text highlighted on the page keeps the browser's copy.
      if (typing(e.target) || !live.length || !e.clipboardData || !window.getSelection()?.isCollapsed) return;
      const clip = copyObjects(board, live); e.preventDefault(); pastes.current = 0; lastClip.current = clip;
      e.clipboardData.setData(CLIP_TYPE, writeClip(clip));
      e.clipboardData.setData('text/plain', clip.objects.map(o => o.content.text).filter(Boolean).join('\n'));
    };
    const paste = (e: ClipboardEvent) => {
      if (boardInputBlocked(e.target) || typing(e.target)) return;
      const clip = readClip(e.clipboardData?.getData(CLIP_TYPE) ?? '');
      if (clip) { e.preventDefault(); place(clip, ++pastes.current); return; }
      const files = [...e.clipboardData?.files ?? []].filter(isBoardFile);
      if (files.length) { e.preventDefault(); void addFiles(files, undefined, live.length === 1 ? live[0] : undefined); return; }
      const address = pastedLinkUrl(e.clipboardData?.getData('text/plain') ?? '');
      if (address) { e.preventDefault(); void addLink(address); }
    };
    const removeSelection = (e: KeyboardEvent) => {
      if (!pressed(SHORTCUTS.remove, e) || e.defaultPrevented || e.isComposing || e.repeat) return;
      if (boardInputBlocked(e.target) || editableText(e.target) || boardPointers.current.size) return;
      if (e.target instanceof Element && e.target.closest('.discussion-panel')) return;
      if (!live.length && !edge) return;
      e.preventDefault();
      setMenu(null);
      if (live.length) remove(live);
      else if (edge) { editor.disconnect(edge); selectEdge(null); }
    };
    const keys = (e: KeyboardEvent) => {
      if (boardInputBlocked(e.target)) return;
      if (pressed(SHORTCUTS.save, e)) {
        e.preventDefault();
        const { status, connected, conflict } = editor.getSnapshot();
        if (connected && !conflict && status !== 'saved' && status !== 'saving') void editor.save();
        return;
      }
      if (e.defaultPrevented || e.isComposing || typing(e.target)) return;
      if (pressed(SHORTCUTS.duplicate, e) && live.length) {
        e.preventDefault(); place(copyObjects(board, live), 1);
      } else if (!e.repeat && !boardPointers.current.size) {
        const tool = BOARD_TOOLS.find(({ id }) => pressed(SHORTCUTS[id], e))?.id;
        if (tool) { e.preventDefault(); runTool(tool); }
        else if (pressed(SHORTCUTS.backToSelect, e) && !isSelecting) runTool('select');
        else if (pressed(SHORTCUTS.shortcuts, e)) { e.preventDefault(); openShortcuts(); }
      }
    };
    window.addEventListener('copy', copy); window.addEventListener('paste', paste); window.addEventListener('keydown', keys);
    window.addEventListener('keydown', removeSelection, true);
    return () => {
      window.removeEventListener('copy', copy); window.removeEventListener('paste', paste); window.removeEventListener('keydown', keys);
      window.removeEventListener('keydown', removeSelection, true);
    };
  });
  const viewCenter = () => flow.current?.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }) ?? { x: 200, y: 200 };
  function addTextBox(geometry: Geometry) {
    const id = crypto.randomUUID();
    editor.add({ ...newObject(editor.getSnapshot().board, id, 'text', geometry, null), style: textStyle });
    setBoardMode('select'); choose([id]); startTyping(id);
    if (phone) phoneView.bringUp(id, true);
  }
  function add(type: 'note' | 'shape', shape?: ShapeKind) {
    const point = viewCenter(), id = crypto.randomUUID(), offset = board.objects.length % 5 * 22;
    const next = newObject(board, id, type, { center: { x: point.x + offset, y: point.y + offset }, shape });
    editor.add(next); choose([id]); startTyping(id);
    if (phone) phoneView.bringUp(id, true);
  }
  function addSticker(emoji: string) {
    const point = viewCenter(), id = crypto.randomUUID(), size = 96, offset = board.objects.length % 5 * 22;
    const geometry = { x: point.x - size / 2 + offset, y: point.y - size / 2 + offset, width: size, height: size, rotation: 0 };
    editor.add({ ...newObject(board, id, 'sticker', geometry, null), content: { text: emoji } });
    choose([id]); startTyping(null);
  }
  function section() {
    const wrapped = live.length ? editor.group(live, 'section') : undefined;
    if (wrapped) return choose([wrapped]);
    if (live.length) return setNotice('Only objects in the same section or group can share a new section.');
    const point = viewCenter(), id = crypto.randomUUID();
    const size = objectSize('section');
    const geometry = { x: point.x - size.width / 2, y: point.y - size.height / 2, ...size, rotation: 0 };
    editor.add(newObject(board, id, 'section', geometry, null), 0);
    choose([id]);
    // Keep the title in view when the default frame is wider or taller than the canvas.
    const canvas = surface.current?.getBoundingClientRect(), instance = flow.current;
    if (!canvas || !instance) return;
    const titleSpace = 36;
    const titledFrame = { ...geometry, y: geometry.y - titleSpace, height: geometry.height + titleSpace };
    const topLeft = instance.flowToScreenPosition(titledFrame);
    if (topLeft.x < canvas.left || topLeft.y < canvas.top) {
      void instance.fitBounds(titledFrame, { padding: '14%', duration: viewportTransition() });
    }
  }
  /** Adds documents and images. Images a Markdown document names show in it when they come with it or land on it (`onto`). */
  async function addFiles(files: File[], at?: { x: number; y: number }, onto?: string) {
    try {
      const documents = files.filter(f => isDocumentType(fileType(f))), pictures = files.filter(f => isImageType(fileType(f)));
      const uploaded = await Promise.all(pictures.map(async file => {
        const asset = await uploadAsset(file);
        rememberPreview(asset.id, file);
        return asset;
      }));
      const shown = new Set<string>(), added: string[] = [];
      const current = editor.getSnapshot().board, target = current.objects.find(o => o.id === onto && o.type === 'document');
      const targetAsset = target && current.assets[String(target.content.assetId)];
      if (target && targetAsset?.mediaType === MARKDOWN_TYPE && uploaded.length) {
        // An unreadable document links nothing, so its images still land on the board.
        const source = await markdownSource(targetAsset.id, assetUrl(targetAsset.id)).catch(() => '');
        const images = matchImages(source, uploaded);
        for (const image of Object.values(images)) shown.add(image.id);
        editor.attachImages(target.id, images);
        if (shown.size) added.push(target.id);
      }
      const point = at ?? viewCenter(), step = (i: number) => ({ x: point.x + i * 32, y: point.y + i * 32 });
      for (const file of documents) {
        const [asset, source] = await Promise.all([uploadAsset(file), fileType(file) === MARKDOWN_TYPE ? file.text() : undefined]);
        if (source !== undefined) rememberSource(asset.id, source);
        const images = source === undefined ? {} : matchImages(source, uploaded);
        for (const image of Object.values(images)) shown.add(image.id);
        const width = 560, height = 720, p = step(added.length);
        added.push(editor.addDocument(asset, images, { x: p.x - width / 2, y: p.y - height / 2, width, height }));
      }
      for (const asset of uploaded.filter(a => !shown.has(a.id))) {
        const size = await imageSize(assetUrl(asset.id)), p = step(added.length);
        added.push(editor.addImage(asset, { x: p.x - size.width / 2, y: p.y - size.height / 2, ...size }));
      }
      choose(added); setNotice('');
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  }
  /** Adds a link card once the host has fetched its preview, at `at` or the middle of the view. */
  async function addLink(address: string, at?: { x: number; y: number }) {
    try {
      const preview = await requestLinkPreview(address, editor.getSnapshot().board.id), point = at ?? viewCenter(), { width, height } = objectSize('link', { url: address });
      choose([editor.addLink(address, preview, { x: point.x - width / 2, y: point.y - height / 2 })]); setNotice('');
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  }
  async function refreshLink(object: BoardObject) {
    try { editor.refreshLink(object.id, await requestLinkPreview(String(object.content.url), editor.getSnapshot().board.id)); setNotice(''); }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  }
  function drop(e: DragEvent) {
    const files = [...e.dataTransfer.files].filter(isBoardFile);
    if (!files.length) {
      const address = droppedLinkUrl(e.dataTransfer.getData('text/uri-list'), e.dataTransfer.getData('text/plain'));
      if (address) { e.preventDefault(); void addLink(address, flow.current?.screenToFlowPosition({ x: e.clientX, y: e.clientY })); }
      return;
    }
    const onto = (e.target as Element | null)?.closest?.('.react-flow__node')?.getAttribute('data-id') ?? undefined;
    e.preventDefault(); void addFiles(files, flow.current?.screenToFlowPosition({ x: e.clientX, y: e.clientY }), onto);
  }
  /** Saves a board file with its original name and bytes, as the host serves it to every browser. */
  function download(object: BoardObject) {
    const link = document.createElement('a');
    const name = object.type === 'document' ? object.content.text : '';
    link.href = `/api/assets/${String(object.content.assetId)}${name ? '' : '?download'}`;
    link.download = name;
    document.body.append(link); link.click(); link.remove();
  }
  function remove(ids: string[]) { for (const id of ids) editor.remove(id); choose([]); }
  function reverse(direction: 'undo' | 'redo') { choose([]); selectEdge(null); void editor.reverse(direction); }
  function addTypedLink(typed: string) {
    const address = parseLinkUrl(typed);
    if (!address) { setNotice('Enter a web address, such as https://example.com.'); return false; }
    closePicker(); setBoardMode('select'); void addLink(address); return true;
  }
  /** What the object menu and the phone's bar do to objects. */
  const commands: ObjectCommands = {
    edit: id => { choose([id]); startTyping(id); if (phone) phoneView.bringUp(id, true); },
    stopEditing: () => { (document.activeElement as HTMLElement | null)?.blur(); startTyping(null); if (phone && editing) phoneView.bringUp(editing); },
    discuss: (ids, origin = ids[0] ?? null) => { if (ids.length > 1) setDiscussionView({ objectId: origin, selection: ids.filter(id => id !== origin) }); else openDiscussion(origin); },
    rename: setRenaming,
    copy: ids => { lastClip.current = copyObjects(board, ids); pastes.current = 0; document.execCommand('copy'); },
    paste: () => { if (lastClip.current) place(lastClip.current, ++pastes.current); },
    canPaste: !!lastClip.current,
    duplicate: ids => place(copyObjects(board, ids), 1),
    remove,
    arrange: (ids, to) => editor.arrange(ids, to),
    group: ids => { const id = editor.group(ids); if (id) choose([id]); else setNotice('Only objects in the same section or group can be grouped.'); },
    ungroup: id => { editor.ungroup(id); choose([]); },
    restyle: (ids, style) => { for (const id of ids) editor.update(id, 'style', style); },
    open: object => { window.open(String(object.content.url), '_blank', 'noopener,noreferrer'); },
    refresh: object => { void refreshLink(object); },
    download, canDownload: object => object.type !== 'document' || editor.hasSavedDocumentAsset(object),
    gather: () => setPicking(true),
    addTableLine: (object, line) => {
      const cells = readTable(object.content.text);
      editor.editCells(object.id, line === 'row' ? { type: 'insert-row', at: cells.length } : { type: 'insert-column', at: cells[0]?.length ?? 0 });
    },
  };
  /** Opens the menu for objects, keeping a selection the pointer is on, or selecting the object under it. */
  function openObjectMenu(e: { preventDefault(): void; clientX: number; clientY: number; target: EventTarget | null }, id: string) {
    // On a phone a long press in the typed text is for the text.
    if ((phone && id === editing) || !board.objects.some(o => o.id === id)) return;
    e.preventDefault();
    startTyping(null); closePicker();
    const ids = live.includes(id) ? live : gathering ? [...live, id] : [id];
    choose(ids);
    setMenu({ at: { x: e.clientX, y: e.clientY }, target: { type: 'objects', ids, cell: ids.length === 1 ? cellAt(e.target) : undefined, origin: id } });
  }
  useLongPress({ canvas: drawingSurface, active: phone && canSelect, onHold: ({ x, y }, target) => {
    // The body of a section is board to a tap, but a hold there is for the section. So is one on what a debate shows over its section.
    const point = target.matches('.react-flow__pane') && flow.current?.screenToFlowPosition({ x, y });
    const at = target.closest('.react-flow__node')?.getAttribute('data-id'), debate = debates?.find(({ id }) => at === `debate:${id}`);
    const id = point ? sectionAt(board, point) : debate?.sectionId ?? at;
    if (!id || id === editing || !board.objects.some(o => o.id === id)) return false;
    openObjectMenu({ preventDefault: () => undefined, clientX: x, clientY: y, target }, id);
    return true;
  } });
  /** `origin` is the object under the pointer: a discussion of a selection starts there and sends the others as its selection. */
  function objectMenu(ids: string[], cell?: [number, number], origin = ids[0] ?? null) {
    const objects = ids.map(id => board.objects.find(o => o.id === id)).filter((o): o is BoardObject => !!o), single = objects.length === 1 ? objects[0] : undefined;
    const colourable = objects.filter(o => !['text', 'image', 'document', 'group', 'sticker', 'link'].includes(o.type)), byOrder = [...ids].sort((a, b) => board.order.indexOf(a) - board.order.indexOf(b));
    const strokesOnly = colourable.every(o => o.type === 'stroke');
    const run = (action: () => void) => () => { action(); setMenu(null); };
    /** Moves one layer, unless the neighbour it would pass is also being moved: selected objects keep their order among themselves. */
    const step = (id: string, direction: -1 | 1) => {
      const order = editor.getSnapshot().board.order, at = order.indexOf(id) + direction;
      const neighbour = at < 0 ? undefined : order.at(at);
      if (neighbour === undefined || !ids.includes(neighbour)) editor.layer(id, direction);
    };
    const table = single && single.type === 'shape' && shapeKind(single) === 'table' && cell ? readTable(single.content.text) : undefined;
    const name = (actor: string) => <><ParticipantIcon actor={board.participants[actor]}/>{board.participants[actor]?.name ?? 'Someone'}</>;
    return <ObjectMenu onDelete={run(() => remove(ids))}
      actions={<>
        <QuickAction icon="copy" label="Copy" onSelect={run(() => commands.copy(ids))}/>
        <QuickAction icon="paste" label="Paste" disabled={!commands.canPaste} onSelect={run(commands.paste)}/>
        <QuickAction icon="duplicate" label="Duplicate" onSelect={run(() => commands.duplicate(ids))}/>
        {single && <QuickAction icon="pen" label="Rename" onSelect={run(() => setRenaming(single.id))}/>}
        {single && <QuickAction icon="discussion" label="Discuss" onSelect={run(() => openDiscussion(single.id))}/>}
      </>}
      arrange={<>
        <MenuItem onSelect={run(() => editor.arrange(ids, 'front'))}>Bring to front</MenuItem>
        <MenuItem onSelect={run(() => [...byOrder].reverse().forEach(id => step(id, 1)))}>Bring forward</MenuItem>
        <MenuItem onSelect={run(() => byOrder.forEach(id => step(id, -1)))}>Send backward</MenuItem>
        <MenuItem onSelect={run(() => editor.arrange(ids, 'back'))}>Send to back</MenuItem>
      </>}
      info={single && single.revision > 0 && <div className="object-attribution">
          <time dateTime={single.provenance.createdAt} title={new Date(single.provenance.createdAt).toLocaleString()}>Created by {name(single.provenance.createdBy)}</time>
          {(single.provenance.updatedBy !== single.provenance.createdBy || single.provenance.updatedAt !== single.provenance.createdAt) &&
            <time dateTime={single.provenance.updatedAt} title={new Date(single.provenance.updatedAt).toLocaleString()}>Edited by {name(single.provenance.updatedBy)}</time>}
        </div>}
    >
      {phone && <MenuItem onSelect={run(commands.gather)}>Select more</MenuItem>}
      {single && <>
        {single.type === 'link' && <><MenuItem onSelect={run(() => commands.open(single))}>Open link</MenuItem>
          <MenuItem onSelect={run(() => commands.refresh(single))}>Refresh</MenuItem></>}
        {isAssetObjectType(single.type) && <MenuItem disabled={!commands.canDownload(single)}
          onSelect={run(() => download(single))}>Download</MenuItem>}</>}
      {(ids.length > 1 || single?.type === 'group') && <><Separator/>
        {ids.length > 1 && <MenuItem onSelect={run(() => commands.discuss(ids, origin))}>Discuss</MenuItem>}
        {ids.length > 1 && <MenuItem onSelect={run(() => commands.group(ids))}>Group</MenuItem>}
        {single?.type === 'group' && <MenuItem onSelect={run(() => commands.ungroup(single.id))}>Ungroup</MenuItem>}
      </>}
      {single && table && cell && <><Separator/>
        <MenuItem onSelect={run(() => editor.editCells(single.id, { type: 'insert-row', at: cell[0] }))}>Insert row above</MenuItem>
        <MenuItem onSelect={run(() => editor.editCells(single.id, { type: 'insert-row', at: cell[0] + 1 }))}>Insert row below</MenuItem>
        <MenuItem onSelect={run(() => editor.editCells(single.id, { type: 'insert-column', at: cell[1] }))}>Insert column left</MenuItem>
        <MenuItem onSelect={run(() => editor.editCells(single.id, { type: 'insert-column', at: cell[1] + 1 }))}>Insert column right</MenuItem>
        <MenuItem disabled={table.length < 2} onSelect={run(() => editor.editCells(single.id, { type: 'delete-row', at: cell[0] }))}>Delete row</MenuItem>
        <MenuItem disabled={(table[0]?.length ?? 0) < 2} onSelect={run(() => editor.editCells(single.id, { type: 'delete-column', at: cell[1] }))}>Delete column</MenuItem>
      </>}
      {colourable.length > 0 && <><Swatches compact label="Colour" colors={strokesOnly ? STROKES : FILLS} value={single?.style[strokesOnly ? 'stroke' : 'fill']} paint={strokesOnly ? 'outline' : 'fill'}
        onSelect={color => { for (const o of colourable) editor.update(o.id, 'style', o.type === 'stroke' ? { stroke: color } : { fill: color }); }}/>
        {!strokesOnly && <Slider label="Transparency" value={single && isFillTransparency(single.style.fillTransparency) ? single.style.fillTransparency : 0}
          onChange={fillTransparency => { for (const o of colourable) if (o.type !== 'stroke') editor.update(o.id, 'style', { fillTransparency }); }}/>}</>}
    </ObjectMenu>;
  }
  function connectorMenu(id: string) {
    const c = board.connections.find(x => x.id === id); if (!c) return null;
    return <>
      <Choices label="Arrow" options={[['none', 'None'], ['end', 'End'], ['both', 'Both']]} value={c.style.arrow} onSelect={arrow => editor.updateConnection(id, 'style', { arrow })}/>
      <Swatches label="Colour" colors={STROKES} value={c.style.stroke} paint="outline" onSelect={stroke => editor.updateConnection(id, 'style', { stroke })}/>
      <input className="menu-label" aria-label="Label" placeholder="Label" value={c.label} maxLength={1000} onChange={e => editor.updateConnection(id, 'label', e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') setMenu(null); }}/>
      <Separator/>
      <MenuItem danger onSelect={() => { editor.disconnect(id); selectEdge(null); setMenu(null); }}>Delete</MenuItem>
    </>;
  }
  function fit(animate = true) {
    if (!board.objects.length) return;
    const objects = board.objects.map(o => ({ geometry: drawnGeometry(o, editor.absolute(o.id)) }));
    void flow.current?.fitBounds(bounds(objects), { padding: clearOfBars(matchMedia('(max-width: 600px)').matches ? 0.08 : 0.14), duration: animate ? viewportTransition() : 0 });
  }
  /** Given to the canvas only on a phone while selecting: a click handler makes objects catch the pointer, also under the pen. */
  function tapObject(_: unknown, { id }: { id: string }) {
    if (id === editing) return;
    if (gathering) select(live.includes(id) ? live.filter(other => other !== id) : [...live, id]);
    else phoneView.bringUp(id);
  }
  function closeDiscussion() {
    setDiscussionView(null);
    if (phone) requestAnimationFrame(() => document.querySelector<HTMLElement>('.phone-bar [aria-label^="Discuss"]')?.focus());
  }
  /** Where an archived or deleted discussion leads: the board chat, or on a phone the way back. */
  function leaveDiscussion() {
    if (!phone) openDiscussion(null);
    else if (discussionView?.listed) setDiscussionView({ objectId: null, listed: 'open' });
    else closeDiscussion();
  }
  const phoneBar = () => {
    const connector = board.connections.find(c => c.id === edge), hidden = hiddenMessages(board, cleared);
    const counted = selectedObject ? messageCount(board, selectedObject.id, hidden) : live.length ? 0 : board.discussions.flatMap(d => d.messages).filter(m => !hidden.has(m.id)).length;
    return <PhoneBar board={board} selected={live} gathering={gathering} connector={live.length ? undefined : connector} typing={board.objects.find(o => o.id === editing)}
      drawing={mode === 'pen' ? { appearance: pen, onChange: patch => setPen(current => ({ ...current, ...patch })) } : undefined}
      tray={openTray?.of === (edge ?? trayOf(live)) ? openTray.tray : null} onTray={tray => setOpenTray(tray && { tray, of: edge ?? trayOf(live) })}
      count={commentCounts ? counted : 0} fills={FILLS} strokes={STROKES} objects={commands}
      connectors={{ restyle: (id, style) => editor.updateConnection(id, 'style', style), label: (id, label) => editor.updateConnection(id, 'label', label), remove: id => { editor.disconnect(id); selectEdge(null); } }}
      on={{ discussions: () => setDiscussionView({ objectId: null, listed: 'open' }), draw: () => setBoardMode('pen'), stopDrawing: () => setBoardMode('select'), fit: () => fit(),
        undo: () => reverse('undo'), redo: () => reverse('redo'), canUndo: editor.canUndo, canRedo: editor.canRedo, hasRedo: editor.hasRedo,
        add: kind => {
          if (kind !== 'text') { runTool(kind); return; }
          const { x, y } = viewCenter(), { width } = objectSize('text'), height = 60;
          addTextBox({ x: x - width / 2, y: y - height / 2, width, height, rotation: 0 });
        },
        addShape: kind => add('shape', kind), addSticker, addLink: addTypedLink }}/>;
  };
  return <ImageSizeContext.Provider value={imageLoaded}><EditorContext.Provider value={editor}><TypingContext.Provider value={startTyping}><DiscussionContext.Provider value={openDiscussion}><div className={region ? 'app-shell region-view' : phone ? 'app-shell phone' : 'app-shell'}
    onPointerDownCapture={e => { if (!(e.target as Element).closest('.phone-bar, .save-error')) setOpenTray(null); }}>
    <header className="top-bar">
      {phone ? <div className="phone-side"><PhonePlaces title={board.title} mark={brandMark} sections={sectionsToRead(editor)} onSection={id => { choose([]); phoneView.section(id); }} onWhole={() => { choose([]); fit(); }}/></div>
      : <div className="island"><Brand/><span className="island-divider"/><BoardTitle title={board.title} version={titleVersion(board)} onSave={(title, version) => {
        if (version !== titleVersion(editor.getSnapshot().board)) { setNotice('The board name changed. Try again.'); return; }
        editor.setTitle(title); void editor.save();
      }}/></div>}
      <div className={phone ? 'phone-side' : 'island'}>
        {!phone && <PresenceRow board={board} me={me}/>}
        <span className="board-status" role="status" data-state={connected ? saveStatus : 'disconnected'}>{!connected ? 'Disconnected' : saveStatus === 'error' ? 'Not saved' : ''}</span>
        {connected && saveStatus === 'error' && !state.conflict && <button className="bar-retry" onClick={() => void editor.save()}>Retry</button>}
        {phone ? <PhonePeople board={board} me={me} unread={notifications.unread} onMentions={notifications.show} onPreferences={preferencesMenu.show}
          onMe={() => setEditingMe(true)} onError={setNotice}/> : <>
        <ShareButton onError={setNotice}/>
        {notifications.trigger}
        {preferencesMenu.trigger}
        {myself && <button className="bar-me" aria-label={`${myself.name}: edit name and icon`} title={myself.name} onClick={() => setEditingMe(true)}><ParticipantIcon actor={myself}/></button>}</>}
      </div>
      {notifications.list}
      {preferencesMenu.popover}
    </header>
    <main className="board-stage">
    <BoardEffectOverlay/>
    {state.error && connected && <div className="save-error" role="alert"><span>{state.error}</span>{state.conflict && <button onClick={() => location.reload()}>Reload saved board</button>}</div>}
    {!(state.error && connected) && notice && <div className="save-error" role="alert"><span>{notice}</span><button className="icon-button" aria-label="Dismiss" onClick={() => setNotice('')}><Icon name="close"/></button></div>}
    <section ref={surface} className="board-surface" aria-label="Board canvas" onPointerDownCapture={e => {
      if (!(e.target instanceof Element) || !drawingSurface.current?.contains(e.target)) return;
      boardPointers.current.add(e.pointerId);
    }} onKeyDown={e => {
      const id = (e.target as HTMLElement).matches('.react-flow__node') ? (e.target as HTMLElement).dataset['id'] : undefined, o = board.objects.find(x => x.id === id);
      if (isSelecting && pressed(SHORTCUTS.startTyping, e) && o && (o.type === 'section' || canEditObjectTextAt(o, null, objectMediaType(board, o)))) { e.preventDefault(); startTyping(o.id); }
      if (o && pressed(SHORTCUTS.objectMenu, e)) {
        const box = (e.target as HTMLElement).getBoundingClientRect();
        openObjectMenu({ preventDefault: () => e.preventDefault(), clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, target: null }, o.id);
      }
    }} onDragOver={e => { if (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('text/uri-list')) e.preventDefault(); }} onDrop={drop}>
      <ReactFlow<ObjectNode> ref={drawingSurface} tabIndex={-1} nodes={[...nodesFor(board, live, editing, me, cleared, imageSizes, liveLinks).map(node => node.id === objectPulse?.id ? { ...node, data: { ...node.data, pulseKey: objectPulse.key } } : node).map(node => circle.outlined?.includes(node.id) ? { ...node, className: 'circled' } : node), ...debateNodes(board, debates, me, reveal) as unknown as ObjectNode[]]} edges={edgesFor(board, edge)} nodeTypes={flowNodeTypes} proOptions={{ hideAttribution: true }} zIndexMode="manual" onInit={instance => { flow.current = instance; if (region) { const zoom = innerWidth / region.width; void instance.setViewport({ x: -region.x * zoom, y: -region.y * zoom, zoom }); } else if (board.objects.length) requestAnimationFrame(() => { if (phone) phoneView.open(); else fit(false); }); }}
        className={`${mode}-tool${circle.circling ? ' circling' : ''}`} panOnDrag={mode === 'hand' || (phone && canSelect)} zoomOnScroll={wheel === 'zoom'} panOnScroll={wheel === 'pan'} selectionOnDrag={canSelect && !phone} selectionKeyCode={canSelect && !phone ? 'Shift' : null}
        onMoveStart={() => {
          const surface = drawingSurface.current;
          if (!surface) return;
          const links = board.objects.some(o => o.type === 'link'), showing = restLiveViews(surface);
          surface.toggleAttribute('data-moving-links', links);
          spanLinks(surface, links && !showing ? flow.current?.getNodesBounds(flow.current.getNodes()) ?? null : null);
        }}
        onMoveEnd={() => { const surface = drawingSurface.current; if (!surface) return; surface.removeAttribute('data-moving-links'); unspanLinks(surface); wakeLiveViews(surface); }}
        panActivationKeyCode={mode === 'pen' || mode === 'text' ? null : SHORTCUTS.pan.keys[0]} zoomOnDoubleClick={mode !== 'pen' && mode !== 'text' && !phone}
        nodesDraggable={canSelect && !phone} nodesConnectable={canSelect} elementsSelectable={canSelect}
        connectionMode={ConnectionMode.Loose} edgesReconnectable={canSelect} deleteKeyCode={null} multiSelectionKeyCode={['Shift', 'Meta', 'Control']} minZoom={MIN_BOARD_ZOOM} maxZoom={2.5}
        onConnect={c => { if (c.source && c.target && c.source !== c.target) { selectEdge(editor.connect(c.source, c.target, (c.sourceHandle ?? 'right') as Handle, (c.targetHandle ?? 'left') as Handle)); select([]); } }}
        onReconnect={(old, c) => {
          const link = board.connections.find(x => x.id === old.id);
          if (link && c.source && c.target && c.source !== c.target) editor.updateConnection(link.id, 'ends', { source: { ...link.ends.source, objectId: c.source, handle: c.sourceHandle ?? link.ends.source.handle }, target: { ...link.ends.target, objectId: c.target, handle: c.targetHandle ?? link.ends.target.handle } });
        }}
        {...phone && canSelect ? { onNodeClick: tapObject } : {}}
        onNodeDoubleClick={(e, n) => { const o = n.data.object; if (!gathering && (n.type as string) !== 'debate' && isSelecting && canEditObjectTextAt(o, e.target, n.data.mediaType)) commands.edit(o.id); }}
        onEdgeClick={(_, e) => { selectEdge(e.id); select([]); }}
        onNodeContextMenu={(e, n) => openObjectMenu(e, n.id)}
        onSelectionContextMenu={(e, nodes) => { e.preventDefault(); const ids = nodes.map(n => n.id); choose(ids); setMenu({ at: { x: e.clientX, y: e.clientY }, target: { type: 'objects', ids } }); }}
        onEdgeContextMenu={(e, link) => { e.preventDefault(); selectEdge(link.id); select([]); if (!phone) setMenu({ at: { x: e.clientX, y: e.clientY }, target: { type: 'connector', id: link.id } }); }}
        onPaneContextMenu={e => { if (phone) e.preventDefault(); if (!lastClip.current || phone) return; e.preventDefault(); setMenu({ at: { x: e.clientX, y: e.clientY }, target: { type: 'canvas' } }); }}
        onNodeDragStart={() => editor.beginGesture()} onNodeDragStop={(_, __, dragged) => { editor.settle(dragged.map(n => n.id)); editor.endGesture(); }}
        onPaneClick={() => { choose([]); selectEdge(null); }}
        onNodesChange={changes => {
          let next = live;
          for (const c of changes) {
            if (c.type === 'select') { if (!gathering) next = c.selected ? (next.includes(c.id) ? next : [...next, c.id]) : next.filter(id => id !== c.id); }
            else if (c.type === 'position' && c.position) {
              const parent = board.objects.find(o => o.id === c.id)?.parent;
              const position = snapToGrid && c.dragging !== undefined ? snapPosition(c.position, parent ? editor.absolute(parent) : undefined) : c.position;
              editor.update(c.id, 'geometry', { x: position.x, y: position.y });
            }
          }
          if (next.length !== live.length || next.some((id, i) => id !== live[i])) choose(next);
        }}>
        {showGrid && <BoardGrid/>}
        <CircleOverlay circle={circle} surface={drawingSurface} flow={flow}/>
        {mode === 'pen' && <PenDrawing surface={drawingSurface} flow={flow} appearance={pen} onDraw={drawStroke}/>}
        {mode === 'text' && <TextBoxDrawing flow={flow} onDraw={addTextBox} onCancel={() => setBoardMode('select')}/>}
        {!phone && <Controls position="bottom-right" showInteractive={false} showFitView={false}>
          <ControlButton aria-label="Fit board" title="Fit board" onClick={() => fit()}><Icon name="fit"/></ControlButton>
        </Controls>}
      </ReactFlow>
      {phone ? !discussionView && phoneBar() : <><div className="edit-actions" role="toolbar" aria-label="Edit actions">
        <button type="button" aria-label="Undo" title="Undo" disabled={!editor.canUndo} onClick={() => reverse('undo')}><Icon name="undo"/></button>
        <button type="button" aria-label="Redo" title="Redo" disabled={!editor.canRedo} onClick={() => reverse('redo')}><Icon name="redo"/></button>
        <button type="button" aria-label="Delete" title="Delete" disabled={!live.length && !edge} onClick={() => {
          if (live.length) remove(live); else if (edge) { editor.disconnect(edge); selectEdge(null); }
        }}><Icon name="delete"/></button>
      </div>
      <BoardToolbar mode={mode} openPicker={openPicker} onTool={runTool} onClosePicker={closePicker}
        onPickShape={kind => { closePicker(); setBoardMode('select'); add('shape', kind); }}
        onPickSticker={emoji => { closePicker(); setBoardMode('select'); addSticker(emoji); }}
        onAddLink={addTypedLink}/>
      {!menu && !openPicker && <>
        <div className="tool-options" data-text-formatting-for={formattingText?.id} onBlur={event => {
          if (!formattingText) return;
          const next = event.relatedTarget as HTMLElement | null;
          if (!event.currentTarget.contains(next) && next?.closest('.react-flow__node')?.getAttribute('data-id') !== formattingText.id) startTyping(null);
        }}>
          {mode === 'pen' && <PenFormatting appearance={pen} onChange={patch => setPen(current => ({ ...current, ...patch }))}/>}
          {isSelecting && selectedStroke && <PenFormatting appearance={strokeAppearance(selectedStroke.style)}
            onChange={patch => editor.update(selectedStroke.id, 'style', patch)}/>}
          {isSelecting && selectedFill && <ToolColorSwatches colors={TOOL_FILLS} label="Fill" paint="fill" value={selectedFill.style.fill}
            onSelect={fill => editor.update(selectedFill.id, 'style', { fill })}/>}
          {formattingText && <TextFormatting object={formattingText} onChange={style => editor.update(formattingText.id, 'style', style)}/>}
        </div>
        {mode === 'text' && <TextBoxFormatting style={textStyle} drawing onChange={patch => setTextStyle(current => ({ ...current, ...patch }))}/>}
        {isSelecting && textObject?.type === 'text' && <TextBoxFormatting style={textObject.style} editing={editing === textObject.id}
          onChange={style => editor.update(textObject.id, 'style', style)}/>}
      </>}</>}
      <input ref={picker} type="file" hidden multiple accept={[...Object.keys(ASSET_TYPES), '.md', '.markdown', '.html', '.htm'].join(',')} onChange={e => {
        const files = [...e.target.files ?? []].filter(isBoardFile); e.target.value = '';
        if (files.length) { setBoardMode('select'); void addFiles(files); }
      }}/>
      {renaming && board.objects.some(o => o.id === renaming) && <ObjectRename key={renaming} object={board.objects.find(o => o.id === renaming)!} onClose={() => setRenaming(null)} onSave={value => { editor.update(renaming, 'name', value); setRenaming(null); }}/>}
      {discussionView && !openGone && <DiscussionPanel phone={phone} listed={discussionView.listed} onList={() => setDiscussionView({ objectId: null, listed: 'open' })} compact={compactDiscussions} onCompact={setCompactDiscussions}
        onOpen={objectId => {
          openDiscussion(objectId);
          if (objectId && board.objects.some(o => o.id === objectId)) choose([objectId]);
        }}
        onRename={() => setRenaming(discussionView.objectId)} board={board} me={me} joined={!!myself} objectId={discussionView.objectId} name={originName}
        onPreviewObject={pulseObject} onFollowObject={followObject}
        requestId={discussionView.requestId} revealKey={discussionView.revealKey} onClose={closeDiscussion} onSend={(text, replyTo, composed) => {
          const command = text.trim().toLowerCase();
          if (command === '/celebrate' || command === '/rain') { void triggerEffect(board.id, command === '/rain' ? 'rain' : 'confetti'); return; }
          const area = composed ? circle.area : undefined;
          editor.post(discussionView.objectId, text, discussionView.selection ?? [], replyTo, area);
          if (area) circle.remove();
        }}
        onReact={(id, emoji, active) => editor.react(id, emoji, me, active)}
        onArchive={archived => { editor.archive(discussionView.objectId!, archived); if (archived) leaveDiscussion(); }}
        onDelete={() => { circle.remove(); editor.deleteDiscussion(discussionView.objectId!); leaveDiscussion(); }}
        onCreateFolder={name => editor.createFolder(name)} onRenameFolder={(id, name) => editor.renameFolder(id, name)}
        onDeleteFolder={id => editor.deleteFolder(id)} onMove={(objectId, folderId) => editor.moveToFolder(objectId, folderId)}
        circle={{ circling: circle.circling, onToggle: toggleCircle, onShow: showArea, showing: !!circle.shown,
          area: circle.area, label: circle.area && areaLabel(board, circle.area), onRemove: circle.remove }}
        cleared={cleared} onClear={async ids => { await clearMessages(ids); setDiscussionView(view => view ? { ...view, requestId: undefined } : view); }}
        onResolve={(key, choice) => editor.resolve(key, choice)}
        onReveal={id => { if (phone) setDiscussionView(null); reveal(id); }}/>}
      {menu && <ContextMenu at={menu.at} label={menu.target.type === 'connector' ? 'Connector' : menu.target.type === 'canvas' ? 'Canvas' : 'Objects'} onClose={() => setMenu(null)}>
        {menu.target.type === 'objects' ? objectMenu(menu.target.ids, menu.target.cell, menu.target.origin) : menu.target.type === 'connector' ? connectorMenu(menu.target.id) :
          <MenuItem onSelect={() => { if (lastClip.current) place(lastClip.current, ++pastes.current); setMenu(null); }}>Paste</MenuItem>}
      </ContextMenu>}
    </section>
  </main>{preferencesMenu.overlays}{!myself && <JoinMenu board={board} me={me} host={host} onJoin={(name, icon) => editor.join(me, name, icon)}/>}
    {myself && editingMe && <JoinMenu board={board} me={me} host={host} onCancel={() => setEditingMe(false)} onJoin={async (name, icon) => {
      if (name !== myself.name || icon !== myself.icon) await editor.join(me, name, icon);
      setEditingMe(false);
    }}/>}<ShortcutsList/></div></DiscussionContext.Provider></TypingContext.Provider></EditorContext.Provider></ImageSizeContext.Provider>;
}
unlockMentionSound();
const root = createRoot(document.getElementById('root')!);
root.render(<div className="app-shell"><header className="top-bar"><div className="island"><Brand/></div></header><main className="board-stage board-loading"><span className="board-status" role="status">Opening…</span></main></div>);
const opening = 'Could not open the board. Check that the FRAMES host is running, then retry.';
Promise.all([
  fetch('/api/board').then(async response => { if (!response.ok) throw new Error(opening); announceAgents(response.headers.get('X-Frames-Agents')); announcePast(response.headers.get('X-Frames-Past')); announceOnline(response.headers.get('X-Frames-Online')); return parseBoard(await response.text()); }),
  fetch('/api/me').then(async response => { if (!response.ok) throw new Error(opening); return await response.json() as { id: string | null; host: boolean }; }),
  fetch('/api/cleared').then(async response => { if (!response.ok) throw new Error(opening); return await response.json() as string[]; }),
  fetch('/api/read-mentions').then(async response => { if (!response.ok) throw new Error(opening); return await response.json() as string[]; }),
]).then(([board, { id: me, host }, cleared, read]) => me === null
  ? root.render(<div className="app-shell"><header className="top-bar"><div className="island"><Brand/></div></header><main className="board-stage board-loading"><div className="save-error" role="alert">Enable cookies to open this board.<button onClick={() => location.reload()}>Retry</button></div></main></div>)
  : root.render(<App editor={new Editor(board)} me={me} host={host} savedCleared={cleared} savedRead={read}/>))
  .catch(error => root.render(<div className="app-shell"><header className="top-bar"><div className="island"><Brand/></div></header><main className="board-stage board-loading"><div className="save-error" role="alert">{String(error.message)}<button onClick={() => location.reload()}>Retry</button></div></main></div>));

function ObjectRename({ object, onClose, onSave }: { object: BoardObject; onClose: () => void; onSave: (name: string) => void }) {
 const openedAt = useRef(versionOf(object, 'name'));
 const [error, setError] = useState('');
 const [value, setValue] = useState(object.name ?? ''), dialog = useRef<HTMLDialogElement>(null);
 useEffect(() => { const trigger = document.activeElement as HTMLElement | null; dialog.current?.showModal(); return () => trigger?.focus(); }, []);
 // Close the modal before it unmounts, so it never lingers in the top layer.
 const close = () => { dialog.current?.close(); onClose(); };
 return <dialog ref={dialog} aria-label="Rename object" onCancel={e => { e.preventDefault(); close(); }}><form className="rename-object" onPointerDown={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); if (versionOf(object, 'name') !== openedAt.current) { setError('This name has newer changes. Close and reopen Rename.'); return; } dialog.current?.close(); onSave(value.trim()); }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
 <input autoFocus aria-label="Object name" maxLength={120} value={value} onChange={e => setValue(e.target.value)} onFocus={e => e.currentTarget.select()}/>
 <button type="button" onClick={close}>Cancel</button><button className="primary" type="submit">Save</button>{error && <p role="alert">{error}</p>}
 </form></dialog>;
}
