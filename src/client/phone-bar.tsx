import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ACTION_LABELS, LANGUAGES, type ObjectAction } from '../domain/object-actions';
import { isAssetObjectType, isFillTransparency, isTextSize, MARKDOWN_TYPE, shapeKind, type Board, type BoardObject, type Connection, type ObjectStyle, type ShapeKind } from '../domain/board';
import { SHAPE_OPTIONS, STICKER_PICKER } from './board-toolbar';
import { Icon, type IconName } from './icon';
import { Slider } from './menu';
import { askAgent, useAskable } from './object-actions';
import { objectMediaType } from './board-assets';
import { ParticipantIcon } from './participant-icon';
import { penColors, type StrokeAppearance } from './pen';
import { hasEditableText, TEXT_COLORS } from './text-formatting';
import { boardPaint } from './theme';

/** What a finger can do to the objects selected on the board; the object menu runs the same ones. */
export type ObjectCommands = {
  edit: (id: string) => void; stopEditing: () => void; discuss: (ids: string[], origin?: string | null) => void; rename: (id: string) => void;
  copy: (ids: string[]) => void; paste: () => void; canPaste: boolean; duplicate: (ids: string[]) => void; remove: (ids: string[]) => void;
  arrange: (ids: string[], to: 'front' | 'back') => void; group: (ids: string[]) => void; ungroup: (id: string) => void;
  restyle: (ids: string[], style: Partial<ObjectStyle>) => void;
  open: (object: BoardObject) => void; refresh: (object: BoardObject) => void; download: (object: BoardObject) => void; canDownload: (object: BoardObject) => boolean;
  addTableLine: (object: BoardObject, line: 'row' | 'column') => void;
  /** Lets taps add objects to the selection, and take them out, until a tap on the board. */
  gather: () => void;
};
export type BoardCommands = {
  discussions: () => void; draw: () => void; stopDrawing: () => void; fit: () => void;
  undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean; hasRedo: boolean;
  add: (kind: 'note' | 'text' | 'section' | 'file') => void; addShape: (kind: ShapeKind) => void; addSticker: (emoji: string) => void; addLink: (typed: string) => boolean;
};
export type ConnectorCommands = { restyle: (id: string, style: Partial<Connection['style']>) => void; label: (id: string, label: string) => void; remove: (id: string) => void };
type Palette = readonly (readonly [color: string, name: string])[];
/** The choices open above the bar. */
export type PhoneTray = 'add' | 'shape' | 'sticker' | 'link' | 'color' | 'ask' | 'translate' | 'more' | 'arrow' | 'label';

/** What the board calls text sizes on a phone; the second of each is the size a new object starts with. */
const TEXT_SIZES = [['Small', 'S'], ['Medium', 'M'], ['Large', 'L'], ['Extra large', 'XL']] as const;
const SIZES_BY_KIND = { text: [16, 24, 32, 48], small: [12, 15, 18, 24], body: [15, 18, 24, 32] } as const;
const sizesOf = (object: BoardObject) => SIZES_BY_KIND[object.type === 'text' ? 'text' : object.type === 'section' || (object.type === 'shape' && shapeKind(object) === 'table') ? 'small' : 'body'];
const ASK_ICONS: Record<ObjectAction, string> = { shorten: '✂️', research: '🔍', draw: '🎨', translate: '🌐', explain: '💡' };
const HAS_NO_FILL = ['image', 'document', 'group', 'sticker', 'link'];

function Tool({ icon, label, count, expanded, disabled, onSelect }: { icon: IconName; label: string; count?: number; expanded?: boolean; disabled?: boolean; onSelect: () => void }) {
  return <button type="button" className="phone-tool" aria-label={count ? `${label}, ${count} ${count === 1 ? 'message' : 'messages'}` : label} aria-expanded={expanded} disabled={disabled} onClick={onSelect}>
    <Icon name={icon}/><span>{label}</span>{!!count && <b className="phone-count" aria-hidden="true">{count > 99 ? '99+' : count}</b>}
  </button>;
}
function Choice({ icon, label, danger, disabled, onSelect }: { icon: ReactNode; label: string; danger?: boolean; disabled?: boolean; onSelect: () => void }) {
  return <button type="button" className={`phone-choice${danger ? ' danger' : ''}`} disabled={disabled} onClick={onSelect}>{icon}{label}</button>;
}
const Done = ({ onSelect }: { onSelect: () => void }) => <button type="button" className="phone-go" aria-label="Done" onClick={onSelect}><Icon name="check"/></button>;
function Colors({ colors, paint, value, onSelect, custom }: { colors: Palette; paint: 'fill' | 'outline' | 'ink'; value: string | undefined; onSelect: (color: string) => void; custom?: boolean }) {
  const current = value?.toLowerCase(), own = current && /^#[0-9a-f]{6}$/.test(current) && !colors.some(([color]) => color === current) ? current : undefined;
  return <>
    {colors.map(([color, name]) => <button key={color} type="button" className="phone-color" aria-label={name} aria-pressed={current === color} onClick={() => onSelect(color)}>
      <span className="phone-swatch" style={{ backgroundColor: boardPaint(color, paint) }}/></button>)}
    {custom && <label className="phone-color" data-selected={own ? '' : undefined}><span className="phone-swatch" style={own ? { backgroundColor: boardPaint(own, paint) } : undefined}>{!own && <Icon name="plus"/>}</span>
      <input type="color" aria-label="Custom color" value={current && /^#[0-9a-f]{6}$/.test(current) ? current : '#ffffff'} onChange={e => onSelect(e.currentTarget.value)}/></label>}
  </>;
}
/** One line to type in, with its button and the way back. */
function Entry({ label, action, initial = '', url, onBack, onSubmit }: { label: string; action: string; initial?: string; url?: boolean; onBack: () => void; onSubmit: (text: string) => void }) {
  const [typed, setTyped] = useState(initial);
  return <form className="phone-tray phone-entry" noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(typed.trim()); }}>
    <Back onSelect={onBack}/>
    <input type={url ? 'url' : 'text'} aria-label={label} placeholder={url ? 'https://' : label} autoFocus autoComplete="off" spellCheck={!url} maxLength={1000} value={typed} onChange={e => setTyped(e.target.value)}/>
    <button type="submit" className="phone-go" aria-label={action} disabled={!!url && !typed.trim()}><Icon name="check"/></button>
  </form>;
}
const Back = ({ onSelect }: { onSelect: () => void }) => <button type="button" className="phone-back" aria-label="Back" onClick={onSelect}><Icon name="back"/></button>;

/** The board's one toolbar on a phone. It holds the board's tools, or the actions of what is selected, typed in or drawn; its choices open above it. */
export function PhoneBar({ board, selected, gathering, connector, typing, drawing, tray, onTray, count, fills, strokes, on, objects, connectors }: {
  board: Board; selected: string[]; gathering: boolean; connector: Connection | undefined; typing: BoardObject | undefined;
  drawing: { appearance: StrokeAppearance; onChange: (patch: Partial<StrokeAppearance>) => void } | undefined;
  tray: PhoneTray | null; onTray: (tray: PhoneTray | null) => void;
  /** The messages in the object's discussion, or with nothing selected in all of them. */
  count: number; fills: Palette; strokes: Palette; on: BoardCommands; objects: ObjectCommands; connectors: ConnectorCommands;
}) {
  const chosen = selected.flatMap(id => board.objects.find(o => o.id === id) ?? []), single = chosen.length === 1 ? chosen[0] : undefined;
  const { options, agents } = useAskable(single, single && objectMediaType(board, single));
  const [agentId, setAgent] = useState<string>(), agent = agents.find(actor => actor.id === agentId) ?? agents[0];
  const toggle = (name: PhoneTray) => {
    if (!tray) opener.current = document.activeElement?.closest('.phone-tools button') ?? null;
    onTray(tray === name ? null : name);
  };
  /** The tool the keyboard opened the choices with. A finger leaves no focus to return. */
  const opener = useRef<Element | null>(null), shell = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const lost = document.activeElement === document.body;
    if (tray && lost && opener.current) shell.current?.querySelector<HTMLElement>('.phone-tray button')?.focus();
    if (tray) return;
    const from = opener.current;
    opener.current = null;
    if (lost && from instanceof HTMLElement && from.isConnected) from.focus();
  }, [tray]);
  /** Runs a choice and puts the choices away. */
  const run = (action: () => void) => () => { onTray(null); action(); };
  const bar = (name: string, tools: ReactNode, choices?: ReactNode) =>
    // Taking the press keeps the text field focused, so the keyboard stays up while a size is chosen.
    <div ref={shell} className="phone-bar" role="toolbar" onKeyDown={e => { if (tray && e.key === 'Escape') { e.stopPropagation(); (e.target as HTMLElement).blur(); onTray(null); } }}
      aria-label={name} data-text-formatting-for={typing?.id} onMouseDown={e => { if (!(e.target as Element).closest('input')) e.preventDefault(); }}>
      {choices}<div className="phone-tools">{tools}</div>
    </div>;

  if (drawing) return bar('Drawing tools', <>
    <Colors colors={penColors.slice(0, 4)} paint="outline" value={drawing.appearance.stroke} onSelect={stroke => drawing.onChange({ stroke })}/>
    <button type="button" className="phone-tool" aria-label="Undo" disabled={!on.canUndo} onClick={on.undo}><Icon name="undo"/></button>
    <Done onSelect={on.stopDrawing}/>
  </>);

  if (typing) {
    const sizes = sizesOf(typing), size = isTextSize(typing.style.textSize) ? typing.style.textSize : sizes[1];
    return bar('Text tools', <>
      {hasEditableText(typing) && TEXT_SIZES.map(([name, letter], i) => <button key={name} type="button" className="phone-size" aria-label={name} aria-pressed={size === sizes[i]}
        onClick={() => objects.restyle([typing.id], { textSize: sizes[i]! })}>{letter}</button>)}
      <Done onSelect={objects.stopEditing}/>
    </>);
  }

  if (connector) {
    const { style } = connector;
    return bar('Connector tools', <>
      <Tool icon="text" label="Label" expanded={tray === 'label'} onSelect={() => toggle('label')}/>
      <Tool icon="color" label="Color" expanded={tray === 'color'} onSelect={() => toggle('color')}/>
      <Tool icon="forward" label="Arrow" expanded={tray === 'arrow'} onSelect={() => toggle('arrow')}/>
      <Tool icon="delete" label="Delete" onSelect={() => connectors.remove(connector.id)}/>
    </>, tray === 'color' ? <div className="phone-tray phone-colors" role="group" aria-label="Color"><Colors custom colors={strokes} paint="outline" value={style.stroke} onSelect={stroke => connectors.restyle(connector.id, { stroke })}/></div>
      : tray === 'arrow' ? <div className="phone-tray phone-pick" role="group" aria-label="Arrow">{([['none', 'None'], ['end', 'End'], ['both', 'Both']] as const).map(([arrow, name]) =>
        <button key={arrow} type="button" aria-pressed={style.arrow === arrow} onClick={() => connectors.restyle(connector.id, { arrow })}>{name}</button>)}</div>
      : tray === 'label' && <Entry label="Label" action="Save label" initial={connector.label} onBack={() => onTray(null)} onSubmit={label => { onTray(null); connectors.label(connector.id, label); }}/>);
  }

  if (chosen.length) {
    const texts = chosen.every(o => o.type === 'text'), drawn = chosen.every(o => o.type === 'stroke');
    const colorable = chosen.filter(o => !HAS_NO_FILL.includes(o.type) && (texts || o.type !== 'text')), ids = colorable.map(o => o.id);
    const field = texts ? 'color' : 'fill', first = colorable[0];
    const editable = single && (single.type === 'document' ? objectMediaType(board, single) === MARKDOWN_TYPE : hasEditableText(single));
    const table = single?.type === 'shape' && shapeKind(single) === 'table' ? single : undefined;
    const ask = (action: ObjectAction, language?: string) => run(() => { if (single && agent) askAgent(single.id, action, agent.name, language); });
    return bar('Object tools', <>
      {editable && <Tool icon="text" label="Edit" onSelect={run(() => objects.edit(single.id))}/>}
      {single?.type === 'link' && <Tool icon="link" label="Open" onSelect={() => objects.open(single)}/>}
      {colorable.length > 0 && <Tool icon="color" label="Color" expanded={tray === 'color'} onSelect={() => toggle('color')}/>}
      {options.length > 0 && <Tool icon="bolt" label="Ask" expanded={tray === 'ask' || tray === 'translate'} onSelect={() => toggle('ask')}/>}
      <Tool icon="discussion" label="Discuss" count={count} onSelect={run(() => objects.discuss(selected))}/>
      <Tool icon="more" label="More" expanded={tray === 'more'} onSelect={() => toggle('more')}/>
    </>, tray === 'color' && first ? <div className="phone-tray phone-colors" role="group" aria-label="Color">
        {drawn ? <Colors custom colors={strokes} paint="outline" value={first.style.stroke} onSelect={stroke => objects.restyle(ids, { stroke })}/>
          : <Colors custom colors={texts ? TEXT_COLORS.map(([name, color]) => [color, name] as const) : fills} paint={texts ? 'ink' : 'fill'} value={first.style[field]}
            onSelect={color => {
              const lines = colorable.filter(o => o.type === 'stroke').map(o => o.id);
              objects.restyle(ids.filter(id => !lines.includes(id)), { [field]: color });
              if (lines.length) objects.restyle(lines, { stroke: color });
            }}/>}
        {!drawn && !texts && <Slider label="Transparency" value={isFillTransparency(first.style.fillTransparency) ? first.style.fillTransparency : 0}
          onChange={fillTransparency => objects.restyle(colorable.filter(o => o.type !== 'stroke').map(o => o.id), { fillTransparency })}/>}
      </div>
      : tray === 'ask' && agent ? <div className="phone-tray phone-list" role="group" aria-label="Ask">
        {agents.length > 1 && <div className="phone-pick" role="group" aria-label="Agent">{agents.map(actor => <button key={actor.id} type="button" aria-pressed={actor === agent} onClick={() => setAgent(actor.id)}><ParticipantIcon actor={actor}/>{actor.name}</button>)}</div>}
        {options.map(action => <Choice key={action} icon={<i aria-hidden="true">{ASK_ICONS[action]}</i>} label={ACTION_LABELS[action]} onSelect={action === 'translate' ? () => onTray('translate') : ask(action)}/>)}
      </div>
      : tray === 'translate' ? <div className="phone-tray phone-list" role="group" aria-label="Translate to">
        <Back onSelect={() => onTray('ask')}/>{LANGUAGES.map(language => <Choice key={language} icon={null} label={language} onSelect={ask('translate', language)}/>)}
      </div>
      : tray === 'more' && <div className="phone-tray phone-list" role="group" aria-label="More">
        {!gathering && <Choice icon={<Icon name="select"/>} label="Select more" onSelect={run(objects.gather)}/>}
        <Choice icon={<Icon name="duplicate"/>} label="Duplicate" onSelect={run(() => objects.duplicate(selected))}/>
        <Choice icon={<Icon name="copy"/>} label="Copy" onSelect={run(() => objects.copy(selected))}/>
        <Choice icon={<Icon name="forward"/>} label="To front" onSelect={run(() => objects.arrange(selected, 'front'))}/>
        <Choice icon={<Icon name="backward"/>} label="To back" onSelect={run(() => objects.arrange(selected, 'back'))}/>
        {table && <><Choice icon={<Icon name="plus"/>} label="Add row" onSelect={() => objects.addTableLine(table, 'row')}/>
          <Choice icon={<Icon name="plus"/>} label="Add column" onSelect={() => objects.addTableLine(table, 'column')}/></>}
        {single && isAssetObjectType(single.type) && <Choice icon={<Icon name="file"/>} label="Download" disabled={!objects.canDownload(single)} onSelect={run(() => objects.download(single))}/>}
        {single?.type === 'link' && <Choice icon={<Icon name="rotate"/>} label="Refresh" onSelect={run(() => objects.refresh(single))}/>}
        {!single && <Choice icon={<Icon name="group"/>} label="Group" onSelect={run(() => objects.group(selected))}/>}
        {single?.type === 'group' && <Choice icon={<Icon name="ungroup"/>} label="Ungroup" onSelect={run(() => objects.ungroup(single.id))}/>}
        {single && <Choice icon={<Icon name="pen"/>} label="Rename" onSelect={run(() => objects.rename(single.id))}/>}
        <Choice danger icon={<Icon name="delete"/>} label="Delete" onSelect={run(() => objects.remove(selected))}/>
      </div>);
  }

  const adding = tray !== null;
  return bar('Board tools', <>
    <Tool icon="discussion" label="Discuss" count={count} onSelect={run(on.discussions)}/>
    <Tool icon="pen" label="Draw" onSelect={run(on.draw)}/>
    <button type="button" className="phone-go" aria-label={adding ? 'Close' : 'Add'} aria-expanded={adding} onClick={() => toggle(tray ?? 'add')}><Icon name={adding ? 'close' : 'plus'}/></button>
    <Tool icon="undo" label="Undo" disabled={!on.canUndo} onSelect={run(on.undo)}/>
    {on.hasRedo ? <Tool icon="redo" label="Redo" disabled={!on.canRedo} onSelect={run(on.redo)}/> : <Tool icon="fit" label="All" onSelect={run(on.fit)}/>}
  </>, tray === 'add' ? <div className="phone-tray phone-list" role="group" aria-label="Add">
      <Choice icon={<Icon name="note"/>} label="Note" onSelect={run(() => on.add('note'))}/>
      <Choice icon={<Icon name="text"/>} label="Text" onSelect={run(() => on.add('text'))}/>
      <Choice icon={<Icon name="image"/>} label="Photo or file" onSelect={run(() => on.add('file'))}/>
      <Choice icon={<Icon name="link"/>} label="Link" onSelect={() => onTray('link')}/>
      <Choice icon={<Icon name="shape"/>} label="Shape" onSelect={() => onTray('shape')}/>
      <Choice icon={<Icon name="stickers"/>} label="Sticker" onSelect={() => onTray('sticker')}/>
      <Choice icon={<Icon name="section"/>} label="Section" onSelect={run(() => on.add('section'))}/>
      {objects.canPaste && <Choice icon={<Icon name="paste"/>} label="Paste" onSelect={run(objects.paste)}/>}
    </div>
    : tray === 'shape' || tray === 'sticker' ? <div className="phone-tray phone-picker" role="group" aria-label={tray === 'shape' ? 'Shapes' : 'Stickers'}>
      <Back onSelect={() => onTray('add')}/>
      {tray === 'shape' ? SHAPE_OPTIONS.map(({ value, name, icon }) => <button key={value} type="button" aria-label={name} onClick={run(() => on.addShape(value))}>{icon}</button>)
        : STICKER_PICKER.map(({ value, name, icon }) => <button key={value} type="button" aria-label={name} onClick={run(() => on.addSticker(value))}>{icon}</button>)}
    </div>
    : tray === 'link' && <Entry url label="Link" action="Add link" onBack={() => onTray('add')} onSubmit={typed => { if (on.addLink(typed)) onTray(null); }}/>);
}
