import React, { useState, useMemo } from 'react';
import {
  ShieldAlert,
  Search,
  Download,
  CheckCircle2,
  XCircle,
  Clock,
  Camera,
  X,
  Layers,
  ShieldCheck,
  Calendar,
  Trash2
} from 'lucide-react';
import { deleteEntriesByDate } from '../services/api';

export default function EventsView({
  events = [],
  recentEntries = [],
  cameras = [],
  onResolveEvent,
  isAdmin = false,
  onLogsDeleted
}) {
  const [activeTab, setActiveTab] = useState('ACTION'); // 'ACTION' | 'AUTHORIZED' | 'ALL'
  const [selectedCamera, setSelectedCamera] = useState('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [deleteState, setDeleteState] = useState({ busy: false, previewCount: null, error: '', message: '' });
  const [groupRepeats, setGroupRepeats] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedId, setSelectedId] = useState(null);

  const records = useMemo(() => {
    const source = recentEntries.length > 0 ? recentEntries : events;
    return source.map((item) => {
      const status = item.entry_status || item.status || 'REVIEW_REQUIRED';
      const identity = item.identity_status || 'IDENTIFIED';
      const isReview = identity === 'REVIEW_REQUIRED' || status === 'REVIEW_REQUIRED';
      const isUnauthorized = status === 'NOT_MATCHED' || status === 'FLAGGED_UNLISTED' || status === 'Open';
      const isAuthorized = status === 'AUTHORIZED';
      const rawTime = item.first_seen_at ? new Date(item.first_seen_at).getTime() : 0;
      const cameraKey = item.camera_id || item.primary_camera_id || item.camera_name || item.camera || 'unknown';
      return {
        id: item.id,
        plate_number: item.plate_number || item.vehicle_no || 'UNKNOWN',
        camera_id: cameraKey,
        camera_name: item.camera_name || item.camera || cameraKey,
        status,
        identity_status: identity,
        isReview,
        isUnauthorized,
        isAuthorized,
        needsAction: isReview || isUnauthorized,
        confidenceNum: item.confidence ? Math.round(Number(item.confidence) * 100) : null,
        confidence: item.confidence ? `${Math.round(Number(item.confidence) * 100)}%` : '--',
        reason: item.review_reason || item.action_taken || 'Automated gate observation',
        image_url: item.image_url || null,
        rawTime,
        timestamp: item.first_seen_at
          ? new Date(item.first_seen_at).toLocaleString()
          : (item.time || 'Recent')
      };
    });
  }, [events, recentEntries]);

  const cameraOptions = useMemo(() => {
    const map = new Map();
    cameras.forEach((c) => {
      if (c?.id) map.set(c.id, c.name || c.id);
    });
    records.forEach((r) => {
      if (r.camera_id && !map.has(r.camera_id)) {
        map.set(r.camera_id, r.camera_name || r.camera_id);
      }
    });
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [cameras, records]);

  const tabCounts = useMemo(() => ({
    ACTION: records.filter((r) => r.needsAction).length,
    AUTHORIZED: records.filter((r) => r.isAuthorized).length,
    ALL: records.length
  }), [records]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const startMs = startDate ? new Date(`${startDate}T00:00:00`).getTime() : null;
    const endMs = endDate ? new Date(`${endDate}T23:59:59.999`).getTime() : null;
    let list = records.filter((r) => {
      if (activeTab === 'ACTION' && !r.needsAction) return false;
      if (activeTab === 'AUTHORIZED' && !r.isAuthorized) return false;
      if (selectedCamera !== 'ALL' && r.camera_id !== selectedCamera && r.camera_name !== selectedCamera) {
        return false;
      }
      if (startMs !== null && (!r.rawTime || r.rawTime < startMs)) return false;
      if (endMs !== null && (!r.rawTime || r.rawTime > endMs)) return false;
      if (q) {
        const hit =
          r.plate_number.toLowerCase().includes(q) ||
          r.camera_name.toLowerCase().includes(q) ||
          r.reason.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });

    if (groupRepeats) {
      const grouped = [];
      const seen = new Map();
      for (const item of list) {
        const key = `${item.plate_number}|${item.camera_id}|${item.status}`;
        const prev = seen.get(key);
        if (prev && item.rawTime && prev.rawTime && Math.abs(prev.rawTime - item.rawTime) <= 120000) {
          prev.repeatCount = (prev.repeatCount || 1) + 1;
        } else {
          const clone = { ...item, repeatCount: 1 };
          seen.set(key, clone);
          grouped.push(clone);
        }
      }
      list = grouped;
    }

    return list;
  }, [records, activeTab, selectedCamera, startDate, endDate, searchTerm, groupRepeats]);

  const handlePreviewDelete = async () => {
    if (!startDate && !endDate) {
      setDeleteState({ busy: false, previewCount: null, error: 'Pick a start or end date first.', message: '' });
      return;
    }
    setDeleteState({ busy: true, previewCount: null, error: '', message: '' });
    try {
      const res = await deleteEntriesByDate({ startDate, endDate, dryRun: true });
      setDeleteState({ busy: false, previewCount: res.matched_count ?? 0, error: '', message: '' });
    } catch (err) {
      setDeleteState({ busy: false, previewCount: null, error: err.message, message: '' });
    }
  };

  const handleConfirmDelete = async () => {
    setDeleteState((s) => ({ ...s, busy: true, error: '' }));
    try {
      const res = await deleteEntriesByDate({ startDate, endDate, dryRun: false });
      setDeleteState({
        busy: false,
        previewCount: null,
        error: '',
        message: `Deleted ${res.deleted_count ?? 0} log entries.`
      });
      setSelectedId(null);
      if (onLogsDeleted) onLogsDeleted();
    } catch (err) {
      setDeleteState({ busy: false, previewCount: null, error: err.message, message: '' });
    }
  };

  const selectedRecord = filtered.find((r) => r.id === selectedId) || records.find((r) => r.id === selectedId) || null;

  const getBadgeStyle = (rec) => {
    if (rec.isAuthorized) {
      return {
        color: '#10b981',
        bg: 'rgba(16, 185, 129, 0.12)',
        border: 'rgba(16, 185, 129, 0.28)',
        label: 'Authorized'
      };
    }
    if (rec.isUnauthorized) {
      return {
        color: '#f43f5e',
        bg: 'rgba(244, 63, 94, 0.12)',
        border: 'rgba(244, 63, 94, 0.28)',
        label: 'Unmatched'
      };
    }
    return {
      color: '#f59e0b',
      bg: 'rgba(245, 158, 11, 0.12)',
      border: 'rgba(245, 158, 11, 0.28)',
      label: 'Review'
    };
  };

  const handleExportCSV = () => {
    const headers = ['ID', 'Plate Number', 'Camera', 'Authorization Status', 'Identity Status', 'Confidence', 'Reason', 'Timestamp'];
    const rows = filtered.map((r) => [
      r.id,
      r.plate_number,
      `"${r.camera_name}"`,
      r.status,
      r.identity_status,
      r.confidence,
      `"${r.reason.replace(/"/g, '""')}"`,
      `"${r.timestamp}"`
    ]);
    const csv = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'campusgate-security-events.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const tabs = [
    { id: 'ACTION', label: 'Action Needed', count: tabCounts.ACTION, accent: '#f59e0b' },
    { id: 'AUTHORIZED', label: 'Authorized', count: tabCounts.AUTHORIZED, accent: '#10b981' },
    { id: 'ALL', label: 'All Events', count: tabCounts.ALL, accent: 'var(--accent-primary)' }
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px', position: 'relative' }}>
      {/* Header */}
      <div style={{
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '16px'
      }}>
        <div>
          <h2 style={{ fontSize: '24px', fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--text-main)', margin: 0 }}>
            Security &amp; Alerts
          </h2>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '6px 0 0' }}>
            Review flagged vehicle crossings, filter by camera feed, and resolve access events.
          </p>
        </div>

        <button
          onClick={handleExportCSV}
          disabled={filtered.length === 0}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '9px 16px',
            borderRadius: '10px',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-main)',
            border: '1px solid var(--border-medium)',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.04)',
            fontSize: '12px',
            fontWeight: 600,
            cursor: filtered.length === 0 ? 'not-allowed' : 'pointer',
            opacity: filtered.length === 0 ? 0.5 : 1,
            transition: 'all 0.15s ease'
          }}
        >
          <Download size={14} />
          <span>Export CSV</span>
        </button>
      </div>

      {/* Tabs + Filter Toolbar */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        borderRadius: '16px',
        border: '1px solid var(--border-subtle)',
        boxShadow: '0 8px 30px rgba(0,0,0,0.18), inset 0 1px 0 rgba(255,255,255,0.04)',
        overflow: 'hidden'
      }}>
        {/* Tab Row */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          padding: '0 20px',
          borderBottom: '1px solid var(--border-subtle)'
        }}>
          <div style={{ display: 'flex', gap: '4px' }}>
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '15px 14px',
                    background: 'none',
                    border: 'none',
                    borderBottom: active ? `2px solid ${tab.accent}` : '2px solid transparent',
                    color: active ? 'var(--text-main)' : 'var(--text-secondary)',
                    fontSize: '13px',
                    fontWeight: active ? 600 : 500,
                    cursor: 'pointer',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <span>{tab.label}</span>
                  <span style={{
                    fontSize: '11px',
                    fontWeight: 700,
                    fontVariantNumeric: 'tabular-nums',
                    padding: '2px 7px',
                    borderRadius: '999px',
                    backgroundColor: active ? 'var(--bg-card-hover)' : 'var(--bg-card-subtle)',
                    color: active ? 'var(--text-main)' : 'var(--text-muted)'
                  }}>
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            onClick={() => setGroupRepeats((v) => !v)}
            title="Group repeated reads of the same plate from the same camera within 2 minutes"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '8px',
              border: `1px solid ${groupRepeats ? 'rgba(56,189,248,0.35)' : 'var(--border-subtle)'}`,
              backgroundColor: groupRepeats ? 'rgba(56,189,248,0.1)' : 'transparent',
              color: groupRepeats ? '#38bdf8' : 'var(--text-secondary)',
              fontSize: '11px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            <Layers size={13} />
            <span>Group Repeats</span>
          </button>
        </div>

        {/* Search & Camera Filter Row */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          flexWrap: 'wrap',
          padding: '14px 20px',
          borderBottom: '1px solid var(--border-subtle)',
          backgroundColor: 'var(--bg-card-subtle)'
        }}>
          <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: '420px' }}>
            <Search size={15} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search plate, camera, or reason..."
              style={{
                width: '100%',
                height: '38px',
                paddingLeft: '36px',
                paddingRight: '12px',
                borderRadius: '10px',
                border: '1px solid var(--border-subtle)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '13px',
                outline: 'none'
              }}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Camera size={15} style={{ color: 'var(--text-muted)' }} />
            <select
              value={selectedCamera}
              onChange={(e) => setSelectedCamera(e.target.value)}
              aria-label="Filter by camera"
              style={{
                height: '38px',
                padding: '0 12px',
                borderRadius: '10px',
                border: '1px solid var(--border-subtle)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '13px',
                fontWeight: 500,
                cursor: 'pointer',
                minWidth: '180px'
              }}
            >
              <option value="ALL">All Cameras</option>
              {cameraOptions.map((cam) => (
                <option key={cam.id} value={cam.id}>
                  {cam.name}{cam.name !== cam.id ? ` (${cam.id})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <Calendar size={14} style={{ color: 'var(--text-muted)' }} />
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setDeleteState({ busy: false, previewCount: null, error: '', message: '' });
              }}
              aria-label="From date"
              title="From date"
              style={{
                height: '38px',
                padding: '0 10px',
                borderRadius: '10px',
                border: '1px solid var(--border-subtle)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12px'
              }}
            />
            <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>–</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setDeleteState({ busy: false, previewCount: null, error: '', message: '' });
              }}
              aria-label="To date"
              title="To date"
              style={{
                height: '38px',
                padding: '0 10px',
                borderRadius: '10px',
                border: '1px solid var(--border-subtle)',
                backgroundColor: 'var(--bg-input)',
                color: 'var(--text-main)',
                fontSize: '12px'
              }}
            />
            {(startDate || endDate) && (
              <button
                type="button"
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                  setDeleteState({ busy: false, previewCount: null, error: '', message: '' });
                }}
                style={{
                  height: '38px',
                  padding: '0 10px',
                  borderRadius: '10px',
                  border: '1px solid var(--border-subtle)',
                  backgroundColor: 'transparent',
                  color: 'var(--text-muted)',
                  fontSize: '12px',
                  cursor: 'pointer'
                }}
              >
                Reset
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={handlePreviewDelete}
                disabled={deleteState.busy}
                title="Preview and delete accumulated logs for selected dates"
                style={{
                  height: '38px',
                  padding: '0 12px',
                  borderRadius: '10px',
                  border: '1px solid rgba(239, 68, 68, 0.3)',
                  backgroundColor: 'rgba(239, 68, 68, 0.08)',
                  color: '#ef4444',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: deleteState.busy ? 'wait' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <Trash2 size={13} />
                <span>Clear Logs</span>
              </button>
            )}
          </div>
        </div>

        {(deleteState.previewCount !== null || deleteState.error || deleteState.message) && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
            padding: '10px 20px',
            borderBottom: '1px solid var(--border-subtle)',
            backgroundColor: deleteState.error || deleteState.previewCount !== null ? 'rgba(239,68,68,0.06)' : 'rgba(16,185,129,0.08)',
            fontSize: '12px',
            color: deleteState.error ? '#ef4444' : (deleteState.previewCount !== null ? 'var(--text-main)' : '#10b981')
          }}>
            <span>
              {deleteState.error
                ? deleteState.error
                : deleteState.message
                  ? deleteState.message
                  : deleteState.previewCount === 0
                    ? 'No logs found in the selected date range.'
                    : `Permanently delete ${deleteState.previewCount} log ${deleteState.previewCount === 1 ? 'entry' : 'entries'} (${startDate || 'beginning'} → ${endDate || 'today'})?`}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {deleteState.previewCount > 0 && (
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={deleteState.busy}
                  style={{
                    padding: '5px 12px',
                    borderRadius: '7px',
                    border: 'none',
                    backgroundColor: '#ef4444',
                    color: '#ffffff',
                    fontSize: '12px',
                    fontWeight: 600,
                    cursor: deleteState.busy ? 'wait' : 'pointer'
                  }}
                >
                  {deleteState.busy ? 'Deleting...' : 'Confirm Delete'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setDeleteState({ busy: false, previewCount: null, error: '', message: '' })}
                style={{
                  padding: '5px 10px',
                  borderRadius: '7px',
                  border: '1px solid var(--border-subtle)',
                  backgroundColor: 'transparent',
                  color: 'var(--text-secondary)',
                  fontSize: '12px',
                  cursor: 'pointer'
                }}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Clean Single-Line Table */}
        {filtered.length === 0 ? (
          <div style={{ padding: '64px 24px', textAlign: 'center', color: 'var(--text-muted)' }}>
            {activeTab === 'AUTHORIZED' ? (
              <ShieldCheck size={36} style={{ opacity: 0.4, marginBottom: '12px' }} />
            ) : (
              <ShieldAlert size={36} style={{ opacity: 0.4, marginBottom: '12px' }} />
            )}
            <div style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-main)' }}>
              No matching events
            </div>
            <div style={{ fontSize: '13px', marginTop: '4px' }}>
              {selectedCamera !== 'ALL'
                ? 'Try switching the camera filter back to All Cameras.'
                : 'New vehicle crossings will appear here automatically in real time.'}
            </div>
          </div>
        ) : (
          <div style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: 'min(58vh, 520px)' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bg-card)' }}>
                <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                  {['Plate', 'Camera', 'Status', 'Confidence', 'Observed'].map((h) => (
                    <th key={h} style={{
                      padding: '12px 20px',
                      fontSize: '11px',
                      fontWeight: 600,
                      letterSpacing: '0.06em',
                      textTransform: 'uppercase',
                      color: 'var(--text-muted)'
                    }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((rec) => {
                  const badge = getBadgeStyle(rec);
                  const isSelected = selectedId === rec.id;
                  return (
                    <tr
                      key={rec.id}
                      onClick={() => setSelectedId(rec.id)}
                      style={{
                        borderBottom: '1px solid var(--border-subtle)',
                        backgroundColor: isSelected ? 'var(--bg-card-hover)' : 'transparent',
                        cursor: 'pointer',
                        transition: 'background-color 0.12s ease'
                      }}
                    >
                      <td style={{ padding: '14px 20px', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{
                            fontFamily: 'var(--font-mono)',
                            fontSize: '13px',
                            fontWeight: 700,
                            letterSpacing: '0.04em',
                            color: 'var(--text-main)',
                            padding: '4px 10px',
                            borderRadius: '7px',
                            backgroundColor: 'var(--bg-card-subtle)',
                            border: '1px solid var(--border-medium)'
                          }}>
                            {rec.plate_number}
                          </span>
                          {rec.repeatCount > 1 && (
                            <span style={{
                              fontSize: '10px',
                              fontWeight: 700,
                              color: 'var(--text-muted)',
                              padding: '2px 6px',
                              borderRadius: '999px',
                              backgroundColor: 'var(--bg-card-subtle)'
                            }}>
                              ×{rec.repeatCount}
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '14px 20px', fontSize: '13px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                        {rec.camera_name}
                      </td>
                      <td style={{ padding: '14px 20px', whiteSpace: 'nowrap' }}>
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '4px 10px',
                          borderRadius: '999px',
                          fontSize: '11px',
                          fontWeight: 600,
                          color: badge.color,
                          backgroundColor: badge.bg,
                          border: `1px solid ${badge.border}`
                        }}>
                          <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: badge.color }} />
                          {badge.label}
                        </span>
                      </td>
                      <td style={{ padding: '14px 20px', fontSize: '12px', fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                        {rec.confidence}
                      </td>
                      <td style={{ padding: '14px 20px', fontSize: '12px', color: 'var(--text-muted)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        {rec.timestamp}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Responsive Blurred Slide-Over Detail Drawer */}
      {selectedRecord && (
        <div
          onClick={() => setSelectedId(null)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(2, 6, 23, 0.55)',
            backdropFilter: 'blur(4px)',
            zIndex: 120,
            display: 'flex',
            justifyContent: 'flex-end'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: 'min(420px, 92vw)',
              height: '100%',
              backgroundColor: 'var(--bg-card)',
              borderLeft: '1px solid var(--border-medium)',
              boxShadow: '-16px 0 48px rgba(0, 0, 0, 0.4)',
              padding: '28px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '22px',
              overflowY: 'auto'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '12px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>
                Event Details
              </span>
              <button
                onClick={() => setSelectedId(null)}
                aria-label="Close details"
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-subtle)',
                  backgroundColor: 'var(--bg-card-subtle)',
                  color: 'var(--text-secondary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer'
                }}
              >
                <X size={16} />
              </button>
            </div>

            <div style={{
              padding: '20px',
              borderRadius: '14px',
              backgroundColor: 'var(--bg-card-subtle)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px'
            }}>
              <div style={{
                fontFamily: 'var(--font-mono)',
                fontSize: '26px',
                fontWeight: 800,
                letterSpacing: '0.06em',
                color: 'var(--text-main)'
              }}>
                {selectedRecord.plate_number}
              </div>
              {(() => {
                const badge = getBadgeStyle(selectedRecord);
                return (
                  <span style={{
                    alignSelf: 'flex-start',
                    padding: '4px 10px',
                    borderRadius: '999px',
                    fontSize: '11px',
                    fontWeight: 700,
                    color: badge.color,
                    backgroundColor: badge.bg,
                    border: `1px solid ${badge.border}`
                  }}>
                    {selectedRecord.status} · {selectedRecord.identity_status}
                  </span>
                );
              })()}
            </div>

            {selectedRecord.image_url && (
              <div style={{ borderRadius: '12px', overflow: 'hidden', border: '1px solid var(--border-subtle)' }}>
                <img
                  src={selectedRecord.image_url}
                  alt={selectedRecord.plate_number}
                  style={{ width: '100%', maxHeight: '180px', objectFit: 'cover', display: 'block' }}
                />
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '12px', borderBottom: '1px solid var(--border-subtle)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: 'var(--text-muted)' }}>
                  <Camera size={14} /> Camera
                </span>
                <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
                  {selectedRecord.camera_name}
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '12px', borderBottom: '1px solid var(--border-subtle)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: 'var(--text-muted)' }}>
                  <Clock size={14} /> Observed
                </span>
                <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-main)', fontVariantNumeric: 'tabular-nums' }}>
                  {selectedRecord.timestamp}
                </span>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--text-muted)', marginBottom: '6px' }}>
                  <span>OCR Confidence</span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--text-main)' }}>{selectedRecord.confidence}</span>
                </div>
                <div style={{ height: '6px', borderRadius: '999px', backgroundColor: 'var(--bg-card-subtle)', overflow: 'hidden' }}>
                  <div style={{
                    height: '100%',
                    width: `${selectedRecord.confidenceNum ?? 0}%`,
                    background: 'linear-gradient(90deg, #38bdf8, #10b981)',
                    borderRadius: '999px'
                  }} />
                </div>
              </div>

              <div style={{
                padding: '14px',
                borderRadius: '10px',
                backgroundColor: 'var(--bg-card-subtle)',
                border: '1px solid var(--border-subtle)',
                fontSize: '13px',
                lineHeight: 1.5,
                color: 'var(--text-secondary)'
              }}>
                {selectedRecord.reason}
              </div>
            </div>

            {onResolveEvent && (
              <div style={{ display: 'flex', gap: '10px', marginTop: 'auto', paddingTop: '12px' }}>
                <button
                  onClick={() => onResolveEvent(selectedRecord.id, 'APPROVED')}
                  style={{
                    flex: 1,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    padding: '11px',
                    borderRadius: '10px',
                    border: 'none',
                    backgroundColor: '#10b981',
                    color: '#042f2e',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  <CheckCircle2 size={16} />
                  <span>Approve</span>
                </button>
                <button
                  onClick={() => onResolveEvent(selectedRecord.id, 'REJECTED')}
                  style={{
                    flex: 1,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    padding: '11px',
                    borderRadius: '10px',
                    border: '1px solid rgba(244, 63, 94, 0.35)',
                    backgroundColor: 'rgba(244, 63, 94, 0.12)',
                    color: '#fb7185',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  <XCircle size={16} />
                  <span>Reject</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
