import { useEffect, useRef, useState } from 'react';
import type { Board, NewAsset } from '../domain/board';
import { MAX_NAME_LENGTH, nameProblem } from '../domain/participants';
import { ICON_PACKS, PARTICIPANT_IMAGE_TYPES, freeIcon, holderOf, iconAssetProblem, packOf, type IconPack } from '../domain/participant-icons';
import { fileType, rememberPreview, uploadAsset } from './board-assets';
import { Icon } from './icon';
import { ParticipantIcon, iconUrl } from './participant-icon';

const brandMark = new URL('./assets/frames-mark.svg', import.meta.url).href;
const iconLabel = (icon: string) => { const name = icon.split('/')[1]; return name[0].toUpperCase() + name.slice(1); };

/**
 * What a browser new to the board sees first: it enters once it picks a name nobody uses, with a free pack icon or an uploaded image.
 * Given `onCancel`, the same card edits a participant already on the board, starting from their name and icon.
 */
export function JoinMenu({ board, me, onJoin, onCancel }: { board: Board; me: string; onJoin: (name: string, icon?: string | NewAsset) => Promise<void>; onCancel?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), current = onCancel ? board.participants[me] : undefined;
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>(), [preview, setPreview] = useState<string>();
  const [imageError, setImageError] = useState(''), [busy, setBusy] = useState(false), [refused, setRefused] = useState('');
  useEffect(() => {
    if (!file) { setPreview(undefined); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const [name, setName] = useState(current?.name ?? ''), [chosen, choose] = useState<string | undefined>(), [open, setOpen] = useState(false);
  // The first free icon (or their own) until they pick one; a pick someone else takes meanwhile falls back to it.
  const icon = chosen && !holderOf(board.participants, chosen, me) ? chosen : current ? current.icon : freeIcon(board.participants);
  const [pack, setPack] = useState<IconPack>(() => (icon && packOf(icon)) || 'stamps');
  const trimmed = name.trim(), problem = trimmed ? nameProblem(board, me, trimmed) : undefined;
  // Opening the dialog focuses its first control, so the name field takes focus after it opens.
  useEffect(() => { dialog.current?.showModal(); dialog.current?.querySelector<HTMLInputElement>('.join-name')?.focus(); }, []);
  async function pickImage(image: File) {
    const problem = iconAssetProblem({ mediaType: fileType(image), size: image.size });
    setImageError(problem ?? '');
    if (problem) return;
    setBusy(true);
    const url = URL.createObjectURL(image);
    try {
      const picture = new Image();
      picture.src = url;
      await picture.decode();
      setFile(image);
    } catch {
      setImageError('This image could not be opened. Choose another file.');
    } finally {
      URL.revokeObjectURL(url);
      setBusy(false);
    }
  }

  async function submit() {
    if (!trimmed || problem || busy) return;
    setBusy(true);
    setImageError('');
    setRefused('');
    try {
      let selection: string | NewAsset | undefined = icon;
      if (file) {
        try {
          const asset = await uploadAsset(file);
          rememberPreview(asset.id, file);
          selection = asset;
        } catch (error) {
          setImageError(error instanceof Error ? error.message : 'The image could not be uploaded. Try again.');
          return;
        }
      }
      try { await onJoin(trimmed, selection); } catch (error) { setRefused(error instanceof Error && error.message ? error.message : 'Could not join. Try again.'); }
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="join-menu" aria-label={onCancel ? 'Edit name and icon' : 'Join board'} onCancel={e => { e.preventDefault(); if (!busy) onCancel?.(); }}>
    <form className="join-card" autoComplete="off" onSubmit={e => { e.preventDefault(); void submit(); }}>
      {!onCancel && <header className="join-logo"><img src={brandMark} width="40" height="40" alt=""/><span>FRAMES</span></header>}
      <div className="join-body">
        <button type="button" className="join-avatar" aria-label="Change icon" aria-expanded={open} aria-controls="join-icons" onClick={() => setOpen(!open)}>
          <ParticipantIcon actor={{ id: me, name: trimmed, kind: 'human', ...(icon ? { icon } : {}) }} size="large" preview={preview}/>
          <span className="join-edit"><Icon name="pen"/></span>
        </button>
        <button type="button" className="join-upload" disabled={busy} onClick={() => picker.current?.click()}><Icon name="image"/>Upload image</button>
        <input ref={picker} type="file" hidden accept={PARTICIPANT_IMAGE_TYPES.join(',')} onChange={e => {
          const image = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (image) void pickImage(image);
        }}/>
        <div className="join-fields">
          <label htmlFor="join-name">Your name</label>
          <input id="join-name" className="join-name" readOnly={busy} onFocus={e => e.target.select()} maxLength={MAX_NAME_LENGTH} value={name} aria-invalid={!!problem} aria-describedby="join-problem" onChange={e => { setName(e.target.value); setRefused(''); }}/>
          <p id="join-problem" className="join-problem" aria-live="polite">{problem ?? refused}</p>
          {imageError && <p className="join-problem" role="alert">{imageError}</p>}
          {onCancel ? <div className="join-actions"><button type="button" className="join-cancel" disabled={busy} onClick={onCancel}>Cancel</button>
            <button type="submit" className="join-submit" disabled={!trimmed || !!problem || busy}>Save</button></div>
            : <button type="submit" className="join-submit" disabled={!trimmed || !!problem || busy}>Join board</button>}
        </div>
      </div>
      <div id="join-icons" className="join-drawer" data-open={open} inert={!open}><div><div className="join-drawer-inner">
        <div className="join-tabs" role="tablist" aria-label="Icon pack" onKeyDown={e => {
          const last = ICON_PACKS.length - 1, at = ICON_PACKS.findIndex(p => p.id === pack);
          const next = e.key === 'ArrowRight' ? (at + 1) % ICON_PACKS.length : e.key === 'ArrowLeft' ? (at + last) % ICON_PACKS.length : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
          if (next < 0) return;
          e.preventDefault();
          setPack(ICON_PACKS[next].id);
          document.getElementById(`join-tab-${ICON_PACKS[next].id}`)?.focus();
        }}>
          {ICON_PACKS.map(p => <button key={p.id} id={`join-tab-${p.id}`} type="button" role="tab" aria-selected={pack === p.id} aria-controls="join-picks" tabIndex={pack === p.id ? 0 : -1} onClick={() => setPack(p.id)}>{p.name}</button>)}
        </div>
        <div id="join-picks" className="join-picks" role="tabpanel" aria-labelledby={`join-tab-${pack}`}>
          {ICON_PACKS.find(p => p.id === pack)!.icons.map(id => {
            const value = `${pack}/${id}`, holder = holderOf(board.participants, value, me);
            return <button key={value} type="button" className="join-pick" data-icon={value} disabled={busy || !!holder} title={holder?.name}
              aria-label={holder ? `${iconLabel(value)}, used by ${holder.name}` : iconLabel(value)} aria-pressed={!file && !holder && value === icon} onClick={() => { choose(value); setFile(undefined); setImageError(''); }}>
              <img src={iconUrl(value)} alt="" draggable={false}/>
            </button>;
          })}
        </div>
      </div></div></div>
    </form>
  </dialog>;
}
