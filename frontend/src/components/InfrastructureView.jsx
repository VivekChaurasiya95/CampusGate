import React, { useState, useEffect, useCallback } from 'react';
import {
  API_BASE,
  getAuthHeaders,
  getCamerasTelemetry,
  pingCameraNode,
  testCameraConnection
} from '../services/api';
import {
  Server,
  Cpu,
  Camera,
  Plus,
  Trash2,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Zap,
  Activity,
  HardDrive,
  Clock,
  Sparkles,
  ChevronDown,
  ChevronRight,
  Globe,
  Lock,
  GitBranch,
  Eye,
  Loader2
} from 'lucide-react';

export default function InfrastructureView({
  cameras = [],
  onAddCameraClick,
  onDeleteCamera,
  onLoadDemoCameras
}) {
  const [sweeperRunning, setSweeperRunning] = useState(false);
  const [sweeperMessage, setSweeperMessage] = useState('');
  const [pingResults, setPingResults] = useState({});
  const [pingingIds, setPingingIds] = useState({});
  const [pingingAll, setPingingAll] = useState(false);
  const [expandedCamId, setExpandedCamId] = useState(null);
  const [telemetryMap, setTelemetryMap] = useState({});
  const [pipelineInfo, setPipelineInfo] = useState(null);
  const [loadingTelemetry, setLoadingTelemetry] = useState(false);

  const fetchTelemetry = useCallback(async () => {
    setLoadingTelemetry(true);
    try {
      const data = await getCamerasTelemetry();
      if (data && Array.isArray(data.cameras)) {
        const map = {};
        data.cameras.forEach((c) => {
          map[c.id] = c;
        });
        setTelemetryMap(map);
      }
      if (data && data.pipeline) {
        setPipelineInfo(data.pipeline);
      }
    } catch (err) {
      console.warn('Could not load camera telemetry:', err.message);
    } finally {
      setLoadingTelemetry(false);
    }
  }, []);

  useEffect(() => {
    fetchTelemetry();
  }, [fetchTelemetry, cameras.length]);

  const handleTriggerSweeper = async () => {
    setSweeperRunning(true);
    setSweeperMessage('Running sweeper pass over stale handoff & ingress records...');
    try {
      const res = await fetch(`${API_BASE}/entries/handoffs/expire`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        setSweeperMessage(`Sweeper cycle completed: ${data.expired_handoffs_count || 0} stale handoffs moved to review.`);
      } else {
        const err = await res.json().catch(() => ({}));
        setSweeperMessage(err.detail || `Sweeper request failed (HTTP ${res.status}).`);
      }
    } catch (e) {
      setSweeperMessage(`Sweeper error: ${e.message}`);
    } finally {
      setTimeout(() => setSweeperRunning(false), 1500);
    }
  };

  const handlePingNode = async (cam) => {
    const camId = cam.id;
    setPingingIds(prev => ({ ...prev, [camId]: true }));
    try {
      let res;
      try {
        res = await pingCameraNode(camId, 3.0);
      } catch (err) {
        // Fallback to direct stream_url probe if camera exists only in local mock state
        const url = cam.stream_url || cam.rtsp_url;
        if (url) {
          res = await testCameraConnection(url, 3.0);
        } else {
          throw err;
        }
      }
      setPingResults(prev => ({
        ...prev,
        [camId]: {
          ...res,
          checkedAt: new Date().toLocaleTimeString()
        }
      }));
    } catch (err) {
      setPingResults(prev => ({
        ...prev,
        [camId]: {
          success: false,
          latency_ms: null,
          error: err.message || 'Probe failed',
          diagnostics: ['Ensure backend server is running and stream endpoint is reachable.'],
          checkedAt: new Date().toLocaleTimeString()
        }
      }));
    } finally {
      setPingingIds(prev => ({ ...prev, [camId]: false }));
    }
  };

  const handlePingAll = async () => {
    if (cameras.length === 0) return;
    setPingingAll(true);
    await Promise.all(cameras.map(cam => handlePingNode(cam)));
    setPingingAll(false);
  };

  const toggleExpand = (camId) => {
    setExpandedCamId(prev => (prev === camId ? null : camId));
  };

  // Compute average measured latency across pinged nodes
  const measuredLatencies = Object.values(pingResults)
    .filter(r => r && typeof r.latency_ms === 'number' && r.latency_ms > 0)
    .map(r => r.latency_ms);
  const avgLatency = measuredLatencies.length > 0
    ? (measuredLatencies.reduce((a, b) => a + b, 0) / measuredLatencies.length).toFixed(1)
    : null;

  const activeStreamsCount = Object.values(telemetryMap).filter(t => t.stream_active).length;

  const formatRoleLabel = (raw) => {
    const map = {
      ENTRY: 'Entry',
      ENTRY_GATE: 'Entry',
      EXIT: 'Exit',
      EXIT_GATE: 'Exit',
      PARKING_LOT: 'Parking',
      INTERNAL_CORRIDOR: 'Corridor',
      PERIMETER: 'Perimeter'
    };
    const key = String(raw || 'ENTRY').toUpperCase();
    return map[key] || key.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Top Header & Quick Action */}
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap', gap: '14px' }}>
        <div>
          <h2 style={{
            fontSize: '22px',
            fontWeight: 700,
            color: 'var(--text-main)',
            margin: 0,
            letterSpacing: '-0.02em'
          }}>
            Infrastructure
          </h2>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0' }}>
            Camera nodes, stream health, and vision engine status.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            onClick={fetchTelemetry}
            disabled={loadingTelemetry}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              border: '1px solid var(--border-medium)',
              borderRadius: '9px',
              padding: '8px 14px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: loadingTelemetry ? 'wait' : 'pointer'
            }}
          >
            <RefreshCw size={13} className={loadingTelemetry ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>

          <button
            onClick={onAddCameraClick}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '7px',
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--accent-primary-text)',
              border: 'none',
              borderRadius: '9px',
              padding: '8px 15px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            <Plus size={15} />
            <span>Add Node</span>
          </button>
        </div>
      </div>

      {/* Calm Monochrome KPI Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '12px',
          padding: '14px 18px',
          border: '1px solid var(--border-subtle)'
        }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500 }}>
            Camera Nodes
          </div>
          <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
            {cameras.length} Active
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
            {activeStreamsCount} live · {pipelineInfo ? `${pipelineInfo.total_topology_routes} routes` : 'synced'}
          </div>
        </div>

        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '12px',
          padding: '14px 18px',
          border: '1px solid var(--border-subtle)'
        }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500 }}>
            Vision Engine
          </div>
          <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
            YOLOv11
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px', fontFamily: 'var(--font-mono)' }}>
            {avgLatency ? `${avgLatency}ms avg probe` : `${pipelineInfo?.weights_file || 'best.pt'} · conf ≥ ${pipelineInfo?.detection_conf_threshold ?? 0.35}`}
          </div>
        </div>

        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '12px',
          padding: '14px 18px',
          border: '1px solid var(--border-subtle)'
        }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500 }}>
            Database
          </div>
          <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px' }}>
            {pipelineInfo?.database_backend || 'PostgreSQL'}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
            {pipelineInfo?.crop_retention_hours ?? 24}h TTL · {pipelineInfo?.environment || 'production'}
          </div>
        </div>

        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '12px',
          padding: '14px 18px',
          border: '1px solid var(--border-subtle)'
        }}>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500 }}>
            Sweeper Loop
          </div>
          <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
            60s
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
            Auto reconciliation
          </div>
        </div>
      </div>

      {/* Main Table: Camera Nodes */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        borderRadius: '14px',
        border: '1px solid var(--border-subtle)',
        overflow: 'hidden'
      }}>
        <div style={{
          padding: '14px 18px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px'
        }}>
          <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
            Camera Nodes
            <span style={{ fontWeight: 400, color: 'var(--text-muted)', marginLeft: '6px' }}>
              · {cameras.length} registered{avgLatency ? ` · ${avgLatency}ms avg` : ''}
            </span>
          </div>
          {cameras.length > 0 && (
            <button
              onClick={handlePingAll}
              disabled={pingingAll}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--text-main)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '8px',
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: 500,
                cursor: pingingAll ? 'wait' : 'pointer'
              }}
            >
              {pingingAll ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />}
              <span>{pingingAll ? 'Pinging...' : 'Ping All'}</span>
            </button>
          )}
        </div>

        {cameras.length === 0 ? (
          <div style={{ padding: '44px 24px', textAlign: 'center' }}>
            <Camera size={32} color="var(--text-muted)" style={{ margin: '0 auto 10px' }} />
            <h4 style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-main)', margin: '0 0 6px' }}>
              No Camera Nodes Registered
            </h4>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: '0 auto 16px', maxWidth: '400px' }}>
              Add RTSP streams or network IP cameras to start multi-gate ANPR monitoring.
            </p>
            <button
              onClick={onAddCameraClick}
              style={{
                backgroundColor: 'var(--accent-primary)',
                color: 'var(--accent-primary-text)',
                border: 'none',
                borderRadius: '8px',
                padding: '8px 16px',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Add First Node
            </button>
          </div>
        ) : (
          <div style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: '420px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bg-surface)' }}>
                <tr style={{ borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  <th style={{ padding: '10px 12px 10px 16px', width: '28px' }}></th>
                  <th style={{ padding: '10px 12px', fontWeight: 600 }}>Node</th>
                  <th style={{ padding: '10px 12px', fontWeight: 600 }}>Stream Endpoint</th>
                  <th style={{ padding: '10px 12px', fontWeight: 600 }}>Role</th>
                  <th style={{ padding: '10px 12px', fontWeight: 600, textAlign: 'right' }}>Volume</th>
                  <th style={{ padding: '10px 12px', fontWeight: 600 }}>Status</th>
                  <th style={{ padding: '10px 16px 10px 12px', textAlign: 'right', fontWeight: 600 }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {cameras.map((cam, idx) => {
                  const t = telemetryMap[cam.id] || {};
                  const ping = pingResults[cam.id];
                  const isPinging = Boolean(pingingIds[cam.id]);
                  const isExpanded = expandedCamId === cam.id;
                  const streamUrl = t.stream_url || cam.stream_url || cam.rtsp_url || 'rtsp://192.168.1.100:554/stream';
                  const isRTSP = (t.protocol && t.protocol.startsWith('RTSP')) || streamUrl.toLowerCase().startsWith('rtsp');
                  const isPublicRtsp = t.is_public_rtsp ?? (isRTSP && !streamUrl.includes('@'));
                  const effectiveResolution = ping?.resolution || t.frame_resolution || cam.resolution || '1080p FHD';
                  const effectiveFps = ping?.fps || cam.fps || 30;
                  const obsCount = t.observation_count ?? 0;
                  const entryCount = t.entry_count ?? 0;

                  // Determine status badge
                  let statusLabel = t.stream_active ? 'LIVE' : (cam.is_active !== false ? 'STANDBY' : 'DISABLED');
                  let statusColor = t.stream_active ? '#10b981' : '#3b82f6';
                  if (ping) {
                    if (ping.success) {
                      statusLabel = `${ping.latency_ms}ms (OK)`;
                      statusColor = '#10b981';
                    } else {
                      statusLabel = ping.latency_ms ? `OFFLINE (${ping.latency_ms}ms)` : 'OFFLINE';
                      statusColor = '#ef4444';
                    }
                  }

                  return (
                    <React.Fragment key={cam.id || idx}>
                      <tr
                        onClick={() => toggleExpand(cam.id)}
                        style={{
                          borderBottom: isExpanded ? 'none' : '1px solid var(--border-subtle)',
                          cursor: 'pointer',
                          backgroundColor: isExpanded ? 'var(--bg-card-subtle)' : 'transparent',
                          transition: 'background-color 0.15s ease'
                        }}
                      >
                        <td style={{ padding: '14px 12px 14px 16px', color: 'var(--text-muted)' }}>
                          {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        </td>

                        <td style={{ padding: '14px 16px' }}>
                          <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>{cam.name}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                            ID: {cam.id}
                          </div>
                        </td>

                        <td style={{ padding: '12px 12px' }}>
                          <span style={{ fontSize: '12px', fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                            {streamUrl}
                          </span>
                        </td>

                        <td style={{ padding: '12px 12px' }}>
                          <span style={{
                            backgroundColor: 'var(--bg-surface)',
                            padding: '3px 9px',
                            borderRadius: '6px',
                            fontSize: '12px',
                            fontWeight: 500,
                            color: 'var(--text-main)',
                            border: '1px solid var(--border-subtle)',
                            whiteSpace: 'nowrap'
                          }}>
                            {formatRoleLabel(t.physical_role || cam.physical_role || cam.role)}
                          </span>
                        </td>

                        <td style={{ padding: '12px 12px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                          <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>{obsCount.toLocaleString()}</span>
                          <span style={{ fontSize: '11px', color: 'var(--text-muted)', marginLeft: '4px' }}>obs</span>
                        </td>

                        <td style={{ padding: '12px 12px', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                            <span style={{
                              width: '7px',
                              height: '7px',
                              borderRadius: '50%',
                              backgroundColor: isPinging ? '#f59e0b' : (t.stream_active || ping?.success ? '#10b981' : (ping && !ping.success ? '#ef4444' : 'var(--text-muted)'))
                            }} />
                            <span style={{
                              fontSize: '12px',
                              fontWeight: 500,
                              color: isPinging ? '#f59e0b' : (t.stream_active || ping?.success ? '#10b981' : (ping && !ping.success ? '#ef4444' : 'var(--text-secondary)'))
                            }}>
                              {isPinging ? 'Pinging...' : (ping ? statusLabel : (t.stream_active ? 'Live' : (cam.is_active !== false ? 'Standby' : 'Disabled')))}
                            </span>
                          </div>
                        </td>

                        <td style={{ padding: '12px 16px 12px 12px', textAlign: 'right', whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <button
                              onClick={() => toggleExpand(cam.id)}
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: '4px 6px',
                                color: 'var(--text-secondary)',
                                fontSize: '12px',
                                fontWeight: 500,
                                cursor: 'pointer'
                              }}
                              title="Inspect Detailed Node Parameters"
                            >
                              {isExpanded ? 'Hide' : 'Details'}
                            </button>
                            <span style={{ color: 'var(--border-medium)' }}>·</span>
                            <button
                              onClick={() => handlePingNode(cam)}
                              disabled={isPinging}
                              style={{
                                background: 'none',
                                border: 'none',
                                padding: '4px 6px',
                                color: 'var(--text-secondary)',
                                fontSize: '12px',
                                fontWeight: 500,
                                cursor: isPinging ? 'wait' : 'pointer'
                              }}
                              title="Probe Live Stream & Measure Latency"
                            >
                              {isPinging ? '…' : 'Ping'}
                            </button>
                            {onDeleteCamera && (
                              <>
                                <span style={{ color: 'var(--border-medium)' }}>·</span>
                                <button
                                  onClick={() => onDeleteCamera(cam.id)}
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    padding: '4px 6px',
                                    color: 'var(--text-muted)',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center'
                                  }}
                                  title="Delete Node"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Expanded Detailed Camera Inspector */}
                      {isExpanded && (
                        <tr style={{ borderBottom: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
                          <td colSpan={7} style={{ padding: '0 18px 18px 44px' }}>
                            <div style={{
                              display: 'grid',
                              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                              gap: '14px',
                              paddingTop: '12px',
                              borderTop: '1px dashed var(--border-subtle)'
                            }}>
                              {/* Panel 1: Stream & Network Telemetry */}
                              <div style={{
                                backgroundColor: 'var(--bg-card)',
                                border: '1px solid var(--border-subtle)',
                                borderRadius: '12px',
                                padding: '14px',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '8px'
                              }}>
                                <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#3b82f6', letterSpacing: '0.4px' }}>
                                  Stream &amp; Network Telemetry
                                </div>
                                <DetailRow label="Protocol" value={t.protocol || (isRTSP ? 'RTSP' : 'HTTP')} mono />
                                <DetailRow label="Auth Mode" value={isPublicRtsp ? 'Public RTSP (No Auth)' : 'Credentialed / Local'} />
                                <DetailRow label="Grabber Adapter" value={t.grabber_type || 'Standby'} mono />
                                <DetailRow
                                  label="Measured Latency"
                                  value={ping?.latency_ms != null ? `${ping.latency_ms} ms` : 'Not probed yet (click Ping)'}
                                  highlight={ping?.success}
                                />
                                <DetailRow label="Resolution / FPS" value={`${effectiveResolution} @ ${effectiveFps} FPS`} mono />
                                <DetailRow
                                  label="Last Frame Age"
                                  value={t.last_frame_age_ms != null ? `${t.last_frame_age_ms} ms ago` : 'Idle / On-demand'}
                                />
                                {ping?.preview_thumbnail && (
                                  <div style={{ marginTop: '4px' }}>
                                    <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginBottom: '4px' }}>
                                      Live Probe Snapshot
                                    </div>
                                    <img
                                      src={ping.preview_thumbnail}
                                      alt={`${cam.name} probe preview`}
                                      style={{ width: '100%', maxHeight: '120px', objectFit: 'cover', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}
                                    />
                                  </div>
                                )}
                                {ping && !ping.success && ping.error && (
                                  <div style={{
                                    marginTop: '4px',
                                    padding: '8px 10px',
                                    borderRadius: '8px',
                                    backgroundColor: 'rgba(239, 68, 68, 0.08)',
                                    border: '1px solid rgba(239, 68, 68, 0.25)',
                                    fontSize: '11px',
                                    color: '#ef4444'
                                  }}>
                                    <div style={{ fontWeight: 700, marginBottom: '3px' }}>{ping.error}</div>
                                    {Array.isArray(ping.diagnostics) && ping.diagnostics.map((d, i) => (
                                      <div key={i} style={{ color: 'var(--text-secondary)', fontSize: '10px' }}>• {d}</div>
                                    ))}
                                  </div>
                                )}
                              </div>

                              {/* Panel 2: ANPR & Pipeline Parameters */}
                              <div style={{
                                backgroundColor: 'var(--bg-card)',
                                border: '1px solid var(--border-subtle)',
                                borderRadius: '12px',
                                padding: '14px',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '8px'
                              }}>
                                <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#10b981', letterSpacing: '0.4px' }}>
                                  ANPR &amp; Pipeline Parameters
                                </div>
                                <DetailRow label="Physical Role" value={t.physical_role || cam.physical_role || cam.role || 'ENTRY'} mono />
                                <DetailRow label="Location" value={t.location_description || cam.location_description || 'Campus Gate'} />
                                <DetailRow label="Virtual Tripwire" value={cam.lineCrossing || '(0, 720) -> (1920, 720)'} mono />
                                <DetailRow label="Detection Conf Min" value={`>= ${pipelineInfo?.detection_conf_threshold ?? 0.35}`} mono />
                                <DetailRow label="Plate Quality Gate" value={`>= ${pipelineInfo?.plate_quality_min_score ?? 0.40}`} mono />
                                <DetailRow label="Crop Cache TTL" value={`${pipelineInfo?.crop_retention_hours ?? 24} hours`} />
                                <DetailRow label="YOLO Weights" value={pipelineInfo?.weights_file || 'best.pt'} mono />
                              </div>

                              {/* Panel 3: Observations & Cross-Camera Topology */}
                              <div style={{
                                backgroundColor: 'var(--bg-card)',
                                border: '1px solid var(--border-subtle)',
                                borderRadius: '12px',
                                padding: '14px',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '8px'
                              }}>
                                <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#8b5cf6', letterSpacing: '0.4px' }}>
                                  Observations &amp; Topology
                                </div>
                                <DetailRow label="Vehicle Observations" value={String(obsCount)} />
                                <DetailRow label="Entry Events" value={String(entryCount)} />
                                <DetailRow
                                  label="Last Vehicle Seen"
                                  value={t.last_seen_at ? new Date(t.last_seen_at).toLocaleString() : 'No observations yet'}
                                />
                                <div style={{ marginTop: '4px', borderTop: '1px solid var(--border-subtle)', paddingTop: '8px' }}>
                                  <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '5px', marginBottom: '6px' }}>
                                    <GitBranch size={12} />
                                    <span>Handoff Topology Routes</span>
                                  </div>
                                  {(!t.outbound_routes?.length && !t.inbound_routes?.length) ? (
                                    <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                                      No topology corridors linked to this node.
                                    </div>
                                  ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                                      {t.outbound_routes?.map((r) => (
                                        <div key={`out-${r.id}`} style={{ fontSize: '11px', padding: '5px 8px', borderRadius: '6px', backgroundColor: 'var(--bg-card-subtle)' }}>
                                          <span style={{ color: '#10b981', fontWeight: 700 }}>OUT → {r.target_camera_id}</span>
                                          <span style={{ color: 'var(--text-muted)', marginLeft: '6px', fontFamily: 'monospace' }}>
                                            ({r.min_travel_sec}s – {r.max_travel_sec}s)
                                          </span>
                                        </div>
                                      ))}
                                      {t.inbound_routes?.map((r) => (
                                        <div key={`in-${r.id}`} style={{ fontSize: '11px', padding: '5px 8px', borderRadius: '6px', backgroundColor: 'var(--bg-card-subtle)' }}>
                                          <span style={{ color: '#3b82f6', fontWeight: 700 }}>IN ← {r.source_camera_id}</span>
                                          <span style={{ color: 'var(--text-muted)', marginLeft: '6px', fontFamily: 'monospace' }}>
                                            ({r.min_travel_sec}s – {r.max_travel_sec}s)
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Balanced Compact Bottom Row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '12px' }}>
        {/* Card 1: Vision Pipeline */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          border: '1px solid var(--border-subtle)',
          padding: '16px 20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px'
        }}>
          <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)', marginBottom: '2px' }}>
            Vision Pipeline
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', fontSize: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px solid var(--border-subtle)' }}>
              <span style={{ color: 'var(--text-muted)' }}>Weights</span>
              <span style={{ fontWeight: 500, color: 'var(--text-main)', fontFamily: 'var(--font-mono)' }}>
                {pipelineInfo?.weights_file || 'best.pt'} ({pipelineInfo?.weights_present === false ? 'Missing' : 'Loaded'})
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px solid var(--border-subtle)' }}>
              <span style={{ color: 'var(--text-muted)' }}>Confidence</span>
              <span style={{ fontWeight: 500, color: 'var(--text-main)', fontFamily: 'var(--font-mono)' }}>
                ≥ {pipelineInfo?.detection_conf_threshold ?? 0.35}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px solid var(--border-subtle)' }}>
              <span style={{ color: 'var(--text-muted)' }}>Plate Quality</span>
              <span style={{ fontWeight: 500, color: 'var(--text-main)', fontFamily: 'var(--font-mono)' }}>
                ≥ {pipelineInfo?.plate_quality_min_score ?? 0.40}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 0' }}>
              <span style={{ color: 'var(--text-muted)' }}>Motion Filter</span>
              <span style={{ fontWeight: 600, color: 'var(--color-emerald)' }}>Active</span>
            </div>
          </div>
        </div>

        {/* Card 2: Maintenance Sweeper */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          border: '1px solid var(--border-subtle)',
          padding: '16px 20px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '14px'
        }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
              Maintenance Sweeper
            </div>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', lineHeight: 1.5, margin: 0 }}>
              Runs every 60s to expire stale cross-camera handoffs, enforce {pipelineInfo?.crop_retention_hours ?? 24}h crop retention, and clear memory buffers.
            </p>
            {sweeperMessage && (
              <div style={{
                marginTop: '6px',
                padding: '7px 10px',
                backgroundColor: 'var(--color-emerald-bg)',
                border: '1px solid var(--color-emerald-border)',
                borderRadius: '8px',
                fontSize: '11px',
                color: 'var(--color-emerald)',
                fontWeight: 500
              }}>
                {sweeperMessage}
              </div>
            )}
          </div>

          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: '12px',
            borderTop: '1px solid var(--border-subtle)',
            gap: '10px',
            flexWrap: 'wrap'
          }}>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
              Schedule: <strong style={{ color: 'var(--text-main)', fontWeight: 600 }}>Active</strong>
            </span>
            <button
              onClick={handleTriggerSweeper}
              disabled={sweeperRunning}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-medium)',
                color: 'var(--text-main)',
                fontSize: '12px',
                fontWeight: 600,
                cursor: sweeperRunning ? 'wait' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <RefreshCw size={12} className={sweeperRunning ? 'animate-spin' : ''} />
              <span>{sweeperRunning ? 'Sweeping...' : 'Run Sweep Now'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function DetailRow({ label, value, mono = false, highlight = false }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', fontSize: '12px' }}>
      <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
      <span style={{
        color: highlight ? '#10b981' : 'var(--text-main)',
        fontWeight: 600,
        fontFamily: mono ? 'monospace' : 'inherit',
        textAlign: 'right',
        wordBreak: 'break-word'
      }}>
        {value}
      </span>
    </div>
  );
}
