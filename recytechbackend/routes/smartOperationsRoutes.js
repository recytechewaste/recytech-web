const express = require('express');
const router = express.Router();
const { protect, staffOnlyOrSuperAdmin } = require('../middleware/authMiddleware');
const {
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
} = require('../controllers/smartOperationsController');

// @desc    Run prescriptive checks and return Smart Operations overview
// @route   GET /api/smart-operations
// @access  Staff or Super Admin
router.get('/', protect, staffOnlyOrSuperAdmin, getOverview);

// @desc    Dispatch one or more urgent collection requests
// @route   POST /api/smart-operations/dispatch
// @access  Staff or Super Admin
router.post('/dispatch', protect, staffOnlyOrSuperAdmin, dispatchPickups);

// @desc    Apply an open Smart Operations recommendation
// @route   POST /api/smart-operations/items/:id/apply
// @access  Staff or Super Admin
router.post('/items/:id/apply', protect, staffOnlyOrSuperAdmin, applyItem);

// @desc    Revert an applied reward point boost back to its original rate
// @route   POST /api/smart-operations/items/:id/revert
// @access  Staff or Super Admin
router.post('/items/:id/revert', protect, staffOnlyOrSuperAdmin, revertItem);

// @desc    Dismiss an open Smart Operations recommendation with a reason
// @route   POST /api/smart-operations/items/:id/dismiss
// @access  Staff or Super Admin
router.post('/items/:id/dismiss', protect, staffOnlyOrSuperAdmin, dismissItem);

// @desc    Clear a bin's Smart Operations planning flag
// @route   DELETE /api/smart-operations/bins/:binId/planning-status
// @access  Staff or Super Admin
router.delete('/bins/:binId/planning-status', protect, staffOnlyOrSuperAdmin, clearBinPlanning);

// @desc    Info needed by the relocate / add-bin modal (open requests, suggestions, limits)
// @route   GET /api/smart-operations/bins/:binId/planning-context
router.get('/bins/:binId/planning-context', protect, staffOnlyOrSuperAdmin, binPlanningContext);

// @desc    Relocate a bin to a new map location
// @route   POST /api/smart-operations/bins/:binId/relocate
router.post('/bins/:binId/relocate', protect, staffOnlyOrSuperAdmin, relocate);

// @desc    Create a companion bin near a high-demand bin
// @route   POST /api/smart-operations/bins/:binId/add-companion
router.post('/bins/:binId/add-companion', protect, staffOnlyOrSuperAdmin, addCompanion);

// @desc    Undo a relocation made through Smart Operations
// @route   POST /api/smart-operations/items/:id/undo-relocation
router.post('/items/:id/undo-relocation', protect, staffOnlyOrSuperAdmin, undoRelocation);

module.exports = router;
