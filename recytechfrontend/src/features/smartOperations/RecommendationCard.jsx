import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Check, X } from 'lucide-react';
import styles from '../../styles/SmartOperations.module.css';

const getSeverityClass = (severity) => {
    if (severity === 'Critical') return styles.priorityCritical;
    if (severity === 'High') return styles.priorityHigh;
    if (severity === 'Medium') return styles.priorityMedium;
    return styles.priorityStandard;
};

const formatEvidenceLabel = (key) => {
    const map = {
        wasteType: 'Waste Category',
        recentDropoffs30d: 'Last 30d Drop-offs',
        priorDropoffs30d: 'Prior 30d Drop-offs',
        dropPercentage: 'Volume Drop',
        currentPoints: 'Current Rate',
        recommendedPoints: 'Suggested Rate',
        period1Dropoffs14d: 'Weeks 1–2 Drop-offs',
        period2Dropoffs14d: 'Weeks 3–4 Drop-offs',
        boostedPoints: 'Boosted Rate',
        originalPoints: 'Baseline Rate',
        daysBoostActive: 'Days Boost Active',
        binName: 'Bin Name',
        address: 'Location',
        requests30d: '30d Collections',
        networkAvgRequests30d: 'Network 30d Avg',
        dropoffs30d: '30d Drop-offs',
        totalKg30d: '30d Weight (kg)',
        binAgeDays: 'Bin Age (days)'
    };
    return map[key] || key;
};

const formatEvidenceVal = (key, val) => {
    if (val === null || val === undefined) return 'N/A';
    if (key === 'dropPercentage') return `-${val}%`;
    if (['currentPoints', 'recommendedPoints', 'boostedPoints', 'originalPoints'].includes(key)) return `${val} pts/item`;
    return String(val);
};

const RecommendationCard = ({
    item,
    applyLabel = 'Apply',
    busyId,
    onApply,
    onDismissClick,
    secondaryLabel,
    onSecondary
}) => {
    const [showEvidence, setShowEvidence] = useState(false);
    const isBusy = busyId === item._id;
    const evidenceEntries = Object.entries(item.evidence || {}).filter(([, v]) => v !== null && v !== undefined && v !== '');

    return (
        <div className={styles.recItem}>
            <div className={styles.recHeader}>
                <h4 className={styles.recTitle}>{item.title}</h4>
                <span className={`${styles.priorityBadge} ${getSeverityClass(item.severity)}`}>
                    {item.severity}
                </span>
            </div>

            <p className={styles.recFinding}>{item.finding}</p>

            <div className={styles.recActionBox}>
                <strong>Recommended:</strong> {item.recommendedAction}
            </div>

            <div className={styles.recFooter}>
                <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => setShowEvidence(prev => !prev)}
                >
                    {showEvidence ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    <span>{showEvidence ? 'Hide Evidence' : 'View Evidence'}</span>
                </button>

                <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={() => onDismissClick(item)}
                        disabled={isBusy}
                    >
                        <X size={13} />
                        <span>Dismiss</span>
                    </button>
                    {onSecondary && (
                        <button
                            type="button"
                            className={styles.secondaryBtn}
                            onClick={() => onSecondary(item)}
                            disabled={isBusy}
                        >
                            <span>{secondaryLabel}</span>
                        </button>
                    )}
                    <button
                        type="button"
                        className={styles.primaryBtn}
                        onClick={() => onApply(item)}
                        disabled={isBusy}
                    >
                        <Check size={13} />
                        <span>{isBusy ? 'Applying...' : applyLabel}</span>
                    </button>
                </div>
            </div>

            {showEvidence && evidenceEntries.length > 0 && (
                <div className={styles.evidenceBox}>
                    {evidenceEntries.map(([key, val]) => (
                        <div key={key} className={styles.evidenceStat}>
                            <span className={styles.evidenceLabel}>{formatEvidenceLabel(key)}</span>
                            <span className={styles.evidenceVal}>{formatEvidenceVal(key, val)}</span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default RecommendationCard;
