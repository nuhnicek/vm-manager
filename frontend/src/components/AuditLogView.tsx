import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api';

export interface AuditEvent {
    time: string;
    actor_uuid?: string;
    actor_role?: string;
    actor_email?: string;
    target_email?: string;
    ip: string;
    action: string;
    method: string;
    path: string;
    params?: Record<string, string>;
    details?: Record<string, unknown>;
    status: number;
    success: boolean;
    duration_ms: number;
}

const ACTION_LABELS: Record<string, string> = {
    'auth.login': 'Přihlášení',
    'auth.logout': 'Odhlášení',
    'vm.create': 'Vytvoření stroje',
    'vm.start': 'Spuštění stroje',
    'vm.stop': 'Zastavení stroje',
    'vm.delete': 'Smazání stroje',
    'vm.set_ip': 'Nastavení IP adresy',
    'vm.assign_project': 'Přiřazení do projektu',
    'vm.bulk_action': 'Hromadná akce se stroji',
    'catalog.deploy': 'Nasazení z katalogu',
    'network.create': 'Propojení strojů',
    'network.disconnect': 'Odpojení síťového spoje',
    'network.remove': 'Odebrání síťové karty',
    'network.add_nic': 'Přidání síťové karty',
    'network.lab_connect': 'Připojení k síti laboratoře',
    'network.lab_disconnect': 'Odpojení od sítě laboratoře',
    'console.terminal': 'Terminál',
    'console.vnc': 'Grafická konzole',
    'console.external_start': 'Spuštění externího VNC',
    'console.external_profile': 'Stažení VNC profilu',
    'console.external_stop': 'Ukončení externího VNC',
    'console.clipboard': 'Vložení ze schránky',
    'project.create': 'Vytvoření projektu',
    'project.update': 'Úprava projektu',
    'project.delete': 'Smazání projektu',
    'project.add_vm': 'Přidání stroje do projektu',
    'project.remove_vm': 'Odebrání stroje z projektu',
    'lab_template.create': 'Vytvoření scénáře',
    'lab_template.update': 'Úprava scénáře',
    'lab_template.delete': 'Smazání scénáře',
    'lab.deploy': 'Nasazení laboratoře',
    'lab.start': 'Spuštění laboratoře',
    'lab.stop': 'Zastavení laboratoře',
    'lab.delete': 'Smazání laboratoře',
    'lab.schedule': 'Změna času laboratoře',
    'lab.auto_stop': 'Konec hodiny: zastavení laboratoře',
    'lab.auto_delete': 'Automatické smazání laboratoře',
    'class.create': 'Vytvoření třídy',
    'class.rename': 'Přejmenování třídy',
    'class.delete': 'Smazání třídy',
    'class.add_students': 'Přidání studentů do třídy',
    'class.remove_student': 'Odebrání studenta z třídy',
    'class.import': 'Import seznamu studentů',
    'student.create': 'Vytvoření účtu',
    'student.delete': 'Smazání účtu',
    'student.reset_password': 'Reset hesla',
    'template.convert': 'Převod na šablonu',
    'template.clone': 'Klon jako šablona',
    'node.register': 'Registrace uzlu',
    'node.remove': 'Odebrání uzlu',
    'node.refresh': 'Obnovení uzlů',
};

const CATEGORIES: { id: string; label: string }[] = [
    { id: '', label: 'Vše' },
    { id: 'auth.', label: 'Přihlášení' },
    { id: 'vm.', label: 'Stroje' },
    { id: 'network.', label: 'Sítě' },
    { id: 'console.', label: 'Konzole' },
    { id: 'lab.', label: 'Laboratoře' },
    { id: 'student.', label: 'Účty' },
];

/** Fields shown in the "Target" column, in order, with their labels. */
const TARGET_FIELDS: [string, string][] = [
    ['vmid', 'VM'], ['vm_id', 'VM'], ['vm_ids', 'VM'], ['vmid1', 'VM'], ['vmid2', '↔ VM'],
    ['from_vm', 'VM'], ['to_vm', '↔ VM'], ['target_vm_id', 'VM'],
    ['name', ''], ['lab_name', ''], ['lab_prefix', 'prefix'], ['email', ''],
    ['template_id', 'šablona'], ['catalog_id', 'katalog'], ['action', ''],
    ['ip', 'IP'], ['ip_address', 'IP'], ['node', 'uzel'], ['node_name', 'uzel'],
];

function targetSummary(e: AuditEvent): string {
    const parts: string[] = [];
    const seen = new Set<string>();
    if (e.target_email) parts.push(e.target_email);
    const fields: Record<string, unknown> = { ...(e.details || {}) };
    delete fields.student_uuid;
    // Login identifiers are shown in the user column, not as a target.
    if (e.action === 'auth.login') {
        delete fields.email;
        delete fields.username;
    }
    for (const [key, label] of TARGET_FIELDS) {
        const v = fields[key];
        if (v === undefined || v === null || v === '') continue;
        const text = Array.isArray(v) ? v.join(', ') : String(v);
        if (seen.has(label + text)) continue;
        seen.add(label + text);
        parts.push(label ? `${label} ${text}` : text);
    }
    if (parts.length === 0 && e.params && !e.action.startsWith('student.')) {
        for (const [k, v] of Object.entries(e.params)) {
            parts.push(k === 'id' || k === 'vmid' ? v : `${k} ${v}`);
        }
    }
    return parts.join(' · ');
}

function formatDuration(ms: number): string {
    const s = Math.round(ms / 1000);
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} min`;
    return `${Math.floor(m / 60)} h ${m % 60} min`;
}

function formatTime(iso: string): string {
    const d = new Date(iso);
    const today = new Date();
    const sameDay = d.toDateString() === today.toDateString();
    const time = d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return sameDay ? time : `${d.toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' })} ${time}`;
}

function actorCell(e: AuditEvent) {
    if (e.actor_role === 'system') {
        return <span className="text-muted">automaticky</span>;
    }
    if (e.actor_email || e.actor_uuid) {
        return (
            <>
                <span className="fw-500">{e.actor_email || e.actor_uuid?.slice(0, 8)}</span>
                {e.actor_role && e.actor_role !== 'student' && <span className="tag kind" style={{ marginLeft: 6 }}>{e.actor_role === 'teacher' ? 'učitel' : e.actor_role}</span>}
            </>
        );
    }
    const typed = (e.details?.email || e.details?.username) as string | undefined;
    return typed
        ? <span className="text-muted" title="Neověřený uživatel – zadaný při přihlášení">{typed}</span>
        : <span className="text-muted">—</span>;
}

const PAGE = 100;

export function AuditLogView({ onMessage }: { onMessage: (msg: string) => void }) {
    const [events, setEvents] = useState<AuditEvent[]>([]);
    const [actor, setActor] = useState('');
    const [debouncedActor, setDebouncedActor] = useState('');
    const [category, setCategory] = useState('');
    const [failedOnly, setFailedOnly] = useState(false);
    const [loading, setLoading] = useState(false);
    const [hasMore, setHasMore] = useState(false);
    const requestSeq = useRef(0);

    useEffect(() => {
        const t = setTimeout(() => setDebouncedActor(actor.trim()), 350);
        return () => clearTimeout(t);
    }, [actor]);

    const load = useCallback(async (before?: string) => {
        const seq = ++requestSeq.current;
        setLoading(true);
        try {
            const q = new URLSearchParams({ limit: String(PAGE) });
            if (debouncedActor) q.set('actor', debouncedActor);
            if (category) q.set('action', category);
            if (failedOnly) q.set('failed', '1');
            if (before) q.set('before', before);
            const resp = await apiFetch(`/teacher/audit?${q}`);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            if (seq !== requestSeq.current) return; // a newer filter is already loading
            const page: AuditEvent[] = data.events || [];
            setEvents(prev => (before ? [...prev, ...page] : page));
            setHasMore(page.length === PAGE);
        } catch (err: any) {
            if (seq === requestSeq.current) onMessage(`Nepodařilo se načíst záznam aktivit: ${err?.message || err}`);
        } finally {
            if (seq === requestSeq.current) setLoading(false);
        }
    }, [debouncedActor, category, failedOnly, onMessage]);

    useEffect(() => { load(); }, [load]);

    const failures = events.filter(e => !e.success).length;

    return (
        <div className="card">
            <div className="filter-bar">
                <input
                    type="text"
                    className="search-input"
                    placeholder="Uživatel (e-mail nebo jméno)…"
                    value={actor}
                    onChange={e => setActor(e.target.value)}
                />
                <div className="segmented" role="group" aria-label="Typ akce">
                    {CATEGORIES.map(c => (
                        <button key={c.id} type="button" className={category === c.id ? 'active' : ''} onClick={() => setCategory(c.id)}>
                            {c.label}
                        </button>
                    ))}
                </div>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                    <input type="checkbox" checked={failedOnly} onChange={e => setFailedOnly(e.target.checked)} />
                    Jen neúspěšné
                </label>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => load()} disabled={loading} style={{ marginLeft: 'auto' }}>
                    {loading ? 'Načítám…' : 'Obnovit'}
                </button>
            </div>

            <div className="table-container">
                <table className="vm-table">
                    <thead>
                        <tr>
                            <th>Čas</th>
                            <th>Uživatel</th>
                            <th>Akce</th>
                            <th>Cíl</th>
                            <th>IP adresa</th>
                            <th>Výsledek</th>
                        </tr>
                    </thead>
                    <tbody>
                        {events.length === 0 && (
                            <tr>
                                <td colSpan={6} className="text-center text-muted" style={{ padding: 24 }}>
                                    {loading ? 'Načítám…' : 'Žádné záznamy pro zvolený filtr.'}
                                </td>
                            </tr>
                        )}
                        {events.map((e, i) => {
                            const isConsole = e.action === 'console.terminal' || e.action === 'console.vnc';
                            return (
                                <tr key={`${e.time}-${i}`}>
                                    <td style={{ whiteSpace: 'nowrap' }} title={new Date(e.time).toLocaleString('cs-CZ')}>
                                        <span className="mono-tag">{formatTime(e.time)}</span>
                                    </td>
                                    <td>{actorCell(e)}</td>
                                    <td>
                                        {ACTION_LABELS[e.action] || e.action}
                                        {isConsole && e.success && e.duration_ms > 0 && (
                                            <span className="text-muted" style={{ marginLeft: 6, fontSize: 12 }}>({formatDuration(e.duration_ms)})</span>
                                        )}
                                    </td>
                                    <td style={{ maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={targetSummary(e)}>
                                        {targetSummary(e) || <span className="text-muted">—</span>}
                                    </td>
                                    <td><span className="mono-tag">{e.ip}</span></td>
                                    <td>
                                        {e.success
                                            ? <span className="tag ok">OK</span>
                                            : <span className="tag danger" title={`HTTP ${e.status}`}>{e.status === 401 ? 'Odmítnuto' : e.status === 403 ? 'Zakázáno' : e.status === 429 ? 'Zablokováno' : `Chyba ${e.status}`}</span>}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, fontSize: 13 }} className="text-muted">
                <span>
                    {events.length} záznamů{failures > 0 && <> · <span style={{ color: 'var(--danger-text)' }}>{failures} neúspěšných</span></>}
                </span>
                {hasMore && (
                    <button type="button" className="btn btn-secondary btn-sm" disabled={loading} onClick={() => load(events[events.length - 1]?.time)}>
                        Načíst starší
                    </button>
                )}
            </div>
        </div>
    );
}
