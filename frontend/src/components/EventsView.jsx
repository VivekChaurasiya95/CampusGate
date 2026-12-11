import React, { useState, useMemo, useEffect } from 'react';
import {
  ShieldAlert,
  Search,
  Download,
  CheckCircle2,
  XCircle,
  Clock,
  Camera
} from 'lucide-react';

export default function EventsView({
  events = [],
  recentEntries = [],
  onResolveEvent
}) {
  const [activeFilter, setActiveFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedId, setSelectedId] = useState(null);

  const records = useMemo(() => {
    const source = recentEntries.length > 0 ? recentEntries : events;
    return source.map((item) => {
      const status = item.entry_status || item.status || 'REVIEW_REQUIRED';
      const identity = item.identity_status || 'IDENTIFIED';
      const isReview = identity === 'REVIEW_REQUIRED' || status === 'REVIEW_REQUIRED';
      const isUnauthorized = status === 'NOT_MATCHED' || status === 'FLAGGED_UNLISTED' || status === 'Open';
      return {
        id: item.id,
        plate_number: item.plate_number || item.vehicle_no || 'UNKNOWN',
        camera_name: item.camera_name || item.camera || 'Gate Camera',
        status,
        identity_status: identity,
        isReview,
        isUnauthorized,
        confidence: item.confidence ? `${Math.round(Number(item.confidence) * 100)}%` : '--',
        reason: item.review_reason || item.action_taken || 'Automated gate observation',
        timestamp: item.first_seen_at
          ? new Date(item.first_seen_at).toLocaleString()
          : (item.time || 'Recent')
      };
    });
  }, [events, recentEntries]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return records.filter((r) => {
      const matchesSearch =
        !q ||
        r.plate_number.toLowerCase().includes(q) ||
        r.camera_name.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q);
      if (!matchesSearch) return false;
      if (activeFilter === 'REVIEW') return r.isReview;
      if (activeFilter === 'UNAUTHORIZED') return r.isUnauthorized;
      if (activeFilter === 'AUTHORIZED') return r.status === 'AUTHORIZED';
      return true;
    });
  }, [records, searchTerm, activeFilter]);

  useEffect(() => {
    if (filtered.length > 0 && !filtered.some((r) => r.id === selectedId)) {
      setSelectedId(filtered[0].id);
    } else if (filtered.length === 0) {
      setSelectedId(null);
    }
  }, [filtered, selectedId]);

  const selectedRecord = filtered.find((r) => r.id === selectedId) || null;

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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '12px'
      }}>
        <div>
          <h2 style={{ fontSize: '22px', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
            Security &amp; Entry Audit Log
          </h2>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '3px 0 0' }}>
            Live gate detections, review queue, and authorization events from the backend
          </p>
        </div>

        <button
          onClick={handleExportCSV}
          disabled={filtered.length === 0}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-main)',
            border: '1px solid var(--border-subtle)',
            padding: '8px 14px',
            borderRadius: '8px',
            fontSize: '12px',
            fontWeight: 600,
            cursor: filtered.length === 0 ? 'not-allowed' : 'pointer',
            opacity: filtered.length === 0 ? 0.6 : 1
          }}
        >
          <Download size={14} />
          <span>Export CSV</span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '12px'
      }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {[
            { id: 'ALL', label: `All (${records.length})` },
            { id: 'REVIEW', label: `Review Required (${records.filter((r) => r.isReview).length})` },
            { id: 'UNAUTHORIZED', label: `Flagged (${records.filter((r) => r.isUnauthorized).length})` },
            { id: 'AUTHORIZED', label: `Authorized (${records.filter((r) => r.status === 'AUTHORIZED').length})` }
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveFilter(tab.id)}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                border: '1px solid var(--border-subtle)',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                backgroundColor: activeFilter === tab.id ? 'var(--accent-primary)' : 'var(--bg-card)',
                color: activeFilter === tab.id ? 'var(--accent-primary-text)' : 'var(--text-secondary)'
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '8px',
          padding: '6px 12px',
          minWidth: '240px'
        }}>
          <Search size={14} color="var(--text-muted)" />
          <input
            type="text"
            placeholder="Search plate or camera..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{
              border: 'none',
              outline: 'none',
              backgroundColor: 'transparent',
              color: 'var(--text-main)',
              fontSize: '12px',
              width: '100%'
            }}
          />
        </div>
      </div>

      {/* Main Content */}
      {filtered.length === 0 ? (
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '16px',
          border: '1px solid var(--border-subtle)',
          padding: '48px 24px',
          textAlign: 'center'
        }}>
          <ShieldAlert size={34} color="var(--text-muted)" style={{ margin: '0 auto 10px' }} />
          <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-main)' }}>
            No Security or Entry Events Found
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '4px' }}>
            Events appear here automatically as cameras detect vehicles or trigger reviews.
          </div>
        </div>
      ) : (
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: '18px',
          alignItems: 'start'
        }}>
          {/* Events Table */}
          <div style={{
            gridColumn: 'span 2',
            backgroundColor: 'var(--bg-card)',
            borderRadius: '16px',
            border: '1px solid var(--border-subtle)',
            overflow: 'hidden'
          }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-card-subtle)', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-secondary)', fontSize: '11px', textTransform: 'uppercase' }}>
                  <th style={{ padding: '12px 16px' }}>Plate</th>
                  <th style={{ padding: '12px 16px' }}>Camera</th>
                  <th style={{ padding: '12px 16px' }}>Status</th>
                  <th style={{ padding: '12px 16px' }}>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((rec) => {
                  const isSelected = rec.id === selectedId;
                  const badgeColor = rec.status === 'AUTHORIZED'
                    ? '#10b981'
                    : (rec.isReview ? '#f59e0b' : '#ef4444');
                  return (
                    <tr
                      key={rec.id}
                      onClick={() => setSelectedId(rec.id)}
                      style={{
                        borderBottom: '1px solid var(--border-subtle)',
                        cursor: 'pointer',
                        backgroundColor: isSelected ? 'var(--bg-card-subtle)' : 'transparent'
                      }}
                    >
                      <td style={{ padding: '12px 16px', fontFamily: 'monospace', fontWeight: 700, color: 'var(--text-main)' }}>
                        {rec.plate_number}
                      </td>
                      <td style={{ padding: '12px 16px', color: 'var(--text-secondary)' }}>
                        {rec.camera_name}
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <span style={{
                          padding: '3px 8px',
                          borderRadius: '6px',
                          fontSize: '11px',
                          fontWeight: 700,
                          backgroundColor: `${badgeColor}20`,
                          color: badgeColor
                        }}>
                          {rec.status}
                        </span>
                      </td>
                      <td style={{ padding: '12px 16px', color: 'var(--text-muted)', fontSize: '12px' }}>
                        {rec.timestamp}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Right Panel: Selected Event Details */}
          {selectedRecord && (
            <div style={{
              backgroundColor: 'var(--bg-card)',
              borderRadius: '16px',
              border: '1px solid var(--border-subtle)',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px'
            }}>
              <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                Event Details
              </div>

              <div style={{
                padding: '10px 14px',
                borderRadius: '10px',
                backgroundColor: 'var(--bg-card-subtle)',
                border: '1px solid var(--border-subtle)',
                fontFamily: 'monospace',
                fontSize: '20px',
                fontWeight: 800,
                color: 'var(--text-main)'
              }}>
                {selectedRecord.plate_number}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <Camera size={13} /> Camera
                  </span>
                  <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>{selectedRecord.camera_name}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <Clock size={13} /> Observed
                  </span>
                  <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>{selectedRecord.timestamp}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>Identity State</span>
                  <span style={{ fontWeight: 600, color: 'var(--text-main)', fontFamily: 'monospace' }}>{selectedRecord.identity_status}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>Confidence</span>
                  <span style={{ fontWeight: 600, color: 'var(--text-main)', fontFamily: 'monospace' }}>{selectedRecord.confidence}</span>
                </div>
              </div>

              <div style={{
                padding: '10px 12px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-card-subtle)',
                fontSize: '12px',
                color: 'var(--text-secondary)'
              }}>
                {selectedRecord.reason}
              </div>

              {onResolveEvent && (selectedRecord.isReview || selectedRecord.isUnauthorized) && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '4px' }}>
                  <button
                    onClick={() => onResolveEvent(selectedRecord.id, 'ALLOW')}
                    style={{
                      padding: '9px 12px',
                      borderRadius: '8px',
                      border: 'none',
                      backgroundColor: '#10b981',
                      color: '#fff',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '5px'
                    }}
                  >
                    <CheckCircle2 size={14} />
                    <span>Approve</span>
                  </button>
                  <button
                    onClick={() => onResolveEvent(selectedRecord.id, 'BLOCK')}
                    style={{
                      padding: '9px 12px',
                      borderRadius: '8px',
                      border: '1px solid rgba(239, 68, 68, 0.3)',
                      backgroundColor: 'rgba(239, 68, 68, 0.1)',
                      color: '#ef4444',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '5px'
                    }}
                  >
                    <XCircle size={14} />
                    <span>Reject</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
