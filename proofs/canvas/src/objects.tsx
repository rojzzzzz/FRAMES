import { createContext, useContext, useState } from 'react';
import { Handle, Position, NodeResizer, type NodeProps } from '@xyflow/react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Board, BoardNode } from './document';

type Actions = { board: Board; edit: (id: string, patch: Record<string, unknown>) => void; commit?: () => void; disabled?: boolean };
export const Context = createContext<Actions>(null!);
function ObjectNode({ id, data, type, selected }: NodeProps<BoardNode>) {
  const { board, edit, commit, disabled } = useContext(Context);
  const [editing, setEditing] = useState(false);
  const text = typeof data.text === 'string' ? data.text : '';
  const asset = board.assets[String(data.assetId)];
  return <div className={`object ${type}`}>
    <NodeResizer isVisible={selected && !disabled} minWidth={type === 'document' ? 280 : 140} minHeight={100}/>
    <div className="object-header"><span>{String(data.title ?? type)}</span>{type === 'document' && <button className="nodrag" onClick={() => setEditing(!editing)}>{editing ? 'Read' : 'Edit'}</button>}</div>
    {type === 'document' ? editing
      ? <textarea className="nodrag nowheel content" aria-label="Markdown source" disabled={disabled} value={text} onChange={e => edit(id, { text: e.target.value })} onBlur={commit}/>
      : <article className="nodrag nowheel markdown"><Markdown remarkPlugins={[remarkGfm]}>{text}</Markdown></article>
    : type === 'image' && asset
      ? <img className="image-content" alt={String(data.title)} draggable={false} src={`data:${asset.mime};base64,${asset.base64}`}/>
    : type !== 'section' && <textarea className="nodrag nowheel content" aria-label={`${type} text`} disabled={disabled} value={text} onChange={e => edit(id, { text: e.target.value })} onBlur={commit}/>}
    {type !== 'section' && <><Handle type="target" position={Position.Left} id="in"/><Handle type="source" position={Position.Right} id="out"/></>}
  </div>;
}
export const nodeTypes = { note: ObjectNode, shape: ObjectNode, image: ObjectNode, section: ObjectNode, document: ObjectNode, default: ObjectNode };
