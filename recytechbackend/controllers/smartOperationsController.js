const {
    getSmartOperationsOverview,
    dispatchUrgentPickups,
    applyActionItem,
    revertRewardBoost,
    dismissActionItem,
    clearBinPlanningStatus
} = require('../services/smartOperationsService');
const {
    getBinPlanningContext,
    relocateBin,
    addCompanionBin,
    revertRelocation
} = require('../services/binPlanningService');
const { asyncHandler } = require('../utils/asyncHandler');

const getOverview = asyncHandler(async (req, res) => {
    const data = await getSmartOperationsOverview();
    res.json(data);
});

const dispatchPickups = asyncHandler(async (req, res) => {
    const { assignments } = req.body;
    try {
        const result = await dispatchUrgentPickups(assignments, req);
        res.json(result);
    } catch (err) {
        if (err.statusCode) res.status(err.statusCode);
        throw err;
    }
});

const applyItem = asyncHandler(async (req, res) => {
    try {
        const result = await applyActionItem(req.params.id, req);
        res.json(result);
    } catch (err) {
        if (err.statusCode) res.status(err.statusCode);
        throw err;
    }
});

const revertItem = asyncHandler(async (req, res) => {
    try {
        const result = await revertRewardBoost(req.params.id, req);
        res.json(result);
    } catch (err) {
        if (err.statusCode) res.status(err.statusCode);
        throw err;
    }
});

const dismissItem = asyncHandler(async (req, res) => {
    const { reason } = req.body;
    try {
        const result = await dismissActionItem(req.params.id, reason, req);
        res.json(result);
    } catch (err) {
        if (err.statusCode) res.status(err.statusCode);
        throw err;
    }
});

const clearBinPlanning = asyncHandler(async (req, res) => {
    try {
        const result = await clearBinPlanningStatus(req.params.binId, req);
        res.json(result);
    } catch (err) {
        if (err.statusCode) res.status(err.statusCode);
        throw err;
    }
});

const withStatus = (fn) => asyncHandler(async (req, res) => {
    try {
        const result = await fn(req);
        res.json(result);
    } catch (err) {
        if (err.statusCode) res.status(err.statusCode);
        throw err;
    }
});

const binPlanningContext = withStatus((req) => getBinPlanningContext(req.params.binId));
const relocate = withStatus((req) => relocateBin(req.params.binId, req.body, req));
const addCompanion = withStatus((req) => addCompanionBin(req.params.binId, req.body, req));
const undoRelocation = withStatus((req) => revertRelocation(req.params.id, req));

module.exports = {
    getOverview,
    dispatchPickups,
    applyItem,
    revertItem,
    dismissItem,
    clearBinPlanning,
    binPlanningContext,
    relocate,
    addCompanion,
    undoRelocation
};
