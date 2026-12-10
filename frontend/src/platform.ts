/**
 * Differences between the desktop app (Wails webview with Go bindings) and the
 * web deployment (plain browser, page served by the backend itself).
 */

/** True inside the Wails desktop app. */
export function isDesktop(): boolean {
    return typeof window !== 'undefined' && !!(window as any).go?.main?.App;
}

export interface ConsoleWindowParams {
    id: string;
    name?: string;
    node?: string;
}

/** URL that opens a single VM console full-window (web deployment pop-out). */
export function consoleWindowUrl(p: ConsoleWindowParams): string {
    const q = new URLSearchParams({ console: p.id });
    if (p.name) q.set('name', p.name);
    if (p.node) q.set('node', p.node);
    return `${window.location.pathname}?${q}`;
}

/** Console parameters when this page was opened as a pop-out console window. */
export function consoleParamsFromUrl(): ConsoleWindowParams | null {
    if (typeof window === 'undefined') return null;
    const q = new URLSearchParams(window.location.search);
    const id = q.get('console');
    if (!id || !/^\d+$/.test(id)) return null;
    return { id, name: q.get('name') || undefined, node: q.get('node') || undefined };
}
