import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '../api';
import { TeacherStudentInfo } from '../types';
import { StudentsManager } from './StudentsManager';

export interface SchoolClass {
    id: string;
    name: string;
    created_by: string;
    student_uuids: string[];
    created_at: string;
}

interface ImportResult {
    created: { email: string; password: string }[];
    added: string[];
    already: string[];
    errors: { line: number; value: string; reason: string }[];
}

interface ClassesViewProps {
    students: TeacherStudentInfo[];
    onMessage: (msg: string) => void;
    /** Reload the student list (new accounts from an import). */
    onStudentsChanged: () => void;
    /** Keeps the parent's class list (deploy dialog targets) in sync. */
    onClassesChanged?: (classes: SchoolClass[]) => void;
    onDeployLabForClass: (cls: SchoolClass) => void;
    token: string;
    onDeployLabForStudent: (uuid: string) => void;
    onViewStudentVMs: (email: string) => void;
}

const ALL = '__all__';

const REASONS: Record<string, string> = {
    'not a valid e-mail address': 'neplatná e-mailová adresa',
    'password shorter than 8 characters': 'heslo kratší než 8 znaků',
    'unreadable line': 'nečitelný řádek',
};

function reasonCs(r: string): string {
    if (REASONS[r]) return REASONS[r];
    const dup = r.match(/^duplicate of line (\d+)$/);
    if (dup) return `duplicitní s řádkem ${dup[1]}`;
    if (r.startsWith('more than')) return 'překročen limit 500 studentů na jeden import';
    return r;
}

async function readError(resp: Response): Promise<string> {
    try {
        const d = await resp.json();
        return d.error || `HTTP ${resp.status}`;
    } catch {
        return `HTTP ${resp.status}`;
    }
}

function downloadCredentials(className: string, rows: { email: string; password: string }[]) {
    const csv = '﻿email;heslo\n' + rows.map(r => `${r.email};${r.password}`).join('\n') + '\n';
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `prihlasovaci-udaje-${className.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
}

export function ClassesView({ students, onMessage, onStudentsChanged, onClassesChanged, onDeployLabForClass, token, onDeployLabForStudent, onViewStudentVMs }: ClassesViewProps) {
    const [classes, setClasses] = useState<SchoolClass[]>([]);
    const [selectedId, setSelectedId] = useState<string>('');
    const [loading, setLoading] = useState(false);
    const [newName, setNewName] = useState('');
    const [renaming, setRenaming] = useState(false);
    const [renameValue, setRenameValue] = useState('');
    const [addUuid, setAddUuid] = useState('');
    const [csv, setCsv] = useState('');
    const [importing, setImporting] = useState(false);
    const [importResult, setImportResult] = useState<ImportResult | null>(null);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [showImport, setShowImport] = useState(false);

    const callbacks = useRef({ onMessage, onClassesChanged });
    callbacks.current = { onMessage, onClassesChanged };

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const resp = await apiFetch('/teacher/classes');
            if (!resp.ok) throw new Error(await readError(resp));
            const data: SchoolClass[] = await resp.json();
            setClasses(data);
            callbacks.current.onClassesChanged?.(data);
            setSelectedId(prev => (prev === ALL || (prev && data.some(c => c.id === prev)) ? prev : data[0]?.id || ALL));
        } catch (e: any) {
            callbacks.current.onMessage(`Nepodařilo se načíst třídy: ${e.message || e}`);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const selected = classes.find(c => c.id === selectedId) || null;
    const byUuid = useMemo(() => new Map(students.map(s => [s.uuid, s])), [students]);
    const members = useMemo(
        () => (selected ? selected.student_uuids.map(u => byUuid.get(u) || { uuid: u, email: u, role: 'student', vm_count: 0, running_vms: 0, lab_count: 0 }) : [])
            .sort((a, b) => a.email.localeCompare(b.email)),
        [selected, byUuid],
    );
    const candidates = useMemo(
        () => students.filter(s => (s.role === 'student' || !s.role) && !selected?.student_uuids.includes(s.uuid)).sort((a, b) => a.email.localeCompare(b.email)),
        [students, selected],
    );

    useEffect(() => {
        setRenaming(false);
        setImportResult(null);
        setCsv('');
        setAddUuid('');
        setConfirmDelete(false);
        setShowImport(false);
    }, [selectedId]);

    const send = async (path: string, method: string, body?: unknown): Promise<any> => {
        const resp = await apiFetch(path, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (!resp.ok) throw new Error(await readError(resp));
        return resp.json().catch(() => ({}));
    };

    const createClass = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newName.trim()) return;
        try {
            const c: SchoolClass = await send('/teacher/classes', 'POST', { name: newName.trim() });
            setNewName('');
            await load();
            setSelectedId(c.id);
        } catch (err: any) {
            onMessage(`Třídu se nepodařilo vytvořit: ${err.message}`);
        }
    };

    const rename = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selected) return;
        try {
            await send(`/teacher/classes/${selected.id}`, 'PUT', { name: renameValue });
            setRenaming(false);
            load();
        } catch (err: any) {
            onMessage(`Přejmenování selhalo: ${err.message}`);
        }
    };

    const removeClass = async () => {
        if (!selected) return;
        try {
            await send(`/teacher/classes/${selected.id}`, 'DELETE');
            onMessage(`Třída ${selected.name} byla smazána. Účty studentů zůstaly zachovány.`);
            setSelectedId(ALL);
            load();
        } catch (err: any) {
            onMessage(`Smazání třídy selhalo: ${err.message}`);
        }
    };

    const addMember = async () => {
        if (!selected || !addUuid) return;
        try {
            await send(`/teacher/classes/${selected.id}/students`, 'POST', { student_uuids: [addUuid] });
            setAddUuid('');
            load();
        } catch (err: any) {
            onMessage(`Přidání studenta selhalo: ${err.message}`);
        }
    };

    const removeMember = async (uuid: string) => {
        if (!selected) return;
        try {
            await send(`/teacher/classes/${selected.id}/students/${uuid}`, 'DELETE');
            load();
        } catch (err: any) {
            onMessage(`Odebrání studenta selhalo: ${err.message}`);
        }
    };

    const runImport = async () => {
        if (!selected || !csv.trim()) return;
        setImporting(true);
        try {
            const res: ImportResult = await send(`/teacher/classes/${selected.id}/import`, 'POST', { csv });
            setImportResult(res);
            setCsv('');
            load();
            if (res.created.length > 0) onStudentsChanged();
        } catch (err: any) {
            onMessage(`Import selhal: ${err.message}`);
        } finally {
            setImporting(false);
        }
    };

    const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (file.size > 256 * 1024) {
            onMessage('Soubor je příliš velký (max. 256 kB).');
            return;
        }
        setCsv(await file.text());
    };

    const csvLines = csv.split('\n').filter(l => l.trim()).length;

    return (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 280px) 1fr', gap: 16, alignItems: 'start' }}>
            <div className="card" style={{ padding: 12 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <button
                        type="button"
                        className={`sidebar-link${selectedId === ALL ? ' active' : ''}`}
                        onClick={() => setSelectedId(ALL)}
                        style={{ justifyContent: 'space-between' }}
                    >
                        <span>Všechny účty</span>
                        <span className="text-muted" style={{ fontSize: 12 }}>{students.length}</span>
                    </button>
                    {classes.length > 0 && <div className="row-menu-divider" style={{ margin: '6px 0' }} />}
                    {classes.map(c => (
                        <button
                            key={c.id}
                            type="button"
                            className={`sidebar-link${c.id === selectedId ? ' active' : ''}`}
                            onClick={() => setSelectedId(c.id)}
                            style={{ justifyContent: 'space-between' }}
                        >
                            <span>{c.name}</span>
                            <span className="text-muted" style={{ fontSize: 12 }}>{c.student_uuids.length}</span>
                        </button>
                    ))}
                </div>
                <form onSubmit={createClass} style={{ display: 'flex', gap: 6, marginTop: 12 }}>
                    <input type="text" placeholder="Nová třída, např. IT3A" value={newName} onChange={e => setNewName(e.target.value)} maxLength={80} />
                    <button type="submit" className="btn btn-primary btn-sm" disabled={!newName.trim()}>Vytvořit</button>
                </form>
            </div>

            {selectedId === ALL ? (
                <StudentsManager
                    token={token}
                    onMessage={onMessage}
                    onChanged={onStudentsChanged}
                    onDeployLabForStudent={onDeployLabForStudent}
                    onViewStudentVMs={onViewStudentVMs}
                />
            ) : selected ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                    <div className="card">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
                            {renaming ? (
                                <form onSubmit={rename} style={{ display: 'flex', gap: 6 }}>
                                    <input type="text" value={renameValue} onChange={e => setRenameValue(e.target.value)} maxLength={80} autoFocus />
                                    <button type="submit" className="btn btn-primary btn-sm">Uložit</button>
                                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRenaming(false)}>Zrušit</button>
                                </form>
                            ) : (
                                <h2 style={{ margin: 0, fontSize: 20 }}>{selected.name}</h2>
                            )}
                            <span className="tag kind">{members.length} studentů</span>
                            <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                                <button type="button" className="btn btn-primary btn-sm" disabled={members.length === 0} onClick={() => onDeployLabForClass(selected)}>
                                    Nasadit laboratoř třídě
                                </button>
                                {!renaming && (
                                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setRenameValue(selected.name); setRenaming(true); }}>Přejmenovat</button>
                                )}
                                {confirmDelete ? (
                                    <>
                                        <button type="button" className="btn btn-danger btn-sm" onClick={removeClass}>Opravdu smazat</button>
                                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmDelete(false)}>Ne</button>
                                    </>
                                ) : (
                                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmDelete(true)} title="Účty studentů zůstanou zachovány">Smazat třídu</button>
                                )}
                            </div>
                        </div>

                        <div className="table-container">
                            <table className="vm-table">
                                <thead>
                                    <tr>
                                        <th>Student</th>
                                        <th>Stroje</th>
                                        <th>Běží</th>
                                        <th>Laboratoře</th>
                                        <th></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {members.length === 0 && (
                                        <tr><td colSpan={5} className="text-center text-muted" style={{ padding: 20 }}>Třída je prázdná. Přidejte studenty níže nebo je naimportujte ze seznamu.</td></tr>
                                    )}
                                    {members.map(m => (
                                        <tr key={m.uuid}>
                                            <td className="fw-500">{m.email}</td>
                                            <td>{m.vm_count}</td>
                                            <td>{m.running_vms > 0 ? <span className="tag ok">{m.running_vms}</span> : <span className="text-muted">0</span>}</td>
                                            <td>{m.lab_count}</td>
                                            <td style={{ textAlign: 'right' }}>
                                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => removeMember(m.uuid)} title="Odebere studenta z třídy; účet zůstane">Odebrat</button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        <div style={{ display: 'flex', gap: 6, marginTop: 12, alignItems: 'center' }}>
                            <select value={addUuid} onChange={e => setAddUuid(e.target.value)} style={{ maxWidth: 320 }} disabled={candidates.length === 0}>
                                <option value="">{candidates.length ? 'Přidat existujícího studenta…' : 'Všichni studenti už jsou ve třídě'}</option>
                                {candidates.map(s => <option key={s.uuid} value={s.uuid}>{s.email}</option>)}
                            </select>
                            <button type="button" className="btn btn-secondary btn-sm" onClick={addMember} disabled={!addUuid}>Přidat</button>
                        </div>
                    </div>

                    {!(showImport || members.length === 0 || importResult) ? (
                        <div>
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowImport(true)}>Importovat studenty ze seznamu…</button>
                        </div>
                    ) : (
                    <div className="card">
                        <h3 style={{ marginTop: 0, fontSize: 16 }}>Import studentů ze seznamu</h3>
                        <p className="text-muted" style={{ fontSize: 13, marginTop: 4 }}>
                            Jeden student na řádek: <code>email</code> nebo <code>email;heslo</code>. Funguje i export z Excelu nebo Bakalářů (CSV).
                            Chybějícím studentům se založí účet; bez uvedeného hesla dostanou vygenerované.
                        </p>
                        <textarea
                            value={csv}
                            onChange={e => setCsv(e.target.value)}
                            placeholder={'jan.novak@skola.cz\neva.mala@skola.cz;MojeHeslo123'}
                            rows={6}
                            style={{ width: '100%', fontFamily: 'var(--font-mono, monospace)', fontSize: 13 }}
                        />
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
                            <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                                Nahrát soubor…
                                <input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={onFile} style={{ display: 'none' }} />
                            </label>
                            <span className="text-muted" style={{ fontSize: 13 }}>{csvLines > 0 ? `${csvLines} řádků` : ''}</span>
                            <button type="button" className="btn btn-primary btn-sm" style={{ marginLeft: 'auto' }} onClick={runImport} disabled={importing || !csv.trim()}>
                                {importing ? 'Importuji…' : 'Importovat do třídy'}
                            </button>
                        </div>

                        {importResult && (
                            <div style={{ marginTop: 16, borderTop: '1px solid var(--border-color)', paddingTop: 14 }}>
                                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                                    <span className="tag ok">{importResult.created.length} nových účtů</span>
                                    <span className="tag kind">{importResult.added.length} přidáno</span>
                                    <span className="tag kind">{importResult.already.length} už ve třídě</span>
                                    {importResult.errors.length > 0 && <span className="tag danger">{importResult.errors.length} přeskočeno</span>}
                                </div>

                                {importResult.created.length > 0 && (
                                    <>
                                        <div style={{ padding: '10px 12px', background: 'var(--warning-subtle)', color: 'var(--warning-text)', borderRadius: 6, fontSize: 13, marginBottom: 10 }}>
                                            Hesla nových účtů se zobrazují jen teď. Stáhněte si je a předejte studentům.
                                        </div>
                                        <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                                            <button type="button" className="btn btn-primary btn-sm" onClick={() => downloadCredentials(selected.name, importResult.created)}>Stáhnout přihlašovací údaje (CSV)</button>
                                            <button type="button" className="btn btn-secondary btn-sm" onClick={async () => {
                                                await navigator.clipboard?.writeText(importResult.created.map(r => `${r.email}\t${r.password}`).join('\n'));
                                                onMessage('Přihlašovací údaje zkopírovány.');
                                            }}>Kopírovat</button>
                                        </div>
                                        <div className="table-container" style={{ maxHeight: 260, overflow: 'auto' }}>
                                            <table className="vm-table">
                                                <thead><tr><th>E-mail</th><th>Heslo</th></tr></thead>
                                                <tbody>
                                                    {importResult.created.map(r => (
                                                        <tr key={r.email}><td>{r.email}</td><td><span className="mono-tag">{r.password}</span></td></tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    </>
                                )}

                                {importResult.errors.length > 0 && (
                                    <div style={{ marginTop: 10, fontSize: 13 }}>
                                        <div className="fw-500" style={{ marginBottom: 4 }}>Přeskočené řádky</div>
                                        {importResult.errors.map((er, i) => (
                                            <div key={i} className="text-muted">Řádek {er.line}{er.value ? ` (${er.value})` : ''}: {reasonCs(er.reason)}</div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                    )}
                </div>
            ) : (
                <div className="card text-muted" style={{ padding: 32, textAlign: 'center' }}>
                    {loading ? 'Načítám…' : 'Vyberte nebo vytvořte třídu.'}
                </div>
            )}
        </div>
    );
}
