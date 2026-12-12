import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, Building2, Loader2, MapPin, QrCode, Tag, Weight } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import api from '../../api/client';
import Modal from '../../components/Modal';
import LocationPickerMap, { toLeafletCoords } from '../../components/LocationPickerMap';
import usePartnerOrgs from '../partnerOrgs/usePartnerOrgs';
import binStyles from '../../styles/BinNetwork.module.css';
import sharedStyles from '../../styles/Layout.module.css';

const DEFAULT_COORDS = [120.9842, 14.5995]; // [lng, lat] Manila fallback when a bin has no saved pin

/** Distance in meters between two [lng, lat] points. */
const distanceMeters = (a, b) => {
    if (!a || !b) return null;
    const toRad = (d) => (d * Math.PI) / 180;
    const R = 6371000;
    const dLat = toRad(b[1] - a[1]);
    const dLng = toRad(b[0] - a[0]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(h)));
};

const formatDistance = (m) => (m === null || m === undefined ? '—' : m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m} m`);

const reverseGeocode = async (lat, lng) => {
    try {
        const response = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`);
        if (!response.ok) throw new Error('Failed to fetch address');
        const data = await response.json();
        return data.display_name || `Pinned at ${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    } catch (err) {
        console.error('Reverse geocoding error:', err);
        return `Pinned at ${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    }
};

const noteStyle = (bg, border, color) => ({
    display: 'flex',
    gap: '10px',
    alignItems: 'flex-start',
    padding: '10px 12px',
    borderRadius: '10px',
    background: bg,
    border: `1px solid ${border}`,
    color,
    fontSize: '12.5px',
    lineHeight: 1.5,
    marginBottom: '14px'
});

/**
 * Relocate an existing bin ("relocate") or place a companion bin ("add")
 * without leaving Smart Operations.
 */
const BinPlanningModal = ({ target, onClose, onDone }) => {
    const mode = target.mode; // 'relocate' | 'add'
    const isAdd = mode === 'add';

    const { partnerOrgs: lgus } = usePartnerOrgs(isAdd);

    const [ctx, setCtx] = useState(null);
    const [loadError, setLoadError] = useState('');
    const [coords, setCoords] = useState(null); // [lng, lat]
    const [address, setAddress] = useState('');
    const [addressEdited, setAddressEdited] = useState(false);
    const [resolving, setResolving] = useState(false);
    const [name, setName] = useState('');
    const [qrCode, setQrCode] = useState('');
    const [capacityKg, setCapacityKg] = useState('500');
    const [assignedLgu, setAssignedLgu] = useState('');
    const [ack, setAck] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');
    const geocodeSeq = useRef(0);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const res = await api.get(`/smart-operations/bins/${target.binId}/planning-context`);
                if (cancelled) return;
                const data = res.data;
                setCtx(data);
                const origin = data.bin.coordinates;
                if (isAdd) {
                    // Start a little way from the busy bin so the pin is visibly separate
                    setCoords(origin ? [origin[0], origin[1] + 0.0005] : null);
                    setName(data.suggestions.name);
                    setQrCode(data.suggestions.qrCode);
                    setCapacityKg(String(data.bin.capacityKg || 500));
                    setAssignedLgu(data.bin.assignedLgu || '');
                    if (origin) {
                        setResolving(true);
                        const text = await reverseGeocode(origin[1] + 0.0005, origin[0]);
                        if (!cancelled) {
                            setAddress(text);
                            setResolving(false);
                        }
                    }
                } else {
                    setCoords(origin);
                    setAddress(data.bin.address || '');
                }
            } catch (err) {
                if (!cancelled) setLoadError(err.response?.data?.message || 'Could not load bin details.');
            }
        })();
        return () => { cancelled = true; };
    }, [target.binId, isAdd]);

    const origin = ctx?.bin?.coordinates || null;
    const limits = ctx?.limits || { minMoveMeters: 10, nearbyWarnMeters: 1000, nearbyMaxMeters: 3000 };
    const distance = useMemo(() => distanceMeters(origin, coords), [origin, coords]);
    const openCount = ctx?.openRequests?.count || 0;
    const canProceed = ctx ? (isAdd ? ctx.canAddCompanion : ctx.canRelocate) : false;

    const handlePick = async (picked) => {
        const [lat, lng] = toLeafletCoords(picked);
        setCoords([lng, lat]);
        setError('');
        if (addressEdited) return;
        const seq = ++geocodeSeq.current;
        setResolving(true);
        setAddress('Fetching address...');
        const text = await reverseGeocode(lat, lng);
        if (seq === geocodeSeq.current) {
            setAddress(text);
            setResolving(false);
        }
    };

    const validate = () => {
        if (!coords) return 'Please pick a location on the map.';
        if (!address.trim() || address === 'Fetching address...') return 'A valid address is required (wait for it to resolve or type one).';
        if (distance !== null && distance < limits.minMoveMeters) {
            return `Move the pin at least ${limits.minMoveMeters} m away from ${isAdd ? 'the existing bin' : 'the current location'}.`;
        }
        if (isAdd) {
            if (!name.trim()) return 'Bin name is required.';
            if (!qrCode.trim()) return 'A QR code value is required so residents can scan the new bin.';
            const cap = Number(capacityKg);
            if (!Number.isFinite(cap) || cap <= 0) return 'Capacity must be a positive number.';
            if (distance !== null && distance > limits.nearbyMaxMeters) {
                return `A companion bin must be within ${formatDistance(limits.nearbyMaxMeters)} of the busy bin.`;
            }
        } else if (openCount > 0 && !ack) {
            return 'Please confirm you understand the open collection requests will point to the new location.';
        }
        return '';
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        const problem = validate();
        if (problem) {
            setError(problem);
            return;
        }
        setSubmitting(true);
        setError('');
        try {
            const location = { type: 'Point', coordinates: coords };
            const res = isAdd
                ? await api.post(`/smart-operations/bins/${target.binId}/add-companion`, {
                    name: name.trim(),
                    qrCode: qrCode.trim(),
                    address: address.trim(),
                    capacityKg: Number(capacityKg),
                    assignedLgu,
                    location
                })
                : await api.post(`/smart-operations/bins/${target.binId}/relocate`, {
                    address: address.trim(),
                    location,
                    acknowledgeOpenRequests: ack
                });
            onDone(res.data?.message || 'Done.');
        } catch (err) {
            setError(err.response?.data?.message || 'Something went wrong. Nothing was changed.');
            setSubmitting(false);
        }
    };

    const title = isAdd ? `Add Bin Near ${target.binName}` : `Relocate ${target.binName}`;
    const farWarning = isAdd && distance !== null && distance > limits.nearbyWarnMeters;

    return (
        <Modal isOpen onClose={submitting ? () => {} : onClose} title={title} maxWidth="720px">
            {!ctx && !loadError && (
                <p style={{ color: '#64748b', fontSize: '13px' }}>Loading bin details...</p>
            )}

            {loadError && (
                <>
                    <div style={noteStyle('#fef2f2', '#fecaca', '#991b1b')}>
                        <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                        <span>{loadError}</span>
                    </div>
                    <div className={sharedStyles.modalFooter}>
                        <button type="button" onClick={onClose} className={sharedStyles.cancelBtn}>Close</button>
                    </div>
                </>
            )}

            {ctx && !canProceed && (
                <>
                    <div style={noteStyle('#fffbeb', '#fde68a', '#92400e')}>
                        <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                        <span>This bin no longer has a pending {isAdd ? '"add bin"' : 'relocation'} recommendation. Re-run the checks to refresh the page.</span>
                    </div>
                    <div className={sharedStyles.modalFooter}>
                        <button type="button" onClick={onClose} className={sharedStyles.cancelBtn}>Close</button>
                    </div>
                </>
            )}

            {ctx && canProceed && (
                <form onSubmit={handleSubmit} className={sharedStyles.form} noValidate>
                    {!isAdd && openCount > 0 && (
                        <div style={noteStyle('#fffbeb', '#fde68a', '#92400e')}>
                            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                            <div>
                                <strong>{openCount} open collection request{openCount > 1 ? 's' : ''}</strong> use this bin.
                                Moving it changes the pickup location for collectors and the mobile app right away.
                                <label style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '8px', fontWeight: 600 }}>
                                    <input type="checkbox" checked={ack} onChange={(e) => { setAck(e.target.checked); setError(''); }} />
                                    I understand and want to continue
                                </label>
                            </div>
                        </div>
                    )}

                    {isAdd && (
                        <>
                            <div className={sharedStyles.formRow}>
                                <div className={sharedStyles.formGroup}>
                                    <label>Name <span style={{ color: '#ef4444' }}>*</span></label>
                                    <div className={sharedStyles.inputWrapper}>
                                        <Tag size={16} className={sharedStyles.inputIcon} />
                                        <input
                                            className={`${sharedStyles.input} ${sharedStyles.inputWithIcon}`}
                                            value={name}
                                            onChange={(e) => { setName(e.target.value); setError(''); }}
                                            maxLength={100}
                                        />
                                    </div>
                                </div>
                                <div className={sharedStyles.formGroup}>
                                    <label>QR Code <span style={{ color: '#ef4444' }}>*</span></label>
                                    <div className={sharedStyles.inputWrapper}>
                                        <QrCode size={16} className={sharedStyles.inputIcon} />
                                        <input
                                            className={`${sharedStyles.input} ${sharedStyles.inputWithIcon}`}
                                            value={qrCode}
                                            onChange={(e) => { setQrCode(e.target.value); setError(''); }}
                                            maxLength={100}
                                        />
                                    </div>
                                    {qrCode.trim() && (
                                        <div className={binStyles.qrPreviewCard}>
                                            <QRCodeSVG value={qrCode.trim()} size={96} level="M" />
                                            <span className={binStyles.qrPreviewLabel}>{qrCode.trim()}</span>
                                        </div>
                                    )}
                                </div>
                            </div>
                            <div className={sharedStyles.formRow}>
                                <div className={sharedStyles.formGroup}>
                                    <label>Capacity (kg)</label>
                                    <div className={sharedStyles.inputWrapper}>
                                        <Weight size={16} className={sharedStyles.inputIcon} />
                                        <input
                                            type="number"
                                            min="1"
                                            className={`${sharedStyles.input} ${sharedStyles.inputWithIcon}`}
                                            value={capacityKg}
                                            onChange={(e) => { setCapacityKg(e.target.value); setError(''); }}
                                        />
                                    </div>
                                </div>
                                <div className={sharedStyles.formGroup}>
                                    <label>Assigned Partner Organization</label>
                                    <div className={sharedStyles.inputWrapper}>
                                        <Building2 size={16} className={sharedStyles.inputIcon} />
                                        <select
                                            className={`${sharedStyles.input} ${sharedStyles.inputWithIcon}`}
                                            value={assignedLgu}
                                            onChange={(e) => setAssignedLgu(e.target.value)}
                                        >
                                            <option value="">-- No Partner Organization Assigned --</option>
                                            {lgus.map((lgu) => (
                                                <option key={lgu._id} value={lgu._id}>
                                                    {lgu.name} {lgu.jurisdiction ? `(${lgu.jurisdiction})` : ''}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                </div>
                            </div>
                        </>
                    )}

                    <div className={sharedStyles.formGroup}>
                        <label>{isAdd ? 'New Bin Address' : 'New Address'} <span style={{ color: '#ef4444' }}>*</span></label>
                        <div className={sharedStyles.inputWrapper}>
                            <MapPin size={16} className={sharedStyles.inputIcon} />
                            <input
                                className={`${sharedStyles.input} ${sharedStyles.inputWithIcon}`}
                                value={address}
                                onChange={(e) => { setAddress(e.target.value); setAddressEdited(true); setError(''); }}
                                placeholder="Click the map to fill this automatically"
                            />
                        </div>
                    </div>

                    <div className={sharedStyles.formGroup}>
                        <label>Pick the {isAdd ? 'spot for the new bin' : 'new location'} <span style={{ color: '#ef4444' }}>*</span></label>
                        <div className={sharedStyles.mapPickerCard}>
                            <div className={binStyles.mapPickerHeader}>
                                <span>
                                    <strong>Click to pin</strong>
                                    {resolving ? <span className={binStyles.mapAddress}>&nbsp;— Resolving address...</span> : null}
                                </span>
                                <span>
                                    {distance !== null
                                        ? `${formatDistance(distance)} from ${isAdd ? 'the busy bin' : 'current location'}`
                                        : !coords
                                        ? 'No saved pin — click map to set location'
                                        : ''}
                                </span>
                            </div>
                            <div className={binStyles.mapPickerMap}>
                                <LocationPickerMap position={coords || DEFAULT_COORDS} onSelect={handlePick} />
                            </div>
                        </div>
                    </div>

                    {farWarning && (
                        <div style={noteStyle('#fffbeb', '#fde68a', '#92400e')}>
                            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                            <span>This spot is {formatDistance(distance)} away, which is farther than a typical &quot;nearby&quot; companion bin.</span>
                        </div>
                    )}

                    {!isAdd && (
                        <div style={{ ...noteStyle('#f8fafc', '#e2e8f0', '#334155'), alignItems: 'center', flexWrap: 'wrap' }}>
                            <div style={{ flex: 1, minWidth: '180px' }}>
                                <div style={{ fontSize: '11px', textTransform: 'uppercase', color: '#64748b', fontWeight: 700 }}>Current</div>
                                <div>{ctx.bin.address}</div>
                            </div>
                            <ArrowRight size={16} style={{ color: '#0f766e' }} />
                            <div style={{ flex: 1, minWidth: '180px' }}>
                                <div style={{ fontSize: '11px', textTransform: 'uppercase', color: '#64748b', fontWeight: 700 }}>New</div>
                                <div>{address || '—'}</div>
                            </div>
                        </div>
                    )}

                    <p style={{ fontSize: '12px', color: '#64748b', margin: '0 0 6px 0' }}>
                        {isAdd
                            ? 'Only a new bin is created. The busy bin and all existing data stay as they are.'
                            : 'Only the location and address change. Name, QR code, status, drop-offs and collection history stay the same, and you can undo this afterwards.'}
                    </p>

                    {error && <span className={binStyles.fieldError} role="alert">{error}</span>}

                    <div className={sharedStyles.modalFooter}>
                        <button type="button" onClick={onClose} className={sharedStyles.cancelBtn} disabled={submitting}>Cancel</button>
                        <button type="submit" className={sharedStyles.submitBtn} disabled={submitting || resolving}>
                            {submitting ? <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> : null}
                            {submitting ? 'Saving...' : isAdd ? 'Create Bin' : 'Confirm Relocation'}
                        </button>
                    </div>
                </form>
            )}
        </Modal>
    );
};

export default BinPlanningModal;
