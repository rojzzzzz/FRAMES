import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useReactFlow } from '@xyflow/react';
import type { BoardObject, Geometry } from '../domain/board';
import { linkEmbedUrl, linkOpenUrl, youtubeLink } from '../domain/link-embed';
import { isLinkPreview, linkHost, linkKind, type LinkKind, type LinkPreview, type LinkPreviewResult } from '../domain/link';
import { assetUrl } from './board-assets';
import { resizeGeometry } from './geometry';
import { Icon } from './icon';
import { browserStorage, clampLiveSize, readLiveSize, writeLiveSize, type LiveSize } from './link-live-size';

/** Asks the host to fetch a link's preview. It answers a card even when the page could not be read. */
export async function requestLinkPreview(address: string, boardId: string): Promise<LinkPreviewResult> {
  const response = await fetch('/api/link-preview', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Frames-Board': boardId },
    body: JSON.stringify({ url: address }), signal: AbortSignal.timeout(30000) });
  const body = await response.json().catch(() => ({})) as LinkPreviewResult & { error?: unknown };
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : 'The link could not be added. Try again.');
  return body;
}

/** The toolbar's Link button and, while open, the panel above it that takes an address. */
export function LinkTool({ trigger, open, onClose, onAdd }: { trigger: ReactNode; open: boolean; onClose: () => void; onAdd: (typed: string) => boolean }) {
  const tool = useRef<HTMLDivElement>(null), [typed, setTyped] = useState('');
  const restoreFocus = () => tool.current?.querySelector('button')?.focus();
  useEffect(() => {
    if (!open) { setTyped(''); return; }
    const outside = (e: PointerEvent) => { if (!tool.current?.contains(e.target as Element)) onClose(); };
    document.addEventListener('pointerdown', outside, true); return () => document.removeEventListener('pointerdown', outside, true);
  }, [open, onClose]);
  function submit(e: FormEvent) {
    e.preventDefault();
    const text = typed.trim();
    if (!text) return;
    // An address that is not a web address leaves the panel open so it can be corrected.
    if (onAdd(text)) restoreFocus();
  }
  function keys(e: ReactKeyboardEvent<HTMLElement>) { if (e.key === 'Escape') { e.stopPropagation(); onClose(); restoreFocus(); } }
  return <div ref={tool}>
    {trigger}
    {open && <form className="link-panel" role="dialog" aria-label="Add link" noValidate onSubmit={submit} onKeyDown={keys}>
      <input type="url" aria-label="Link" placeholder="https://" autoFocus autoComplete="off" spellCheck={false} value={typed} onChange={e => setTyped(e.target.value)}/>
      <button type="submit" className="primary" disabled={!typed.trim()}>Add</button>
    </form>}
  </div>;
}

const ART_COLORS = { doc: ['#4285f4', '#a1c2fa'], sheet: ['#0f9d58', '#87ceac'], slides: ['#f4b400', '#fad87a'] } as const;
/** Retry transient failures when loading a registered picture. */
function SavedImage({ assetId, className }: { assetId: string; className?: string }) {
  const [attempt, setAttempt] = useState(0);
  return <img className={className} src={attempt ? `${assetUrl(assetId)}?retry=${attempt}` : assetUrl(assetId)} alt="" draggable={false}
    onLoad={e => { e.currentTarget.dataset['loaded'] = ''; }}
    onError={e => { delete e.currentTarget.dataset['loaded']; if (attempt < 6) setTimeout(() => setAttempt(attempt + 1), 400 * (attempt + 1)); }}/>;
}
/** The page graphic of a document that needs sign-in. */
function DocumentArt({ art, size = 64 }: { art: 'doc' | 'sheet' | 'slides'; size?: number }) {
  const [body, fold] = ART_COLORS[art];
  return <svg width={size * 52 / 64} height={size} viewBox="0 0 52 64" aria-hidden="true">
    <path d="M4 0h32l16 16v44a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4z" fill={body}/><path d="M36 0v12a4 4 0 0 0 4 4h12z" fill={fold}/>
    <path d={art === 'sheet' ? 'M12 28h28M12 38h28M12 48h28M26 28v20' : art === 'slides' ? 'M12 30h28v18H12z' : 'M12 30h28M12 38h28M12 46h18'} stroke="#fff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
  </svg>;
}
const Lock = () => <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" fill="none" stroke="currentColor" strokeWidth="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" strokeWidth="2"/></svg>;
const CLOUD = [[62, 80, 38], [112, 56, 46], [178, 44, 54], [248, 54, 48], [306, 76, 38], [340, 94, 24], [30, 98, 22]] as const;
/** The cloud the card rests on: still at rest, settling as the card rises. */
function Cloud() {
  const id = useId();
  return <svg className="link-cloud" viewBox="0 0 380 130" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <radialGradient id={`${id}g`} cx="50%" cy="35%" r="70%"><stop offset="0" style={{ stopColor: 'var(--puff)' }}/><stop offset=".75" style={{ stopColor: 'var(--puff)' }}/><stop offset="1" style={{ stopColor: 'var(--puff-edge)' }}/></radialGradient>
      <filter id={`${id}f`} x="-10%" y="-20%" width="120%" height="150%"><feDropShadow dx="0" dy="6" stdDeviation="6" style={{ floodColor: 'var(--glow)' }}/></filter>
    </defs>
    <g fill={`url(#${id}g)`} filter={`url(#${id}f)`}>{CLOUD.map(([cx, cy, r]) => <circle key={cx} cx={cx} cy={cy} r={r}/>)}<rect x="30" y="80" width="320" height="38" rx="19"/></g>
  </svg>;
}

function Favicon({ icon, kind, site }: { icon: string | undefined; kind: LinkKind | undefined; site: string }) {
  if (icon) return <SavedImage key={icon} className="link-fav" assetId={icon}/>;
  if (kind && kind.art !== 'generic') return <span className="link-fav"><DocumentArt art={kind.art} size={16}/></span>;
  return <span className="link-fav is-letter" aria-hidden="true">{site.slice(0, 1).toUpperCase()}</span>;
}

const External = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/></svg>;
const Play = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>;

function YouTubeMark() {
  return <svg width="18" height="13" viewBox="0 0 18 13" role="img" aria-label="YouTube">
    <rect fill="var(--youtube-red)" width="18" height="13" rx="3.6"/><path fill="white" d="M7.2 3.5v6l5.2-3z"/>
  </svg>;
}

function YouTubeInfo({ title, channel, address, actions }: { title: string; channel: string | undefined; address: string; actions?: ReactNode }) {
  return <div className="youtube-info">
    <div className="youtube-text"><strong title={title}>{title}</strong><div className="youtube-byline"><YouTubeMark/>{channel && <span title={channel}>{channel}</span>}</div></div>
    {actions}
    <a draggable={false} className="youtube-action nodrag nopan" href={address} target="_blank" rel="noopener noreferrer" aria-label="Open on YouTube" title="Open on YouTube"
      onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 18 18 6M7 6h11v11"/></svg>
    </a>
  </div>;
}

function VideoDuration({ seconds }: { seconds: number }) {
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return <time dateTime={`PT${seconds}S`}>{hours ? `${hours}:${pad(minutes)}` : minutes}:{pad(seconds % 60)}</time>;
}

/** Use the board's geometry for both layouts, so selection, connectors and other viewers see the same bounds. */
function YouTubeLayout({ compact, geometry, onResize }: { compact: boolean; geometry: Geometry; onResize: (geometry: Geometry) => void }) {
  const action = compact ? 'Expand view' : 'Compact view';
  function toggle() {
    const width = Math.max(160, geometry.width + (compact ? -42 : 42));
    const height = compact ? Math.round(width * 9 / 16 + 67) : Math.max(49, Math.round(width * 82 / 374));
    const dx = width - geometry.width, dy = height - geometry.height, angle = geometry.rotation * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    onResize(resizeGeometry(geometry, dx * cos - dy * sin, dx * sin + dy * cos, 1, 1));
  }
  return <button type="button" className="youtube-action nodrag nopan" aria-label={action} title={action}
    onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); toggle(); }}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={compact ? 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6' : 'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6'}/>
    </svg>
  </button>;
}

/** The provider's own embed, loaded in this browser only and signed in as this viewer. The board never learns it is open. */
function LiveView({ object, boardId, embed, title, favicon, still, onClose, youtube }: {
  object: BoardObject; boardId: string; embed: string; title: string; favicon: ReactNode; still: string | undefined; onClose: () => void;
  youtube?: { watch: string; channel: string | undefined };
}) {
  const flow = useReactFlow(), [size, setSize] = useState<LiveSize>(() => readLiveSize(browserStorage, boardId, object.id, youtube ? { width: 496, height: 279 } : undefined));
  const gesture = useRef<{ x: number; y: number; start: LiveSize; zoom: number } | null>(null);
  function resize(next: LiveSize) { const clamped = clampLiveSize(next); setSize(clamped); return clamped; }
  function end(e: ReactPointerEvent<HTMLButtonElement>) {
    if (!gesture.current) return;
    gesture.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    writeLiveSize(browserStorage, boardId, object.id, size);
  }
  const close = <button type="button" className={`${youtube ? 'youtube-action' : 'link-live-close'} nodrag nopan`} aria-label="Close live view" title="Close live view" autoFocus
    onPointerDown={e => e.stopPropagation()} onClick={onClose}><Icon name="close"/></button>;
  return <div className={`link-card is-live${youtube ? ' youtube-card' : ''}`} style={{ width: size.width, height: youtube ? undefined : 40 + size.height }}>
    <div className="link-lift"><div className="link-face link-live">
      {!youtube && <div className="link-live-bar"><span className="link-live-dot" aria-hidden="true"/>{favicon}<strong>{title}</strong>{close}</div>}
      <div className="link-live-embed nodrag nopan nowheel" style={youtube ? { flexBasis: size.height } : undefined}>
        {still && <SavedImage className="link-live-still" assetId={still}/>}
        <iframe src={embed} title={`${title}, live`} referrerPolicy="strict-origin-when-cross-origin" allowFullScreen
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write"/>
        <button type="button" className="link-live-resize nodrag nopan" aria-label="Resize live view"
          onPointerDown={e => {
            e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId);
            gesture.current = { x: e.clientX, y: e.clientY, start: size, zoom: flow.getZoom() };
          }}
          onPointerMove={e => { const g = gesture.current; if (g) resize({ width: g.start.width + (e.clientX - g.x) / g.zoom, height: g.start.height + (e.clientY - g.y) / g.zoom }); }}
          onKeyDown={e => {
            const step = e.shiftKey ? 100 : 20, by = { ArrowRight: [step, 0], ArrowLeft: [-step, 0], ArrowDown: [0, step], ArrowUp: [0, -step] }[e.key];
            if (!by) return;
            e.preventDefault(); e.stopPropagation();
            writeLiveSize(browserStorage, boardId, object.id, resize({ width: size.width + by[0]!, height: size.height + by[1]! }));
          }}
          onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}/>
      </div>
      {youtube && <YouTubeInfo title={title} channel={youtube.channel} address={youtube.watch} actions={close}/>}
    </div></div>
    {!youtube && <><Cloud/><div className="link-ground"/></>}
  </div>;
}

/** A link card: the saved preview on a cloud. The host fetched it once; nobody's browser fetches the page. */
export function LinkBody({ object, boardId, hasSavedAsset, onResize }: {
  object: BoardObject; boardId: string; hasSavedAsset: (id: string) => boolean; onResize: (geometry: Geometry) => void;
}) {
  const [live, setLive] = useState(false), opener = useRef<HTMLButtonElement>(null), closed = useRef(false);
  // Close puts focus back on the button that opened the live view.
  useEffect(() => { if (!live && closed.current) { closed.current = false; opener.current?.focus(); } }, [live]);
  const address = typeof object.content.url === 'string' ? object.content.url : '', saved: unknown = object.content.preview;
  const preview: LinkPreview = isLinkPreview(saved) ? saved : { status: 'unavailable', site: linkHost(address) };
  const youtube = youtubeLink(address);
  const kind = linkKind(address), title = object.content.text || preview.site, embed = youtube?.embed ?? linkEmbedUrl(address), tab = linkOpenUrl(address);
  const still = preview.image && hasSavedAsset(preview.image) ? preview.image : undefined;
  const close = () => { closed.current = true; setLive(false); };
  if (youtube) {
    const videoTitle = object.content.text && object.content.text !== linkHost(address) && object.content.text !== address ? object.content.text : 'YouTube video';
    if (live) return <LiveView object={object} boardId={boardId} embed={`${youtube.embed}${youtube.embed.includes('?') ? '&' : '?'}autoplay=1`} title={videoTitle}
      onClose={close} favicon={null} still={still} youtube={{ watch: youtube.watch, channel: preview.channel }}/>;
    const { width, height } = object.geometry, compact = width >= height * 2.5;
    return <div className="link-card youtube-card" data-status={preview.status} data-compact={compact || undefined}>
      <div className="link-lift"><div className="link-face">
        <div className="youtube-media"><div className="youtube-poster">
          {still && <SavedImage key={still} className="youtube-thumbnail" assetId={still}/>}
          <button ref={opener} className="youtube-play nodrag nopan" type="button" aria-label="Play on the board"
            onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); setLive(true); }}><span aria-hidden="true"/></button>
          {preview.durationSeconds && <VideoDuration seconds={preview.durationSeconds}/>}
        </div></div>
        <YouTubeInfo title={videoTitle} channel={preview.channel} address={youtube.watch}
          actions={<YouTubeLayout compact={compact} geometry={object.geometry} onResize={onResize}/>}/>
      </div></div>
    </div>;
  }
  const favicon = <Favicon icon={preview.icon && hasSavedAsset(preview.icon) ? preview.icon : undefined} kind={kind} site={preview.site}/>;
  const art: ReactNode = preview.image ? hasSavedAsset(preview.image) && <SavedImage key={preview.image} assetId={preview.image}/>
    : kind && kind.art !== 'generic' && preview.status !== 'unavailable' ? <DocumentArt art={kind.art}/> : <Icon name="link"/>;
  if (live && embed) return <LiveView object={object} boardId={boardId} embed={embed} title={title} onClose={close} favicon={favicon} still={still}/>;
  return <div className="link-card" data-status={preview.status}>
    <div className="link-lift"><div className="link-face">
      <div className={`link-art${preview.image ? ' has-image' : kind && kind.art !== 'generic' && preview.status !== 'unavailable' ? ' is-document' : ' is-plain'}`}>
        {art}
        {preview.status === 'sign-in' && <span className="link-badge" role="img" aria-label="Needs sign-in"><Lock/></span>}
      </div>
      <div className="link-body">
        <strong className="link-title">{title}</strong>
        {preview.status === 'ready' && preview.description && <p className="link-description">{preview.description}</p>}
        {preview.status === 'unavailable' && <span className="link-url">{address}</span>}
        {(preview.status !== 'unavailable' || embed || tab) && <div className="link-row">
          {preview.status !== 'unavailable' && <span className="link-site">{favicon}<span>{preview.site}</span></span>}
          {embed && <button ref={opener} type="button" className="primary link-open-live nodrag nopan" onPointerDown={e => e.stopPropagation()} onClick={() => setLive(true)}><Play/>Open live</button>}
          {tab && <button type="button" className="primary link-open-live nodrag nopan" onPointerDown={e => e.stopPropagation()} onClick={() => window.open(tab, '_blank', 'noopener,noreferrer')}><External/>Open</button>}
        </div>}
      </div>
    </div></div>
    <Cloud/><div className="link-ground"/>
  </div>;
}
