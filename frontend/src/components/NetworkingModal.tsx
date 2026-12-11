import { useState, useEffect } from 'react';
import { main } from '../../wailsjs/go/models';

interface NetworkingModalProps {
    vm: main.VM | null;
    allVMs: main.VM[];
    onClose: () => void;
    onAddNIC: () => void | Promise<void>;
    onRemoveNIC: (nic: string) => void | Promise<void>;
    onConnect: (localNic: string, targetVmId: string, targetNic: string) => void | Promise<void>;
    onDisconnect: (targetVmId: string, localNic?: string, targetNic?: string) => void | Promise<void>;
    onConnectLabNetwork?: () => void | Promise<void>;
    onDisconnectLabNetwork?: () => void | Promise<void>;
}

export function NetworkingModal({
    vm,
    allVMs,
    onClose,
    onAddNIC,
    onRemoveNIC,
    onConnect,
    onDisconnect,
    onConnectLabNetwork,
    onDisconnectLabNetwork,
}: NetworkingModalProps) {
    const [connectionTargetId, setConnectionTargetId] = useState<string>('');
    const [localNic, setLocalNic] = useState<string>('');
    const [targetNic, setTargetNic] = useState<string>('');
    const [actionLoading, setActionLoading] = useState<string | null>(null);

    const getUnusedNICs = (targetVM: main.VM) => {
        const used = (targetVM.connections || []).map(c => c.local_nic);
        return (targetVM.available_nics || []).filter(nic => !used.includes(nic));
    };

    useEffect(() => {
        if (vm) {
            const unusedLocal = getUnusedNICs(vm);
            if (!localNic || !unusedLocal.includes(localNic)) {
                setLocalNic(unusedLocal.length > 0 ? unusedLocal[0] : '');
            }
        }
    }, [vm]);

    useEffect(() => {
        if (connectionTargetId) {
            if (connectionTargetId === '__LAB_NETWORK__') {
                setTargetNic('internet');
                return;
            }
            const tgtVM = allVMs.find(v => String(v.id) === String(connectionTargetId));
            if (tgtVM) {
                const unusedTarget = getUnusedNICs(tgtVM);
                if (!targetNic || !unusedTarget.includes(targetNic)) {
                    setTargetNic(unusedTarget.length > 0 ? unusedTarget[0] : '');
                }
            } else {
                setTargetNic('');
            }
        } else {
            setTargetNic('');
        }
    }, [connectionTargetId, allVMs]);

    if (!vm) return null;

    const unusedLocalNICs = getUnusedNICs(vm);
    const availableVMsToConnect = allVMs.filter(v => 
        String(v.id) !== String(vm.id) && 
        !(vm.connections || []).some(c => String(c.target_vm_id) === String(v.id))
    );

    const isLabSelected = connectionTargetId === '__LAB_NETWORK__';
    const tgtVM = connectionTargetId && !isLabSelected ? allVMs.find(v => String(v.id) === String(connectionTargetId)) : null;
    const unusedTargetNICs = tgtVM ? getUnusedNICs(tgtVM) : [];

    const handleConnectSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setActionLoading('connect');
        try {
            if (isLabSelected) {
                if (onConnectLabNetwork) {
                    await onConnectLabNetwork();
                }
                setConnectionTargetId('');
                setTargetNic('');
                return;
            }
            if (!connectionTargetId || !localNic || !targetNic) return;
            await onConnect(localNic, connectionTargetId, targetNic);
            setConnectionTargetId('');
            setTargetNic('');
        } finally {
            setActionLoading(null);
        }
    };

    const handleAddNICClick = async () => {
        setActionLoading('add_nic');
        try {
            await onAddNIC();
        } finally {
            setActionLoading(null);
        }
    };

    const handleRemoveNICClick = async (nic: string) => {
        setActionLoading('remove_' + nic);
        try {
            await onRemoveNIC(nic);
        } finally {
            setActionLoading(null);
        }
    };

    const handleConnectLabClick = async () => {
        if (!onConnectLabNetwork) return;
        setActionLoading('lab_connect');
        try {
            await onConnectLabNetwork();
        } finally {
            setActionLoading(null);
        }
    };

    const handleDisconnectLabClick = async () => {
        if (!onDisconnectLabNetwork) return;
        setActionLoading('lab_disconnect');
        try {
            await onDisconnectLabNetwork();
        } finally {
            setActionLoading(null);
        }
    };

    const handleDisconnectClick = async (targetVmId: string, lNic?: string, tNic?: string) => {
        setActionLoading('disconnect_' + targetVmId);
        try {
            await onDisconnect(targetVmId, lNic, tNic);
        } finally {
            setActionLoading(null);
        }
    };

    const hasInternet = Boolean((vm as any).has_internet);
    const connectionsCount = (vm.connections || []).length;

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content" style={{ maxWidth: '750px', width: '100%' }} onClick={e => e.stopPropagation()}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                    <h3 style={{ margin: 0 }}>Síť: {vm.name}</h3>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Zavřít</button>
                </div>

                <div className="table-container">
                    <table className="vm-table simple">
                        <tbody>
                            {(vm.available_nics || []).length === 0 && (
                                <tr><td className="text-muted" style={{ padding: 16 }}>Stroj nemá žádné síťové rozhraní.</td></tr>
                            )}
                            {(vm.available_nics || []).map(nic => {
                                const netDesc = (vm.networks || []).find(n => n.startsWith(nic + ':')) || '';
                                const isInternet = hasInternet && netDesc !== '' && !netDesc.includes('tag=');
                                const conn = (vm.connections || []).find(c => c.local_nic === nic);
                                const peer = conn ? allVMs.find(v => String(v.id) === String(conn.target_vm_id)) : undefined;
                                const busy = Boolean(actionLoading);
                                return (
                                    <tr key={nic}>
                                        <td style={{ width: 70 }}><code className="fw-500">{nic}</code></td>
                                        <td>
                                            {isInternet ? (
                                                <span><span className="led on" style={{ marginRight: 8 }} />Internet</span>
                                            ) : conn ? (
                                                <span>↔ <strong>{peer ? peer.name : `#${conn.target_vm_id}`}</strong> <span className="text-muted">({conn.target_nic})</span></span>
                                            ) : (
                                                <span className="text-muted">nepřipojeno</span>
                                            )}
                                        </td>
                                        <td>
                                            <div className="row-actions">
                                                {isInternet && onDisconnectLabNetwork && (
                                                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={handleDisconnectLabClick}>
                                                        {actionLoading === 'lab_disconnect' && <span className="btn-spinner" />}Odpojit
                                                    </button>
                                                )}
                                                {conn && (
                                                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => handleDisconnectClick(String(conn.target_vm_id), conn.local_nic, conn.target_nic)}>
                                                        {actionLoading === 'disconnect_' + conn.target_vm_id && <span className="btn-spinner" />}Odpojit
                                                    </button>
                                                )}
                                                {!isInternet && !conn && (
                                                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => handleRemoveNICClick(nic)} title="Odebrat síťovou kartu ze stroje">
                                                        {actionLoading === 'remove_' + nic && <span className="btn-spinner" />}Odebrat
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                {Boolean((vm as any).is_vulnerable) && !hasInternet && (
                    <p className="text-muted" style={{ fontSize: 13, marginTop: 8 }}>Zranitelný stroj nelze připojit k internetu.</p>
                )}

                {(availableVMsToConnect.length > 0 || !hasInternet) && unusedLocalNICs.length > 0 && (
                    <form onSubmit={handleConnectSubmit} style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 16 }}>
                        <div className="form-group" style={{ flex: '1 1 140px', minWidth: '120px', marginBottom: 0 }}>
                            <label>Rozhraní</label>
                            <select value={localNic} onChange={(e) => setLocalNic(e.target.value)} required>
                                <option value="">–</option>
                                {unusedLocalNICs.map(nic => (
                                    <option key={nic} value={nic}>{nic}</option>
                                ))}
                            </select>
                        </div>
                        <div className="form-group" style={{ flex: '2 1 220px', minWidth: '180px', marginBottom: 0 }}>
                            <label>Propojit s</label>
                            <select 
                                value={connectionTargetId} 
                                onChange={(e) => setConnectionTargetId(e.target.value)}
                                required
                            >
                                <option value="">Vyberte…</option>
                                {!hasInternet && (
                                    <option value="__LAB_NETWORK__">Internet</option>
                                )}
                                {availableVMsToConnect.map(v => {
                                    const uNics = getUnusedNICs(v);
                                    const optKey = `${(v as any).node || 'pve'}-${v.id}`;
                                    return (
                                        <option key={optKey} value={String(v.id)} disabled={uNics.length === 0}>
                                            {v.name}{uNics.length === 0 ? ' (nemá volné rozhraní)' : ''}
                                        </option>
                                    );
                                })}
                            </select>
                        </div>
                        {!isLabSelected && connectionTargetId && unusedTargetNICs.length > 0 && (
                            <div className="form-group" style={{ flex: '1 1 140px', minWidth: '120px', marginBottom: 0 }}>
                                <label>Jeho rozhraní</label>
                                <select value={targetNic} onChange={(e) => setTargetNic(e.target.value)} required>
                                    <option value="">–</option>
                                    {unusedTargetNICs.map(nic => (
                                        <option key={nic} value={nic}>{nic}</option>
                                    ))}
                                </select>
                            </div>
                        )}
                        <button 
                            type="submit" 
                            className="btn btn-primary" 
                            style={{ padding: '8px 16px' }} 
                            disabled={Boolean(actionLoading) || !connectionTargetId || (!isLabSelected && (!localNic || !targetNic))}
                        >
                            {actionLoading === 'connect' && <span className="btn-spinner" />}
                            {actionLoading === 'connect' ? 'Propojování...' : 'Propojit'}
                        </button>
                    </form>
                )}
                
                <div style={{ marginTop: 14 }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={handleAddNICClick} disabled={Boolean(actionLoading)}>
                        {actionLoading === 'add_nic' && <span className="btn-spinner" />}Přidat síťovou kartu
                    </button>
                    {unusedLocalNICs.length === 0 && (
                        <span className="text-muted" style={{ fontSize: 13, marginLeft: 10 }}>Pro další propojení je potřeba volná karta.</span>
                    )}
                </div>
            </div>
        </div>
    );
}
