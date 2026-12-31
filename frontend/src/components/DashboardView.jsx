import React from 'react';
import {
  Car,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Camera,
  ChevronRight,
  Plus,
  Video,
  Activity
} from 'lucide-react';

export default function DashboardView({
  stats,
  cameras = [],
  recentEntries = [],
  onSelectEntry,
  onNavigateTab,
  onAddCameraClick
}) {
  const totalToday = stats?.totalToday ?? 0;
  const verifiedToday = stats?.verifiedToday ?? 0;
  const reviewToday = stats?.reviewRequired ?? recentEntries.filter(
    (e) => e.identity_status === 'REVIEW_REQUIRED' || e.entry_status === 'REVIEW_REQUIRED'
  ).length;
  const alertsToday = stats?.unknownToday ?? recentEntries.filter(
    (e) => e.entry_status === 'NOT_MATCHED' || e.entry_status === 'FLAGGED_UNLISTED'
  ).length;

  const kpis = [
    {
      label: 'Total Entries',
      value: totalToday,
      icon: Car,
      accent: '#38bdf8',
      bg: 'rgba(56, 189, 248, 0.12)',
      border: 'rgba(56, 189, 248, 0.25)'
    },
    {
      label: 'Authorized',
      value: verifiedToday,
      icon: CheckCircle2,
      accent: '#10b981',
      bg: 'rgba(16, 185, 129, 0.12)',
      border: 'rgba(16, 185, 129, 0.25)'
    },
    {
      label: 'Needs Review',
      value: reviewToday,
      icon: AlertTriangle,
      accent: '#f59e0b',
      bg: 'rgba(245, 158, 11, 0.12)',
      border: 'rgba(245, 158, 11, 0.25)'
    },
    {
      label: 'Unmatched Alerts',
      value: alertsToday,
      icon: ShieldAlert,
      accent: '#f43f5e',
      bg: 'rgba(244, 63, 94, 0.12)',
      border: 'rgba(244, 63, 94, 0.25)'
    }
  ];

  const getBadge = (entry) => {
    const status = entry.entry_status || 'REVIEW_REQUIRED';
    if (status === 'AUTHORIZED') {
      return { label: 'Authorized', color: '#10b981', bg: 'rgba(16,185,129,0.12)', border: 'rgba(16,185,129,0.28)' };
    }
    if (status === 'NOT_MATCHED' || status === 'FLAGGED_UNLISTED') {
      return { label: 'Unmatched', color: '#f43f5e', bg: 'rgba(244,63,94,0.12)', border: 'rgba(244,63,94,0.28)' };
    }
    return { label: 'Review', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)', border: 'rgba(245,158,11,0.28)' };
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
      {/* Header Row */}
      <div style={{
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '16px'
      }}>
        <div>
          <h2 style={{ fontSize: '24px', fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--text-main)', margin: 0 }}>
            Campus Overview
          </h2>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '6px 0 0' }}>
            Real-time entry metrics, camera node health, and recent gate activity.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            onClick={() => onNavigateTab && onNavigateTab('live')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              padding: '9px 15px',
              borderRadius: '10px',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              border: '1px solid var(--border-medium)',
              boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05)',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            <Video size={14} />
            <span>Open Live Wall</span>
          </button>

          {onAddCameraClick && (
            <button
              onClick={onAddCameraClick}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                padding: '9px 16px',
                borderRadius: '10px',
                backgroundColor: 'var(--accent-primary)',
                color: 'var(--accent-primary-text)',
                border: 'none',
                boxShadow: '0 6px 20px rgba(56, 189, 248, 0.2)',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              <Plus size={14} />
              <span>Add Camera</span>
            </button>
          )}
        </div>
      </div>

      {/* 1. Elevated 4-Card KPI Strip (Real ?? 0 Values, No Fake Defaults) */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
        gap: '18px'
      }}>
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              style={{
                backgroundColor: 'var(--bg-card)',
                borderRadius: '16px',
                padding: '22px 24px',
                border: '1px solid var(--border-subtle)',
                boxShadow: '0 8px 28px rgba(0, 0, 0, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.04)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '16px',
                transition: 'transform 0.15s ease, border-color 0.15s ease'
              }}
            >
              <div>
                <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-muted)', letterSpacing: '0.02em' }}>
                  {kpi.label}
                </div>
                <div style={{
                  fontSize: '32px',
                  fontWeight: 800,
                  letterSpacing: '-0.03em',
                  color: 'var(--text-main)',
                  fontVariantNumeric: 'tabular-nums',
                  lineHeight: 1.15,
                  marginTop: '8px'
                }}>
                  {kpi.value}
                </div>
              </div>
              <div style={{
                width: '48px',
                height: '48px',
                borderRadius: '14px',
                backgroundColor: kpi.bg,
                border: `1px solid ${kpi.border}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: kpi.accent,
                flexShrink: 0
              }}>
                <Icon size={22} />
              </div>
            </div>
          );
        })}
      </div>

      {/* 2. Compact Camera Health Strip (No Duplicate Video Feeds) */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        borderRadius: '16px',
        padding: '22px 24px',
        border: '1px solid var(--border-subtle)',
        boxShadow: '0 8px 28px rgba(0, 0, 0, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.04)'
      }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: '18px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Activity size={17} style={{ color: '#38bdf8' }} />
            <h3 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Camera Nodes
            </h3>
            <span style={{
              fontSize: '11px',
              fontWeight: 600,
              color: 'var(--text-muted)',
              padding: '2px 8px',
              borderRadius: '999px',
              backgroundColor: 'var(--bg-card-subtle)',
              fontVariantNumeric: 'tabular-nums'
            }}>
              {cameras.length} configured
            </span>
          </div>

          <button
            onClick={() => onNavigateTab && onNavigateTab('live')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              background: 'none',
              border: 'none',
              color: '#38bdf8',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            <span>Manage Feeds</span>
            <ChevronRight size={14} />
          </button>
        </div>

        {cameras.length === 0 ? (
          <div style={{
            padding: '32px 20px',
            borderRadius: '12px',
            backgroundColor: 'var(--bg-card-subtle)',
            border: '1px dashed var(--border-medium)',
            textAlign: 'center',
            color: 'var(--text-muted)',
            fontSize: '13px'
          }}>
            <Camera size={24} style={{ opacity: 0.45, marginBottom: '8px' }} />
            <div>No camera nodes configured yet. Click <strong style={{ color: 'var(--text-main)' }}>Add Camera</strong> to connect an RTSP stream.</div>
          </div>
        ) : (
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
            gap: '12px'
          }}>
            {cameras.map((cam) => {
              const active = cam.is_active !== false;
              const roleLabel = cam.physical_role || cam.role || 'ENTRY';
              return (
                <button
                  key={cam.id}
                  onClick={() => onNavigateTab && onNavigateTab('live')}
                  style={{
                    textAlign: 'left',
                    padding: '14px 16px',
                    borderRadius: '12px',
                    backgroundColor: 'var(--bg-card-subtle)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    cursor: 'pointer',
                    transition: 'border-color 0.15s ease, background-color 0.15s ease'
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{
                        width: '8px',
                        height: '8px',
                        borderRadius: '50%',
                        flexShrink: 0,
                        backgroundColor: active ? '#10b981' : '#64748b',
                        boxShadow: active ? '0 0 0 3px rgba(16, 185, 129, 0.18)' : 'none'
                      }} />
                      <span style={{
                        fontSize: '13px',
                        fontWeight: 600,
                        color: 'var(--text-main)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}>
                        {cam.name}
                      </span>
                    </div>
                    <div style={{
                      fontSize: '11px',
                      color: 'var(--text-muted)',
                      fontFamily: 'var(--font-mono)',
                      marginTop: '6px'
                    }}>
                      {cam.id} · {roleLabel}
                    </div>
                  </div>
                  <ChevronRight size={15} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Breathable Recent Activity Table */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        borderRadius: '16px',
        border: '1px solid var(--border-subtle)',
        boxShadow: '0 8px 28px rgba(0, 0, 0, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.04)',
        overflow: 'hidden'
      }}>
        <div style={{
          padding: '20px 24px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between'
        }}>
          <h3 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
            Recent Gate Activity
          </h3>
          <button
            onClick={() => onNavigateTab && onNavigateTab('events')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              background: 'none',
              border: 'none',
              color: '#38bdf8',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            <span>View All Alerts</span>
            <ChevronRight size={14} />
          </button>
        </div>

        {recentEntries.length === 0 ? (
          <div style={{ padding: '48px 24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
            No vehicle entries recorded yet. Detections will appear here live.
          </div>
        ) : (
          <div style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: '380px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bg-card)' }}>
                <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                  {['Plate', 'Camera', 'Status', 'Observed'].map((col) => (
                    <th key={col} style={{
                      padding: '12px 24px',
                      fontSize: '11px',
                      fontWeight: 600,
                      letterSpacing: '0.06em',
                      textTransform: 'uppercase',
                      color: 'var(--text-muted)'
                    }}>
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {recentEntries.slice(0, 8).map((entry, idx) => {
                  const badge = getBadge(entry);
                  return (
                    <tr
                      key={entry.id || idx}
                      onClick={() => onSelectEntry && onSelectEntry(entry)}
                      style={{
                        borderBottom: idx === Math.min(recentEntries.length, 8) - 1 ? 'none' : '1px solid var(--border-subtle)',
                        cursor: onSelectEntry ? 'pointer' : 'default',
                        transition: 'background-color 0.12s ease'
                      }}
                    >
                      <td style={{ padding: '14px 24px', whiteSpace: 'nowrap' }}>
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
                          {entry.plate_number || 'UNKNOWN'}
                        </span>
                      </td>
                      <td style={{ padding: '14px 24px', fontSize: '13px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                        {entry.camera_name || entry.primary_camera_id || 'Gate'}
                      </td>
                      <td style={{ padding: '14px 24px', whiteSpace: 'nowrap' }}>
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
                      <td style={{ padding: '14px 24px', fontSize: '12px', color: 'var(--text-muted)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        {entry.first_seen_at ? new Date(entry.first_seen_at).toLocaleString() : 'Recent'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
