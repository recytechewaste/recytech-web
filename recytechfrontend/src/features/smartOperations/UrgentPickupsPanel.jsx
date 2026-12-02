import React, { useEffect, useState } from 'react';
import { Truck, MapPin, Clock, Send, AlertCircle, CheckCircle2 } from 'lucide-react';
import InfoTooltip from '../../components/InfoTooltip';
import styles from '../../styles/SmartOperations.module.css';

const getDefaultScheduleTime = () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    const tzOffset = tomorrow.getTimezoneOffset() * 60000;
    return new Date(tomorrow.getTime() - tzOffset).toISOString().slice(0, 16);
};

const getMinDateTimeLocal = () => {
    const now = new Date();
    const tzOffset = now.getTimezoneOffset() * 60000;
    return new Date(now.getTime() - tzOffset).toISOString().slice(0, 16);
};

const getPriorityClass = (level) => {
    if (level === 'Critical') return styles.priorityCritical;
    if (level === 'High') return styles.priorityHigh;
    if (level === 'Medium') return styles.priorityMedium;
    return styles.priorityStandard;
};

const UrgentPickupsPanel = ({
    urgentPickups = [],
    fleetSummary = {},
    dispatchingId,
    onDispatch
}) => {
    const [scheduledTimes, setScheduledTimes] = useState({});
    const [timeErrors, setTimeErrors] = useState({});

    useEffect(() => {
        const defaultTime = getDefaultScheduleTime();
        setScheduledTimes(prev => {
            const next = { ...prev };
            urgentPickups.forEach(item => {
                if (!next[item.requestId]) {
                    next[item.requestId] = defaultTime;
                }
            });
            return next;
        });
    }, [urgentPickups]);

    const validateTime = (requestId, value) => {
        if (!value) {
            setTimeErrors(prev => ({ ...prev, [requestId]: 'Pickup time is required.' }));
            return false;
        }
        const parsed = new Date(value);
        if (Number.isNaN(parsed.getTime())) {
            setTimeErrors(prev => ({ ...prev, [requestId]: 'Invalid date/time.' }));
            return false;
        }
        if (parsed.getTime() < Date.now() - 5 * 60 * 1000) {
            setTimeErrors(prev => ({ ...prev, [requestId]: 'Pickup time cannot be in the past.' }));
            return false;
        }
        setTimeErrors(prev => {
            const next = { ...prev };
            delete next[requestId];
            return next;
        });
        return true;
    };

    const handleTimeChange = (requestId, value) => {
        setScheduledTimes(prev => ({ ...prev, [requestId]: value }));
        validateTime(requestId, value);
    };

    const handleDispatchSingle = (item) => {
        const scheduledDate = scheduledTimes[item.requestId];
        if (!validateTime(item.requestId, scheduledDate)) return;
        if (!item.collectorId) return;
        onDispatch([{
            requestId: item.requestId,
            collectorId: item.collectorId,
            scheduledDate
        }], item.requestId);
    };

    const dispatchableItems = urgentPickups.filter(item => Boolean(item.collectorId));

    const handleDispatchAll = () => {
        const valid = [];
        let hasError = false;
        for (const item of dispatchableItems) {
            const scheduledDate = scheduledTimes[item.requestId];
            if (!validateTime(item.requestId, scheduledDate)) {
                hasError = true;
            } else {
                valid.push({
                    requestId: item.requestId,
                    collectorId: item.collectorId,
                    scheduledDate
                });
            }
        }
        if (hasError || valid.length === 0) return;
        onDispatch(valid, 'ALL');
    };

    const minDateTime = getMinDateTimeLocal();

    return (
        <section className={styles.card}>
            <div className={styles.cardHeader}>
                <div className={styles.cardTitleRow}>
                    <div className={styles.cardIconBox}>
                        <Truck size={16} />
                    </div>
                    <h3 className={styles.cardTitle}>Urgent Pickups &amp; Quick Dispatch</h3>
                    <InfoTooltip
                        title="Compact Prescriptive Dispatch"
                        content="Lists only bins with an active pending collection request, ranked by priority score and matched to the best-fit collector by vehicle capacity."
                        size={15}
                        position="bottom"
                        width={270}
                    />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '12px', color: '#64748b', fontWeight: 600 }}>
                        Fleet load: {fleetSummary.totalLoad || 0}/{fleetSummary.totalCapacity || 0} units ({fleetSummary.utilizationRate || 0}%)
                    </span>
                    {dispatchableItems.length > 1 && (
                        <button
                            type="button"
                            className={styles.primaryBtn}
                            onClick={handleDispatchAll}
                            disabled={Boolean(dispatchingId)}
                        >
                            <Send size={13} />
                            <span>{dispatchingId === 'ALL' ? 'Dispatching...' : `Dispatch All (${dispatchableItems.length})`}</span>
                        </button>
                    )}
                </div>
            </div>

            <span className={styles.cardSub}>
                Pending collection requests prioritized by urgency and paired with active drivers
            </span>

            {urgentPickups.length === 0 ? (
                <div className={styles.emptyBox}>
                    <CheckCircle2 size={22} color="#10b981" style={{ marginBottom: '6px' }} />
                    <div>No unassigned pending collection requests right now. All active pickups are scheduled.</div>
                </div>
            ) : (
                <div className={styles.pickupList}>
                    {urgentPickups.map((item) => {
                        const rowError = timeErrors[item.requestId];
                        const isBusy = dispatchingId === item.requestId || dispatchingId === 'ALL';

                        return (
                            <div key={item.requestId} className={styles.pickupRow}>
                                <div className={styles.pickupInfo}>
                                    <div className={styles.pickupTopLine}>
                                        <span className={`${styles.priorityBadge} ${getPriorityClass(item.priorityLevel)}`}>
                                            {item.priorityLevel} · {item.priorityScore}
                                        </span>
                                        <span className={styles.binNameBadge}>{item.binId}</span>
                                        {item.hasSensorFill && (
                                            <span style={{ fontSize: '11.5px', fontWeight: 600, color: item.fillLevel >= 90 ? '#b91c1c' : '#0f766e' }}>
                                                {item.fillLevel}% full
                                            </span>
                                        )}
                                    </div>

                                    <div className={styles.metaLine}>
                                        <span className={styles.metaItem}>
                                            <MapPin size={12} />
                                            {item.address}
                                        </span>
                                        <span className={styles.metaItem}>
                                            <Clock size={12} />
                                            Waiting {item.ageDays} {item.ageDays === 1 ? 'day' : 'days'}
                                        </span>
                                    </div>

                                    {item.reasons?.length > 0 && (
                                        <div className={styles.reasonChips}>
                                            {item.reasons.slice(0, 3).map((reason, idx) => (
                                                <span key={idx} className={styles.reasonChip}>{reason}</span>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                <div className={styles.pickupControls}>
                                    <span className={styles.collectorPill} title={`Projected load: ${item.collectorLoad}/${item.collectorCapacity} units`}>
                                        <Truck size={13} />
                                        <span>{item.collectorName}</span>
                                        <span style={{ opacity: 0.75 }}>({item.vehicleType})</span>
                                    </span>

                                    <div>
                                        <input
                                            type="datetime-local"
                                            className={styles.dateInput}
                                            min={minDateTime}
                                            value={scheduledTimes[item.requestId] || ''}
                                            onChange={(e) => handleTimeChange(item.requestId, e.target.value)}
                                            aria-label={`Scheduled pickup time for ${item.binId}`}
                                        />
                                        {rowError && (
                                            <div className={styles.errorText} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                <AlertCircle size={12} />
                                                <span>{rowError}</span>
                                            </div>
                                        )}
                                    </div>

                                    <button
                                        type="button"
                                        className={styles.primaryBtn}
                                        onClick={() => handleDispatchSingle(item)}
                                        disabled={!item.collectorId || isBusy || Boolean(rowError)}
                                    >
                                        <Send size={13} />
                                        <span>{isBusy ? 'Dispatching...' : 'Dispatch'}</span>
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </section>
    );
};

export default UrgentPickupsPanel;
