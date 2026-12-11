import { useState, useEffect } from 'react';
import { TeacherStudentInfo } from '../types';
import { ConfirmModal } from './ConfirmModal';
import { apiFetch } from '../api';
import { RowMenu } from './RowMenu';

interface StudentsManagerProps {
    token: string;
    onMessage: (msg: string) => void;
    onViewStudentVMs?: (studentEmail: string) => void;
    onDeployLabForStudent?: (studentUUID: string) => void;
    /** Called after accounts are created or deleted. */
    onChanged?: () => void;
}

export function StudentsManager({ 
    token, 
    onMessage, 
    onViewStudentVMs,
    onDeployLabForStudent,
    onChanged,
}: StudentsManagerProps) {
    const [students, setStudents] = useState<TeacherStudentInfo[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [showEnrollForm, setShowEnrollForm] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');

    const [newEmail, setNewEmail] = useState('');
    const [newUsername, setNewUsername] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [newRole, setNewRole] = useState<'student' | 'teacher'>('student');
    const [isSubmitting, setIsSubmitting] = useState(false);

    const [resetPasswordStudent, setResetPasswordStudent] = useState<TeacherStudentInfo | null>(null);
    const [newResetPassword, setNewResetPassword] = useState('');
    const [isResettingPassword, setIsResettingPassword] = useState(false);

    const [confirmDialog, setConfirmDialog] = useState<{
        isOpen: boolean;
        message: string;
        onConfirm: () => void;
    }>({
        isOpen: false,
        message: '',
        onConfirm: () => {}
    });

    const fetchStudents = async () => {
        setIsLoading(true);
        try {
            let resp: Response;
            resp = await apiFetch('/teacher/students', {
                    headers: { 'Authorization': token }
                });
            if (resp.ok) {
                const data = await resp.json();
                setStudents(data || []);
            }
        } catch (err) {
            console.error('Failed to fetch students:', err);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchStudents();
    }, [token]);

    const handleEnrollStudent = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newEmail.trim() || !newPassword || isSubmitting) return;
        setIsSubmitting(true);
        try {
            const payload = {
                email: newEmail.trim(),
                username: newUsername.trim() || newEmail.split('@')[0],
                password: newPassword,
                role: newRole
            };
            let resp: Response;
            resp = await apiFetch('/teacher/students', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': token },
                    body: JSON.stringify(payload)
                });
            if (!resp.ok) {
                const err = await resp.json().catch(() => ({}));
                throw new Error(err.error || `Server responded with ${resp.status}`);
            }
            onMessage(`Účet ${newEmail} (${newRole === 'teacher' ? 'Učitel' : 'Student'}) byl úspěšně vytvořen`);
            setNewEmail('');
            setNewUsername('');
            setNewPassword('');
            setShowEnrollForm(false);
            await fetchStudents();
            onChanged?.();
        } catch (err: any) {
            onMessage(`Nepodařilo se vytvořit účet: ${err.message}`);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDeleteStudent = (st: TeacherStudentInfo) => {
        setConfirmDialog({
            isOpen: true,
            message: `Opravdu chcete SMAZAT uživatelský účet ${st.email}? Tento krok smaže přístupové údaje.`,
            onConfirm: async () => {
                setConfirmDialog(prev => ({ ...prev, isOpen: false }));
                try {
                    let resp: Response;
                    resp = await apiFetch(`/teacher/students/${st.uuid}`, {
                            method: 'DELETE',
                            headers: { 'Authorization': token }
                        });
                    if (!resp.ok) {
                        const err = await resp.json().catch(() => ({}));
                        throw new Error(err.error || `Server responded with ${resp.status}`);
                    }
                    onMessage(`Účet ${st.email} byl úspěšně odstraněn`);
                    await fetchStudents();
                    onChanged?.();
                } catch (err: any) {
                    onMessage(`Smazání účtu selhalo: ${err.message}`);
                }
            }
        });
    };

    const handleResetPasswordSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!resetPasswordStudent || !newResetPassword || isResettingPassword) return;
        setIsResettingPassword(true);
        try {
            let resp: Response;
            const payload = { password: newResetPassword };
            resp = await apiFetch(`/teacher/students/${resetPasswordStudent.uuid}/reset-password`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': token },
                    body: JSON.stringify(payload)
                });
            if (!resp.ok) {
                const err = await resp.json().catch(() => ({}));
                throw new Error(err.error || `Server responded with ${resp.status}`);
            }
            onMessage(`Heslo pro ${resetPasswordStudent.email} bylo úspěšně změněno`);
            setResetPasswordStudent(null);
            setNewResetPassword('');
        } catch (err: any) {
            onMessage(`Změna hesla selhala: ${err.message}`);
        } finally {
            setIsResettingPassword(false);
        }
    };

    const filteredStudents = students.filter(st => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase().trim();
        return (st.email || '').toLowerCase().includes(q) || (st.uuid || '').toLowerCase().includes(q);
    });


    return (
        <div>
            <ConfirmModal 
                isOpen={confirmDialog.isOpen}
                message={confirmDialog.message}
                onConfirm={confirmDialog.onConfirm}
                onCancel={() => setConfirmDialog(prev => ({ ...prev, isOpen: false }))}
            />

            {resetPasswordStudent && (
                <div className="modal-backdrop" onClick={() => setResetPasswordStudent(null)}>
                    <div className="modal" style={{ maxWidth: '420px' }} onClick={e => e.stopPropagation()}>
                        <h3>Resetovat heslo pro {resetPasswordStudent.email}</h3>
                        <form onSubmit={handleResetPasswordSubmit}>
                            <div className="form-group" style={{ marginBottom: '14px' }}>
                                <label>Nové heslo</label>
                                <input 
                                    type="password"
                                    value={newResetPassword}
                                    onChange={e => setNewResetPassword(e.target.value)}
                                    placeholder="Zadejte nové silné heslo"
                                    required
                                    autoFocus
                                />
                            </div>
                            <div className="modal-actions">
                                <button 
                                    type="button" 
                                    className="btn btn-secondary" 
                                    onClick={() => setResetPasswordStudent(null)}
                                    disabled={isResettingPassword}
                                >
                                    Zrušit
                                </button>
                                <button 
                                    type="submit" 
                                    className="btn btn-primary"
                                    disabled={!newResetPassword || isResettingPassword}
                                >
                                    {isResettingPassword ? 'Ukládání...' : 'Nastavit heslo'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            <div className="list-toolbar">
                {students.length > 8 && (
                    <input
                        type="search"
                        className="search-input"
                        placeholder="Hledat podle e-mailu"
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                    />
                )}
                <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setShowEnrollForm(prev => !prev)}>
                    {showEnrollForm ? 'Zavřít' : 'Nový účet'}
                </button>
            </div>

            {showEnrollForm && (
                <form onSubmit={handleEnrollStudent} className="card" style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
                    <div className="form-group" style={{ margin: 0, flex: '2 1 220px' }}>
                        <label>E-mail</label>
                        <input type="email" value={newEmail} onChange={e => setNewEmail(e.target.value)} placeholder="student@skola.cz" required />
                    </div>
                    <div className="form-group" style={{ margin: 0, flex: '1 1 160px' }}>
                        <label>Heslo</label>
                        <input type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} required minLength={8} />
                    </div>
                    <div className="form-group" style={{ margin: 0, flex: '0 1 130px' }}>
                        <label>Role</label>
                        <select value={newRole} onChange={e => setNewRole(e.target.value as any)}>
                            <option value="student">Student</option>
                            <option value="teacher">Učitel</option>
                        </select>
                    </div>
                    <button type="submit" className="btn btn-primary" disabled={isSubmitting || !newEmail.trim() || !newPassword}>
                        {isSubmitting ? 'Vytvářím…' : 'Vytvořit'}
                    </button>
                </form>
            )}

            <div className="table-container">
                <table className="vm-table simple">
                    <thead>
                        <tr>
                            <th>Účet</th>
                            <th>Stroje</th>
                            <th>Laboratoře</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody>
                        {isLoading && students.length === 0 && (
                            <tr><td colSpan={4} className="text-center text-muted" style={{ padding: 20 }}>Načítám…</td></tr>
                        )}
                        {filteredStudents.map(st => (
                            <tr key={st.uuid || st.email}>
                                <td>
                                    <span className="fw-500">{st.email}</span>
                                    {st.role === 'teacher' && <span className="tag kind" style={{ marginLeft: 8 }}>Učitel</span>}
                                </td>
                                <td>
                                    {st.vm_count || 0}
                                    {(st.running_vms || 0) > 0 && <span className="text-muted"> · {st.running_vms} běží</span>}
                                </td>
                                <td>{st.lab_count || 0}</td>
                                <td>
                                    <div className="row-actions">
                                        {onDeployLabForStudent && (
                                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onDeployLabForStudent(st.uuid)}>Nasadit lab</button>
                                        )}
                                        <RowMenu items={[
                                            onViewStudentVMs && { label: 'Zobrazit stroje', onClick: () => onViewStudentVMs(st.email) },
                                            { label: 'Nastavit nové heslo…', onClick: () => { setResetPasswordStudent(st); setNewResetPassword(''); } },
                                            { divider: true },
                                            { label: 'Smazat účet', danger: true, onClick: () => handleDeleteStudent(st) },
                                        ]} />
                                    </div>
                                </td>
                            </tr>
                        ))}
                        {!isLoading && filteredStudents.length === 0 && (
                            <tr><td colSpan={4} className="text-center text-muted" style={{ padding: 20 }}>Žádné účty.</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
