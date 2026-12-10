import { useState, useEffect, lazy, Suspense } from 'react';
import { 
    GetVMs, GetTemplates, StartVM, StopVM, DeleteVM, CreateVMFromTemplate, 
    GetLaunchedConsoleVM, GetConsoleParams, OpenConsole, ConnectVMs, DisconnectVMs, AddNIC, RemoveNIC,
    VerifySession, Logout, CheckForUpdate, GetAppConfig
} from '../wailsjs/go/main/App';
import { main } from '../wailsjs/go/models';
import { Quit } from '../wailsjs/runtime/runtime';

import { Sidebar, AppSection } from './components/Sidebar';
import { Login } from './components/Login';
import { CreateVMModal } from './components/CreateVMModal';
import { VMTable } from './components/VMTable';
import { NetworkingModal } from './components/NetworkingModal';
import { NetworkTopologyModal } from './components/NetworkTopologyModal';
import { ConfirmModal } from './components/ConfirmModal';
import { NodesCard, ProxmoxNode } from './components/NodesCard';
import { TeacherView } from './components/TeacherView';
import { Project } from './types';
import { ProjectModal } from './components/ProjectModal';
import { AssignProjectVMsModal } from './components/AssignProjectVMsModal';
import { SetIPModal } from './components/SetIPModal';
import { CatalogModal } from './components/CatalogModal';
import { UpdateModal } from './components/UpdateModal';
import { ConfigModal } from './components/ConfigModal';
import { apiFetch } from './api';
import { isDesktop, consoleWindowUrl, consoleParamsFromUrl } from './platform';

import './App.css';

// noVNC + xterm are only needed once a console is opened; keep them out of the startup bundle.
const VMConsole = lazy(() => import('./VMConsole').then(m => ({ default: m.VMConsole })));

function App() {
    const [theme, setTheme] = useState<'light' | 'dark'>(() => {
        const saved = localStorage.getItem('vm_manager_theme');
        return saved === 'light' ? 'light' : 'dark';
    });

    const [launchedConsoleVM, setLaunchedConsoleVM] = useState<string>('');

    const [isAuthenticated, setIsAuthenticated] = useState(false);
    const [isVerifyingSession, setIsVerifyingSession] = useState(true);
    const [currentUser, setCurrentUser] = useState<string>('');
    const [userRole, setUserRole] = useState<string>('');
    const [section, setSection] = useState<AppSection>('vms');
    const [authToken, setAuthToken] = useState<string>('');

    const [nodes, setNodes] = useState<ProxmoxNode[]>([]);
    const [selectedNode, setSelectedNode] = useState<string>('');

    const [vms, setVms] = useState<main.VM[]>([]);
    const [templates, setTemplates] = useState<main.Template[]>([]);
    const [projects, setProjects] = useState<Project[]>([]);
    const [selectedProjectId, setSelectedProjectId] = useState<string>('all');
    const [isCreateVMModalOpen, setIsCreateVMModalOpen] = useState(false);
    const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
    const [editingProject, setEditingProject] = useState<Project | null>(null);
    const [managingVMsProject, setManagingVMsProject] = useState<Project | null>(null);
    const [settingIPVM, setSettingIPVM] = useState<main.VM | null>(null);
    const [isCatalogModalOpen, setIsCatalogModalOpen] = useState(false);

    const [isRefreshing, setIsRefreshing] = useState(false);
    const [message, setMessage] = useState('');

    const [managingConnectionsVM, setManagingConnectionsVM] = useState<main.VM | null>(null);
    const [activeConsoleVM, setActiveConsoleVM] = useState<main.VM | null>(null);
    const [launchedConsoleParams, setLaunchedConsoleParams] = useState<Record<string, string> | null>(null);
    const [showNetworkMap, setShowNetworkMap] = useState<boolean>(false);
    const [pendingVMActions, setPendingVMActions] = useState<Record<string, string>>({});
    const [confirmDialog, setConfirmDialog] = useState<{
        isOpen: boolean;
        message: string;
        onConfirm: () => void;
    }>({
        isOpen: false,
        message: '',
        onConfirm: () => {}
    });

    const [appConfig, setAppConfig] = useState<main.AppConfig | null>(null);
    const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);

    const [updateInfo, setUpdateInfo] = useState<main.UpdateInfo | null>(null);
    const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
    const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);

    // Success messages auto-dismiss; errors stay until closed.
    useEffect(() => {
        if (!message || message.startsWith('Chyba')) return;
        const t = setTimeout(() => setMessage(''), 5000);
        return () => clearTimeout(t);
    }, [message]);

    const refreshAppConfig = async () => {
        try {
            if (typeof window !== 'undefined' && (window as any).go?.main?.App?.GetAppConfig) {
                const cfg = await GetAppConfig();
                setAppConfig(cfg);
            }
        } catch (e) {
            console.error('Failed to load app config:', e);
        }
    };

    useEffect(() => {
        refreshAppConfig();
    }, []);

    const checkForUpdates = async (manual: boolean = false) => {
        setIsCheckingUpdate(true);
        try {
            const info = await CheckForUpdate();
            if (info && info.has_update) {
                setUpdateInfo(info);
                if (manual) {
                    setIsUpdateModalOpen(true);
                }
            } else if (manual) {
                setMessage('Máte nejnovější verzi aplikace.');
                setTimeout(() => setMessage(''), 4000);
            }
        } catch (err: any) {
            if (manual) {
                setMessage('Kontrola aktualizací selhala: ' + (err?.message || err));
                setTimeout(() => setMessage(''), 4000);
            }
        } finally {
            setIsCheckingUpdate(false);
        }
    };

    useEffect(() => {
        // Check for updates on startup if allowed by config
        if (isDesktop() && (appConfig === null || appConfig.auto_check_update !== false)) {
            checkForUpdates(false);
        }
    }, [appConfig?.auto_check_update]);

    useEffect(() => {
        document.documentElement.setAttribute('data-theme', theme);
        localStorage.setItem('vm_manager_theme', theme);
    }, [theme]);

    const toggleTheme = () => {
        setTheme(prev => prev === 'dark' ? 'light' : 'dark');
    };

    useEffect(() => {
        const checkLaunchedConsole = async () => {
            if (!isDesktop()) {
                // Web: a pop-out console window is this page with ?console=<vmid>.
                const p = consoleParamsFromUrl();
                if (p) {
                    setLaunchedConsoleParams({ id: p.id, name: p.name || p.id, node: p.node || '' });
                    setLaunchedConsoleVM(p.name || p.id);
                }
                return;
            }
            try {
                if (typeof window !== 'undefined' && (window as any).go?.main?.App?.GetConsoleParams) {
                    const params = await GetConsoleParams();
                    if (params && (params.id || params.name)) {
                        setLaunchedConsoleParams(params);
                        setLaunchedConsoleVM(params.name || params.id);
                        if (params.token) {
                            setAuthToken(params.token);
                        }
                        return;
                    }
                }
                const consoleVM = await GetLaunchedConsoleVM();
                if (consoleVM) {
                    setLaunchedConsoleVM(consoleVM);
                }
            } catch (err) {
                console.error('Failed to check launched console VM:', err);
            }
        };
        checkLaunchedConsole();
    }, []);

    useEffect(() => {
        const restoreSession = async () => {
            const savedToken = localStorage.getItem('vm_manager_token');
            const savedEmail = localStorage.getItem('vm_manager_email');
            const savedRole = localStorage.getItem('vm_manager_role');
            if (savedToken) {
                try {
                    let isValid = false;
                    if (typeof window !== 'undefined' && (window as any).go?.main?.App?.VerifySession) {
                        isValid = await VerifySession(savedToken);
                    } else {
                        const resp = await apiFetch('/ping', {
                            headers: { 'Authorization': savedToken }
                        }).catch(() => null);
                        isValid = !!resp && resp.status === 200;
                    }

                    if (isValid) {
                        setIsAuthenticated(true);
                        setAuthToken(savedToken);
                        setCurrentUser(savedEmail || '');
                        if (savedRole) {
                            setUserRole(savedRole);
                            if (savedRole === 'teacher') {
                                setSection('labs');
                            }
                        }
                        await fetchVMs(savedToken);
                        await fetchTemplates(savedToken);
                        await fetchProjects(savedToken);
                        if (savedRole === 'teacher') {
                            await fetchNodes(savedToken);
                        }
                    } else {
                        localStorage.removeItem('vm_manager_token');
                        localStorage.removeItem('vm_manager_email');
                        localStorage.removeItem('vm_manager_role');
                    }
                } catch {
                    localStorage.removeItem('vm_manager_token');
                    localStorage.removeItem('vm_manager_email');
                    localStorage.removeItem('vm_manager_role');
                }
            }
            setIsVerifyingSession(false);
        };
        restoreSession();
    }, []);

    useEffect(() => {
        if (managingConnectionsVM) {
            const updated = vms.find(v => String(v.id) === String(managingConnectionsVM.id));
            if (updated) {
                setManagingConnectionsVM(updated);
            }
        }
    }, [vms]);

    const fetchNodes = async (tokenOverride?: string) => {
        const token = tokenOverride || authToken || localStorage.getItem('vm_manager_token') || '';
        if (!token) return;
        try {
            let data: ProxmoxNode[] = [];
            if (typeof window !== 'undefined' && (window as any).go?.main?.App?.GetNodes) {
                data = await (window as any).go.main.App.GetNodes(token);
            } else {
                const resp = await apiFetch('/nodes', {
                    headers: { 'Authorization': token }
                });
                if (resp && resp.ok) {
                    data = await resp.json();
                }
            }
            setNodes(data || []);
        } catch (err) {
            console.error('Failed to fetch nodes:', err);
        }
    };

    const fetchVMs = async (tokenOverride?: string, silent: boolean = false) => {
        const token = tokenOverride || authToken || localStorage.getItem('vm_manager_token') || '';
        if (!token) return;
        if (!silent) setIsRefreshing(true);
        try {
            let data: main.VM[] = [];
            if (typeof window !== 'undefined' && (window as any).go?.main?.App?.GetVMs) {
                data = await GetVMs(token);
            } else {
                const resp = await apiFetch('/vms', {
                    headers: { 'Authorization': token }
                });
                if (resp && resp.ok) {
                    data = await resp.json();
                } else if (resp && resp.status === 401) {
                    handleLogout();
                    return;
                }
            }
            setVms(data || []);
            setManagingConnectionsVM(prev => {
                if (!prev) return null;
                const found = (data || []).find((v: any) => String(v.id) === String(prev.id));
                return found || prev;
            });
        } catch (err) {
            console.error('Failed to fetch VMs:', err);
        } finally {
            setIsRefreshing(false);
        }
    };

    const fetchTemplates = async (tokenOverride?: string) => {
        const token = tokenOverride || authToken || localStorage.getItem('vm_manager_token') || '';
        if (!token) return;
        try {
            let data: main.Template[] = [];
            if (typeof window !== 'undefined' && (window as any).go?.main?.App?.GetTemplates) {
                data = await GetTemplates(token);
            } else {
                const resp = await apiFetch('/vms/templates', {
                    headers: { 'Authorization': token }
                });
                if (resp && resp.ok) {
                    data = await resp.json();
                }
            }
            setTemplates(data || []);
        } catch (err) {
            console.error('Failed to fetch templates:', err);
        }
    };

    const fetchProjects = async (tokenOverride?: string) => {
        const token = tokenOverride || authToken || localStorage.getItem('vm_manager_token') || '';
        if (!token) return;
        try {
            const resp = await apiFetch('/projects', {
                headers: { 'Authorization': token }
            });
            if (resp && resp.ok) {
                const data = await resp.json();
                setProjects(data || []);
            }
        } catch (err) {
            console.error('Failed to fetch projects:', err);
        }
    };

    const refreshAll = (silent: boolean = false) => {
        fetchVMs(undefined, silent);
        fetchProjects();
        if (userRole === 'teacher') {
            fetchNodes();
        }
    };

    // After a mutation, refresh once after a short delay so Proxmox has time to
    // report the new state (an immediate fetch would overwrite optimistic updates with stale data).
    const triggerRefetch = () => {
        setTimeout(() => refreshAll(), 1500);
    };

    useEffect(() => {
        if (!isAuthenticated) return;
        // Background polling: silent, and paused while the window is hidden or a console is open.
        const interval = setInterval(() => {
            if (!activeConsoleVM && !document.hidden) {
                refreshAll(true);
            }
        }, 8000);
        const onVisible = () => {
            if (!document.hidden && !activeConsoleVM) refreshAll(true);
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            clearInterval(interval);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [isAuthenticated, userRole, activeConsoleVM, authToken]);

    const handleLoginSuccess = async (token: string, userEmail: string, role?: string) => {
        localStorage.setItem('vm_manager_token', token);
        localStorage.setItem('vm_manager_email', userEmail);
        if (role) {
            localStorage.setItem('vm_manager_role', role);
            setUserRole(role);
            if (role === 'teacher') {
                setSection('labs');
            }
        }
        setAuthToken(token);
        setCurrentUser(userEmail);
        setIsAuthenticated(true);
        await fetchVMs(token);
        await fetchTemplates(token);
        await fetchProjects(token);
        if (role === 'teacher') {
            await fetchNodes(token);
        }
    };

    const handleLogout = async () => {
        try {
            if (typeof window !== 'undefined' && (window as any).go?.main?.App?.Logout) {
                await Logout();
            } else if (localStorage.getItem('vm_manager_token')) {
                // End the session on the server so the token stops working.
                await apiFetch('/auth/logout', { method: 'POST' });
            }
        } catch (e) {
            console.error('Logout error:', e);
        }
        localStorage.removeItem('vm_manager_token');
        localStorage.removeItem('vm_manager_email');
        localStorage.removeItem('vm_manager_role');
        setIsAuthenticated(false);
        setAuthToken('');
        setCurrentUser('');
        setUserRole('');
        setMessage('');
        setVms([]);
        setTemplates([]);
        setProjects([]);
        setSelectedProjectId('all');
        setNodes([]);
        setSelectedNode('');
        setSection('vms');
    };

    const executeAction = async (actionFn: (id: string) => Promise<string>, id: string, endpoint?: string, node?: string, actionType?: string) => {
        if (actionType) {
            setPendingVMActions(prev => ({ ...prev, [id]: actionType }));
        }
        if (actionType === 'start') {
            setVms(prev => prev.map(v => String(v.id) === id ? ({ ...v, status: 'Running' } as any) : v));
        } else if (actionType === 'stop') {
            setVms(prev => prev.map(v => String(v.id) === id ? ({ ...v, status: 'Stopped' } as any) : v));
        } else if (actionType === 'delete') {
            setVms(prev => prev.filter(v => String(v.id) !== id));
        }
        try {
            if (typeof window !== 'undefined' && (window as any).go?.main?.App) {
                const result = await actionFn(id);
                setMessage(result);
            } else if (endpoint) {
                const vmid = parseInt(id, 10);
                const payload: any = { id: isNaN(vmid) ? id : vmid };
                if (node) {
                    payload.node = node;
                }
                const resp = await apiFetch(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                if (!resp || !resp.ok) {
                    const errData = await resp?.json().catch(() => ({}));
                    throw new Error(errData?.error || `Akce selhala se stavovým kódem ${resp ? resp.status : 'chyba sítě'}`);
                }
                setMessage(`Akce byla úspěšně dokončena`);
            }
            triggerRefetch();
        } catch (error: any) {
            setMessage(`Chyba: ${error?.message || error}`);
            triggerRefetch();
        } finally {
            setPendingVMActions(prev => {
                const next = { ...prev };
                delete next[id];
                return next;
            });
        }
    };

    const handleActionWithConfirm = (
        actionFn: (id: string) => Promise<string>,
        id: string,
        confirmMsg: string,
        endpoint?: string,
        node?: string,
        actionType?: string
    ) => {
        setConfirmDialog({
            isOpen: true,
            message: confirmMsg,
            onConfirm: () => {
                setConfirmDialog(prev => ({ ...prev, isOpen: false }));
                executeAction(actionFn, id, endpoint, node, actionType);
            }
        });
    };

    const handleStartVM = (id: string, _name: string, node?: string) => {
        executeAction(StartVM, id, '/vms/start', node, 'start');
    };

    const handleStopVM = (id: string, name: string, node?: string) => {
        handleActionWithConfirm(StopVM, id, `Opravdu chcete zastavit virtuální stroj ${name}?`, '/vms/stop', node, 'stop');
    };

    const handleDeleteVM = (id: string, name: string, node?: string) => {
        handleActionWithConfirm(DeleteVM, id, `Opravdu chcete SMAZAT virtuální stroj ${name}? Tuto akci nelze vrátit.`, '/vms/delete', node, 'delete');
    };

    const handleOpenConsole = (id: string, node?: string) => {
        const targetVM = vms.find(v => String(v.id) === id && (!node || (v as any).node === node));
        if (!targetVM) {
            setMessage(`Chyba: Virtuální stroj ${id} nebyl nalezen`);
            return;
        }
        if (targetVM.status !== 'Running') {
            setMessage(`Chyba: Virtuální stroj ${targetVM.name} je zastaven. Pro otevření konzole jej nejprve spusťte.`);
            return;
        }
        setActiveConsoleVM(targetVM);
    };

    const handlePopOutConsole = async (vm: { id: string | number; name?: string; node?: string }) => {
        const id = String(vm.id);
        try {
            if (typeof window !== 'undefined' && (window as any).go?.main?.App?.OpenConsole) {
                await OpenConsole(id);
                setActiveConsoleVM(null);
            } else {
                const win = window.open(consoleWindowUrl({ id, name: vm.name, node: vm.node }), `lab411-console-${id}`, 'popup,width=1280,height=820');
                if (win) {
                    setActiveConsoleVM(null);
                } else {
                    setMessage('Prohlížeč zablokoval nové okno. Povolte pro tuto stránku vyskakovací okna.');
                }
            }
        } catch (error) {
            setMessage(`Chyba při otevírání samostatného okna konzole: ${error}`);
        }
    };

    const handleCreateVM = async (name: string, templateId: string, node?: string, projectId?: string) => {
        if (!name.trim()) {
            setMessage('Chyba: Název virtuálního stroje nesmí být prázdný');
            return;
        }
        try {
            if (typeof window !== 'undefined' && (window as any).go?.main?.App?.CreateVMOnNode && node) {
                await (window as any).go.main.App.CreateVMOnNode(name, templateId, node);
            } else if (typeof window !== 'undefined' && (window as any).go?.main?.App?.CreateVMFromTemplate) {
                await CreateVMFromTemplate(name, templateId);
            } else {
                const templateNum = parseInt(templateId, 10);
                const payload: any = {
                    name,
                    template_id: isNaN(templateNum) ? templateId : templateNum
                };
                if (node) {
                    payload.node = node;
                }
                if (projectId) {
                    payload.project_id = projectId;
                }
                const resp = await apiFetch('/vms/create', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });

                if (!resp || !resp.ok) {
                    const errData = await resp?.json().catch(() => ({}));
                    throw new Error(errData?.error || `Vytvoření selhalo: ${resp ? resp.status : 'chyba sítě'}`);
                }
            }
            setMessage(`Virtuální stroj ${name} byl úspěšně vytvořen`);
            triggerRefetch();
        } catch (error: any) {
            setMessage(`Chyba: ${error?.message || error}`);
            throw error;
        }
    };

    const handleCreateOrUpdateProject = async (name: string, description: string, color: string) => {
        const isEditing = editingProject !== null;
        const endpoint = isEditing ? `/projects/${editingProject.id}` : '/projects';
        const method = isEditing ? 'PUT' : 'POST';

        const resp = await apiFetch(endpoint, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, description, color })
        });

        if (!resp || !resp.ok) {
            const errData = await resp?.json().catch(() => ({}));
            throw new Error(errData?.error || 'Uložení projektu selhalo');
        }

        const savedProj = await resp.json();
        setMessage(`Projekt "${savedProj.name}" byl úspěšně ${isEditing ? 'upraven' : 'vytvořen'}`);
        triggerRefetch();
    };

    const handleDeleteProject = (project: Project) => {
        setConfirmDialog({
            isOpen: true,
            message: `Opravdu chcete smazat projekt "${project.name}"? Virtuální stroje v něm přiřazené zůstanou zachovány (budou přesunuty do "Bez projektu").`,
            onConfirm: async () => {
                setConfirmDialog(prev => ({ ...prev, isOpen: false }));
                try {
                    const resp = await apiFetch(`/projects/${project.id}`, {
                        method: 'DELETE'
                    });
                    if (resp && resp.ok) {
                        setMessage(`Projekt "${project.name}" byl odstraněn`);
                        if (selectedProjectId === project.id) {
                            setSelectedProjectId('all');
                        }
                        triggerRefetch();
                    } else {
                        const errData = await resp?.json().catch(() => ({}));
                        throw new Error(errData?.error || 'Smazání projektu selhalo');
                    }
                } catch (err: any) {
                    setMessage(`Chyba při mazání projektu: ${err?.message || err}`);
                }
            }
        });
    };

    const handleAssignVMToProject = async (vmId: number, projectId: string) => {
        try {
            const resp = await apiFetch(`/vms/${vmId}/project`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ project_id: projectId })
            });
            if (!resp || !resp.ok) {
                const errData = await resp?.json().catch(() => ({}));
                throw new Error(errData?.error || 'Přiřazení projektu selhalo');
            }
            setMessage('Přiřazení projektu bylo aktualizováno');
            triggerRefetch();
        } catch (err: any) {
            setMessage(`Chyba: ${err?.message || err}`);
        }
    };

    const handleSetProjectVMs = async (projectId: string, vmIds: number[]) => {
        try {
            const resp = await apiFetch(`/projects/${projectId}/vms`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ vm_ids: vmIds })
            });
            if (!resp || !resp.ok) {
                const errData = await resp?.json().catch(() => ({}));
                throw new Error(errData?.error || 'Uložení strojů v projektu selhalo');
            }
            setMessage('Stroje v projektu byly úspěšně aktualizovány');
            triggerRefetch();
        } catch (err: any) {
            setMessage(`Chyba: ${err?.message || err}`);
        }
    };

    const handleAddNIC = async () => {
        if (!managingConnectionsVM) return;
        try {
            if (typeof window !== 'undefined' && (window as any).go?.main?.App?.AddNIC) {
                const result = await AddNIC(String(managingConnectionsVM.id));
                setMessage(result);
            } else {
                const vmid = parseInt(String(managingConnectionsVM.id), 10);
                const resp = await apiFetch('/vms/network/add-nic', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ vmid })
                });
                if (!resp || !resp.ok) throw new Error('Nepodařilo se přidat síťové rozhraní');
                setMessage(`K virtuálnímu stroji ${managingConnectionsVM.name} bylo přidáno síťové rozhraní`);
            }
            triggerRefetch();
        } catch (error: any) {
            setMessage(`Chyba: ${error?.message || error}`);
        }
    };

    const handleRemoveNIC = async (nic: string) => {
        if (!managingConnectionsVM) return;
        try {
            if (typeof window !== 'undefined' && (window as any).go?.main?.App?.RemoveNIC) {
                const result = await RemoveNIC(String(managingConnectionsVM.id), nic);
                setMessage(result);
            } else {
                const vmid = parseInt(String(managingConnectionsVM.id), 10);
                const resp = await apiFetch('/vms/network/remove', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ vmid, nic })
                });
                if (!resp || !resp.ok) throw new Error('Nepodařilo se odebrat síťové rozhraní');
                setMessage(`Ze stroje ${managingConnectionsVM.name} bylo odebráno rozhraní ${nic}`);
            }
            triggerRefetch();
        } catch (error: any) {
            setMessage(`Chyba: ${error?.message || error}`);
        }
    };

    const handleConnect = async (localNic: string, targetVmId: string, targetNic: string) => {
        if (!managingConnectionsVM) return;
        try {
            if (typeof window !== 'undefined' && (window as any).go?.main?.App?.ConnectVMs) {
                const result = await ConnectVMs(String(managingConnectionsVM.id), localNic, targetVmId, targetNic);
                setMessage(result);
            } else {
                const vmid1 = parseInt(String(managingConnectionsVM.id), 10);
                const vmid2 = parseInt(targetVmId, 10);
                const resp = await apiFetch('/vms/network/create', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        vmid1,
                        vmid2,
                        vmid: vmid1,
                        target_vm_id: vmid2,
                        nic1: localNic,
                        nic2: targetNic,
                        local_nic: localNic,
                        target_nic: targetNic
                    })
                });
                if (!resp || !resp.ok) {
                    const errData = await resp?.json().catch(() => ({}));
                    throw new Error(errData?.error || 'Nepodařilo se propojit virtuální stroje');
                }
                setMessage(`Virtuální stroje byly úspěšně propojeny`);
            }
            triggerRefetch();
        } catch (error: any) {
            setMessage(`Chyba: ${error?.message || error}`);
        }
    };

    const handleDisconnect = async (targetVmId: string, localNic?: string, targetNic?: string) => {
        if (!managingConnectionsVM) return;
        try {
            if (typeof window !== 'undefined' && (window as any).go?.main?.App?.DisconnectVMs) {
                const result = await DisconnectVMs(String(managingConnectionsVM.id), targetVmId);
                setMessage(result);
            } else {
                const vmid = parseInt(String(managingConnectionsVM.id), 10);
                const targetId = parseInt(targetVmId, 10);
                const resp = await apiFetch('/vms/network/disconnect', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        vmid1: vmid,
                        vmid2: targetId,
                        vmid: vmid,
                        target_vm_id: targetId,
                        nic: localNic,
                        target_nic: targetNic
                    })
                });
                if (!resp || !resp.ok) {
                    const errData = await resp?.json().catch(() => ({}));
                    throw new Error(errData?.error || 'Nepodařilo se odpojit síť');
                }
                setMessage('Propojení bylo úspěšně odpojeno');
            }
            triggerRefetch();
        } catch (error: any) {
            setMessage(`Chyba: ${error?.message || error}`);
        }
    };

    const handleConnectLabNetwork = async (targetVm?: main.VM) => {
        const vmToUse = targetVm || managingConnectionsVM;
        if (!vmToUse) return;
        if ((vmToUse as any).is_vulnerable) {
            setMessage("Chyba: Zranitelné stroje nelze z bezpečnostních důvodů připojit k laboratorní síti (Internetu)");
            return;
        }
        const vmidStr = String(vmToUse.id);
        setPendingVMActions(prev => ({ ...prev, [vmidStr]: 'lab_connect' }));
        setVms(prev => prev.map(v => String(v.id) === vmidStr ? { ...v, has_internet: true } as any : v));
        try {
            if (typeof window !== 'undefined' && (window as any).go?.main?.App?.ConnectToLabNetwork) {
                const result = await (window as any).go.main.App.ConnectToLabNetwork(vmidStr);
                setMessage(result);
            } else {
                const vmid = parseInt(vmidStr, 10);
                const resp = await apiFetch('/vms/network/lab-connect', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ vmid })
                });
                if (!resp || !resp.ok) {
                    const errData = await resp?.json().catch(() => ({}));
                    throw new Error(errData?.error || 'Nepodařilo se připojit k laboratorní síti');
                }
                setMessage(`Stroj ${vmToUse.name} byl úspěšně připojen k laboratorní síti (Internet)`);
            }
            if (managingConnectionsVM && String(managingConnectionsVM.id) === vmidStr) {
                setManagingConnectionsVM({
                    ...managingConnectionsVM,
                    has_internet: true
                } as any);
            }
            triggerRefetch();
        } catch (error: any) {
            setMessage(`Chyba: ${error?.message || error}`);
            triggerRefetch();
        } finally {
            setPendingVMActions(prev => {
                const next = { ...prev };
                delete next[vmidStr];
                return next;
            });
        }
    };

    const handleDisconnectLabNetwork = async (targetVm?: main.VM) => {
        const vmToUse = targetVm || managingConnectionsVM;
        if (!vmToUse) return;
        const vmidStr = String(vmToUse.id);
        setPendingVMActions(prev => ({ ...prev, [vmidStr]: 'lab_disconnect' }));
        setVms(prev => prev.map(v => String(v.id) === vmidStr ? { ...v, has_internet: false } as any : v));
        try {
            if (typeof window !== 'undefined' && (window as any).go?.main?.App?.DisconnectFromLabNetwork) {
                const result = await (window as any).go.main.App.DisconnectFromLabNetwork(vmidStr);
                setMessage(result);
            } else {
                const vmid = parseInt(vmidStr, 10);
                const resp = await apiFetch('/vms/network/lab-disconnect', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ vmid })
                });
                if (!resp || !resp.ok) {
                    const errData = await resp?.json().catch(() => ({}));
                    throw new Error(errData?.error || 'Nepodařilo se odpojit od laboratorní sítě');
                }
                setMessage(`Stroj ${vmToUse.name} byl odpojen od laboratorní sítě`);
            }
            if (managingConnectionsVM && String(managingConnectionsVM.id) === vmidStr) {
                setManagingConnectionsVM({
                    ...managingConnectionsVM,
                    has_internet: false,
                    networks: (managingConnectionsVM.networks || []).filter(n => n.includes('tag=') && !n.includes('tag=4094')),
                    available_nics: (managingConnectionsVM.available_nics || []).filter(nic => {
                        const desc = (managingConnectionsVM.networks || []).find(n => n.startsWith(nic + ':'));
                        return desc && desc.includes('tag=') && !desc.includes('tag=4094');
                    })
                } as any);
            }
            triggerRefetch();
        } catch (error: any) {
            setMessage(`Chyba: ${error?.message || error}`);
            triggerRefetch();
        } finally {
            setPendingVMActions(prev => {
                const next = { ...prev };
                delete next[vmidStr];
                return next;
            });
        }
    };

    const activeEnvName = !isDesktop() ? window.location.host : appConfig?.environments && appConfig.environment && appConfig.environments[appConfig.environment]
        ? appConfig.environments[appConfig.environment].name || appConfig.environment
        : (appConfig?.environment || 'Lab 411');

    if (launchedConsoleVM) {
        return (
            <div style={{ width: '100vw', height: '100vh', backgroundColor: '#000000' }}>
                <Suspense fallback={null}>
                <VMConsole 
                    vmId={launchedConsoleParams?.id || launchedConsoleVM}
                    vmName={launchedConsoleParams?.name || launchedConsoleVM}
                    vmNode={launchedConsoleParams?.node}
                    token={launchedConsoleParams?.token || authToken || localStorage.getItem('vm_manager_token') || ''}
                    onClose={() => {
                        if (!isDesktop()) {
                            window.close();
                            return;
                        }
                        try {
                            Quit();
                        } catch {
                            window.close();
                        }
                    }}
                />
                </Suspense>
            </div>
        );
    }

    if (isVerifyingSession) {
        return (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', flexDirection: 'column', gap: '16px' }}>
                <div style={{ fontSize: '18px', fontWeight: 600 }}>Správce Virtuálních Strojů</div>
                <div style={{ color: 'var(--text-muted)' }}>Ověřování přihlášení...</div>
            </div>
        );
    }

    if (!isAuthenticated) {
        return (
            <>
                <Login 
                    onLoginSuccess={handleLoginSuccess}
                    onOpenConfig={isDesktop() ? () => setIsConfigModalOpen(true) : undefined}
                    activeEnvName={activeEnvName}
                    backendUrl={appConfig?.backend_url}
                />
                <ConfigModal 
                    isOpen={isConfigModalOpen} 
                    onClose={() => setIsConfigModalOpen(false)} 
                    onConfigUpdated={(cfg) => setAppConfig(cfg)} 
                />
            </>
        );
    }

    const filteredVMs = selectedNode 
        ? vms.filter(v => (v as any).node === selectedNode) 
        : vms;

    return (
        <div className="app-shell">
            <Sidebar
                section={section}
                onSectionChange={setSection}
                isTeacher={userRole === 'teacher'}
                vmCount={vms.length}
                currentUser={currentUser}
                userRole={userRole}
                theme={theme}
                onToggleTheme={toggleTheme}
                onOpenNetworkMap={() => setShowNetworkMap(true)}
                onLogout={handleLogout}
                hasUpdate={Boolean(updateInfo?.has_update)}
                updateVersion={updateInfo?.latest_version}
                onOpenUpdate={() => setIsUpdateModalOpen(true)}
                onCheckUpdate={isDesktop() ? () => checkForUpdates(true) : undefined}
                isCheckingUpdate={isCheckingUpdate}
                onOpenConfig={isDesktop() ? () => setIsConfigModalOpen(true) : undefined}
                activeEnvName={activeEnvName}
            />
            <main className="main">
            <div className="container">
            <ConfirmModal 
                isOpen={confirmDialog.isOpen}
                message={confirmDialog.message}
                onConfirm={confirmDialog.onConfirm}
                onCancel={() => setConfirmDialog(prev => ({ ...prev, isOpen: false }))}
            />

            <CreateVMModal 
                isOpen={isCreateVMModalOpen}
                templates={templates}
                nodes={nodes}
                projects={projects}
                selectedProjectId={selectedProjectId}
                onCreateVM={handleCreateVM}
                onClose={() => setIsCreateVMModalOpen(false)}
                userRole={userRole}
            />

            <ProjectModal 
                isOpen={isProjectModalOpen}
                project={editingProject}
                onClose={() => {
                    setIsProjectModalOpen(false);
                    setEditingProject(null);
                }}
                onSave={handleCreateOrUpdateProject}
            />

            <AssignProjectVMsModal 
                isOpen={managingVMsProject !== null}
                project={managingVMsProject}
                allVMs={vms}
                onClose={() => setManagingVMsProject(null)}
                onSaveVMs={handleSetProjectVMs}
            />

            <NetworkingModal 
                vm={managingConnectionsVM}
                allVMs={vms}
                onClose={() => setManagingConnectionsVM(null)}
                onAddNIC={handleAddNIC}
                onRemoveNIC={handleRemoveNIC}
                onConnect={handleConnect}
                onDisconnect={handleDisconnect}
                onConnectLabNetwork={() => handleConnectLabNetwork()}
                onDisconnectLabNetwork={() => handleDisconnectLabNetwork()}
            />

            <SetIPModal 
                isOpen={settingIPVM !== null}
                vm={settingIPVM}
                onClose={() => setSettingIPVM(null)}
                onSuccess={triggerRefetch}
            />

            <CatalogModal 
                isOpen={isCatalogModalOpen}
                projects={projects}
                nodes={nodes}
                selectedProjectId={selectedProjectId}
                onClose={() => setIsCatalogModalOpen(false)}
                onSuccess={triggerRefetch}
                userRole={userRole}
            />

            {showNetworkMap && (
                <NetworkTopologyModal
                    isOpen={showNetworkMap}
                    vms={vms}
                    onClose={() => setShowNetworkMap(false)}
                />
            )}

            {activeConsoleVM && (
                <Suspense fallback={null}>
                <VMConsole 
                    vmId={activeConsoleVM.id} 
                    vmName={activeConsoleVM.name}
                    vmNode={(activeConsoleVM as any).node}
                    token={authToken}
                    onClose={() => setActiveConsoleVM(null)}
                    onPopOut={() => handlePopOutConsole({ id: activeConsoleVM.id, name: activeConsoleVM.name, node: (activeConsoleVM as any).node })}
                />
                </Suspense>
            )}


            {message && (
                <div className={`message ${message.startsWith('Chyba') ? 'error' : 'success'}`} role="status">
                    <span>{message}</span>
                    <button type="button" className="message-close" onClick={() => setMessage('')} title="Zavřít">×</button>
                </div>
            )}

            {userRole === 'teacher' && section !== 'vms' ? (
                <TeacherView 
                    token={authToken}
                    nodes={nodes}
                    templates={templates}
                    vms={vms}
                    onRefreshNodes={fetchNodes}
                    onRefreshVMs={triggerRefetch}
                    onMessage={setMessage}
                    onStartVM={handleStartVM}
                    onStopVM={handleStopVM}
                    onDeleteVM={handleDeleteVM}
                    onOpenConsole={handleOpenConsole}
                    activeTab={section as Exclude<AppSection, 'vms'>}
                    onTabChange={setSection}
                />
            ) : (
                <>

                    <VMTable 
                        vms={filteredVMs}
                        projects={projects}
                        selectedProjectId={selectedProjectId}
                        userRole={userRole}
                        isRefreshing={isRefreshing}
                        onRefresh={() => refreshAll()}
                        onCreateVMClick={() => setIsCreateVMModalOpen(true)}
                        onStartVM={handleStartVM}
                        onStopVM={handleStopVM}
                        onOpenConsole={handleOpenConsole}
                        onManageNetworking={(vm) => setManagingConnectionsVM(vm)}
                        onDeleteVM={handleDeleteVM}
                        onSelectProject={setSelectedProjectId}
                        onCreateProjectClick={() => {
                            setEditingProject(null);
                            setIsProjectModalOpen(true);
                        }}
                        onEditProjectClick={(p) => {
                            setEditingProject(p);
                            setIsProjectModalOpen(true);
                        }}
                        onDeleteProjectClick={handleDeleteProject}
                        onManageProjectVMsClick={(p) => setManagingVMsProject(p)}
                        onAssignVMProject={handleAssignVMToProject}
                        onSetIPClick={(vm) => setSettingIPVM(vm)}
                        onOpenCatalogClick={() => setIsCatalogModalOpen(true)}
                        onConnectLabNetwork={(vm) => handleConnectLabNetwork(vm)}
                        onDisconnectLabNetwork={(vm) => handleDisconnectLabNetwork(vm)}
                        pendingActions={pendingVMActions}
                        headerSlot={userRole === 'teacher' ? (
                            <NodesCard 
                                nodes={nodes}
                                isRefreshing={isRefreshing}
                                onRefresh={() => fetchNodes()}
                                selectedNode={selectedNode}
                                onSelectNode={setSelectedNode}
                            />
                        ) : undefined}
                    />
                </>
            )}

            <UpdateModal 
                isOpen={isUpdateModalOpen}
                onClose={() => setIsUpdateModalOpen(false)}
                updateInfo={updateInfo}
            />

            <ConfigModal 
                isOpen={isConfigModalOpen} 
                onClose={() => setIsConfigModalOpen(false)} 
                onConfigUpdated={(cfg) => {
                    setAppConfig(cfg);
                    triggerRefetch();
                }} 
            />
            </div>
            </main>
        </div>
    );
}

export default App;
