/**
 * Bin Planning Service (Smart Operations)
 * ---------------------------------------
 * Lets staff complete a "Review for Relocation" or "Needs Additional Bin"
 * recommendation directly inside Smart Operations.
 *
 * Safety rules:
 *  - NOTHING is ever deleted.
 *  - Relocation only $sets location / address / planning flag on ONE bin.
 *    Name, QR code, status, fill data, partner org, IoT device links,
 *    drop-offs and collection requests are never touched.
 *  - Adding a companion bin only CREATES a new bin (same validations as the
 *    Bin Network "Add Bin" form). The original bin is never modified except
 *    for clearing its planning flag.
 *  - Relocations can be undone (previous location is stored on the action item).
 *  - Open recommendations are "claimed" atomically so two staff members can
 *    never apply the same one twice (no duplicate bins).
 */
const mongoose = require('mongoose');
const QRCode = require('qrcode');
const RecyclingCenter = require('../models/RecyclingCenter');
const Request = require('../models/Request');
const ActionItem = require('../models/ActionItem');
const PartnerOrganization = require('../models/PartnerOrganization');
const CONFIG = require('../utils/actionCenterConfig');
const { logAuditEvent } = require('../utils/auditLogger');

const CLOSED_REQUEST_STATUSES = ['completed', 'Completed', 'cancelled', 'Cancelled'];

function httpError(statusCode, message) {
    const err = new Error(message);
    err.statusCode = statusCode;
    return err;
}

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

function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Normalizes stored coordinates to [lng, lat] (tolerates legacy swapped data). */
function toLngLat(coords) {
    if (!Array.isArray(coords) || coords.length !== 2) return null;
    const [c0, c1] = coords.map(Number);
    if (Number.isNaN(c0) || Number.isNaN(c1)) return null;
    if (Math.abs(c0) <= 90 && Math.abs(c1) > 90) return [c1, c0];
    return [c0, c1];
}

function distanceMeters(a, b) {
    if (!a || !b) return null;
    const toRad = (d) => (d * Math.PI) / 180;
    const R = 6371000;
    const dLat = toRad(b[1] - a[1]);
    const dLng = toRad(b[0] - a[0]);
    const h =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

/** Validates a client-supplied GeoJSON-style location: { coordinates: [lng, lat] } */
function parseNewLocation(location) {
    const coords = location && location.coordinates;
    if (!Array.isArray(coords) || coords.length !== 2) {
        throw httpError(400, 'Please pick a location on the map.');
    }
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
        throw httpError(400, 'The selected map location is not valid.');
    }
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        throw httpError(400, 'The selected map location is out of range.');
    }
    return [lng, lat];
}

function parseAddress(address) {
    const trimmed = typeof address === 'string' ? address.trim() : '';
    if (!trimmed || trimmed === 'Fetching address...') {
        throw httpError(400, 'A valid physical address/location is required.');
    }
    if (trimmed.length > 300) {
        throw httpError(400, 'Address must be 300 characters or fewer.');
    }
    return trimmed;
}

function assertValidBinId(binId) {
    if (!mongoose.Types.ObjectId.isValid(binId)) {
        throw httpError(400, 'Invalid bin ID.');
    }
}

async function loadBin(binId) {
    assertValidBinId(binId);
    const bin = await RecyclingCenter.findById(binId);
    if (!bin) throw httpError(404, 'Bin not found.');
    return bin;
}

async function getOpenRequestInfo(binId) {
    const filter = { bin: binId, status: { $nin: CLOSED_REQUEST_STATUSES } };
    const [count, sample] = await Promise.all([
        Request.countDocuments(filter),
        Request.find(filter).select('status scheduledDate createdAt').sort({ createdAt: -1 }).limit(5).lean()
    ]);
    return {
        count,
        sample: sample.map((r) => ({
            _id: r._id,
            status: r.status,
            scheduledDate: r.scheduledDate || null,
            createdAt: r.createdAt
        }))
    };
}

async function findOpenItem(dedupeKey) {
    return ActionItem.findOne({ dedupeKey, status: 'open' });
}

/** Atomically takes an open recommendation so it can't be applied twice. */
async function claimItem(item, actor) {
    const claimed = await ActionItem.findOneAndUpdate(
        { _id: item._id, status: 'open' },
        { $set: { status: 'applied', resolvedBy: actor, resolvedAt: new Date() } },
        { new: true }
    );
    if (!claimed) {
        throw httpError(409, 'This recommendation was just handled by someone else. Please refresh.');
    }
    return claimed;
}

/** Puts a claimed item back to open if the real change failed. */
async function releaseItem(item) {
    if (!item) return;
    await ActionItem.updateOne(
        { _id: item._id },
        { $set: { status: 'open', resolvedBy: null, resolvedAt: null } }
    ).catch((e) => console.error('Failed to release action item claim:', e.message));
}

async function suggestUniqueName(baseName) {
    const base = `${baseName} (Companion)`;
    let candidate = base;
    for (let i = 2; i < 50; i += 1) {
        const exists = await RecyclingCenter.findOne({
            name: { $regex: new RegExp(`^${escapeRegex(candidate)}$`, 'i') }
        }).select('_id').lean();
        if (!exists) return candidate;
        candidate = `${base} ${i}`;
    }
    return candidate;
}

async function suggestUniqueQr(sourceQr, sourceName) {
    const slug = String(sourceName || 'BIN')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 24) || 'BIN';

    let prefix;
    let startNum;
    const match = typeof sourceQr === 'string' ? sourceQr.trim().match(/^(.*?)(\d+)$/) : null;
    if (match) {
        prefix = match[1];
        startNum = parseInt(match[2], 10) + 1;
    } else {
        prefix = `BIN-${slug}-`;
        startNum = 2;
    }
    const width = match ? match[2].length : 3;

    for (let n = startNum; n < startNum + 200; n += 1) {
        const candidate = `${prefix}${String(n).padStart(width, '0')}`;
        const exists = await RecyclingCenter.findOne({ qrCode: candidate }).select('_id').lean();
        if (!exists) return candidate;
    }
    return `${prefix}${Date.now()}`;
}

/**
 * Info the Smart Operations modal needs before staff pick a new location.
 */
async function getBinPlanningContext(binId) {
    const bin = await loadBin(binId);
    const id = bin._id.toString();

    const [relocateItem, addItem, openRequests, suggestedName, suggestedQrCode] = await Promise.all([
        findOpenItem(`BIN_RELOCATE:${id}`),
        findOpenItem(`BIN_ADD:${id}`),
        getOpenRequestInfo(bin._id),
        suggestUniqueName(bin.name),
        suggestUniqueQr(bin.qrCode, bin.name)
    ]);

    return {
        bin: {
            _id: id,
            name: bin.name,
            address: bin.address,
            coordinates: toLngLat(bin.location && bin.location.coordinates),
            qrCode: bin.qrCode || '',
            capacityKg: bin.capacityKg,
            status: bin.status,
            assignedLgu: bin.assignedLgu ? bin.assignedLgu.toString() : '',
            planningStatus: bin.planningStatus || null
        },
        canRelocate: !!relocateItem || bin.planningStatus === 'Review for Relocation',
        canAddCompanion: !!addItem || bin.planningStatus === 'Needs Additional Bin',
        openRequests,
        suggestions: { name: suggestedName, qrCode: suggestedQrCode },
        limits: {
            minMoveMeters: CONFIG.BIN_PLANNING.MIN_MOVE_METERS,
            nearbyWarnMeters: CONFIG.BIN_PLANNING.NEARBY_WARN_METERS,
            nearbyMaxMeters: CONFIG.BIN_PLANNING.NEARBY_MAX_METERS
        }
    };
}

/**
 * Move an existing bin to a new location (changes ONLY location/address/planning flag).
 */
async function relocateBin(binId, body = {}, req) {
    const bin = await loadBin(binId);
    const id = bin._id.toString();
    const actor = extractActor(req);

    const openItem = await findOpenItem(`BIN_RELOCATE:${id}`);
    if (!openItem && bin.planningStatus !== 'Review for Relocation') {
        throw httpError(400, 'This bin has no pending relocation recommendation.');
    }

    const newCoords = parseNewLocation(body.location);
    const newAddress = parseAddress(body.address);
    const oldCoords = toLngLat(bin.location && bin.location.coordinates);
    const moved = distanceMeters(oldCoords, newCoords);

    if (oldCoords && moved < CONFIG.BIN_PLANNING.MIN_MOVE_METERS) {
        throw httpError(400, `The new location must be at least ${CONFIG.BIN_PLANNING.MIN_MOVE_METERS} m away from the current one.`);
    }

    const openRequests = await getOpenRequestInfo(bin._id);
    if (openRequests.count > 0 && body.acknowledgeOpenRequests !== true) {
        throw httpError(409, `This bin has ${openRequests.count} open collection request(s). Please confirm you understand the pickup location will change.`);
    }

    const previous = {
        coordinates: oldCoords,
        address: bin.address,
        planningStatus: bin.planningStatus || null,
        planningNote: bin.planningNote || null
    };
    const now = new Date();

    const claimed = openItem ? await claimItem(openItem, actor) : null;

    let updatedBin;
    try {
        updatedBin = await RecyclingCenter.findByIdAndUpdate(
            bin._id,
            {
                $set: {
                    location: { type: 'Point', coordinates: newCoords },
                    address: newAddress,
                    planningStatus: null,
                    planningNote: null,
                    planningUpdatedAt: now
                }
            },
            { new: true }
        );
        if (!updatedBin) throw httpError(404, 'Bin not found.');
    } catch (err) {
        await releaseItem(claimed);
        throw err;
    }

    const outcome = `Moved from "${previous.address}" to "${newAddress}" (${moved === null ? 'distance n/a' : `${moved} m`}).`;
    const recordFields = {
        title: `Relocated ${bin.name}`,
        finding: previous.planningNote || `${bin.name} was reviewed for relocation.`,
        recommendedAction: `Move "${bin.name}" to "${newAddress}".`,
        outcome,
        payload: {
            binId: id,
            binName: bin.name,
            previousLocation: { coordinates: previous.coordinates, address: previous.address },
            newLocation: { coordinates: newCoords, address: newAddress },
            previousPlanning: { status: previous.planningStatus, note: previous.planningNote },
            movedMeters: moved,
            acknowledgedOpenRequests: openRequests.count
        }
    };

    let record = null;
    try {
        if (claimed) {
            Object.assign(claimed, recordFields);
            claimed.markModified('payload');
            record = await claimed.save();
        } else {
            record = await ActionItem.create({
                dedupeKey: `BIN_RELOCATE_MANUAL:${id}:${Date.now()}`,
                category: 'BIN_NETWORK',
                actionType: 'BIN_RELOCATE',
                severity: 'Low',
                evidence: { binName: bin.name, previousAddress: previous.address, newAddress, movedMeters: moved },
                targetEntity: { entityType: 'RecyclingCenter', entityId: id, name: bin.name },
                status: 'applied',
                resolvedBy: actor,
                resolvedAt: now,
                ...recordFields
            });
        }
    } catch (err) {
        console.error('Relocation applied but history record failed:', err.message);
    }

    await logAuditEvent({
        req,
        action: 'SMART_OPS_BIN_RELOCATED',
        actionCategory: 'OPERATIONS',
        targetEntity: { entityType: 'RecyclingCenter', entityId: id, name: bin.name },
        details: {
            previousAddress: previous.address,
            newAddress,
            previousCoordinates: previous.coordinates,
            newCoordinates: newCoords,
            movedMeters: moved,
            openRequestsAtTime: openRequests.count,
            actionItemId: record ? record._id.toString() : null
        }
    });

    return { bin: updatedBin, item: record, message: `Relocated "${bin.name}" to the new location.` };
}

/**
 * Create a companion bin near a high-demand bin (same validations as Bin Network "Add Bin").
 */
async function addCompanionBin(binId, body = {}, req) {
    const source = await loadBin(binId);
    const sourceId = source._id.toString();
    const actor = extractActor(req);

    const openItem = await findOpenItem(`BIN_ADD:${sourceId}`);
    if (!openItem && source.planningStatus !== 'Needs Additional Bin') {
        throw httpError(400, 'This bin has no pending "add bin" recommendation.');
    }

    // --- Validation (mirrors recyclingCenterController.createCenter) ---
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) throw httpError(400, 'Bin name is required.');
    if (name.length > 100) throw httpError(400, 'Bin name must be 100 characters or fewer.');

    const qrCode = typeof body.qrCode === 'string' ? body.qrCode.trim() : '';
    if (!qrCode) throw httpError(400, 'A QR code value is required so residents can scan the new bin.');
    if (qrCode.length > 100) throw httpError(400, 'QR code must be 100 characters or fewer.');

    const address = parseAddress(body.address);
    const newCoords = parseNewLocation(body.location);

    const sourceCoords = toLngLat(source.location && source.location.coordinates);
    const distance = distanceMeters(sourceCoords, newCoords);
    if (sourceCoords) {
        if (distance < CONFIG.BIN_PLANNING.MIN_MOVE_METERS) {
            throw httpError(400, `The new bin must be placed at least ${CONFIG.BIN_PLANNING.MIN_MOVE_METERS} m away from "${source.name}".`);
        }
        if (distance > CONFIG.BIN_PLANNING.NEARBY_MAX_METERS) {
            throw httpError(400, `A companion bin must be within ${CONFIG.BIN_PLANNING.NEARBY_MAX_METERS} m of "${source.name}" (selected spot is ${distance} m away).`);
        }
    }

    let capacityKg = source.capacityKg > 0 ? source.capacityKg : 500;
    if (body.capacityKg !== undefined && body.capacityKg !== null && body.capacityKg !== '') {
        capacityKg = Number(body.capacityKg);
        if (!Number.isFinite(capacityKg) || capacityKg <= 0 || capacityKg > 100000) {
            throw httpError(400, 'Capacity must be a number between 1 and 100000 kg.');
        }
    }

    let assignedLgu = source.assignedLgu || undefined;
    if (body.assignedLgu !== undefined) {
        if (body.assignedLgu === '' || body.assignedLgu === null) {
            assignedLgu = undefined;
        } else {
            if (!mongoose.Types.ObjectId.isValid(body.assignedLgu)) {
                throw httpError(400, 'Invalid partner organization.');
            }
            const org = await PartnerOrganization.findById(body.assignedLgu).select('_id').lean();
            if (!org) throw httpError(400, 'The selected partner organization no longer exists.');
            assignedLgu = body.assignedLgu;
        }
    }

    const dupName = await RecyclingCenter.findOne({
        name: { $regex: new RegExp(`^${escapeRegex(name)}$`, 'i') }
    }).select('_id').lean();
    if (dupName) throw httpError(400, `A bin named "${name}" already exists.`);

    const dupQr = await RecyclingCenter.findOne({ qrCode }).select('name').lean();
    if (dupQr) throw httpError(400, `QR Code "${qrCode}" is already assigned to bin "${dupQr.name}".`);

    // --- Apply ---
    const claimed = openItem ? await claimItem(openItem, actor) : null;

    let newBin;
    try {
        const qrCodeImage = await QRCode.toDataURL(qrCode, {
            width: 256,
            margin: 2,
            color: { dark: '#000000', light: '#ffffff' }
        });

        newBin = await RecyclingCenter.create({
            name,
            location: { type: 'Point', coordinates: newCoords },
            address,
            qrCode,
            qrCodeImage,
            capacityKg,
            currentFillKg: 0,
            status: 'Empty',
            description: `Companion bin added via Smart Operations near "${source.name}".`,
            assignedLgu
        });
    } catch (err) {
        await releaseItem(claimed);
        throw err;
    }

    // The need has been addressed: clear the source bin's flag (only that field set).
    await RecyclingCenter.updateOne(
        { _id: source._id },
        { $set: { planningStatus: null, planningNote: null, planningUpdatedAt: new Date() } }
    ).catch((e) => console.error('Failed to clear source bin planning flag:', e.message));

    const newBinId = newBin._id.toString();
    const outcome = `Created companion bin "${name}" ${distance === null ? '' : `${distance} m `}from "${source.name}".`;
    const recordFields = {
        title: `Added companion bin near ${source.name}`,
        finding: source.planningNote || `${source.name} was reviewed for an additional bin.`,
        recommendedAction: `Create companion bin "${name}" at "${address}".`,
        outcome,
        payload: {
            binId: sourceId,
            binName: source.name,
            newBinId,
            newBinName: name,
            newQrCode: qrCode,
            distanceMeters: distance
        }
    };

    let record = null;
    try {
        if (claimed) {
            Object.assign(claimed, recordFields);
            claimed.markModified('payload');
            record = await claimed.save();
        } else {
            record = await ActionItem.create({
                dedupeKey: `BIN_ADD_MANUAL:${sourceId}:${Date.now()}`,
                category: 'BIN_NETWORK',
                actionType: 'BIN_ADD_NEARBY',
                severity: 'Medium',
                evidence: { binName: source.name, newBinName: name, distanceMeters: distance },
                targetEntity: { entityType: 'RecyclingCenter', entityId: sourceId, name: source.name },
                status: 'applied',
                resolvedBy: actor,
                resolvedAt: new Date(),
                ...recordFields
            });
        }
    } catch (err) {
        console.error('Companion bin created but history record failed:', err.message);
    }

    await logAuditEvent({
        req,
        action: 'SMART_OPS_BIN_ADDED',
        actionCategory: 'OPERATIONS',
        targetEntity: { entityType: 'RecyclingCenter', entityId: newBinId, name },
        details: {
            nearBinId: sourceId,
            nearBinName: source.name,
            address,
            coordinates: newCoords,
            qrCode,
            capacityKg,
            distanceMeters: distance,
            actionItemId: record ? record._id.toString() : null
        }
    });

    return {
        bin: newBin,
        item: record,
        message: `Created companion bin "${name}" near "${source.name}".`
    };
}

/**
 * Undo a relocation made through Smart Operations (restores previous location/address).
 */
async function revertRelocation(itemId, req) {
    if (!mongoose.Types.ObjectId.isValid(itemId)) throw httpError(400, 'Invalid action item ID.');

    const item = await ActionItem.findById(itemId);
    if (!item || item.actionType !== 'BIN_RELOCATE') throw httpError(404, 'Relocation record not found.');
    if (item.status !== 'applied') throw httpError(400, `Cannot undo a relocation with status "${item.status}".`);

    const { binId, previousLocation, newLocation, previousPlanning } = item.payload || {};
    if (!binId || !previousLocation || !previousLocation.address) {
        throw httpError(400, 'This record has no stored previous location, so it cannot be undone automatically.');
    }

    const bin = await RecyclingCenter.findById(binId);
    if (!bin) throw httpError(404, 'This bin no longer exists, so there is nothing to undo.');

    // The bin may have had no saved map pin before the relocation; undo then removes the pin again.
    const previousCoords = toLngLat(previousLocation.coordinates);

    const currentCoords = toLngLat(bin.location && bin.location.coordinates);
    const drift = newLocation && newLocation.coordinates ? distanceMeters(currentCoords, toLngLat(newLocation.coordinates)) : null;
    if (drift === null || drift > 5) {
        throw httpError(409, 'This bin has been moved or edited since the relocation, so it cannot be undone automatically. Please edit it from the Bin Network page.');
    }

    const actor = extractActor(req);
    const claimedRevert = await ActionItem.findOneAndUpdate(
        { _id: item._id, status: 'applied' },
        { $set: { status: 'reverted', revertedBy: actor, revertedAt: new Date() } },
        { new: true }
    );
    if (!claimedRevert) throw httpError(409, 'This relocation was just undone by someone else. Please refresh.');

    let restored;
    try {
        const set = {
            address: previousLocation.address,
            planningStatus: (previousPlanning && previousPlanning.status) || null,
            planningNote: (previousPlanning && previousPlanning.note) || null,
            planningUpdatedAt: new Date()
        };
        const update = { $set: set };
        if (previousCoords) {
            set.location = { type: 'Point', coordinates: previousCoords };
        } else {
            update.$unset = { location: '' };
        }
        restored = await RecyclingCenter.findByIdAndUpdate(bin._id, update, { new: true });
    } catch (err) {
        await ActionItem.updateOne(
            { _id: item._id },
            { $set: { status: 'applied', revertedBy: null, revertedAt: null } }
        ).catch(() => {});
        throw err;
    }

    claimedRevert.outcome = `Relocation undone. "${bin.name}" restored to "${previousLocation.address}".`;
    await claimedRevert.save().catch(() => {});

    await logAuditEvent({
        req,
        action: 'SMART_OPS_BIN_RELOCATION_REVERTED',
        actionCategory: 'OPERATIONS',
        targetEntity: { entityType: 'RecyclingCenter', entityId: bin._id.toString(), name: bin.name },
        details: {
            restoredAddress: previousLocation.address,
            restoredCoordinates: previousLocation.coordinates,
            actionItemId: item._id.toString()
        }
    });

    return { bin: restored, item: claimedRevert, message: `Restored "${bin.name}" to its previous location.` };
}

module.exports = {
    getBinPlanningContext,
    relocateBin,
    addCompanionBin,
    revertRelocation,
    // exported for tests
    _internals: { toLngLat, distanceMeters, parseNewLocation, parseAddress, escapeRegex }
};
