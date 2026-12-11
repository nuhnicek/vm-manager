import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type RowMenuItem = { label: string; onClick: () => void; disabled?: boolean; danger?: boolean } | { divider: true };

/** A "⋯" button (or a custom trigger) that opens a small action menu. */
export function RowMenu({ items, label, className }: { items: (RowMenuItem | false | null | undefined | '' | 0)[]; label?: string; className?: string }) {
    const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
    const btnRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const list = items.filter(Boolean) as RowMenuItem[];

    useEffect(() => {
        if (!pos) return;
        const close = (e: Event) => {
            if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return;
            if (e.type === 'mousedown' && (menuRef.current?.contains(e.target as Node) || btnRef.current?.contains(e.target as Node))) return;
            setPos(null);
        };
        document.addEventListener('mousedown', close);
        document.addEventListener('keydown', close);
        window.addEventListener('scroll', close, true);
        window.addEventListener('resize', close);
        return () => {
            document.removeEventListener('mousedown', close);
            document.removeEventListener('keydown', close);
            window.removeEventListener('scroll', close, true);
            window.removeEventListener('resize', close);
        };
    }, [pos]);

    const toggle = () => {
        if (pos) { setPos(null); return; }
        const r = btnRef.current!.getBoundingClientRect();
        const menuW = 240;
        const menuH = list.length * 34 + 12;
        const top = r.bottom + 4 + menuH > window.innerHeight ? Math.max(8, r.top - 4 - menuH) : r.bottom + 4;
        setPos({ top, left: Math.max(8, Math.min(r.right - menuW, window.innerWidth - menuW - 8)) });
    };

    return (
        <>
            <button ref={btnRef} type="button" className={className ?? 'btn btn-secondary btn-sm row-menu-trigger'} onClick={toggle} title={label ? undefined : 'Další akce'} aria-haspopup="menu" aria-expanded={!!pos}>
                {label ?? '⋯'}
            </button>
            {pos && createPortal(
                <div ref={menuRef} className="row-menu" role="menu" style={{ top: pos.top, left: pos.left }}>
                    {list.map((it, i) => 'divider' in it ? (
                        <div key={i} className="row-menu-divider" />
                    ) : (
                        <button
                            key={i}
                            type="button"
                            role="menuitem"
                            className={`row-menu-item${it.danger ? ' danger' : ''}`}
                            disabled={it.disabled}
                            onClick={() => { setPos(null); it.onClick(); }}
                        >
                            {it.label}
                        </button>
                    ))}
                </div>,
                document.body,
            )}
        </>
    );
}
