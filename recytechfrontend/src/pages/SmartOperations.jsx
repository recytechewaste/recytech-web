import React, { useCallback, useEffect, useState } from 'react';
import {
    Zap,
    RefreshCw,
    Truck,
    Coins,
    Warehouse,
    CheckCircle2,
    RotateCcw,
    AlertTriangle,
    History,
    X,
    MapPin,
    PlusCircle
} from 'lucide-react';
import api from '../api/client';
import Sidebar from '../components/Sidebar';
import Modal from '../components/Modal';
import PageHeader from '../components/PageHeader';
import InfoTooltip from '../components/InfoTooltip';
import ErrorState from '../components/ErrorState';
import { useToast } from '../context/ToastContext';
import UrgentPickupsPanel from '../features/smartOperations/UrgentPickupsPanel';
import RecommendationCard from '../features/smartOperations/RecommendationCard';
import DismissModal from '../features/smartOperations/DismissModal';
import SmartOperationsHistory from '../features/smartOperations/SmartOperationsHistory';
import BinPlanningModal from '../features/smartOperations/BinPlanningModal';
import sharedStyles from '../styles/Layout.module.css';
import styles from '../styles/SmartOperations.module.css';

const SmartOperations = () => {
    const { showToast } = useToast();
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState('');
    const [activeTab, setActiveTab] = useState('all'); // all | pickups | rewards | bins | history

    const [dispatchingId, setDispatchingId] = useState(null);
    const [busyItemId, setBusyItemId] = useState(null);
    const [dismissTarget, setDismissTarget] = useState(null);
    const [dismissSubmitting, setDismissSubmitting] = useState(false);
    const [planningTarget, setPlanningTarget] = useState(null); // { binId, binName, mode }
    const [undoTarget, setUndoTarget] = useState(null);
    const [undoing, setUndoing] = useState(false);

    const fetchOverview = useCallback(async (isManualRefresh = false) => {
        if (isManualRefresh) setRefreshing(true);
        else setLoading(true);
        setError('');

        try {
            const res = await api.get('/smart-operations');
            setData(res.data);
        } catch (err) {
            console.error('Smart Operations load error:', err);
            setError(err.response?.data?.message || 'Unable to load Smart Operations data.');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, []);

    useEffect(() => {
        fetchOverview(false);
    }, [fetchOverview]);

    const handleDispatch = async (assignments, targetKey) => {
        setDispatchingId(targetKey);
        try {
            const res = await api.post('/smart-operations/dispatch', { assignments });
            const { successful = 0, failed = 0, errors = [] } = res.data || {};
            if (successful > 0) {
                showToast(`Dispatched ${successful} pickup request(s) successfully.`, 'success');
                await fetchOverview(true);
            }
            if (failed > 0) {
                const detail = errors[0]?.error || 'Some assignments could not be scheduled.';
                showToast(`${failed} dispatch(es) failed: ${detail}`, 'error');
            }
        } catch (err) {
            showToast(err.response?.data?.message || 'Failed to dispatch collection request.', 'error');
        } finally {
            setDispatchingId(null);
        }
    };

    const handleApplyItem = async (item) => {
        setBusyItemId(item._id);
        try {
            const res = await api.post(`/smart-operations/items/${item._id}/apply`);
            showToast(res.data?.message || 'Recommendation applied successfully.', 'success');
            await fetchOverview(true);
        } catch (err) {
            showToast(err.response?.data?.message || 'Failed to apply recommendation.', 'error');
        } finally {
            setBusyItemId(null);
        }
    };

    const handleRevertBoost = async (boostItem) => {
        setBusyItemId(boostItem._id);
        try {
            const res = await api.post(`/smart-operations/items/${boostItem._id}/revert`);
            showToast(res.data?.message || 'Reward rate reverted to baseline.', 'success');
            await fetchOverview(true);
        } catch (err) {
            showToast(err.response?.data?.message || 'Failed to revert reward boost.', 'error');
        } finally {
            setBusyItemId(null);
        }
    };

    const handleConfirmDismiss = async (itemId, reason) => {
        setDismissSubmitting(true);
        try {
            const res = await api.post(`/smart-operations/items/${itemId}/dismiss`, { reason });
            showToast(res.data?.message || 'Recommendation dismissed.', 'success');
            setDismissTarget(null);
            await fetchOverview(true);
        } catch (err) {
            showToast(err.response?.data?.message || 'Failed to dismiss recommendation.', 'error');
        } finally {
            setDismissSubmitting(false);
        }
    };

    const handleClearBinFlag = async (bin) => {
        setBusyItemId(bin._id);
        try {
            const res = await api.delete(`/smart-operations/bins/${bin._id}/planning-status`);
            showToast(res.data?.message || 'Bin planning flag cleared.', 'success');
            await fetchOverview(true);
        } catch (err) {
            showToast(err.response?.data?.message || 'Failed to clear bin planning flag.', 'error');
        } finally {
            setBusyItemId(null);
        }
    };

    const handleBinPlanningDone = async (message) => {
        showToast(message, 'success');
        setPlanningTarget(null);
        await fetchOverview(true);
    };

    const handleUndoRelocation = async () => {
        if (!undoTarget) return;
        setUndoing(true);
        try {
            const res = await api.post(`/smart-operations/items/${undoTarget._id}/undo-relocation`);
            showToast(res.data?.message || 'Relocation undone.', 'success');
            setUndoTarget(null);
            await fetchOverview(true);
        } catch (err) {
            showToast(err.response?.data?.message || 'Failed to undo relocation.', 'error');
            setUndoTarget(null);
        } finally {
            setUndoing(false);
        }
    };

    const summary = data?.summary || {};
    const urgentPickups = data?.urgentPickups || [];
    const fleetSummary = data?.fleetSummary || {};
    const rewardItems = data?.rewardItems || [];
    const activeBoosts = data?.activeBoosts || [];
    const binNetworkItems = data?.binNetworkItems || [];
    const flaggedBins = data?.flaggedBins || [];
    const recentRelocations = data?.recentRelocations || [];
    const history = data?.history || [];

    return (
        <div className={styles.container}>
            <Sidebar activePage="Smart Operations" />
            <main className={styles.main}>
                <PageHeader
                    icon={<Zap size={24} />}
                    title="Smart Operations"
                    badge="Prescriptive Analytics"
                    tooltipTitle="Operational Decision Engine"
                    tooltipContent="Converts analytics into one-click operational actions across urgent pickup dispatching, reward point tuning, and bin network expansion or relocation."
                    subtitle="Turn analytics findings into one-click dispatches, reward adjustments, and bin network actions."
                    actions={
                        <button
                            type="button"
                            className={styles.refreshBtn}
                            onClick={() => fetchOverview(true)}
                            disabled={refreshing || loading}
                        >
                            <RefreshCw size={15} className={refreshing ? styles.spin : ''} />
                            <span>{refreshing ? 'Analyzing...' : 'Re-run Checks'}</span>
                        </button>
                    }
                />

                {error && (
                    <div style={{ marginBottom: '20px' }}>
                        <ErrorState message={error} onRetry={() => fetchOverview(false)} />
                    </div>
                )}

                {loading ? (
                    <div className={styles.emptyBox} style={{ padding: '48px 20px' }}>
                        Running prescriptive operational checks across requests, rewards, and bin network...
                    </div>
                ) : (
                    <>
                        {/* 4-Card KPI Summary */}
                        <div className={styles.kpiGrid}>
                            <div className={styles.kpiCard}>
                                <div className={styles.kpiHeader}>
                                    <span className={styles.kpiLabel}>Pending Pickups</span>
                                    <div className={styles.kpiIconBubble} style={{ background: '#ecfdf5', color: '#0f766e' }}>
                                        <Truck size={16} />
                                    </div>
                                </div>
                                <div className={styles.kpiValue}>{summary.urgentPickupsCount || 0}</div>
                                <p className={styles.kpiSub}>
                                    {fleetSummary.activeCollectors || 0} active collectors ready
                                </p>
                            </div>

                            <div className={styles.kpiCard}>
                                <div className={styles.kpiHeader}>
                                    <span className={styles.kpiLabel}>Open Recommendations</span>
                                    <div className={styles.kpiIconBubble} style={{ background: '#fffbeb', color: '#d97706' }}>
                                        <AlertTriangle size={16} />
                                    </div>
                                </div>
                                <div className={styles.kpiValue}>{summary.openRecommendations || 0}</div>
                                <p className={styles.kpiSub}>
                                    {rewardItems.length} reward · {binNetworkItems.length} bin network
                                </p>
                            </div>

                            <div className={styles.kpiCard}>
                                <div className={styles.kpiHeader}>
                                    <span className={styles.kpiLabel}>Active Point Boosts</span>
                                    <div className={styles.kpiIconBubble} style={{ background: '#eff6ff', color: '#2563eb' }}>
                                        <Coins size={16} />
                                    </div>
                                </div>
                                <div className={styles.kpiValue}>{summary.activeBoostsCount || 0}</div>
                                <p className={styles.kpiSub}>
                                    {summary.flaggedBinsCount || 0} bin(s) flagged for planning
                                </p>
                            </div>

                            <div className={styles.kpiCard}>
                                <div className={styles.kpiHeader}>
                                    <span className={styles.kpiLabel}>Actions Taken (Month)</span>
                                    <div className={styles.kpiIconBubble} style={{ background: '#ecfdf5', color: '#059669' }}>
                                        <CheckCircle2 size={16} />
                                    </div>
                                </div>
                                <div className={styles.kpiValue}>{summary.resolvedThisMonth || 0}</div>
                                <p className={styles.kpiSub}>Recorded in Audit Logs</p>
                            </div>
                        </div>

                        {/* Category Filter Tabs */}
                        <div className={styles.tabsBar}>
                            <div className={styles.tabsGroup}>
                                <button
                                    type="button"
                                    className={`${styles.tabBtn} ${activeTab === 'all' ? styles.tabBtnActive : ''}`}
                                    onClick={() => setActiveTab('all')}
                                >
                                    <span>All Overview</span>
                                </button>
                                <button
                                    type="button"
                                    className={`${styles.tabBtn} ${activeTab === 'pickups' ? styles.tabBtnActive : ''}`}
                                    onClick={() => setActiveTab('pickups')}
                                >
                                    <Truck size={14} />
                                    <span>Urgent Pickups</span>
                                    <span className={styles.tabCount}>{urgentPickups.length}</span>
                                </button>
                                <button
                                    type="button"
                                    className={`${styles.tabBtn} ${activeTab === 'rewards' ? styles.tabBtnActive : ''}`}
                                    onClick={() => setActiveTab('rewards')}
                                >
                                    <Coins size={14} />
                                    <span>Reward Points</span>
                                    <span className={styles.tabCount}>{rewardItems.length}</span>
                                </button>
                                <button
                                    type="button"
                                    className={`${styles.tabBtn} ${activeTab === 'bins' ? styles.tabBtnActive : ''}`}
                                    onClick={() => setActiveTab('bins')}
                                >
                                    <Warehouse size={14} />
                                    <span>Bin Network</span>
                                    <span className={styles.tabCount}>{binNetworkItems.length}</span>
                                </button>
                                <button
                                    type="button"
                                    className={`${styles.tabBtn} ${activeTab === 'history' ? styles.tabBtnActive : ''}`}
                                    onClick={() => setActiveTab('history')}
                                >
                                    <History size={14} />
                                    <span>History</span>
                                    <span className={styles.tabCount}>{history.length}</span>
                                </button>
                            </div>
                        </div>

                        {/* Pillar 1: Compact Urgent Pickups */}
                        {(activeTab === 'all' || activeTab === 'pickups') && (
                            <UrgentPickupsPanel
                                urgentPickups={urgentPickups}
                                fleetSummary={fleetSummary}
                                dispatchingId={dispatchingId}
                                onDispatch={handleDispatch}
                            />
                        )}

                        {/* Pillars 2 & 3: Rewards & Bin Network */}
                        {(activeTab === 'all' || activeTab === 'rewards' || activeTab === 'bins') && (
                            <div className={activeTab === 'all' ? styles.twoColGrid : ''}>
                                {/* Pillar 2: Reward Points Optimization */}
                                {(activeTab === 'all' || activeTab === 'rewards') && (
                                    <section className={styles.card}>
                                        <div className={styles.cardHeader}>
                                            <div className={styles.cardTitleRow}>
                                                <div className={styles.cardIconBox}>
                                                    <Coins size={16} />
                                                </div>
                                                <h3 className={styles.cardTitle}>Reward Points Adjustment</h3>
                                                <InfoTooltip
                                                    title="Incentive Optimization"
                                                    content="Detects e-waste categories with declining 30-day drop-offs and recommends point boosts. Automatically suggests reverting once drop-offs recover and stabilize."
                                                    size={15}
                                                    position="bottom"
                                                    width={270}
                                                />
                                            </div>
                                        </div>
                                        <span className={styles.cardSub}>
                                            Boost underperforming e-waste categories or revert rates once volume recovers
                                        </span>

                                        {rewardItems.length === 0 ? (
                                            <div className={styles.emptyBox}>
                                                All waste categories are maintaining steady drop-off volumes. No reward adjustments needed.
                                            </div>
                                        ) : (
                                            <div className={styles.recList}>
                                                {rewardItems.map((item) => (
                                                    <RecommendationCard
                                                        key={item._id}
                                                        item={item}
                                                        applyLabel={item.actionType === 'REWARD_REVERT' ? 'Revert Rate' : 'Apply Boost'}
                                                        busyId={busyItemId}
                                                        onApply={handleApplyItem}
                                                        onDismissClick={setDismissTarget}
                                                    />
                                                ))}
                                            </div>
                                        )}

                                        {activeBoosts.length > 0 && (
                                            <div className={styles.subSection}>
                                                <h4 className={styles.subSectionTitle}>Active Point Boosts ({activeBoosts.length})</h4>
                                                {activeBoosts.map((boost) => (
                                                    <div key={boost._id} className={styles.activePillRow}>
                                                        <div>
                                                            <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a' }}>
                                                                {boost.payload?.wasteType}: {boost.payload?.currentPoints} → {boost.payload?.recommendedPoints} pts/item
                                                            </div>
                                                            <div style={{ fontSize: '11.5px', color: '#64748b' }}>
                                                                Applied {boost.resolvedAt ? new Date(boost.resolvedAt).toLocaleDateString() : ''} by {boost.resolvedBy?.name || 'Staff'}
                                                            </div>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            className={styles.secondaryBtn}
                                                            onClick={() => handleRevertBoost(boost)}
                                                            disabled={busyItemId === boost._id}
                                                        >
                                                            <RotateCcw size={13} />
                                                            <span>{busyItemId === boost._id ? 'Reverting...' : 'Revert'}</span>
                                                        </button>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </section>
                                )}

                                {/* Pillar 3: Bin Network Optimization */}
                                {(activeTab === 'all' || activeTab === 'bins') && (
                                    <section className={styles.card}>
                                        <div className={styles.cardHeader}>
                                            <div className={styles.cardTitleRow}>
                                                <div className={styles.cardIconBox}>
                                                    <Warehouse size={16} />
                                                </div>
                                                <h3 className={styles.cardTitle}>Bin Network Optimization</h3>
                                                <InfoTooltip
                                                    title="Capacity & Placement Planning"
                                                    content="Analyzes 30-day collection frequency and drop-off volume per bin to recommend adding a companion bin in high-demand areas or relocating underused bins."
                                                    size={15}
                                                    position="bottom"
                                                    width={270}
                                                />
                                            </div>
                                        </div>
                                        <span className={styles.cardSub}>
                                            Identify fast-filling sites needing an extra bin or low-traffic bins for relocation
                                        </span>

                                        {binNetworkItems.length === 0 ? (
                                            <div className={styles.emptyBox}>
                                                Bin collection frequency and drop-off demand are currently balanced across the network.
                                            </div>
                                        ) : (
                                            <div className={styles.recList}>
                                                {binNetworkItems.map((item) => {
                                                        const isAdd = item.actionType === 'BIN_ADD_NEARBY';
                                                        return (
                                                            <RecommendationCard
                                                                key={item._id}
                                                                item={item}
                                                                applyLabel={isAdd ? 'Add Bin Nearby' : 'Relocate Bin'}
                                                                busyId={busyItemId}
                                                                onApply={(it) => setPlanningTarget({
                                                                    binId: it.payload?.binId,
                                                                    binName: it.payload?.binName || it.targetEntity?.name,
                                                                    mode: isAdd ? 'add' : 'relocate'
                                                                })}
                                                                secondaryLabel="Flag Only"
                                                                onSecondary={handleApplyItem}
                                                                onDismissClick={setDismissTarget}
                                                            />
                                                        );
                                                    })}
                                            </div>
                                        )}

                                        {flaggedBins.length > 0 && (
                                            <div className={styles.subSection}>
                                                <h4 className={styles.subSectionTitle}>Currently Flagged on Bin Network ({flaggedBins.length})</h4>
                                                {flaggedBins.map((bin) => (
                                                    <div key={bin._id} className={styles.activePillRow}>
                                                        <div>
                                                            <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                                <span>{bin.name}</span>
                                                                <span className={`${styles.priorityBadge} ${bin.planningStatus === 'Needs Additional Bin' ? styles.priorityHigh : styles.priorityMedium}`}>
                                                                    {bin.planningStatus}
                                                                </span>
                                                            </div>
                                                            {bin.planningNote && (
                                                                <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                                                                    {bin.planningNote}
                                                                </div>
                                                            )}
                                                        </div>
                                                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                                            <button
                                                                type="button"
                                                                className={styles.primaryBtn}
                                                                onClick={() => setPlanningTarget({
                                                                    binId: bin._id,
                                                                    binName: bin.name,
                                                                    mode: bin.planningStatus === 'Needs Additional Bin' ? 'add' : 'relocate'
                                                                })}
                                                                disabled={busyItemId === bin._id}
                                                            >
                                                                {bin.planningStatus === 'Needs Additional Bin' ? <PlusCircle size={13} /> : <MapPin size={13} />}
                                                                <span>{bin.planningStatus === 'Needs Additional Bin' ? 'Add Bin Nearby' : 'Relocate Bin'}</span>
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className={styles.dangerOutlineBtn}
                                                                onClick={() => handleClearBinFlag(bin)}
                                                                disabled={busyItemId === bin._id}
                                                            >
                                                                <X size={13} />
                                                                <span>{busyItemId === bin._id ? 'Clearing...' : 'Clear Flag'}</span>
                                                            </button>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        {recentRelocations.length > 0 && (
                                            <div className={styles.subSection}>
                                                <h4 className={styles.subSectionTitle}>Recent Relocations ({recentRelocations.length})</h4>
                                                {recentRelocations.map((rel) => (
                                                    <div key={rel._id} className={styles.activePillRow}>
                                                        <div>
                                                            <div style={{ fontSize: '13px', fontWeight: 700, color: '#0f172a' }}>{rel.payload?.binName}</div>
                                                            <div style={{ fontSize: '11.5px', color: '#64748b' }}>
                                                                {rel.payload?.previousLocation?.address} → {rel.payload?.newLocation?.address}
                                                            </div>
                                                            <div style={{ fontSize: '11.5px', color: '#94a3b8' }}>
                                                                {rel.resolvedAt ? new Date(rel.resolvedAt).toLocaleDateString() : ''} by {rel.resolvedBy?.name || 'Staff'}
                                                            </div>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            className={styles.secondaryBtn}
                                                            onClick={() => setUndoTarget(rel)}
                                                        >
                                                            <RotateCcw size={13} />
                                                            <span>Undo</span>
                                                        </button>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </section>
                                )}
                            </div>
                        )}

                        {/* History Tab */}
                        {activeTab === 'history' && (
                            <SmartOperationsHistory history={history} />
                        )}
                    </>
                )}

                <DismissModal
                    item={dismissTarget}
                    submitting={dismissSubmitting}
                    onClose={() => setDismissTarget(null)}
                    onConfirm={handleConfirmDismiss}
                />

                {planningTarget && (
                    <BinPlanningModal
                        target={planningTarget}
                        onClose={() => setPlanningTarget(null)}
                        onDone={handleBinPlanningDone}
                    />
                )}

                <Modal isOpen={!!undoTarget} onClose={() => !undoing && setUndoTarget(null)} title="Undo Relocation" maxWidth="460px">
                    <p style={{ color: '#4b5563', marginBottom: '0.75rem' }}>
                        Move <strong style={{ color: '#1f2937' }}>{undoTarget?.payload?.binName}</strong> back to its previous location?
                    </p>
                    <p style={{ color: '#6b7280', fontSize: '0.875rem', marginBottom: '1.5rem' }}>
                        Restores: {undoTarget?.payload?.previousLocation?.address}. No data is deleted.
                    </p>
                    <div className={sharedStyles.modalFooter}>
                        <button type="button" onClick={() => setUndoTarget(null)} className={sharedStyles.cancelBtn} disabled={undoing}>
                            Cancel
                        </button>
                        <button type="button" onClick={handleUndoRelocation} className={sharedStyles.submitBtn} disabled={undoing}>
                            {undoing ? 'Restoring...' : 'Undo Relocation'}
                        </button>
                    </div>
                </Modal>
            </main>
        </div>
    );
};

export default SmartOperations;
