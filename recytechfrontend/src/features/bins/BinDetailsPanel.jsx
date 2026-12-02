import { Pencil, Trash2, Download } from 'lucide-react';
import styles from '../../styles/BinNetwork.module.css';

const BinDetailsPanel = ({ bin, onEdit, onDelete }) => {
    if (!bin) return null;

    const fillPercentage = bin.capacityKg > 0 ? ((bin.currentFillKg || 0) / bin.capacityKg) * 100 : 0;

    const getStatusInfo = (status) => {
        switch (status) {
            case 'Full':
                return { className: styles.badgeFull, label: 'Full' };
            case 'Maintenance':
                return { className: styles.badgeMaintenance, label: 'Needs Maintenance' };
            case 'Empty':
            default:
                return { className: styles.badgeEmpty, label: 'Operational' };
        }
    };

    const statusInfo = getStatusInfo(bin.status);

    return (
        <div className={styles.rightPanel}>
            <div className={styles.panelHeader}>
                <h3 className={styles.panelTitle}>{bin.name}</h3>
            </div>
            <div className={styles.panelBody}>
                <div className={styles.detailGroup}>
                    <p className={styles.detailLabel}>Address</p>
                    <p className={styles.detailValue}>{bin.address}</p>
                </div>
                <div className={styles.detailGroup}>
                    <p className={styles.detailLabel}>Status</p>
                    <p className={styles.detailValue}>
                        <span className={`${styles.badge} ${statusInfo.className}`}>{statusInfo.label}</span>
                    </p>
                </div>
                {bin.planningStatus && (
                    <div className={styles.detailGroup}>
                        <p className={styles.detailLabel}>Smart Operations Flag</p>
                        <p className={styles.detailValue}>
                            <span style={{
                                display: 'inline-block',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                padding: '3px 10px',
                                borderRadius: '999px',
                                background: bin.planningStatus === 'Needs Additional Bin' ? '#fff7ed' : '#fffbeb',
                                color: bin.planningStatus === 'Needs Additional Bin' ? '#c2410c' : '#b45309',
                                border: `1px solid ${bin.planningStatus === 'Needs Additional Bin' ? '#fed7aa' : '#fde68a'}`
                            }}>
                                {bin.planningStatus}
                            </span>
                        </p>
                        {bin.planningNote && (
                            <p style={{ fontSize: '12px', color: '#64748b', margin: '4px 0 0 0' }}>{bin.planningNote}</p>
                        )}
                    </div>
                )}
                <div className={styles.detailGroup}>
                    <p className={styles.detailLabel}>Fill Level</p>
                    <div className={styles.progressWrapper}>
                        <div className={styles.progressBar} style={{ width: `${fillPercentage}%` }} />
                    </div>
                    <p className={styles.detailValue}>{fillPercentage.toFixed(1)}% full ({bin.currentFillKg || 0} / {bin.capacityKg} kg)</p>
                </div>
                <div className={styles.detailGroup}>
                    <p className={styles.detailLabel}>QR Code</p>
                    {bin.qrCodeImage ? (
                        <div className={styles.qrDisplayCard}>
                            <img src={bin.qrCodeImage} alt={`QR: ${bin.qrCode}`} className={styles.qrDisplayImage} />
                            <div className={styles.qrDisplayInfo}>
                                <span className={styles.qrDisplayName}>{bin.qrCode}</span>
                                <button
                                    type="button"
                                    className={styles.downloadQrBtn}
                                    onClick={() => {
                                        const link = document.createElement('a');
                                        link.download = `${bin.qrCode || 'bin-qr'}.png`;
                                        link.href = bin.qrCodeImage;
                                        link.click();
                                    }}
                                >
                                    <Download size={13} /> Download QR
                                </button>
                            </div>
                        </div>
                    ) : (
                        <p className={styles.detailValue}>{bin.qrCode || 'No QR assigned'}</p>
                    )}
                </div>
                <div className={styles.detailGroup}>
                    <p className={styles.detailLabel}>Last Emptied</p>
                    <p className={styles.detailValue}>{bin.lastEmptied ? new Date(bin.lastEmptied).toLocaleDateString() : 'N/A'}</p>
                </div>
            </div>
            <div className={styles.panelFooter}>
                <button type="button" aria-label={`Edit details for ${bin.name}`} className={styles.panelActionBtn} onClick={() => onEdit(bin)}>
                    <Pencil size={16} /> Edit Details
                </button>
                <button type="button" aria-label={`Delete bin ${bin.name}`} className={`${styles.panelActionBtn} ${styles.panelActionDanger}`} onClick={() => onDelete(bin)}>
                    <Trash2 size={16} /> Delete Bin
                </button>
            </div>
        </div>
    );
};

export default BinDetailsPanel;
