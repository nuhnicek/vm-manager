import { useMemo, useState } from 'react';
import { main } from '../../wailsjs/go/models';
import { ExternalVNCModal } from './ExternalVNCModal';
import { CVEGuideModal } from './CVEGuideModal';
import { RowMenu } from './RowMenu';

interface VMTableProps {
    vms: main.VM[];
    userRole?: string;
    /** Teacher view: owner UUID → e-mail. */
    ownerEmails?: Record<string, string>;
    /** Teacher view: node names for the node filter. */
    nodeNames?: string[];
    selectedNode?: string;
    onSelectNode?: (node: string) => void;
    onStopAll?: () => void;
    onStartVM: (id: string, name: string, node?: string) => void;
    onStopVM: (id: string, name: string, node?: string) => void;
    onOpenConsole: (id: string, node?: string) => void;
    onManageNetworking: (vm: main.VM) => void;
    onDeleteVM: (id: string, name: string, node?: string) => void;
    onCreateVMClick?: () => void;
    onOpenCatalogClick?: () => void;
    onSetIPClick?: (vm: main.VM) => void;
    onConnectLabNetwork?: (vm: main.VM) => void;
    onDisconnectLabNetwork?: (vm: main.VM) => void;
    pendingActions?: Record<string, string>;
    /** Controlled search text (e.g. preset to a student's e-mail). */
    query?: string;
    onQueryChange?: (q: string) => void;
}

const SEARCH_THRESHOLD = 8;

const isRunningVM = (vm: main.VM) => /run/i.test(vm.status || '');

function plural(n: number, one: string, few: string, many: string) {
    return n === 1 ? one : n >= 2 && n <= 4 ? few : many;
}

export function VMTable({
    vms,
    userRole,
    ownerEmails = {},
    nodeNames = [],
    selectedNode = '',
    onSelectNode,
    onStopAll,
    onStartVM,
    onStopVM,
    onOpenConsole,
    onManageNetworking,
    onDeleteVM,
    onCreateVMClick,
    onOpenCatalogClick,
    onSetIPClick,
    onConnectLabNetwork,
    onDisconnectLabNetwork,
    pendingActions = {},
    query: controlledQuery,
    onQueryChange,
}: VMTableProps) {
    const isTeacher = userRole === 'teacher';
    const [localQuery, setLocalQuery] = useState('');
    const query = controlledQuery ?? localQuery;
    const setQuery = onQueryChange ?? setLocalQuery;
    const showSearch = vms.length > SEARCH_THRESHOLD || query !== '';
    const [cveVM, setCveVM] = useState<main.VM | null>(null);
    const [externalVNCVM, setExternalVNCVM] = useState<main.VM | null>(null);

    const owner = (vm: main.VM) => {
        const o = (vm as any).owner as string | undefined;
        return o ? ownerEmails[o] || o.slice(0, 8) : '';
    };

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return vms;
        return vms.filter(vm =>
            [vm.name, String(vm.id), vm.ip_address, (vm as any).configured_ip, (vm as any).cve_id, (vm as any).node, isTeacher ? owner(vm) : '']
                .some(v => v && String(v).toLowerCase().includes(q)));
    }, [vms, query, ownerEmails, isTeacher]); // eslint-disable-line react-hooks/exhaustive-deps

    const running = vms.filter(isRunningVM).length;

    const newMenu = [
        onCreateVMClick && { label: 'Ze šablony (Ubuntu, Kali, router…)', onClick: onCreateVMClick },
        onOpenCatalogClick && { label: 'Z katalogu (zranitelné cíle, nástroje)', onClick: onOpenCatalogClick },
    ];

    return (
        <section>
            {externalVNCVM && (
                <ExternalVNCModal
                    isOpen
                    vmId={externalVNCVM.id}
                    vmName={externalVNCVM.name}
                    vmNode={(externalVNCVM as any).node}
                    onClose={() => setExternalVNCVM(null)}
                />
            )}
            {cveVM && <CVEGuideModal vm={cveVM} onClose={() => setCveVM(null)} />}

            <div className="page-head">
                <div>
                    <h1>{isTeacher ? 'Stroje' : 'Moje stroje'}</h1>
                    <p>{vms.length} {plural(vms.length, 'stroj', 'stroje', 'strojů')} · {running} {plural(running, 'běží', 'běží', 'běží')}</p>
                </div>
                <div className="page-head-actions">
                    {onStopAll && running > 0 && (
                        <button type="button" className="btn btn-secondary" onClick={onStopAll}>Zastavit všechny</button>
                    )}
                    <RowMenu items={newMenu} label="Nový stroj" className="btn btn-primary" />
                </div>
            </div>

            {(showSearch || nodeNames.length > 1) && (
                <div className="list-toolbar">
                    {showSearch && (
                        <input
                            type="search"
                            className="search-input"
                            placeholder={isTeacher ? 'Hledat stroj, IP nebo studenta' : 'Hledat stroj nebo IP'}
                            value={query}
                            onChange={e => setQuery(e.target.value)}
                        />
                    )}
                    {onSelectNode && nodeNames.length > 1 && (
                        <div className="segmented">
                            <button type="button" className={!selectedNode ? 'active' : ''} onClick={() => onSelectNode('')}>Všechny uzly</button>
                            {nodeNames.map(n => (
                                <button key={n} type="button" className={selectedNode === n ? 'active' : ''} onClick={() => onSelectNode(n)}>{n}</button>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {vms.length === 0 ? (
                <div className="card empty-state">
                    <p>Zatím tu nemáte žádný stroj.</p>
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
                        {onCreateVMClick && <button type="button" className="btn btn-primary" onClick={onCreateVMClick}>Vytvořit ze šablony</button>}
                        {onOpenCatalogClick && <button type="button" className="btn btn-secondary" onClick={onOpenCatalogClick}>Otevřít katalog</button>}
                    </div>
                </div>
            ) : (
                <div className="table-container">
                    <table className="vm-table simple">
                        <thead>
                            <tr>
                                <th>Stroj</th>
                                {isTeacher && <th>Student</th>}
                                <th>IP adresa</th>
                                <th style={{ textAlign: 'right' }}></th>
                            </tr>
                        </thead>
                        <tbody>
                            {shown.length === 0 && (
                                <tr><td colSpan={isTeacher ? 4 : 3} className="text-center text-muted" style={{ padding: 20 }}>Nic neodpovídá hledání.</td></tr>
                            )}
                            {shown.map(vm => {
                                const node = (vm as any).node as string | undefined;
                                const pending = pendingActions[String(vm.id)];
                                const isStarting = pending === 'start';
                                const isStopping = pending === 'stop';
                                const isDeleting = pending === 'delete';
                                const busy = isStarting || isStopping || isDeleting;
                                const labBusy = pending === 'lab_connect' || pending === 'lab_disconnect';
                                const run = isRunningVM(vm);
                                const cve = (vm as any).cve_id as string | undefined;
                                const hasInternet = !!(vm as any).has_internet;
                                const ip = vm.ip_address || ((vm as any).configured_ip && (vm as any).configured_ip.toLowerCase() !== 'dhcp' ? (vm as any).configured_ip.split('/')[0] : '');

                                return (
                                    <tr key={`${node || 'pve'}-${vm.id}`}>
                                        <td>
                                            <div className="vm-cell">
                                                <span className={`led${run ? ' on' : ''}`} title={run ? 'Běží' : 'Zastaveno'} />
                                                <div>
                                                    <div className="vm-name">
                                                        {vm.name}
                                                        {(vm as any).is_attacker && <span className="tag warn">Útočník</span>}
                                                        {cve ? (
                                                            <button type="button" className="tag danger" onClick={() => setCveVM(vm)} title="Návod ke zranitelnosti">{cve}</button>
                                                        ) : vm.is_vulnerable ? <span className="tag danger">Zranitelný</span> : null}
                                                    </div>
                                                    <div className="vm-sub">
                                                        {isStarting ? 'Spouští se…' : isStopping ? 'Zastavuje se…' : isDeleting ? 'Maže se…' : run ? 'Běží' : 'Zastaveno'}
                                                        {' · '}#{vm.id}{isTeacher && node ? ` · ${node}` : ''}
                                                        {vm.type === 'lxc' ? ' · kontejner' : ''}
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        {isTeacher && <td className="text-muted">{owner(vm) || 'systém'}</td>}
                                        <td>
                                            {ip ? (
                                                <button type="button" className="ip-copy" onClick={() => navigator.clipboard?.writeText(ip)} title="Kliknutím zkopírujete">{ip}</button>
                                            ) : (
                                                <span className="text-muted">–</span>
                                            )}
                                        </td>
                                        <td>
                                            <div className="row-actions">
                                                {run ? (
                                                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onStopVM(String(vm.id), vm.name, node)}>
                                                        {isStopping && <span className="btn-spinner" />}Zastavit
                                                    </button>
                                                ) : (
                                                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => onStartVM(String(vm.id), vm.name, node)}>
                                                        {isStarting && <span className="btn-spinner" />}Spustit
                                                    </button>
                                                )}
                                                <button type="button" className="btn btn-primary btn-sm" disabled={!run || busy} title={run ? undefined : 'Nejdřív stroj spusťte'} onClick={() => onOpenConsole(String(vm.id), node)}>
                                                    Konzole
                                                </button>
                                                <RowMenu
                                                    items={[
                                                        { label: 'Síť a propojení…', onClick: () => onManageNetworking(vm) },
                                                        onSetIPClick && { label: 'Nastavit IP adresu…', onClick: () => onSetIPClick(vm) },
                                                        onConnectLabNetwork && onDisconnectLabNetwork && (
                                                            hasInternet
                                                                ? { label: 'Odpojit od internetu', disabled: labBusy, onClick: () => onDisconnectLabNetwork(vm) }
                                                                : vm.is_vulnerable
                                                                    ? { label: 'Internet: zranitelný stroj je izolovaný', disabled: true, onClick: () => {} }
                                                                    : { label: 'Připojit k internetu', disabled: labBusy, onClick: () => onConnectLabNetwork(vm) }
                                                        ),
                                                        (cve || vm.is_vulnerable) && { label: 'Návod ke zranitelnosti', onClick: () => setCveVM(vm) },
                                                        run && { label: 'Otevřít v externím VNC klientu', onClick: () => setExternalVNCVM(vm) },
                                                        { divider: true },
                                                        { label: 'Smazat stroj', danger: true, disabled: busy, onClick: () => onDeleteVM(String(vm.id), vm.name, node) },
                                                    ]}
                                                />
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}
