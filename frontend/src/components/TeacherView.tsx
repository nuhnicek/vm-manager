import { useState, useEffect, useMemo } from 'react';
import { main } from '../../wailsjs/go/models';
import { LabTemplate, LabInstance, ProxmoxNode, TeacherStudentInfo } from '../types';
import { CreateLabModal } from './CreateLabModal';
import { TemplatesManager } from './TemplatesManager';
import { ConfirmModal } from './ConfirmModal';
import { NetworkTopologyModal } from './NetworkTopologyModal';
import { apiFetch } from '../api';
import { AuditLogView } from './AuditLogView';
import { ClassesView, SchoolClass } from './ClassesView';
import { RowMenu } from './RowMenu';
import { nextClockTime, addDays, formatWhen, DELETE_AFTER_OPTIONS } from '../schedule';

interface TeacherViewProps {
    token: string;
    nodes: ProxmoxNode[];
    templates: main.Template[];
    vms: main.VM[];
    onRefreshNodes: () => void;
    onRefreshVMs: () => void;
    onMessage: (msg: string) => void;
    onStartVM?: (id: string, name: string, node?: string) => void;
    onStopVM?: (id: string, name: string, node?: string) => void;
    onDeleteVM?: (id: string, name: string, node?: string) => void;
    onOpenConsole?: (id: string, node?: string) => void;
    /** When provided, tab navigation is driven by the app sidebar. */
    activeTab?: TeacherTab;
    onTabChange?: (tab: TeacherTab) => void;
    /** Show one student's machines in the machine list. */
    onViewStudentVMs?: (email: string) => void;
}

export type TeacherTab = 'labs' | 'templates' | 'classes' | 'audit';

export function TeacherView({
    token,
    nodes,
    templates,
    vms,
    onRefreshNodes,
    onRefreshVMs,
    onMessage,
    onStartVM,
    onStopVM,
    onDeleteVM,
    onOpenConsole,
    activeTab: controlledTab,
    onTabChange,
    onViewStudentVMs,
}: TeacherViewProps) {
    const [localTab, setLocalTab] = useState<TeacherTab>('labs');
    const activeTab = controlledTab ?? localTab;
    const setActiveTab = (t: TeacherTab) => (onTabChange ? onTabChange(t) : setLocalTab(t));
    const [labTemplates, setLabTemplates] = useState<LabTemplate[]>([]);
    const [labInstances, setLabInstances] = useState<LabInstance[]>([]);
    const [students, setStudents] = useState<TeacherStudentInfo[]>([]);
    const [classes, setClasses] = useState<SchoolClass[]>([]);

    const [isLoading, setIsLoading] = useState(false);
    const [isCreateLabOpen, setIsCreateLabOpen] = useState(false);


    const [deployingLab, setDeployingLab] = useState<LabTemplate | null>(null);
    const [deployStudentUUID, setDeployStudentUUID] = useState<string>('');
    const [deployLabPrefix, setDeployLabPrefix] = useState<string>('');
    const [deployEndTime, setDeployEndTime] = useState<string>('');
    const [deployDeleteDays, setDeployDeleteDays] = useState<number>(0);
    const [isDeploying, setIsDeploying] = useState(false);
    const [deployProgressText, setDeployProgressText] = useState<string>('');

    const [labTemplateSearch, setLabTemplateSearch] = useState('');
    const [selectedCategory, setSelectedCategory] = useState<string>('all');
    const [instanceSearch, setInstanceSearch] = useState('');
    const [instanceStatusFilter, setInstanceStatusFilter] = useState<'all' | 'running' | 'stopped'>('all');

    const [confirmDialog, setConfirmDialog] = useState<{
        isOpen: boolean;
        message: string;
        onConfirm: () => void;
    }>({
        isOpen: false,
        message: '',
        onConfirm: () => {}
    });

    const [topologyVMs, setTopologyVMs] = useState<main.VM[] | null>(null);

    const fetchLabs = async () => {
        setIsLoading(true);
        try {
            let respTpl: Response;
            respTpl = await apiFetch('/labs/templates', { headers: { 'Authorization': token } });
            if (respTpl.ok) {
                const data = await respTpl.json();
                setLabTemplates(data || []);
            }

            let respInst: Response;
            respInst = await apiFetch('/labs/instances', { headers: { 'Authorization': token } });
            if (respInst.ok) {
                const data = await respInst.json();
                setLabInstances(data || []);
            }

            let respStudents: Response;
            respStudents = await apiFetch('/teacher/students', { headers: { 'Authorization': token } });
            if (respStudents.ok) {
                const stData = await respStudents.json();
                setStudents(stData || []);
            }

            const respClasses = await apiFetch('/teacher/classes');
            if (respClasses.ok) {
                setClasses((await respClasses.json()) || []);
            }
        } catch (err) {
            console.error('Failed to load teacher lab data:', err);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchLabs();
    }, [token]);

    const categories = useMemo(() => {
        const set = new Set<string>();
        labTemplates.forEach(t => {
            if (t.category) set.add(t.category);
        });
        return Array.from(set);
    }, [labTemplates]);

    const filteredTemplates = useMemo(() => {
        return labTemplates.filter(lab => {
            const matchesSearch = 
                (lab.name || '').toLowerCase().includes(labTemplateSearch.toLowerCase()) ||
                lab.description?.toLowerCase().includes(labTemplateSearch.toLowerCase()) ||
                lab.category?.toLowerCase().includes(labTemplateSearch.toLowerCase()) ||
                lab.vms?.some(v => (v.name || '').toLowerCase().includes(labTemplateSearch.toLowerCase()));
            const matchesCat = selectedCategory === 'all' || lab.category === selectedCategory;
            return matchesSearch && matchesCat;
        });
    }, [labTemplates, labTemplateSearch, selectedCategory]);

    const filteredInstances = useMemo(() => {
        return labInstances.filter(inst => {
            const matchesSearch =
                (inst.lab_name || '').toLowerCase().includes(instanceSearch.toLowerCase()) ||
                (inst.id || '').toLowerCase().includes(instanceSearch.toLowerCase()) ||
                (inst.owner_email && inst.owner_email.toLowerCase().includes(instanceSearch.toLowerCase())) ||
                inst.vms?.some(v => (v.name || '').toLowerCase().includes(instanceSearch.toLowerCase()) || String(v.vmid).includes(instanceSearch));
            const matchesStatus =
                instanceStatusFilter === 'all' ||
                (instanceStatusFilter === 'running' && inst.status === 'running') ||
                (instanceStatusFilter === 'stopped' && inst.status !== 'running');
            return matchesSearch && matchesStatus;
        });
    }, [labInstances, instanceSearch, instanceStatusFilter]);

    /** Students for a bulk deploy (whole school or one class), or null for a single target. */
    const deployTargets = (): TeacherStudentInfo[] | null => {
        if (deployStudentUUID === '__ALL_STUDENTS__') {
            return students.filter(s => s.role === 'student' || !s.role);
        }
        if (deployStudentUUID.startsWith('class:')) {
            const cls = classes.find(c => `class:${c.id}` === deployStudentUUID);
            const members = new Set(cls?.student_uuids || []);
            return students.filter(s => members.has(s.uuid));
        }
        return null;
    };
    const bulkCount = deployTargets()?.length ?? 0;
    const isBulkDeploy = deployStudentUUID === '__ALL_STUDENTS__' || deployStudentUUID.startsWith('class:');

    /** End and delete times chosen in the deploy dialog. */
    const deploySchedule = (now: Date = new Date()) => {
        const endsAt = deployEndTime ? nextClockTime(deployEndTime, now) : null;
        const deleteAt = deployDeleteDays > 0 ? addDays(endsAt || now, deployDeleteDays) : null;
        return { endsAt, deleteAt };
    };

    const updateSchedule = async (inst: LabInstance, endsAt: Date | null) => {
        try {
            const resp = await apiFetch(`/labs/instances/${inst.id}/schedule`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ends_at: endsAt ? endsAt.toISOString() : null, delete_at: inst.delete_at ?? null }),
            });
            if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error || `HTTP ${resp.status}`);
            onMessage(endsAt ? `Laboratoř skončí ${formatWhen(endsAt)}.` : 'Automatické ukončení zrušeno.');
            await fetchLabs();
        } catch (err: any) {
            onMessage(`Změna času selhala: ${err.message}`);
        }
    };

    const handleDeploySubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!deployingLab || isDeploying) return;
        setIsDeploying(true);

        const schedule = deploySchedule();
        const deploySingle = async (studentUuid: string, prefix: string) => {
            const payload: Record<string, unknown> = {
                template_id: deployingLab.id,
                student_uuid: studentUuid,
                lab_prefix: prefix,
            };
            if (schedule.endsAt) payload.ends_at = schedule.endsAt.toISOString();
            if (schedule.deleteAt) payload.delete_at = schedule.deleteAt.toISOString();
            let resp: Response;
            resp = await apiFetch('/labs/deploy', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': token },
                    body: JSON.stringify(payload)
                });
            if (!resp.ok) {
                const errData = await resp.json().catch(() => ({}));
                throw new Error(errData.error || `Server responded with ${resp.status}`);
            }
            return await resp.json();
        };

        try {
            const bulkTargets = deployTargets();
            if (bulkTargets) {
                const targetStudents = bulkTargets;
                if (targetStudents.length === 0) {
                    throw new Error(deployStudentUUID.startsWith('class:') ? 'Ve třídě nejsou žádní studenti.' : 'V databázi nejsou žádní studenti k hromadnému nasazení.');
                }

                let successCount = 0;
                let failCount = 0;

                for (let i = 0; i < targetStudents.length; i++) {
                    const st = targetStudents[i];
                    setDeployProgressText(`Nasazuji pro ${st.email} (${i + 1}/${targetStudents.length})...`);
                    const studentPrefix = deployLabPrefix.trim() 
                        ? `${deployLabPrefix.trim()}-${st.email.split('@')[0]}`.slice(0, 20)
                        : `${deployingLab.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${st.email.split('@')[0]}`.slice(0, 20);

                    try {
                        await deploySingle(st.uuid, studentPrefix);
                        successCount++;
                    } catch (err: any) {
                        console.error(`Failed to deploy lab for ${st.email}:`, err);
                        failCount++;
                    }
                }

                onMessage(`Hromadné nasazení dokončeno: ${successCount} úspěšně, ${failCount} selhalo.`);
            } else {
                setDeployProgressText('Vytvářím a propojuji virtuální stroje...');
                const basePrefix = deployLabPrefix.trim() || deployingLab.name.toLowerCase().replace(/[^a-z0-9]/g, '-').slice(0, 16);
                const instance = await deploySingle(deployStudentUUID, basePrefix);
                onMessage(`Laboratoř ${deployingLab.name} byla úspěšně nasazena (Instance: ${instance.id || 'Aktivní'})`);
            }

            setDeployingLab(null);
            setDeployStudentUUID('');
            setDeployLabPrefix('');
            setDeployEndTime('');
            setDeployDeleteDays(0);
            setDeployProgressText('');
            await fetchLabs();
            onRefreshVMs();
            onRefreshNodes();
        } catch (err: any) {
            onMessage(`Nasazení laboratoře selhalo: ${err.message}`);
        } finally {
            setIsDeploying(false);
            setDeployProgressText('');
        }
    };

    const handleStartInstance = async (id: string) => {
        try {
            let resp: Response;
            resp = await apiFetch(`/labs/instances/${id}/start`, {
                    method: 'POST',
                    headers: { 'Authorization': token }
                });
            if (resp.ok) {
                onMessage(`Laboratorní instance ${id} byla spuštěna`);
                await fetchLabs();
                onRefreshVMs();
            }
        } catch (err: any) {
            onMessage(`Nepodařilo se spustit laboratorní instanci: ${err.message}`);
        }
    };

    const handleStopInstance = async (id: string) => {
        try {
            let resp: Response;
            resp = await apiFetch(`/labs/instances/${id}/stop`, {
                    method: 'POST',
                    headers: { 'Authorization': token }
                });
            if (resp.ok) {
                onMessage(`Laboratorní instance ${id} byla zastavena`);
                await fetchLabs();
                onRefreshVMs();
            }
        } catch (err: any) {
            onMessage(`Nepodařilo se zastavit laboratorní instanci: ${err.message}`);
        }
    };

    const confirmDeleteInstance = (id: string) => {
        setConfirmDialog({
            isOpen: true,
            message: `Opravdu chcete smazat laboratorní instanci ${id} a všechny její přiřazené virtuální stroje?`,
            onConfirm: async () => {
                setConfirmDialog(prev => ({ ...prev, isOpen: false }));
                try {
                    let resp: Response;
                    resp = await apiFetch(`/labs/instances/${id}`, {
                            method: 'DELETE',
                            headers: { 'Authorization': token }
                        });
                    if (resp.ok) {
                        onMessage(`Laboratorní instance ${id} byla smazána`);
                        await fetchLabs();
                        onRefreshVMs();
                        onRefreshNodes();
                    }
                } catch (err: any) {
                    onMessage(`Nepodařilo se smazat laboratorní instanci: ${err.message}`);
                }
            }
        });
    };

    const confirmDeleteTemplate = (id: string, name: string) => {
        setConfirmDialog({
            isOpen: true,
            message: `Opravdu chcete smazat návrh laboratorního scénáře "${name}" (ID: ${id})?`,
            onConfirm: async () => {
                setConfirmDialog(prev => ({ ...prev, isOpen: false }));
                try {
                    let resp: Response;
                    resp = await apiFetch(`/labs/templates/${id}`, {
                            method: 'DELETE',
                            headers: { 'Authorization': token }
                        });
                    if (resp.ok) {
                        onMessage(`Šablona laboratoře "${name}" byla odstraněna`);
                        await fetchLabs();
                    }
                } catch (err: any) {
                    onMessage(`Nepodařilo se smazat šablonu laboratoře: ${err.message}`);
                }
            }
        });
    };

    const handleOpenInstanceTopology = (inst: LabInstance) => {
        const instanceVmIds = new Set(inst.vms?.map(v => v.vmid) || []);
        const matchedVMs = vms.filter(v => instanceVmIds.has(v.id));
        if (matchedVMs.length > 0) {
            setTopologyVMs(matchedVMs);
        } else {
            const fallbackVMs: main.VM[] = (inst.vms || []).map(v => ({
                id: v.vmid,
                name: v.name,
                status: inst.status === 'running' ? 'running' : 'stopped',
                cpu: 1,
                ram: 1024,
                disk: 10,
                ip: '',
                node: (v as any).node || 'pve',
                nics: []
            } as any));
            setTopologyVMs(fallbackVMs);
        }
    };

    const handleOpenVMConsole = (vmid: number) => {
        const found = vms.find(v => v.id === vmid);
        if (found && onOpenConsole) {
            onOpenConsole(String(found.id), found.node);
        } else if (onOpenConsole) {
            onOpenConsole(String(vmid), 'pve1');
        }
    };

    const runningInstancesCount = useMemo(() => {
        return labInstances.filter(i => i.status === 'running').length;
    }, [labInstances]);

    return (
        <div>
            <ConfirmModal 
                isOpen={confirmDialog.isOpen}
                message={confirmDialog.message}
                onConfirm={confirmDialog.onConfirm}
                onCancel={() => setConfirmDialog(prev => ({ ...prev, isOpen: false }))}
            />

            <NetworkTopologyModal 
                isOpen={topologyVMs !== null}
                vms={topologyVMs || []}
                onClose={() => setTopologyVMs(null)}
            />

            <CreateLabModal 
                isOpen={isCreateLabOpen}
                onClose={() => setIsCreateLabOpen(false)}
                templates={templates}
                token={token}
                onLabCreated={(newLab) => {
                    setLabTemplates(prev => [...prev, newLab]);
                    onMessage(`Laboratorní scénář ${newLab.name} byl úspěšně vytvořen`);
                }}
            />

            {deployingLab && (
                <div className="modal-backdrop" onClick={() => !isDeploying && setDeployingLab(null)}>
                    <div className="modal modal-lg" onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                            <h3 style={{ margin: 0 }}>Nasadit laboratoř: {deployingLab.name}</h3>
                            {!isDeploying && (
                                <button className="btn btn-secondary btn-sm" onClick={() => setDeployingLab(null)}>
                                    Zavřít
                                </button>
                            )}
                        </div>
                        <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginBottom: '16px' }}>
                            {deployingLab.description}
                        </p>
                        <form onSubmit={handleDeploySubmit}>
                            <div className="form-group" style={{ marginBottom: '14px' }}>
                                <label>Cílový příjemce / Skupina</label>
                                <select 
                                    value={deployStudentUUID} 
                                    onChange={e => setDeployStudentUUID(e.target.value)}
                                    disabled={isDeploying}
                                >
                                    <option value="">Já sám (Učitelské testovací prostředí)</option>
                                    {students.length > 0 && (
                                        <option value="__ALL_STUDENTS__" style={{ fontWeight: 600, color: 'var(--primary-color)' }}>
                                            Všichni studenti ({students.length}) - Hromadné nasazení
                                        </option>
                                    )}
                                    {classes.length > 0 && (
                                        <optgroup label="Třídy">
                                            {classes.map(c => (
                                                <option key={c.id} value={`class:${c.id}`}>
                                                    Třída {c.name} ({c.student_uuids.length})
                                                </option>
                                            ))}
                                        </optgroup>
                                    )}
                                    <optgroup label="Jednotliví studenti">
                                        {students.map(s => (
                                            <option key={s.uuid} value={s.uuid}>
                                                {s.email} {s.role ? `[${s.role}]` : ''}
                                            </option>
                                        ))}
                                    </optgroup>
                                </select>
                            </div>
                            <div style={{ display: 'flex', gap: 12, marginBottom: 14 }}>
                                <div className="form-group" style={{ margin: 0, flex: 1 }}>
                                    <label>Konec hodiny (volitelné)</label>
                                    <input type="time" value={deployEndTime} onChange={e => setDeployEndTime(e.target.value)} disabled={isDeploying} />
                                </div>
                                <div className="form-group" style={{ margin: 0, flex: 1 }}>
                                    <label>Smazat stroje</label>
                                    <select value={deployDeleteDays} onChange={e => setDeployDeleteDays(Number(e.target.value))} disabled={isDeploying}>
                                        {DELETE_AFTER_OPTIONS.map(o => <option key={o.days} value={o.days}>{o.label}</option>)}
                                    </select>
                                </div>
                            </div>
                            <p className="text-muted" style={{ fontSize: 13, margin: '0 0 18px' }}>
                                {(() => {
                                    const n = deployingLab.vms?.length || 0;
                                    const total = isBulkDeploy ? n * bulkCount : n;
                                    const { endsAt, deleteAt } = deploySchedule();
                                    return [
                                        `Vytvoří se ${total} ${total === 1 ? 'stroj' : total < 5 ? 'stroje' : 'strojů'}${isBulkDeploy ? ` (${n} pro každého z ${bulkCount} studentů)` : ''}.`,
                                        endsAt ? ` Stroje se zastaví ${formatWhen(endsAt)}.` : '',
                                        deleteAt ? ` Smažou se ${formatWhen(deleteAt)}.` : '',
                                    ].join('');
                                })()}
                            </p>

                            {isDeploying && deployProgressText && (
                                <div style={{ marginBottom: '14px', padding: '10px 14px', background: 'var(--badge-bg)', borderRadius: '6px', fontSize: '13px', fontWeight: 500 }}>
                                    {deployProgressText}
                                </div>
                            )}

                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                                <button type="button" className="btn btn-secondary" onClick={() => setDeployingLab(null)} disabled={isDeploying}>
                                    Zrušit
                                </button>
                                <button type="submit" className="btn btn-primary" disabled={isDeploying}>
                                    {isDeploying ? 'Nasazuji...' : isBulkDeploy ? `Nasadit ${bulkCount} studentům` : 'Spustit instanci'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {onTabChange && (
                <div className="page-head">
                    <div>
                        <h1>{{ labs: 'Laboratoře', classes: 'Třídy a studenti', templates: 'Šablony', audit: 'Záznam aktivit' }[activeTab]}</h1>
                        <p>{{
                            labs: 'Scénáře, které můžete nasadit studentům, a laboratoře, které právě běží.',
                            classes: 'Účty studentů a třídy. Import ze seznamu, nasazení laboratoře celé třídě.',
                            templates: 'Základní obrazy, ze kterých se klonují stroje a laboratoře.',
                            audit: 'Kdo co kdy udělal: přihlášení, práce se stroji a sítěmi, konzole a zásahy učitelů.',
                        }[activeTab]}</p>
                    </div>
                </div>
            )}


            {activeTab === 'labs' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                    {labInstances.length > 0 && (
                        <section>
                            <div className="section-head">
                                <h2>Nasazené laboratoře</h2>
                                <span className="text-muted">{runningInstancesCount} běží z {labInstances.length}</span>
                                {labInstances.length > 8 && (
                                    <input
                                        type="search"
                                        className="search-input"
                                        style={{ marginLeft: 'auto', maxWidth: 280 }}
                                        placeholder="Hledat laboratoř nebo studenta"
                                        value={instanceSearch}
                                        onChange={e => setInstanceSearch(e.target.value)}
                                    />
                                )}
                            </div>
                            <div className="table-container">
                                <table className="vm-table simple">
                                    <thead>
                                        <tr>
                                            <th>Laboratoř</th>
                                            <th>Student</th>
                                            <th>Stroje</th>
                                            <th></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredInstances.map(inst => {
                                            const running = inst.status === 'running';
                                            return (
                                                <tr key={inst.id}>
                                                    <td>
                                                        <div className="vm-cell">
                                                            <span className={`led${running ? ' on' : ''}`} />
                                                            <div>
                                                                <div className="vm-name">{inst.lab_name}</div>
                                                                <div className="vm-sub">
                                                                    {running ? 'Běží' : inst.status === 'ready' ? 'Připraveno' : 'Zastaveno'}
                                                                    {inst.ends_at && !inst.ended && ` · do ${formatWhen(inst.ends_at)}`}
                                                                    {inst.delete_at && ` · smaže se ${formatWhen(inst.delete_at)}`}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td>{inst.owner_email || <span className="text-muted">učitel</span>}</td>
                                                    <td className="text-muted" style={{ fontSize: 13 }}>
                                                        {(inst.vms || []).map(v => v.template_vm_name || v.name).join(', ')}
                                                    </td>
                                                    <td>
                                                        <div className="row-actions">
                                                            {running ? (
                                                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleStopInstance(inst.id)}>Zastavit</button>
                                                            ) : (
                                                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleStartInstance(inst.id)}>Spustit</button>
                                                            )}
                                                            <RowMenu items={[
                                                                running && { label: inst.ends_at && !inst.ended ? 'Prodloužit o 15 minut' : 'Ukončit za 45 minut', onClick: () => updateSchedule(inst, new Date(Math.max(inst.ends_at && !inst.ended ? new Date(inst.ends_at).getTime() : Date.now(), Date.now()) + (inst.ends_at && !inst.ended ? 15 : 45) * 60000)) },
                                                                inst.ends_at && !inst.ended && { label: 'Zrušit automatické ukončení', onClick: () => updateSchedule(inst, null) },
                                                                { label: 'Topologie', onClick: () => handleOpenInstanceTopology(inst) },
                                                                ...(inst.vms || []).map(v => ({ label: `Konzole: ${v.template_vm_name || v.name}`, onClick: () => handleOpenVMConsole(v.vmid) })),
                                                                { divider: true as const },
                                                                { label: 'Smazat laboratoř', danger: true, onClick: () => confirmDeleteInstance(inst.id) },
                                                            ]} />
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                        {filteredInstances.length === 0 && (
                                            <tr><td colSpan={4} className="text-center text-muted" style={{ padding: 20 }}>Nic neodpovídá hledání.</td></tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </section>
                    )}

                    <section>
                        <div className="section-head">
                            <h2>Scénáře</h2>
                            <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setIsCreateLabOpen(true)}>
                                Nový scénář
                            </button>
                        </div>
                        {labTemplates.length > 8 && (
                            <div className="list-toolbar">
                                <input
                                    type="search"
                                    className="search-input"
                                    placeholder="Hledat scénář"
                                    value={labTemplateSearch}
                                    onChange={e => setLabTemplateSearch(e.target.value)}
                                />
                            </div>
                        )}
                        <div className="table-container">
                            <table className="vm-table simple">
                                <tbody>
                                    {filteredTemplates.map(lab => (
                                        <tr key={lab.id}>
                                            <td>
                                                <div className="vm-name">
                                                    {lab.name}
                                                    {lab.difficulty && (
                                                        <span className="tag kind">
                                                            {({ easy: 'snadná', medium: 'střední', hard: 'náročná' } as Record<string, string>)[(lab.difficulty || '').toLowerCase()] || lab.difficulty}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="vm-sub lab-desc">{lab.description}</div>
                                            </td>
                                            <td className="text-muted" style={{ whiteSpace: 'nowrap', fontSize: 13 }}>
                                                {lab.vms?.length || 0} {(lab.vms?.length || 0) === 1 ? 'stroj' : (lab.vms?.length || 0) < 5 ? 'stroje' : 'strojů'}
                                            </td>
                                            <td>
                                                <div className="row-actions">
                                                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setDeployingLab(lab)}>Nasadit</button>
                                                    <RowMenu items={[
                                                        { label: 'Smazat scénář', danger: true, onClick: () => confirmDeleteTemplate(lab.id, lab.name) },
                                                    ]} />
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                    {filteredTemplates.length === 0 && (
                                        <tr><td colSpan={3} className="text-center text-muted" style={{ padding: 24 }}>
                                            {labTemplates.length === 0 ? 'Zatím žádné scénáře.' : 'Nic neodpovídá hledání.'}
                                        </td></tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </section>
                </div>
            )}

            {activeTab === 'templates' && (
                <TemplatesManager 
                    templates={templates}
                    vms={vms}
                    nodes={nodes}
                    token={token}
                    onRefresh={onRefreshVMs}
                    onMessage={onMessage}
                />
            )}


            {activeTab === 'audit' && <AuditLogView onMessage={onMessage} />}

            {activeTab === 'classes' && (
                <ClassesView
                    students={students}
                    onMessage={onMessage}
                    onStudentsChanged={fetchLabs}
                    onClassesChanged={setClasses}
                    token={token}
                    onViewStudentVMs={(email: string) => onViewStudentVMs?.(email)}
                    onDeployLabForStudent={(studentUuid: string) => {
                        setDeployStudentUUID(studentUuid);
                        setActiveTab('labs');
                        if (labTemplates.length > 0) setDeployingLab(labTemplates[0]);
                    }}
                    onDeployLabForClass={(cls: SchoolClass) => {
                        setDeployStudentUUID(`class:${cls.id}`);
                        setActiveTab('labs');
                        if (labTemplates.length > 0) {
                            setDeployingLab(labTemplates[0]);
                        } else {
                            onMessage('Nejdřív vytvořte laboratorní scénář.');
                        }
                    }}
                />
            )}

        </div>
    );
}
