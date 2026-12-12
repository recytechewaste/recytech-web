import React from 'react';
import { History } from 'lucide-react';
import styles from '../../styles/SmartOperations.module.css';

const formatCategory = (cat) => {
    if (cat === 'URGENT_DISPATCH') return 'Urgent Pickup';
    if (cat === 'REWARD_OPTIMIZATION') return 'Reward Points';
    if (cat === 'BIN_NETWORK') return 'Bin Network';
    return cat;
};

const getStatusClass = (status) => {
    if (status === 'applied') return styles.statusApplied;
    if (status === 'reverted') return styles.statusReverted;
    return styles.statusDismissed;
};

const SmartOperationsHistory = ({ history = [] }) => {
    return (
        <section className={styles.card}>
            <div className={styles.cardHeader}>
                <div className={styles.cardTitleRow}>
                    <div className={styles.cardIconBox}>
                        <History size={16} />
                    </div>
                    <h3 className={styles.cardTitle}>Recent Operational Decisions</h3>
                </div>
            </div>
            <span className={styles.cardSub}>
                Audit-logged record of applied, reverted, and dismissed recommendations
            </span>

            {history.length === 0 ? (
                <div className={styles.emptyBox}>
                    No actions have been recorded yet. Applied and dismissed recommendations will appear here.
                </div>
            ) : (
                <div className={styles.tableWrap}>
                    <table className={styles.historyTable}>
                        <thead>
                            <tr>
                                <th>Category</th>
                                <th>Action / Recommendation</th>
                                <th>Status</th>
                                <th>Handled By</th>
                                <th>Date</th>
                                <th>Notes / Reason</th>
                            </tr>
                        </thead>
                        <tbody>
                            {history.map((item) => (
                                <tr key={item._id}>
                                    <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                                        {formatCategory(item.category)}
                                    </td>
                                    <td>
                                        <div style={{ fontWeight: 600, color: '#0f172a' }}>{item.title}</div>
                                        <div style={{ fontSize: '12px', color: '#64748b' }}>{item.recommendedAction}</div>
                                    </td>
                                    <td>
                                        <span className={`${styles.statusPill} ${getStatusClass(item.status)}`}>
                                            {item.status}
                                        </span>
                                    </td>
                                    <td style={{ whiteSpace: 'nowrap' }}>
                                        {item.status === 'reverted'
                                            ? (item.revertedBy?.name || item.resolvedBy?.name || 'Staff')
                                            : (item.resolvedBy?.name || 'Staff')}
                                    </td>
                                    <td style={{ whiteSpace: 'nowrap', fontSize: '12px', color: '#64748b' }}>
                                        {item.resolvedAt
                                            ? new Date(item.resolvedAt).toLocaleString()
                                            : new Date(item.updatedAt).toLocaleString()}
                                    </td>
                                    <td style={{ fontSize: '12px', color: '#475569', maxWidth: '240px' }}>
                                        {item.dismissReason || item.outcome || (item.status === 'reverted' ? 'Reverted to baseline rate' : 'Applied to live system')}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
};

export default SmartOperationsHistory;
