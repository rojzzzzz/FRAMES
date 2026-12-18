export type IconName = 'copy' | 'paste' | 'duplicate' | 'info' | 'layers' | 'plus' | 'check' | 'discussion' | 'select' | 'hand' | 'pen' | 'stickers' | 'note' | 'text' | 'shape' | 'image' | 'file' | 'section' | 'group' | 'ungroup' | 'fit' | 'close' | 'delete' | 'forward' | 'backward' | 'rotate' | 'undo' | 'redo' | 'link' | 'bell' | 'sliders' | 'chevron' | 'keyboard';
export function Icon({ name }: { name: IconName }) {
  const paths = {
    copy: <path d="M9 9h11v12H9z M15 6V3H4v12h2"/>,
    paste: <path d="M8 5H5v16h14V5h-3 M9 3h6v4H9z M9 12h6m-6 4h4"/>,
    duplicate: <path d="M8 8h13v13H8z M15 5V3H3v12h2 M11 14.5h7m-3.5-3.5v7"/>,
    info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.3"/></>,
    layers: <path d="M2 8l10-5 10 5-10 5z M2 12l10 5 10-5 M2 16l10 5 10-5"/>,
    plus: <path d="M5 12h14M12 5v14"/>,
    check: <path d="M5 12l5 5L20 7"/>,
    discussion: <path d="M4 5h16v11H9l-5 4z"/>,
    select: <path d="m5 3 14 10-7 1-3 7z"/>,
    hand: <path d="M8 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.6l-3.6-5a1.6 1.6 0 0 1 2.5-2z"/>,
    pen: <path d="m4 20 1-5L16 4a2.8 2.8 0 0 1 4 4L9 19zM14 6l4 4M5 15l4 4"/>,
    stickers: <><path d="M13 21H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5h8a5 5 0 0 1 5 5v5z"/><path d="M13 21v-5a3 3 0 0 1 3-3h5M8 8h.01M16 8h.01M8 13c1 1.3 2.5 1.6 4 .8"/></>,
    note: <><path d="M5 3h10l4 4v14H5z"/><path d="M15 3v5h4M8 12h8M8 16h5"/></>,
    text: <><path d="M4 4h16M12 4v16M8 20h8M4 4v4M20 4v4"/></>,
    shape: <rect x="4" y="4" width="16" height="16" rx="3"/>,
    image: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m3 16 5-5 4 4 3-3 6 6M15.5 8.5h.01"/></>,
    file: <><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/></>,
    section: <path d="M9 3 7 21M17 3l-2 18M4 9h16M3 15h16"/>,
    group: <><rect x="3" y="3" width="18" height="18" rx="2" strokeDasharray="3 3"/><rect x="7" y="7" width="5" height="5"/><rect x="12" y="12" width="5" height="5"/></>,
    ungroup: <><rect x="3" y="3" width="8" height="8"/><rect x="13" y="13" width="8" height="8"/></>,
    fit: <><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></>,
    close: <path d="m6 6 12 12M18 6 6 18"/>,
    delete: <><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/></>,
    forward: <><path d="m12 3 6 4-6 4-6-4zM4 12l8 5 8-5M4 17l8 5 8-5"/></>,
    backward: <><path d="m12 13 6 4-6 4-6-4zM4 7l8 5 8-5M4 2l8 5 8-5"/></>,
    undo: <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"/>,
    redo: <path d="m15 14 5-5-5-5m5 5H10a6 6 0 0 0 0 12h3"/>,
    rotate: <><path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6"/></>,
    link: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></>,
    bell: <><path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/></>,
    sliders: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></>,
    chevron: <path d="m7 10 5 5 5-5"/>,
    keyboard: <><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10"/></>
  };
  return <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}
