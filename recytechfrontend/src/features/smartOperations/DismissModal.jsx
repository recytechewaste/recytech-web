import React, { useState } from 'react';
import styles from '../../styles/SmartOperations.module.css';

const QUICK_REASONS = [
    'Seasonal dip — expected to recover naturally',
    'Already scheduled for manual review with LGU',
    'Temporary site closure or event in the area'
];

const DismissModal = ({ item, submitting, onClose, onConfirm }) => {
    const [reason, setReason] = useState('');
    const [error, setError] = useState('');

    if (!item) return null;

    const trimmed = reason.trim();
    const isValid = trimmed.length >= 5 && trimmed.length <= 300;

    const handleSubmit = (e) => {
        e.preventDefault();
        if (trimmed.length < 5) {
            setError('Please enter at least 5 characters explaining why this recommendation is dismissed.');
            return;
        }
        if (trimmed.length > 300) {
            setError('Reason must be 300 characters or fewer.');
            return;
        }
        setError('');
        onConfirm(item._id, trimmed);
    };

    return (
        <div className={styles.modalOverlay} onClick={!submitting ? onClose : undefined}>
            <div className={styles.modalBox} onClick={(e) => e.stopPropagation()}>
                <h3 style={{ margin: '0 0 6px 0', fontSize: '17px', fontWeight: 700, color: '#0f172a' }}>
                    Dismiss Recommendation
                </h3>
                <p style={{ margin: '0 0 14px 0', fontSize: '13px', color: '#64748b', lineHeight: 1.5 }}>
                    Provide a short reason for dismissing <strong>{item.title}</strong>. This decision will be recorded in the Audit Logs.
                </p>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' }}>
                    {QUICK_REASONS.map((preset) => (
                        <button
                            key={preset}
                            type="button"
                            className={styles.secondaryBtn}
                            style={{ fontSize: '11px', padding: '4px 9px' }}
                            onClick={() => {
                                setReason(preset);
                                setError('');
                            }}
                        >
                            {preset}
                        </button>
                    ))}
                </div>

                <form onSubmit={handleSubmit}>
                    <textarea
                        className={styles.textarea}
                        placeholder="Enter dismissal reason (min. 5 characters)..."
                        value={reason}
                        maxLength={300}
                        onChange={(e) => {
                            setReason(e.target.value);
                            if (error) setError('');
                        }}
                        disabled={submitting}
                    />
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                        <span className={styles.errorText} style={{ margin: 0 }}>{error}</span>
                        <span style={{ fontSize: '11px', color: trimmed.length < 5 ? '#94a3b8' : '#0f766e' }}>
                            {trimmed.length}/300
                        </span>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '18px' }}>
                        <button
                            type="button"
                            className={styles.secondaryBtn}
                            onClick={onClose}
                            disabled={submitting}
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className={styles.primaryBtn}
                            disabled={submitting || !isValid}
                        >
                            {submitting ? 'Saving...' : 'Confirm Dismiss'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};

export default DismissModal;
