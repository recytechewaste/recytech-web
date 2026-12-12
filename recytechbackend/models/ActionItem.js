const mongoose = require('mongoose');

const actorSubSchema = new mongoose.Schema({
    id: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    name: {
        type: String,
        default: 'System'
    },
    email: {
        type: String,
        default: ''
    },
    role: {
        type: String,
        default: 'System'
    }
}, { _id: false });

const actionItemSchema = new mongoose.Schema({
    dedupeKey: {
        type: String,
        required: true,
        unique: true,
        trim: true
    },
    category: {
        type: String,
        enum: ['URGENT_DISPATCH', 'REWARD_OPTIMIZATION', 'BIN_NETWORK'],
        required: true,
        index: true
    },
    actionType: {
        type: String,
        enum: ['DISPATCH_REQUEST', 'REWARD_BOOST', 'REWARD_REVERT', 'BIN_ADD_NEARBY', 'BIN_RELOCATE'],
        required: true
    },
    severity: {
        type: String,
        enum: ['Critical', 'High', 'Medium', 'Low'],
        default: 'Medium'
    },
    title: {
        type: String,
        required: true,
        trim: true
    },
    finding: {
        type: String,
        required: true,
        trim: true
    },
    recommendedAction: {
        type: String,
        required: true,
        trim: true
    },
    evidence: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },
    targetEntity: {
        entityType: { type: String, trim: true },
        entityId: { type: String, trim: true },
        name: { type: String, trim: true }
    },
    payload: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },
    status: {
        type: String,
        enum: ['open', 'applied', 'dismissed', 'reverted'],
        default: 'open',
        index: true
    },
    resolvedBy: {
        type: actorSubSchema,
        default: null
    },
    resolvedAt: {
        type: Date,
        default: null
    },
    dismissReason: {
        type: String,
        trim: true,
        default: null
    },
    // Human-readable result of an applied/reverted action (e.g. "Moved from A to B")
    outcome: {
        type: String,
        trim: true,
        default: null
    },
    revertedBy: {
        type: actorSubSchema,
        default: null
    },
    revertedAt: {
        type: Date,
        default: null
    }
}, {
    timestamps: true
});

actionItemSchema.index({ status: 1, category: 1, updatedAt: -1 });
actionItemSchema.index({ resolvedAt: -1 });

module.exports = mongoose.model('ActionItem', actionItemSchema);
