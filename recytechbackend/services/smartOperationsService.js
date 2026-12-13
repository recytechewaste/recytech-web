const mongoose = require('mongoose');
const Request = require('../models/Request');
const Collector = require('../models/Collector');
const RecyclingCenter = require('../models/RecyclingCenter');
const BinDropoff = require('../models/BinDropoff');
const RewardPoint = require('../models/RewardPoint');
const ActionItem = require('../models/ActionItem');
require('../models/Bin');

const CONFIG = require('../utils/actionCenterConfig');
const {
    buildCollectionRecommendations,
    buildResourceAllocationSummary
} = require('../utils/schedulingUtils');
const { confirmCollectorAssignments } = require('./schedulingService');
const { logAuditEvent } = require('../utils/auditLogger');

const DAY_MS = 24 * 60 * 60 * 1000;

function extractActor(req) {
    if (!req || !req.user) {
        return { id: null, name: 'System', email: 'system@recytech.local', role: 'System' };
    }
    const u = req.user;
    return {
        id: u._id || u.id || null,
        name: u.name || `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email || 'Staff',
        email: u.email || '',
        role: u.role || 'Staff'
    };
}

function hasExplicitFillData(bin) {
    if (!bin) return false;
    if (typeof bin.fillLevel === 'number' && !Number.isNaN(bin.fillLevel)) return true;
    if (typeof bin.fillPercentage === 'number' && !Number.isNaN(bin.fillPercentage)) return true;
    if (bin.capacityKg > 0 && typeof bin.currentFillKg === 'number' && bin.currentFillKg > 0) return true;
    return false;
}

function getPriorityTierFromScore(score) {
    if (score >= 80) return 'Critical';
    if (score >= 60) return 'High';
    if (score >= 35) return 'Medium';
    return 'Standard';
}

function stemCategory(str = '') {
    let s = String(str).toLowerCase().trim();
    if (s.endsWith('ies')) s = s.slice(0, -3) + 'y';
    else if (s.endsWith('es')) s = s.slice(0, -2);
    else if (s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
    return s;
}

function matchRewardPointForWasteType(wasteType, rewardPoints) {
    if (!wasteType) return null;
    const lower = wasteType.toLowerCase().trim();
    const stemmed = stemCategory(lower);

    let match = rewardPoints.find(rp => rp.wasteType.toLowerCase().trim() === lower);
    if (match) return match;

    match = rewardPoints.find(rp => {
        const rpLower = rp.wasteType.toLowerCase().trim();
        const rpStem = stemCategory(rpLower);
        return lower.includes(rpLower) || rpLower.includes(lower) || stemmed === rpStem;
    });
    return match || null;
}

/**
 * Helper: upsert an open ActionItem unless it was recently dismissed or already applied.
 */
async function upsertOpenActionItem(itemData, cooldownDays = 14) {
    const existing = await ActionItem.findOne({ dedupeKey: itemData.dedupeKey });

    if (existing) {
        if (existing.status === 'applied') {
            return existing;
        }
        // A bin recommendation that staff just undid should not instantly reappear
        if (existing.status === 'reverted' && String(existing.actionType || '').startsWith('BIN_') && existing.revertedAt) {
            const revertedDays = (Date.now() - new Date(existing.revertedAt).getTime()) / DAY_MS;
            if (revertedDays < cooldownDays) {
                return null;
            }
        }
        if (existing.status === 'dismissed' && existing.resolvedAt) {
            const ageDays = (Date.now() - new Date(existing.resolvedAt).getTime()) / DAY_MS;
            if (ageDays < cooldownDays) {
                return null;
            }
        }
        // Re-open or refresh open item with latest metrics
        existing.severity = itemData.severity;
        existing.title = itemData.title;
        existing.finding = itemData.finding;
        existing.recommendedAction = itemData.recommendedAction;
        existing.evidence = itemData.evidence;
        existing.targetEntity = itemData.targetEntity;
        existing.payload = itemData.payload;
        existing.status = 'open';
        existing.dismissReason = null;
        await existing.save();
        return existing;
    }

    return ActionItem.create({
        ...itemData,
        status: 'open'
    });
}

/**
 * PILLAR 1: Urgent Pickups (Compact Smart Scheduling)
 * Only real unassigned pending/approved collection requests appear.
 */
async function evaluateUrgentPickups() {
    const [pendingRequests, collectors] = await Promise.all([
        Request.find({
            status: { $in: ['pending', 'Pending', 'approved', 'Approved'] },
            $or: [
                { assignedCollector: null },
                { assignedCollector: { $exists: false } }
            ]
        }).populate('bin').lean(),
        Collector.find({ status: 'Active' }).lean()
    ]);

    if (pendingRequests.length === 0) {
        return {
            urgentPickups: [],
            totalPendingRequests: 0,
            fleetSummary: {
                activeCollectors: collectors.length,
                pendingRequests: 0,
                totalLoad: 0,
                totalCapacity: collectors.reduce((s, c) => s + (c.vehicleType === 'Truck' ? 30 : c.vehicleType === 'Van' ? 15 : 5), 0),
                utilizationRate: 0,
                highPriorityRequests: 0,
                suggestedCollectorsNeeded: 0
            }
        };
    }

    const binFillMap = new Map(
        pendingRequests.map(r => [r._id.toString(), hasExplicitFillData(r.bin)])
    );

    const recommendations = buildCollectionRecommendations(pendingRequests, collectors);
    const fleetSummary = buildResourceAllocationSummary(recommendations);

    const flattened = [];
    for (const col of recommendations) {
        for (const reqItem of col.assignedRequests) {
            const hasFill = binFillMap.get(reqItem.requestId.toString()) || false;
            let priorityScore = reqItem.priorityScore;
            let priorityLevel = reqItem.priorityLevel;
            const reasons = [...(reqItem.reasons || [])];

            // If bin has no calibrated fill level yet, rescale score from age + load to 0-100
            // so aging pending requests can still reach High / Critical priority.
            if (!hasFill) {
                const ageComponent = Math.min(75, reqItem.ageDays * 18);
                const loadComponent = Math.min(25, Math.round((reqItem.load / 25) * 25));
                priorityScore = Math.min(100, Math.round(ageComponent + loadComponent));
                priorityLevel = getPriorityTierFromScore(priorityScore);
            }

            flattened.push({
                requestId: reqItem.requestId,
                binId: reqItem.binId,
                address: reqItem.address,
                fillLevel: hasFill ? reqItem.fillLevel : null,
                hasSensorFill: hasFill,
                ageDays: reqItem.ageDays,
                load: reqItem.load,
                priorityScore,
                priorityLevel,
                tags: reqItem.tags || [],
                reasons,
                collectorId: col.collectorId,
                collectorName: col.collectorName,
                vehicleType: col.vehicleType,
                collectorLoad: col.loadAssigned,
                collectorCapacity: col.capacity
            });
        }
    }

    // Fallback if there are pending requests but 0 active collectors
    if (collectors.length === 0) {
        const now = Date.now();
        for (const reqDoc of pendingRequests) {
            const ageDays = Math.max(0, Math.floor((now - new Date(reqDoc.createdAt || now).getTime()) / DAY_MS));
            const score = Math.min(100, ageDays * 20 + 25);
            flattened.push({
                requestId: reqDoc._id,
                binId: reqDoc.bin?.name || reqDoc.bin?.binId || 'Smart Collection Bin',
                address: reqDoc.bin?.address || 'Designated Collection Point',
                fillLevel: hasExplicitFillData(reqDoc.bin) ? (reqDoc.bin.fillPercentage ?? reqDoc.bin.fillLevel ?? null) : null,
                hasSensorFill: hasExplicitFillData(reqDoc.bin),
                ageDays,
                load: 10,
                priorityScore: score,
                priorityLevel: getPriorityTierFromScore(score),
                tags: ageDays >= 3 ? ['Aging Request'] : [],
                reasons: ['No active collectors currently available for assignment.'],
                collectorId: null,
                collectorName: 'No active collector',
                vehicleType: 'N/A',
                collectorLoad: 0,
                collectorCapacity: 0
            });
        }
    }

    flattened.sort((a, b) => (b.priorityScore - a.priorityScore) || (b.ageDays - a.ageDays));

    return {
        urgentPickups: flattened.slice(0, CONFIG.URGENT_DISPATCH.MAX_ITEMS_SHOWN),
        totalPendingRequests: pendingRequests.length,
        fleetSummary
    };
}

/**
 * PILLAR 2: Reward Points Adjustment (Boost & Auto-Revert Detection)
 */
async function evaluateRewardOptimization() {
    const cfg = CONFIG.REWARD_OPTIMIZATION;
    const now = new Date();
    const currentStart = new Date(now.getTime() - cfg.LOOKBACK_DAYS * DAY_MS);
    const priorStart = new Date(now.getTime() - cfg.LOOKBACK_DAYS * 2 * DAY_MS);

    const [rewardPoints, recentDropoffs, priorDropoffs, activeBoosts] = await Promise.all([
        RewardPoint.find({ isActive: true }).lean(),
        BinDropoff.aggregate([
            { $match: { createdAt: { $gte: currentStart, $lte: now }, status: { $nin: ['rejected', 'Rejected'] } } },
            { $group: { _id: '$wasteType', count: { $sum: 1 }, totalKg: { $sum: { $ifNull: ['$kilograms', 0] } } } }
        ]),
        BinDropoff.aggregate([
            { $match: { createdAt: { $gte: priorStart, $lt: currentStart }, status: { $nin: ['rejected', 'Rejected'] } } },
            { $group: { _id: '$wasteType', count: { $sum: 1 }, totalKg: { $sum: { $ifNull: ['$kilograms', 0] } } } }
        ]),
        ActionItem.find({ actionType: 'REWARD_BOOST', status: 'applied' }).lean()
    ]);

    const activeBoostByWaste = new Map(
        activeBoosts.map(b => [(b.payload?.wasteType || '').toLowerCase(), b])
    );

    // Aggregate counts mapped to configured RewardPoint rules
    const recentByRule = new Map();
    const priorByRule = new Map();

    for (const row of recentDropoffs) {
        const matched = matchRewardPointForWasteType(row._id, rewardPoints);
        if (!matched) continue;
        const key = matched._id.toString();
        recentByRule.set(key, (recentByRule.get(key) || 0) + row.count);
    }

    for (const row of priorDropoffs) {
        const matched = matchRewardPointForWasteType(row._id, rewardPoints);
        if (!matched) continue;
        const key = matched._id.toString();
        priorByRule.set(key, (priorByRule.get(key) || 0) + row.count);
    }

    const activeBoostKeys = new Set();

    for (const rp of rewardPoints) {
        const rpId = rp._id.toString();
        const wasteKey = rp.wasteType.toLowerCase();
        const priorCount = priorByRule.get(rpId) || 0;
        const recentCount = recentByRule.get(rpId) || 0;

        // Skip boost recommendation if already actively boosted
        if (activeBoostByWaste.has(wasteKey)) {
            continue;
        }

        if (priorCount >= cfg.MIN_BASELINE_DROPOFFS) {
            const dropPct = Math.round(((priorCount - recentCount) / priorCount) * 100);
            if (dropPct >= cfg.DROP_THRESHOLD_PCT) {
                const rawDelta = Math.round(rp.pointsPerItem * (cfg.BOOST_MULTIPLIER - 1));
                const delta = Math.max(cfg.MIN_BOOST_DELTA, Math.min(cfg.MAX_BOOST_DELTA, rawDelta));
                const recommendedPoints = rp.pointsPerItem + delta;
                const dedupeKey = `REWARD_BOOST:${wasteKey}`;
                activeBoostKeys.add(dedupeKey);

                await upsertOpenActionItem({
                    dedupeKey,
                    category: 'REWARD_OPTIMIZATION',
                    actionType: 'REWARD_BOOST',
                    severity: dropPct >= 50 ? 'High' : 'Medium',
                    title: `Boost points for ${rp.wasteType}`,
                    finding: `${rp.wasteType} drop-offs fell by ${dropPct}% in the last ${cfg.LOOKBACK_DAYS} days (${recentCount} vs. ${priorCount} in the prior ${cfg.LOOKBACK_DAYS} days).`,
                    recommendedAction: `Raise ${rp.wasteType} reward rate from ${rp.pointsPerItem} to ${recommendedPoints} pts/item (+${delta} pts) to encourage resident drop-offs.`,
                    evidence: {
                        wasteType: rp.wasteType,
                        recentDropoffs30d: recentCount,
                        priorDropoffs30d: priorCount,
                        dropPercentage: dropPct,
                        currentPoints: rp.pointsPerItem,
                        recommendedPoints
                    },
                    targetEntity: {
                        entityType: 'RewardPoint',
                        entityId: rpId,
                        name: rp.wasteType
                    },
                    payload: {
                        rewardPointId: rpId,
                        wasteType: rp.wasteType,
                        currentPoints: rp.pointsPerItem,
                        recommendedPoints
                    }
                }, cfg.DISMISS_COOLDOWN_DAYS);
            }
        }
    }

    // Close stale open REWARD_BOOST items whose volume already recovered
    await ActionItem.deleteMany({
        actionType: 'REWARD_BOOST',
        status: 'open',
        dedupeKey: { $nin: Array.from(activeBoostKeys) }
    });

    // Check active boosts to see if volume has stabilized for 2 consecutive 14-day periods -> suggest REWARD_REVERT
    const activeRevertKeys = new Set();
    for (const boost of activeBoosts) {
        if (!boost.resolvedAt || !boost.payload?.rewardPointId) continue;
        const appliedAt = new Date(boost.resolvedAt);
        const daysSinceBoost = (now.getTime() - appliedAt.getTime()) / DAY_MS;

        if (daysSinceBoost < cfg.REVERT_WINDOW_DAYS * 2) continue;

        const w2Start = new Date(now.getTime() - cfg.REVERT_WINDOW_DAYS * DAY_MS);
        const w1Start = new Date(now.getTime() - cfg.REVERT_WINDOW_DAYS * 2 * DAY_MS);
        const wasteRegex = new RegExp(boost.payload.wasteType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

        const [w1Count, w2Count] = await Promise.all([
            BinDropoff.countDocuments({ wasteType: wasteRegex, createdAt: { $gte: w1Start, $lt: w2Start }, status: { $nin: ['rejected', 'Rejected'] } }),
            BinDropoff.countDocuments({ wasteType: wasteRegex, createdAt: { $gte: w2Start, $lte: now }, status: { $nin: ['rejected', 'Rejected'] } })
        ]);

        const prior30d = boost.evidence?.priorDropoffs30d || 2;
        const target14dRate = (prior30d / 30) * cfg.REVERT_WINDOW_DAYS * cfg.REVERT_RECOVERY_RATIO;

        if (w1Count >= target14dRate && w2Count >= target14dRate) {
            const dedupeKey = `REWARD_REVERT:${boost.payload.wasteType.toLowerCase()}`;
            activeRevertKeys.add(dedupeKey);

            await upsertOpenActionItem({
                dedupeKey,
                category: 'REWARD_OPTIMIZATION',
                actionType: 'REWARD_REVERT',
                severity: 'Low',
                title: `Revert ${boost.payload.wasteType} points to baseline`,
                finding: `${boost.payload.wasteType} volume has recovered and remained steady across two consecutive 14-day periods (${w1Count} and ${w2Count} drop-offs).`,
                recommendedAction: `Revert ${boost.payload.wasteType} reward rate from ${boost.payload.recommendedPoints} back to ${boost.payload.currentPoints} pts/item.`,
                evidence: {
                    wasteType: boost.payload.wasteType,
                    period1Dropoffs14d: w1Count,
                    period2Dropoffs14d: w2Count,
                    boostedPoints: boost.payload.recommendedPoints,
                    originalPoints: boost.payload.currentPoints,
                    daysBoostActive: Math.floor(daysSinceBoost)
                },
                targetEntity: {
                    entityType: 'RewardPoint',
                    entityId: boost.payload.rewardPointId,
                    name: boost.payload.wasteType
                },
                payload: {
                    boostItemId: boost._id.toString(),
                    rewardPointId: boost.payload.rewardPointId,
                    wasteType: boost.payload.wasteType,
                    boostedPoints: boost.payload.recommendedPoints,
                    originalPoints: boost.payload.currentPoints
                }
            }, cfg.DISMISS_COOLDOWN_DAYS);
        }
    }

    await ActionItem.deleteMany({
        actionType: 'REWARD_REVERT',
        status: 'open',
        dedupeKey: { $nin: Array.from(activeRevertKeys) }
    });
}

/**
 * PILLAR 3: Bin Network Optimization (Collection Frequency + Drop-off Usage)
 */
async function evaluateBinNetwork() {
    const cfg = CONFIG.BIN_NETWORK;
    const now = new Date();
    const lookbackStart = new Date(now.getTime() - cfg.LOOKBACK_DAYS * DAY_MS);

    const [bins, reqCounts, dropoffStats] = await Promise.all([
        RecyclingCenter.find({ status: { $ne: 'Maintenance' } }).lean(),
        Request.aggregate([
            {
                $match: {
                    createdAt: { $gte: lookbackStart, $lte: now },
                    status: { $nin: ['cancelled', 'Cancelled'] }
                }
            },
            { $group: { _id: '$bin', count: { $sum: 1 } } }
        ]),
        BinDropoff.aggregate([
            {
                $match: {
                    createdAt: { $gte: lookbackStart, $lte: now },
                    status: { $nin: ['rejected', 'Rejected'] }
                }
            },
            {
                $group: {
                    _id: '$binId',
                    count: { $sum: 1 },
                    totalKg: { $sum: { $ifNull: ['$kilograms', 0] } }
                }
            }
        ])
    ]);

    if (bins.length === 0) return;

    const reqMap = new Map(reqCounts.map(r => [r._id?.toString(), r.count]));
    const dropMap = new Map(dropoffStats.map(d => [d._id?.toString(), { count: d.count, totalKg: Math.round((d.totalKg || 0) * 100) / 100 }]));

    const totalRequests = bins.reduce((sum, b) => sum + (reqMap.get(b._id.toString()) || 0), 0);
    const networkAvgRequests = bins.length > 0 ? Math.round((totalRequests / bins.length) * 10) / 10 : 0;

    const activeBinKeys = new Set();

    for (const bin of bins) {
        const binId = bin._id.toString();
        const binRequests = reqMap.get(binId) || 0;
        const dropInfo = dropMap.get(binId) || { count: 0, totalKg: 0 };
        const binAgeDays = bin.createdAt ? Math.floor((now.getTime() - new Date(bin.createdAt).getTime()) / DAY_MS) : 0;

        const isHighDemand =
            binRequests >= cfg.HIGH_REQUEST_ABS_MIN ||
            (networkAvgRequests > 0 && binRequests >= cfg.HIGH_REQUEST_RATIO_MIN && binRequests >= networkAvgRequests * cfg.HIGH_REQUEST_AVG_RATIO);

        const isLowDemand =
            binAgeDays >= cfg.MIN_BIN_AGE_DAYS &&
            binRequests <= cfg.LOW_REQUEST_MAX &&
            dropInfo.count <= cfg.LOW_DROPOFF_MAX;

        if (isHighDemand && bin.planningStatus !== 'Needs Additional Bin') {
            const dedupeKey = `BIN_ADD:${binId}`;
            activeBinKeys.add(dedupeKey);

            await upsertOpenActionItem({
                dedupeKey,
                category: 'BIN_NETWORK',
                actionType: 'BIN_ADD_NEARBY',
                severity: binRequests >= cfg.HIGH_REQUEST_ABS_MIN + 2 ? 'High' : 'Medium',
                title: `Add another bin near ${bin.name}`,
                finding: `${bin.name} requested ${binRequests} collections in the last ${cfg.LOOKBACK_DAYS} days (network average: ${networkAvgRequests}) with ${dropInfo.count} recorded drop-offs.`,
                recommendedAction: `Place a companion bin near "${bin.name}" by picking a spot on the map (or just flag it as "Needs Additional Bin" for later).`,
                evidence: {
                    binName: bin.name,
                    address: bin.address,
                    requests30d: binRequests,
                    networkAvgRequests30d: networkAvgRequests,
                    dropoffs30d: dropInfo.count,
                    totalKg30d: dropInfo.totalKg
                },
                targetEntity: {
                    entityType: 'RecyclingCenter',
                    entityId: binId,
                    name: bin.name
                },
                payload: {
                    binId,
                    binName: bin.name,
                    planningStatus: 'Needs Additional Bin',
                    planningNote: `High demand: ${binRequests} collection requests in 30 days (avg: ${networkAvgRequests}).`
                }
            }, cfg.DISMISS_COOLDOWN_DAYS);
        } else if (isLowDemand && bin.planningStatus !== 'Review for Relocation') {
            const dedupeKey = `BIN_RELOCATE:${binId}`;
            activeBinKeys.add(dedupeKey);

            await upsertOpenActionItem({
                dedupeKey,
                category: 'BIN_NETWORK',
                actionType: 'BIN_RELOCATE',
                severity: 'Low',
                title: `Review ${bin.name} for relocation`,
                finding: `${bin.name} had ${binRequests} collection requests and only ${dropInfo.count} drop-offs in the last ${cfg.LOOKBACK_DAYS} days despite being active for ${binAgeDays} days.`,
                recommendedAction: `Move "${bin.name}" to a busier spot by picking a new location on the map (or just flag it as "Review for Relocation" for later).`,
                evidence: {
                    binName: bin.name,
                    address: bin.address,
                    requests30d: binRequests,
                    networkAvgRequests30d: networkAvgRequests,
                    dropoffs30d: dropInfo.count,
                    binAgeDays
                },
                targetEntity: {
                    entityType: 'RecyclingCenter',
                    entityId: binId,
                    name: bin.name
                },
                payload: {
                    binId,
                    binName: bin.name,
                    planningStatus: 'Review for Relocation',
                    planningNote: `Low utilization: ${binRequests} requests and ${dropInfo.count} drop-offs in 30 days.`
                }
            }, cfg.DISMISS_COOLDOWN_DAYS);
        }
    }

    await ActionItem.deleteMany({
        category: 'BIN_NETWORK',
        status: 'open',
        dedupeKey: { $nin: Array.from(activeBinKeys) }
    });
}

/**
 * Main Overview Endpoint Loader
 */
async function getSmartOperationsOverview() {
    const [urgentResult] = await Promise.all([
        evaluateUrgentPickups(),
        evaluateRewardOptimization(),
        evaluateBinNetwork()
    ]);

    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const relocationSince = new Date(Date.now() - CONFIG.BIN_PLANNING.RECENT_RELOCATION_DAYS * DAY_MS);

    const [openItems, activeBoosts, flaggedBins, history, resolvedThisMonth, recentRelocationsRaw] = await Promise.all([
        ActionItem.find({ status: 'open' }).sort({ createdAt: -1 }).lean(),
        ActionItem.find({ actionType: 'REWARD_BOOST', status: 'applied' }).sort({ resolvedAt: -1 }).lean(),
        RecyclingCenter.find({ planningStatus: { $ne: null } }).select('name address planningStatus planningNote planningUpdatedAt').lean(),
        ActionItem.find({ status: { $in: ['applied', 'dismissed', 'reverted'] } }).sort({ updatedAt: -1 }).limit(25).lean(),
        ActionItem.countDocuments({ status: { $in: ['applied', 'reverted'] }, resolvedAt: { $gte: startOfMonth } }),
        ActionItem.find({
            actionType: 'BIN_RELOCATE',
            status: 'applied',
            resolvedAt: { $gte: relocationSince },
            'payload.previousLocation.address': { $exists: true }
        }).sort({ resolvedAt: -1 }).limit(20).lean()
    ]);

    // Only list undo-able relocations for bins that still exist (a bin deleted on the
    // Bin Network page must not keep showing up here)
    const relocationBinIds = [...new Set(recentRelocationsRaw.map(r => r.payload?.binId).filter(Boolean))];
    const existingRelocationBins = relocationBinIds.length > 0
        ? await RecyclingCenter.find({ _id: { $in: relocationBinIds } }).select('_id').lean()
        : [];
    const existingBinIdSet = new Set(existingRelocationBins.map(b => b._id.toString()));
    const recentRelocations = recentRelocationsRaw
        .filter(r => existingBinIdSet.has(String(r.payload?.binId)))
        .slice(0, 5);

    const rewardItems = openItems.filter(i => i.category === 'REWARD_OPTIMIZATION');
    const binNetworkItems = openItems.filter(i => i.category === 'BIN_NETWORK');

    const criticalCount =
        urgentResult.urgentPickups.filter(p => p.priorityLevel === 'Critical' || p.priorityLevel === 'High').length +
        openItems.filter(i => i.severity === 'Critical' || i.severity === 'High').length;

    return {
        summary: {
            urgentPickupsCount: urgentResult.totalPendingRequests,
            openRecommendations: rewardItems.length + binNetworkItems.length,
            criticalCount,
            activeBoostsCount: activeBoosts.length,
            flaggedBinsCount: flaggedBins.length,
            resolvedThisMonth
        },
        urgentPickups: urgentResult.urgentPickups,
        fleetSummary: urgentResult.fleetSummary,
        rewardItems,
        activeBoosts,
        binNetworkItems,
        flaggedBins,
        recentRelocations,
        history,
        generatedAt: new Date().toISOString()
    };
}

/**
 * Dispatch one or more urgent pickups (reuses confirmCollectorAssignments + logs history & audit)
 */
async function dispatchUrgentPickups(assignments = [], req) {
    if (!Array.isArray(assignments) || assignments.length === 0) {
        const err = new Error('Please select at least one pickup to dispatch.');
        err.statusCode = 400;
        throw err;
    }

    const fiveMinsAgo = Date.now() - 5 * 60 * 1000;
    for (const item of assignments) {
        if (!item.requestId || !mongoose.Types.ObjectId.isValid(item.requestId)) {
            const err = new Error('Invalid collection request ID.');
            err.statusCode = 400;
            throw err;
        }
        if (!item.collectorId || !mongoose.Types.ObjectId.isValid(item.collectorId)) {
            const err = new Error('A valid active collector is required for dispatch.');
            err.statusCode = 400;
            throw err;
        }
        const parsedDate = new Date(item.scheduledDate);
        if (!item.scheduledDate || Number.isNaN(parsedDate.getTime())) {
            const err = new Error('Please provide a valid scheduled date and time.');
            err.statusCode = 400;
            throw err;
        }
        if (parsedDate.getTime() < fiveMinsAgo) {
            const err = new Error('Scheduled pickup time cannot be in the past.');
            err.statusCode = 400;
            throw err;
        }
    }

    const result = await confirmCollectorAssignments(assignments);
    const actor = extractActor(req);

    // Record each successful dispatch in ActionItem history + AuditLog
    for (const entry of result.results || []) {
        const reqId = entry.requestId.toString();
        const dedupeKey = `PICKUP_DISPATCH:${reqId}:${Date.now()}`;
        await ActionItem.create({
            dedupeKey,
            category: 'URGENT_DISPATCH',
            actionType: 'DISPATCH_REQUEST',
            severity: 'High',
            title: `Dispatched pickup request`,
            finding: `Scheduled pending collection request via Smart Operations.`,
            recommendedAction: `Assigned collector and scheduled pickup.`,
            evidence: {
                requestId: reqId,
                scheduledDate: entry.request?.scheduledDate
            },
            targetEntity: {
                entityType: 'Request',
                entityId: reqId,
                name: `Request ${reqId.slice(-6)}`
            },
            payload: {
                requestId: reqId,
                collectorId: entry.request?.assignedCollector?.toString(),
                scheduledDate: entry.request?.scheduledDate
            },
            status: 'applied',
            resolvedBy: actor,
            resolvedAt: new Date()
        }).catch(() => {});

        await logAuditEvent({
            req,
            action: 'SMART_OPS_DISPATCH_CONFIRMED',
            actionCategory: 'OPERATIONS',
            targetEntity: { entityType: 'Request', entityId: reqId, name: `Request ${reqId.slice(-6)}` },
            details: {
                assignedCollector: entry.request?.assignedCollector,
                scheduledDate: entry.request?.scheduledDate
            }
        });
    }

    return result;
}

/**
 * Apply an open Reward Optimization or Bin Network Optimization item
 */
async function applyActionItem(itemId, req) {
    if (!mongoose.Types.ObjectId.isValid(itemId)) {
        const err = new Error('Invalid action item ID.');
        err.statusCode = 400;
        throw err;
    }

    const item = await ActionItem.findById(itemId);
    if (!item) {
        const err = new Error('Action item not found.');
        err.statusCode = 404;
        throw err;
    }
    if (item.status !== 'open') {
        const err = new Error(`This recommendation is already ${item.status}.`);
        err.statusCode = 400;
        throw err;
    }

    const actor = extractActor(req);
    let outcomeMessage = 'Action applied successfully.';

    if (item.actionType === 'REWARD_BOOST') {
        const { rewardPointId, recommendedPoints, wasteType } = item.payload || {};
        const rp = await RewardPoint.findById(rewardPointId);
        if (!rp) {
            const err = new Error(`Reward point rule for "${wasteType}" no longer exists.`);
            err.statusCode = 404;
            throw err;
        }
        const previousPoints = rp.pointsPerItem;
        rp.pointsPerItem = recommendedPoints;
        await rp.save();

        item.payload = { ...item.payload, currentPoints: previousPoints };
        outcomeMessage = `Updated ${rp.wasteType} reward rate from ${previousPoints} to ${recommendedPoints} pts/item.`;

        await logAuditEvent({
            req,
            action: 'SMART_OPS_REWARD_BOOST_APPLIED',
            actionCategory: 'SYSTEM_CONFIG',
            targetEntity: { entityType: 'RewardPoint', entityId: rp._id.toString(), name: rp.wasteType },
            details: { previousPoints, newPoints: recommendedPoints, actionItemId: item._id.toString() }
        });
    } else if (item.actionType === 'REWARD_REVERT') {
        const { rewardPointId, originalPoints, boostItemId, wasteType } = item.payload || {};
        const rp = await RewardPoint.findById(rewardPointId);
        if (!rp) {
            const err = new Error(`Reward point rule for "${wasteType}" no longer exists.`);
            err.statusCode = 404;
            throw err;
        }
        const previousPoints = rp.pointsPerItem;
        rp.pointsPerItem = originalPoints;
        await rp.save();

        if (boostItemId && mongoose.Types.ObjectId.isValid(boostItemId)) {
            await ActionItem.findByIdAndUpdate(boostItemId, {
                $set: { status: 'reverted', revertedBy: actor, revertedAt: new Date() }
            });
        }
        outcomeMessage = `Reverted ${rp.wasteType} reward rate from ${previousPoints} back to ${originalPoints} pts/item.`;

        await logAuditEvent({
            req,
            action: 'SMART_OPS_REWARD_REVERTED',
            actionCategory: 'SYSTEM_CONFIG',
            targetEntity: { entityType: 'RewardPoint', entityId: rp._id.toString(), name: rp.wasteType },
            details: { previousPoints, revertedTo: originalPoints, actionItemId: item._id.toString() }
        });
    } else if (item.actionType === 'BIN_ADD_NEARBY' || item.actionType === 'BIN_RELOCATE') {
        const { binId, planningStatus, planningNote } = item.payload || {};
        const bin = await RecyclingCenter.findById(binId);
        if (!bin) {
            const err = new Error('Target bin not found.');
            err.statusCode = 404;
            throw err;
        }
        bin.planningStatus = planningStatus;
        bin.planningNote = planningNote || item.finding;
        bin.planningUpdatedAt = new Date();
        await bin.save();

        outcomeMessage = `Flagged "${bin.name}" as "${planningStatus}" on the Bin Network page.`;

        await logAuditEvent({
            req,
            action: 'SMART_OPS_BIN_PLANNING_APPLIED',
            actionCategory: 'OPERATIONS',
            targetEntity: { entityType: 'RecyclingCenter', entityId: bin._id.toString(), name: bin.name },
            details: { planningStatus, planningNote: bin.planningNote, actionItemId: item._id.toString() }
        });
    } else {
        const err = new Error(`Unsupported action type: ${item.actionType}`);
        err.statusCode = 400;
        throw err;
    }

    item.status = 'applied';
    item.resolvedBy = actor;
    item.resolvedAt = new Date();
    await item.save();

    return { item, message: outcomeMessage };
}

/**
 * Manually revert an applied REWARD_BOOST item back to its original pointsPerItem
 */
async function revertRewardBoost(itemId, req) {
    if (!mongoose.Types.ObjectId.isValid(itemId)) {
        const err = new Error('Invalid action item ID.');
        err.statusCode = 400;
        throw err;
    }

    const item = await ActionItem.findById(itemId);
    if (!item || item.actionType !== 'REWARD_BOOST') {
        const err = new Error('Active reward boost not found.');
        err.statusCode = 404;
        throw err;
    }
    if (item.status !== 'applied') {
        const err = new Error(`Cannot revert an item with status "${item.status}".`);
        err.statusCode = 400;
        throw err;
    }

    const { rewardPointId, currentPoints: originalPoints, wasteType } = item.payload || {};
    const rp = await RewardPoint.findById(rewardPointId);
    if (!rp) {
        const err = new Error(`Reward point rule for "${wasteType}" no longer exists.`);
        err.statusCode = 404;
        throw err;
    }

    const previousPoints = rp.pointsPerItem;
    rp.pointsPerItem = originalPoints;
    await rp.save();

    const actor = extractActor(req);
    item.status = 'reverted';
    item.revertedBy = actor;
    item.revertedAt = new Date();
    await item.save();

    // Remove any open auto-revert suggestion for this wasteType
    await ActionItem.deleteMany({
        dedupeKey: `REWARD_REVERT:${rp.wasteType.toLowerCase()}`,
        status: 'open'
    });

    await logAuditEvent({
        req,
        action: 'SMART_OPS_REWARD_REVERTED',
        actionCategory: 'SYSTEM_CONFIG',
        targetEntity: { entityType: 'RewardPoint', entityId: rp._id.toString(), name: rp.wasteType },
        details: { previousPoints, revertedTo: originalPoints, actionItemId: item._id.toString(), manual: true }
    });

    return {
        item,
        message: `Reverted ${rp.wasteType} from ${previousPoints} back to ${originalPoints} pts/item.`
    };
}

/**
 * Dismiss an open recommendation with a required reason
 */
async function dismissActionItem(itemId, reason, req) {
    if (!mongoose.Types.ObjectId.isValid(itemId)) {
        const err = new Error('Invalid action item ID.');
        err.statusCode = 400;
        throw err;
    }

    const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    if (trimmedReason.length < 5) {
        const err = new Error('Please provide a dismissal reason (at least 5 characters).');
        err.statusCode = 400;
        throw err;
    }
    if (trimmedReason.length > 300) {
        const err = new Error('Dismissal reason must be 300 characters or fewer.');
        err.statusCode = 400;
        throw err;
    }

    const item = await ActionItem.findById(itemId);
    if (!item) {
        const err = new Error('Action item not found.');
        err.statusCode = 404;
        throw err;
    }
    if (item.status !== 'open') {
        const err = new Error(`This recommendation is already ${item.status}.`);
        err.statusCode = 400;
        throw err;
    }

    const actor = extractActor(req);
    item.status = 'dismissed';
    item.dismissReason = trimmedReason;
    item.resolvedBy = actor;
    item.resolvedAt = new Date();
    await item.save();

    await logAuditEvent({
        req,
        action: 'SMART_OPS_RECOMMENDATION_DISMISSED',
        actionCategory: 'OPERATIONS',
        targetEntity: item.targetEntity || { entityType: 'ActionItem', entityId: item._id.toString(), name: item.title },
        details: { actionType: item.actionType, dismissReason: trimmedReason, actionItemId: item._id.toString() }
    });

    return { item, message: 'Recommendation dismissed and logged.' };
}

/**
 * Clear a bin's planningStatus once staff has completed expansion/relocation
 */
async function clearBinPlanningStatus(binId, req) {
    if (!mongoose.Types.ObjectId.isValid(binId)) {
        const err = new Error('Invalid bin ID.');
        err.statusCode = 400;
        throw err;
    }

    const bin = await RecyclingCenter.findById(binId);
    if (!bin) {
        const err = new Error('Bin not found.');
        err.statusCode = 404;
        throw err;
    }

    const previousStatus = bin.planningStatus;
    bin.planningStatus = null;
    bin.planningNote = null;
    bin.planningUpdatedAt = new Date();
    await bin.save();

    await logAuditEvent({
        req,
        action: 'SMART_OPS_BIN_PLANNING_CLEARED',
        actionCategory: 'OPERATIONS',
        targetEntity: { entityType: 'RecyclingCenter', entityId: bin._id.toString(), name: bin.name },
        details: { previousStatus }
    });

    return { bin, message: `Cleared planning flag for "${bin.name}".` };
}

module.exports = {
    getSmartOperationsOverview,
    dispatchUrgentPickups,
    applyActionItem,
    revertRewardBoost,
    dismissActionItem,
    clearBinPlanningStatus
};
