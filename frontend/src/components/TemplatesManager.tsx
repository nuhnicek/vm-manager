import { useState } from 'react';
import { main } from '../../wailsjs/go/models';
import { ProxmoxNode } from '../types';
import { ConfirmModal } from './ConfirmModal';
import { RowMenu } from './RowMenu';
import { apiFetch } from '../api';

interface TemplatesManagerProps {
    templates: main.Template[];
    vms: main.VM[];
    nodes: ProxmoxNode[];
    token: string;
    onRefresh: () => void;
    onMessage: (msg: string) => void;
    onQuickDeployTemplate?: (templateId: string, node?: string) => void;
}

export function TemplatesManager({ 
    templates, 
    vms, 
    nodes, 
    token, 
    onRefresh, 
    onMessage,
    onQuickDeployTemplate 
}: TemplatesManagerProps) {
    const [activeAction, setActiveAction] = useState<'none' | 'convert' | 'clone'>('none');
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [selectedNodeFilter, setSelectedNodeFilter] = useState<string>('');

    const [convertVMKey, setConvertVMKey] = useState<string>('');
    const [cloneSourceVMKey, setCloneSourceVMKey] = useState<string>('');
    const [cloneName, setCloneName] = useState<string>('');
    const [cloneTargetNode, setCloneTargetNode] = useState<string>('');
    const [cloneRAM, setCloneRAM] = useState<number>(2048);
    const [cloneDescription, setCloneDescription] = useState<string>('');
    const [isProcessing, setIsProcessing] = useState(false);

    const [confirmDialog, setConfirmDialog] = useState<{
        isOpen: boolean;
        message: string;
        onConfirm: () => void;
    }>({
        isOpen: false,
        message: '',
        onConfirm: () => {}
    });

    const handleConvert = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!convertVMKey || isProcessing) return;
        setIsProcessing(true);
        try {
            const [nodeName, idStr] = convertVMKey.includes(':') 
                ? convertVMKey.split(':') 
                : ['', convertVMKey];
            const vmid = Number(idStr);
            const payload = { vmid, node: nodeName };
            let resp: Response;
            resp = await apiFetch('/vms/templates/convert', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': token },
                    body: JSON.stringify(payload)
                });
            if (!resp.ok) {
                const err = await resp.json().catch(() => ({}));
                throw new Error(err.error || `Failed with status ${resp.status}`);
            }
            onMessage(`Virtuální stroj ${vmid} (${nodeName || 'pve'}) byl úspěšně převeden na šablonu`);
            setActiveAction('none');
            setConvertVMKey('');
            onRefresh();
        } catch (err: any) {
            onMessage(`Chyba při převodu VM: ${err.message}`);
        } finally {
            setIsProcessing(false);
        }
    };

    const handleCloneAsTemplate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!cloneSourceVMKey || !cloneName.trim() || isProcessing) return;
        setIsProcessing(true);
        try {
            const [sourceNode, idStr] = cloneSourceVMKey.includes(':') 
                ? cloneSourceVMKey.split(':') 
                : ['', cloneSourceVMKey];
            const sourceVmid = Number(idStr);
            const payload = {
                source_vmid: sourceVmid,
                source_node: sourceNode,
                template_name: cloneName.trim(),
                target_node_id: cloneTargetNode,
                description: cloneDescription.trim(),
                ram_mb: Number(cloneRAM)
            };
            let resp: Response;
            resp = await apiFetch('/vms/templates/clone-as-template', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': token },
                    body: JSON.stringify(payload)
                });
            if (!resp.ok) {
                const err = await resp.json().catch(() => ({}));
                throw new Error(err.error || `Failed with status ${resp.status}`);
            }
            onMessage(`Šablona ${cloneName} byla úspěšně vytvořena z VM ${sourceVmid}`);
            setActiveAction('none');
            setCloneSourceVMKey('');
            setCloneName('');
            setCloneDescription('');
            onRefresh();
        } catch (err: any) {
            onMessage(`Chyba při vytváření šablony: ${err.message}`);
        } finally {
            setIsProcessing(false);
        }
    };

    const handleDeleteTemplate = (tpl: main.Template) => {
        const tplNode = (tpl as any).node || 'pve1';
        setConfirmDialog({
            isOpen: true,
            message: `Opravdu chcete SMAZAT šablonu ${tpl.name} (VMID: ${tpl.id}) na uzlu ${tplNode}? Tato akce trvale odstraní diskový obraz šablony.`,
            onConfirm: async () => {
                setConfirmDialog(prev => ({ ...prev, isOpen: false }));
                try {
                    let resp: Response;
                    const payload = { vmid: Number(tpl.id), node: tplNode };
                    resp = await apiFetch('/vms/delete', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'Authorization': token },
                            body: JSON.stringify(payload)
                        });
                    if (!resp.ok) {
                        const err = await resp.json().catch(() => ({}));
                        throw new Error(err.error || `Failed with status ${resp.status}`);
                    }
                    onMessage(`Šablona ${tpl.name} byla úspěšně smazána`);
                    onRefresh();
                } catch (err: any) {
                    onMessage(`Smazání šablony selhalo: ${err.message}`);
                }
            }
        });
    };

    const filteredTemplates = templates.filter(tpl => {
        const tplNode = (tpl as any).node;
        if (selectedNodeFilter && tplNode !== selectedNodeFilter) return false;
        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase().trim();
            const matchName = (tpl.name || '').toLowerCase().includes(q);
            const matchId = String(tpl.id).includes(q);
            const matchNode = (tplNode || '').toLowerCase().includes(q);
            if (!matchName && !matchId && !matchNode) return false;
        }
        return true;
    });

    const vmOptions = vms.map(v => {
        const nodeName = (v as any).node || 'pve1';
        return <option key={`${nodeName}:${v.id}`} value={`${nodeName}:${v.id}`}>{v.name} (#{v.id}, {nodeName})</option>;
    });

    return (
        <div>
            <ConfirmModal
                isOpen={confirmDialog.isOpen}
                message={confirmDialog.message}
                onConfirm={confirmDialog.onConfirm}
                onCancel={() => setConfirmDialog(prev => ({ ...prev, isOpen: false }))}
            />

            <div className="list-toolbar">
                {templates.length > 8 && (
                    <input
                        type="search"
                        className="search-input"
                        placeholder="Hledat šablonu"
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                    />
                )}
                <div style={{ marginLeft: 'auto' }}>
                    <RowMenu
                        label="Nová šablona"
                        className="btn btn-secondary btn-sm"
                        items={[
                            { label: 'Kopií existujícího stroje', onClick: () => setActiveAction('clone') },
                            { label: 'Převést stroj na šablonu (stroj zmizí)', onClick: () => setActiveAction('convert') },
                        ]}
                    />
                </div>
            </div>

            {activeAction === 'convert' && (
                <form onSubmit={handleConvert} className="card" style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
                    <div className="form-group" style={{ margin: 0, flex: '1 1 300px' }}>
                        <label>Stroj, který se změní na šablonu</label>
                        <select value={convertVMKey} onChange={e => setConvertVMKey(e.target.value)} required>
                            <option value="">Vyberte stroj…</option>
                            {vmOptions}
                        </select>
                    </div>
                    <button type="button" className="btn btn-secondary" onClick={() => setActiveAction('none')}>Zrušit</button>
                    <button type="submit" className="btn btn-primary" disabled={!convertVMKey || isProcessing}>
                        {isProcessing ? 'Převádím…' : 'Převést'}
                    </button>
                </form>
            )}

            {activeAction === 'clone' && (
                <form onSubmit={handleCloneAsTemplate} className="card" style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
                    <div className="form-group" style={{ margin: 0, flex: '1 1 240px' }}>
                        <label>Zdrojový stroj</label>
                        <select value={cloneSourceVMKey} onChange={e => setCloneSourceVMKey(e.target.value)} required>
                            <option value="">Vyberte stroj…</option>
                            {vmOptions}
                        </select>
                    </div>
                    <div className="form-group" style={{ margin: 0, flex: '1 1 200px' }}>
                        <label>Název šablony</label>
                        <input type="text" value={cloneName} onChange={e => setCloneName(e.target.value)} placeholder="např. debian12-site" required />
                    </div>
                    {nodes.length > 1 && (
                        <div className="form-group" style={{ margin: 0, flex: '0 1 160px' }}>
                            <label>Uzel</label>
                            <select value={cloneTargetNode} onChange={e => setCloneTargetNode(e.target.value)}>
                                <option value="">Automaticky</option>
                                {nodes.map(n => <option key={n.name} value={n.name}>{n.name}</option>)}
                            </select>
                        </div>
                    )}
                    <button type="button" className="btn btn-secondary" onClick={() => setActiveAction('none')}>Zrušit</button>
                    <button type="submit" className="btn btn-primary" disabled={!cloneSourceVMKey || !cloneName.trim() || isProcessing}>
                        {isProcessing ? 'Vytvářím…' : 'Vytvořit'}
                    </button>
                </form>
            )}

            <div className="table-container">
                <table className="vm-table simple">
                    <thead>
                        <tr>
                            <th>Šablona</th>
                            {nodes.length > 1 && <th>Uzel</th>}
                            <th></th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredTemplates.map(tpl => {
                            const tplNode = (tpl as any).node;
                            return (
                                <tr key={tplNode ? `${tplNode}-${tpl.id}` : String(tpl.id)}>
                                    <td>
                                        <div className="vm-name">{tpl.name}</div>
                                        <div className="vm-sub">#{tpl.id}</div>
                                    </td>
                                    {nodes.length > 1 && <td className="text-muted">{tplNode || '–'}</td>}
                                    <td>
                                        <div className="row-actions">
                                            {onQuickDeployTemplate && (
                                                <button type="button" className="btn btn-secondary btn-sm" onClick={() => onQuickDeployTemplate(String(tpl.id), tplNode)}>Vytvořit stroj</button>
                                            )}
                                            <RowMenu items={[{ label: 'Smazat šablonu', danger: true, onClick: () => handleDeleteTemplate(tpl) }]} />
                                        </div>
                                    </td>
                                </tr>
                            );
                        })}
                        {filteredTemplates.length === 0 && (
                            <tr><td colSpan={3} className="text-center text-muted" style={{ padding: 24 }}>
                                {templates.length === 0 ? 'Zatím žádné šablony.' : 'Nic neodpovídá hledání.'}
                            </td></tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
