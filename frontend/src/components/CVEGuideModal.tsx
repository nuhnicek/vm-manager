import { useState } from 'react';
import { main } from '../../wailsjs/go/models';

/** Vulnerability details and proof-of-concept command for a CVE lab machine. */
export function CVEGuideModal({ vm, onClose }: { vm: main.VM; onClose: () => void }) {
    const [copiedCmd, setCopiedCmd] = useState(false);
    return (

                <div className="modal-backdrop">
                    <div className="modal-content" style={{ maxWidth: '640px', width: '92%' }}>
                        <div className="modal-header">
                            <div>
                                <h3 className="modal-title">
                                    CVE Laboratoř: {(vm as any).cve_id || vm.name}
                                </h3>
                                <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: 'var(--text-muted)' }}>
                                    Technická dokumentace a ověření zranitelnosti pro výuku
                                </p>
                            </div>
                            <button
                                type="button"
                                className="close-button"
                                onClick={onClose}
                            >
                                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <line x1="18" y1="6" x2="6" y2="18"></line>
                                    <line x1="6" y1="6" x2="18" y2="18"></line>
                                </svg>
                            </button>
                        </div>

                        <div style={{ padding: '20px 24px' }}>
                            <div style={{
                                display: 'flex',
                                gap: '8px',
                                alignItems: 'center',
                                marginBottom: '16px',
                                flexWrap: 'wrap'
                            }}>
                                {(vm as any).cve_id && (
                                    <span style={{
                                        fontSize: '11px',
                                        fontWeight: 700,
                                        padding: '4px 8px',
                                        borderRadius: '4px',
                                        background: 'rgba(239, 68, 68, 0.15)',
                                        color: '#ef4444'
                                    }}>
                                        {(vm as any).cve_id}
                                    </span>
                                )}
                                {(vm as any).cvss && (
                                    <span style={{
                                        fontSize: '11px',
                                        fontWeight: 700,
                                        padding: '4px 8px',
                                        borderRadius: '4px',
                                        background: 'rgba(245, 158, 11, 0.15)',
                                        color: '#f59e0b'
                                    }}>
                                        CVSS: {(vm as any).cvss}
                                    </span>
                                )}
                                {(vm as any).port ? (
                                    <span style={{
                                        fontSize: '11px',
                                        fontWeight: 600,
                                        padding: '4px 8px',
                                        borderRadius: '4px',
                                        background: 'rgba(59, 130, 246, 0.15)',
                                        color: '#3b82f6',
                                        fontFamily: 'monospace'
                                    }}>
                                        Port: {(vm as any).port}
                                    </span>
                                ) : null}
                                <span style={{
                                    fontSize: '11px',
                                    fontWeight: 600,
                                    padding: '4px 8px',
                                    borderRadius: '4px',
                                    background: 'var(--bg-secondary, rgba(255,255,255,0.05))',
                                    fontFamily: 'monospace'
                                }}>
                                    Cílová IP: {vm.ip_address || (vm as any).configured_ip || 'Zatím nepřidělena'}
                                </span>
                            </div>

                            {(vm as any).exploit_doc && (
                                <div style={{
                                    background: 'var(--bg-secondary, rgba(255,255,255,0.03))',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: '8px',
                                    padding: '12px 14px',
                                    marginBottom: '16px',
                                    fontSize: '13px',
                                    lineHeight: 1.5
                                }}>
                                    <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'none', marginBottom: '6px' }}>
                                        Popis a vektor zranitelnosti
                                    </div>
                                    <div>{(vm as any).exploit_doc}</div>
                                </div>
                            )}

                            {(vm as any).exploit_hint && (
                                <div style={{ marginBottom: '16px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                                        <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', textTransform: 'none' }}>
                                            Příkaz pro ověření / PoC
                                        </div>
                                        <button
                                            type="button"
                                            className="btn btn-secondary btn-sm"
                                            style={{ fontSize: '11px', padding: '3px 8px' }}
                                            onClick={() => {
                                                const cmd = ((vm as any).exploit_hint || '').replace(/\{IP\}/g, vm.ip_address || '<IP>');
                                                navigator.clipboard.writeText(cmd);
                                                setCopiedCmd(true);
                                                setTimeout(() => setCopiedCmd(false), 2000);
                                            }}
                                        >
                                            {copiedCmd ? 'Zkopírováno!' : 'Kopírovat příkaz'}
                                        </button>
                                    </div>
                                    <pre style={{
                                        margin: 0,
                                        padding: '12px 14px',
                                        background: 'rgba(0, 0, 0, 0.4)',
                                        border: '1px solid var(--border-color)',
                                        borderRadius: '8px',
                                        fontSize: '12px',
                                        fontFamily: 'monospace',
                                        whiteSpace: 'pre-wrap',
                                        wordBreak: 'break-all',
                                        color: '#38bdf8'
                                    }}>
                                        {((vm as any).exploit_hint || '').replace(/\{IP\}/g, vm.ip_address || '<IP>')}
                                    </pre>
                                </div>
                            )}

                            <div style={{
                                background: 'rgba(59, 130, 246, 0.08)',
                                border: '1px solid rgba(59, 130, 246, 0.25)',
                                borderRadius: '8px',
                                padding: '12px 14px',
                                fontSize: '12px',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: '8px'
                            }}>
                                <div>
                                    <span style={{ color: 'var(--text-muted)' }}>Konzolový / SSH přístup: </span>
                                    <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>root / toor</span>
                                </div>
                                <div>
                                    <span style={{ color: 'var(--text-muted)' }}>Cílová vlajka (CTF): </span>
                                    <span style={{ fontFamily: 'monospace', color: '#10b981' }}>/root/flag.txt</span>
                                </div>
                            </div>

                            <div className="modal-actions" style={{ marginTop: '20px' }}>
                                <button
                                    type="button"
                                    className="btn btn-secondary"
                                    onClick={onClose}
                                >
                                    Zavřít
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
    );
}
