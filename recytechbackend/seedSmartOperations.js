/**
 * Smart Operations demo seed
 * --------------------------
 * Adds a small, clearly-labelled data set so every part of Smart Operations
 * has something to show:
 *
 *   Urgent Pickups   -> unassigned pending requests on demo bins
 *   Reward Points    -> a category whose drop-offs fell sharply (Boost card)
 *                       + an applied boost that has stabilised (Revert card)
 *   Bin Network      -> "[DEMO] Busy Hub Bin"    -> Add Bin Nearby card
 *                       "[DEMO] Quiet Corner Bin" -> Relocate Bin card
 *
 * SAFETY
 *  - Never edits or deletes any existing bin, request, drop-off, user or reward rule.
 *  - Only INSERTS records tagged DEMO_SEED_SMART_OPS (bins are named "[DEMO] ...").
 *  - Reward cards reuse EXISTING reward rules; the seeded "applied boost" is stored so that
 *    pressing Revert sets the rate to the value it already has (no real rate change).
 *  - Re-running first removes only its own tagged records, then re-creates them.
 *
 * USAGE (from the recytechbackend folder):
 *   node seedSmartOperations.js            # seed
 *   node seedSmartOperations.js --dry-run  # show what would be created, write nothing
 *   node seedSmartOperations.js --clean    # remove only the demo records
 */
const path = require('path');

const MOCK_TAG = 'DEMO_SEED_SMART_OPS';
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Pure builder: decides exactly which demo documents to create.
 * (No database access, so it can be unit-tested.)
 */
function buildPlan({ now = new Date(), lguId, rewardRules = [], existingDrops = {}, collectorIds = [] }) {
    const daysAgo = (d) => new Date(now.getTime() - d * DAY_MS);

    const bins = [
        {
            key: 'busy',
            name: '[DEMO] Busy Hub Bin',
            address: 'Demo Street A, Manila (demo data)',
            qrCode: 'DEMO-BUSY-001',
            coordinates: [120.9842, 14.5995],
            capacityKg: 80, currentFillKg: 74, fillPercentage: 92,
            ageDays: 90
        },
        {
            key: 'quiet',
            name: '[DEMO] Quiet Corner Bin',
            address: 'Demo Street B, Manila (demo data)',
            qrCode: 'DEMO-QUIET-001',
            coordinates: [121.005, 14.62],
            capacityKg: 80, currentFillKg: 3, fillPercentage: 4,
            ageDays: 75
        },
        {
            key: 'riverside',
            name: '[DEMO] Riverside Bin',
            address: 'Demo Street C, Manila (demo data)',
            qrCode: 'DEMO-RIVER-001',
            coordinates: [120.97, 14.58],
            capacityKg: 80, currentFillKg: 51, fillPercentage: 64,
            ageDays: 10
        }
    ].map((b) => ({ ...b, description: MOCK_TAG }));

    const req = (binKey, status, createdDaysAgo, extra = {}) => ({
        binKey, status, createdAt: daysAgo(createdDaysAgo), notes: MOCK_TAG,
        requestType: 'manual',
        collectedWaste: [{ category: 'Smartphone', quantity: 5, unit: 'items' }],
        ...extra
    });
    const done = (binKey, createdDaysAgo) =>
        req(binKey, 'completed', createdDaysAgo, {
            completionDate: daysAgo(createdDaysAgo - 1),
            assignedCollector: collectorIds[0] || undefined
        });

    const requests = [
        // Busy Hub: 4 completed + 2 pending in the last 30 days -> "Add Bin Nearby"
        done('busy', 24), done('busy', 17), done('busy', 10), done('busy', 6),
        req('busy', 'pending', 3),
        req('busy', 'pending', 1),
        // Riverside: one pending request (Urgent Pickups variety)
        req('riverside', 'pending', 2)
        // Quiet Corner: intentionally NO requests -> "Relocate Bin"
    ];

    const dropoffs = [];
    const addDrop = (binKey, wasteType, daysBack, count) => {
        for (let i = 0; i < count; i += 1) {
            dropoffs.push({
                binKey, wasteType, kilograms: 0.2, quantity: 1, pointsAwarded: 5,
                status: 'approved', notes: MOCK_TAG,
                createdAt: daysAgo(daysBack + (i % 5) * 0.5)
            });
        }
    };
    // Quiet Corner: only 1 drop-off in 30 days -> low usage
    addDrop('quiet', 'Demo Misc', 20, 1);

    const rewardPlan = { boost: null, revert: null };
    const rules = rewardRules.filter((r) => r && r.isActive !== false);

    if (rules.length > 0) {
        // Pick the rule with the least existing recent activity for the "declining" demo
        const score = (r) => (existingDrops[r.wasteType] || { recent: 0 }).recent;
        const sorted = [...rules].sort((a, b) => score(a) - score(b));
        const boostRule = sorted[0];
        const existing = existingDrops[boostRule.wasteType] || { recent: 0, prior: 0 };
        const recentDemo = 1;
        const priorDemo = Math.max(12, 2 * (existing.recent + recentDemo) + 4);

        addDrop('busy', boostRule.wasteType, 40, priorDemo);  // prior 30d window (days 30-60 ago)
        addDrop('busy', boostRule.wasteType, 5, recentDemo);  // last 30d
        const priorTotal = existing.prior + priorDemo;
        const recentTotal = existing.recent + recentDemo;
        rewardPlan.boost = {
            wasteType: boostRule.wasteType,
            expectedDropPct: Math.round(((priorTotal - recentTotal) / priorTotal) * 100),
            priorTotal, recentTotal
        };

        const revertRule = sorted.find((r) => r._id.toString() !== boostRule._id.toString());
        if (revertRule) {
            // Two steady 14-day windows after a boost applied ~30 days ago
            addDrop('busy', revertRule.wasteType, 18, 4);
            addDrop('busy', revertRule.wasteType, 4, 4);
            rewardPlan.revert = {
                rewardPointId: revertRule._id,
                wasteType: revertRule.wasteType,
                originalPoints: revertRule.pointsPerItem,
                boostedPoints: revertRule.pointsPerItem + 3,
                appliedAt: daysAgo(30)
            };
        }
    }

    return { bins, requests, dropoffs, rewardPlan, lguId };
}

async function run() {
    require('dotenv').config({ path: path.join(__dirname, '../.env') });
    const mongoose = require('mongoose');
    const Request = require('./models/Request');
    const BinDropoff = require('./models/BinDropoff');
    const RecyclingCenter = require('./models/RecyclingCenter');
    const PartnerOrganization = require('./models/PartnerOrganization');
    const Collector = require('./models/Collector');
    const RewardPoint = require('./models/RewardPoint');
    const ActionItem = require('./models/ActionItem');

    const isClean = process.argv.includes('--clean');
    const isDry = process.argv.includes('--dry-run');

    try {
        console.log('Connecting to MongoDB...');
        await mongoose.connect(process.env.MONGO_URI);
        console.log('Connected.');

        // ---- remove ONLY previously seeded demo records ----
        const removeDemo = async () => {
            const demoBins = await RecyclingCenter.find({ description: MOCK_TAG }).select('_id name').lean();
            const demoIds = demoBins.map((b) => b._id.toString());
            // Companion bins created from the demo bins through Smart Operations
            const companions = await RecyclingCenter.find({
                description: { $regex: 'Companion bin added via Smart Operations near "\\[DEMO\\]' }
            }).select('_id').lean();
            const allBinIds = [...demoIds, ...companions.map((c) => c._id.toString())];

            const res = {
                requests: (await Request.deleteMany({ notes: MOCK_TAG })).deletedCount,
                dropoffs: (await BinDropoff.deleteMany({ notes: MOCK_TAG })).deletedCount,
                items: (await ActionItem.deleteMany({
                    $or: [
                        { 'evidence.demoSeed': true },
                        { 'targetEntity.entityId': { $in: allBinIds } }
                    ]
                })).deletedCount,
                bins: (await RecyclingCenter.deleteMany({ _id: { $in: allBinIds } })).deletedCount
            };
            return res;
        };

        if (isClean) {
            if (isDry) { console.log('Dry run: nothing removed.'); process.exit(0); }
            const r = await removeDemo();
            console.log(`Removed demo data: ${r.bins} bins, ${r.requests} requests, ${r.dropoffs} drop-offs, ${r.items} action items.`);
            process.exit(0);
        }

        const lgu = await PartnerOrganization.findOne().lean();
        if (!lgu) {
            console.error('No Partner Organization exists yet. Create one first (requests need a partner organization).');
            process.exit(1);
        }

        const [rewardRules, collectors] = await Promise.all([
            RewardPoint.find({ isActive: true }).lean(),
            Collector.find({ status: 'Active' }).select('_id').lean()
        ]);

        // Existing (non-demo) drop-off activity per category, so the boost demo is reliable
        const now = new Date();
        const d30 = new Date(now.getTime() - 30 * DAY_MS);
        const d60 = new Date(now.getTime() - 60 * DAY_MS);
        const counts = await BinDropoff.aggregate([
            { $match: { notes: { $ne: MOCK_TAG }, status: { $nin: ['rejected', 'Rejected'] }, createdAt: { $gte: d60, $lte: now } } },
            { $group: { _id: { w: '$wasteType', recent: { $gte: ['$createdAt', d30] } }, n: { $sum: 1 } } }
        ]);
        const existingDrops = {};
        for (const c of counts) {
            const key = c._id.w;
            existingDrops[key] = existingDrops[key] || { recent: 0, prior: 0 };
            existingDrops[key][c._id.recent ? 'recent' : 'prior'] += c.n;
        }

        const plan = buildPlan({
            now, lguId: lgu._id, rewardRules, existingDrops,
            collectorIds: collectors.map((c) => c._id)
        });

        console.log('\nPlan:');
        console.log(` - ${plan.bins.length} demo bins, ${plan.requests.length} requests, ${plan.dropoffs.length} drop-offs`);
        console.log(` - Active collectors available: ${collectors.length}`);
        if (plan.rewardPlan.boost) {
            const b = plan.rewardPlan.boost;
            console.log(` - Boost card for "${b.wasteType}" (expected drop ~${b.expectedDropPct}%: ${b.priorTotal} -> ${b.recentTotal})`);
        } else {
            console.log(' - No active reward rules found: Reward Points cards will not be demonstrable.');
        }
        if (plan.rewardPlan.revert) {
            console.log(` - Revert card for "${plan.rewardPlan.revert.wasteType}" (stored boost; Revert keeps the real rate unchanged)`);
        }

        if (isDry) { console.log('\nDry run: nothing written.'); process.exit(0); }

        const removed = await removeDemo();
        if (removed.bins || removed.requests || removed.dropoffs) {
            console.log(`Refreshed previous demo data (${removed.bins} bins, ${removed.requests} requests, ${removed.dropoffs} drop-offs).`);
        }

        // ---- insert bins ----
        const binIdByKey = {};
        for (const b of plan.bins) {
            const doc = await RecyclingCenter.create({
                name: b.name,
                address: b.address,
                qrCode: b.qrCode,
                location: { type: 'Point', coordinates: b.coordinates },
                capacityKg: b.capacityKg,
                currentFillKg: b.currentFillKg,
                fillPercentage: b.fillPercentage,
                status: 'Operational',
                description: b.description,
                assignedLgu: lgu._id
            });
            // back-date creation so the "bin age" rules apply
            await RecyclingCenter.updateOne(
                { _id: doc._id },
                { $set: { createdAt: new Date(now.getTime() - b.ageDays * DAY_MS) } },
                { timestamps: false }
            );
            binIdByKey[b.key] = doc._id;
        }

        await Request.insertMany(plan.requests.map(({ binKey, ...r }) => ({
            ...r, bin: binIdByKey[binKey], binModel: 'RecyclingCenter', lgu: lgu._id
        })));

        await BinDropoff.insertMany(plan.dropoffs.map(({ binKey, ...d }) => ({
            ...d, binId: binIdByKey[binKey]
        })));

        if (plan.rewardPlan.revert) {
            const r = plan.rewardPlan.revert;
            await ActionItem.create({
                dedupeKey: `DEMO_SMART_OPS_BOOST:${r.wasteType.toLowerCase()}`,
                category: 'REWARD_OPTIMIZATION',
                actionType: 'REWARD_BOOST',
                severity: 'Medium',
                title: `Boost points for ${r.wasteType}`,
                finding: `${r.wasteType} drop-offs had fallen (demo record).`,
                recommendedAction: `Raised ${r.wasteType} rate for demo purposes.`,
                evidence: { demoSeed: true, wasteType: r.wasteType, priorDropoffs30d: 6 },
                targetEntity: { entityType: 'RewardPoint', entityId: r.rewardPointId.toString(), name: r.wasteType },
                payload: {
                    rewardPointId: r.rewardPointId.toString(),
                    wasteType: r.wasteType,
                    currentPoints: r.originalPoints,       // revert target == the live rate => no real change
                    recommendedPoints: r.boostedPoints
                },
                status: 'applied',
                resolvedBy: { id: null, name: 'Demo Seeder', email: '', role: 'System' },
                resolvedAt: r.appliedAt
            });
        }

        console.log('\nSmart Operations demo data created.');
        console.log('Open Smart Operations and click "Re-run Checks". Expect:');
        console.log('  - Urgent Pickups: 3 pending requests (Busy Hub x2, Riverside x1)');
        console.log('  - Bin Network: "Add Bin Nearby" for [DEMO] Busy Hub Bin, "Relocate Bin" for [DEMO] Quiet Corner Bin');
        console.log('  - Reward Points: a Boost card' + (plan.rewardPlan.revert ? ' and a Revert suggestion' : ''));
        console.log('Remove everything later with: node seedSmartOperations.js --clean');
        process.exit(0);
    } catch (err) {
        console.error('Error during seeding:', err);
        process.exit(1);
    }
}

if (require.main === module) {
    run();
}

module.exports = { buildPlan, MOCK_TAG };
