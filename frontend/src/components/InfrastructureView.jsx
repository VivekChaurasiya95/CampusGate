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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '22px' }}>
      {/* Top Header & Quick Action */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '14px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              backgroundColor: 'rgba(59, 130, 246, 0.15)',
              border: '1px solid rgba(59, 130, 246, 0.3)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#3b82f6'
            }}>
              <Server size={20} />
            </div>
            <div>
              <h2 style={{ fontSize: '22px', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                Infrastructure &amp; Edge Nodes
              </h2>
              <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: 0 }}>
                Hardware topology, RTSP/IP camera telemetry, latency diagnostics, and ANPR pipeline parameters
              </p>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            onClick={fetchTelemetry}
            disabled={loadingTelemetry}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '10px',
              padding: '9px 14px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: loadingTelemetry ? 'wait' : 'pointer'
            }}
          >
            <RefreshCw size={14} className={loadingTelemetry ? 'animate-spin' : ''} />
            <span>Refresh Telemetry</span>
          </button>

          {onLoadDemoCameras && cameras.length === 0 && (
            <button
              onClick={onLoadDemoCameras}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                backgroundColor: 'var(--bg-card-subtle)',
                color: 'var(--accent-primary)',
                border: '1px solid var(--border-medium)',
                borderRadius: '10px',
                padding: '9px 16px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              <Sparkles size={15} />
              <span>Load Default Gate Nodes</span>
            </button>
          )}

          <button
            onClick={onAddCameraClick}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--accent-primary-text)',
              border: 'none',
              borderRadius: '10px',
              padding: '9px 16px',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
              boxShadow: 'var(--shadow-elevated)'
            }}
          >
            <Plus size={16} />
            <span>Configure Camera Node</span>
          </button>
        </div>
      </div>

      {/* Cluster Status Telemetry Row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          padding: '16px 18px',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          gap: '14px'
        }}>
          <div style={{
            width: '44px',
            height: '44px',
            borderRadius: '10px',
            backgroundColor: 'rgba(16, 185, 129, 0.12)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#10b981'
          }}>
            <Camera size={22} />
          </div>
          <div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>
              Active Camera Nodes
            </div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: 'var(--text-main)', marginTop: '2px' }}>
              {cameras.length} Ingestion Nodes
            </div>
            <div style={{ fontSize: '11px', color: '#10b981', fontWeight: 600 }}>
              ● {activeStreamsCount} live grabber{activeStreamsCount === 1 ? '' : 's'} • {pipelineInfo ? `${pipelineInfo.total_topology_routes} routes` : 'synced'}
            </div>
          </div>
        </div>

        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          padding: '16px 18px',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          gap: '14px'
        }}>
          <div style={{
            width: '44px',
            height: '44px',
            borderRadius: '10px',
            backgroundColor: 'rgba(59, 130, 246, 0.12)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#3b82f6'
          }}>
            <Cpu size={22} />
          </div>
          <div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>
              Edge Vision Engine
            </div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: 'var(--text-main)', marginTop: '2px' }}>
              YOLOv11 ({pipelineInfo?.weights_file || 'best.pt'})
            </div>
            <div style={{ fontSize: '11px', color: '#3b82f6', fontWeight: 600 }}>
              {avgLatency ? `${avgLatency}ms Avg Probe Latency` : `Conf >= ${pipelineInfo?.detection_conf_threshold ?? 0.35}`}
            </div>
          </div>
        </div>

        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          padding: '16px 18px',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          gap: '14px'
        }}>
          <div style={{
            width: '44px',
            height: '44px',
            borderRadius: '10px',
            backgroundColor: 'rgba(139, 92, 246, 0.12)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#8b5cf6'
          }}>
            <HardDrive size={22} />
          </div>
          <div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>
              Ingress Ledger DB
            </div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: 'var(--text-main)', marginTop: '2px' }}>
              {pipelineInfo?.database_backend || 'SQLite / PostgreSQL'}
            </div>
            <div style={{ fontSize: '11px', color: '#10b981', fontWeight: 600 }}>
              Crop TTL {pipelineInfo?.crop_retention_hours ?? 24}h • Env: {pipelineInfo?.environment || 'dev'}
            </div>
          </div>
        </div>

        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          padding: '16px 18px',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          gap: '14px'
        }}>
          <div style={{
            width: '44px',
            height: '44px',
            borderRadius: '10px',
            backgroundColor: 'rgba(245, 158, 11, 0.12)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#f59e0b'
          }}>
            <Clock size={22} />
          </div>
          <div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>
              Housekeeping Sweeper
            </div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: 'var(--text-main)', marginTop: '2px' }}>
              60s Daemon Loop
            </div>
            <div style={{ fontSize: '11px', color: '#10b981', fontWeight: 600 }}>
              Autonomous Ingress Reconciliation
            </div>
          </div>
        </div>
      </div>

      {/* Main Table: Registered Surveillance & Ingestion Nodes */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        borderRadius: '16px',
        border: '1px solid var(--border-subtle)',
        overflow: 'hidden'
      }}>
        <div style={{
          padding: '18px 22px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px'
        }}>
          <div>
            <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Connected Camera Nodes &amp; Video Ingestion Endpoints
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '2px 0 0' }}>
              Click any node row to inspect stream latency, grabber health, ANPR thresholds, and topology links
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            {cameras.length > 0 && (
              <button
                onClick={handlePingAll}
                disabled={pingingAll}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  backgroundColor: 'var(--bg-card-subtle)',
                  color: 'var(--text-main)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: '8px',
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: pingingAll ? 'wait' : 'pointer'
                }}
              >
                {pingingAll ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />}
                <span>{pingingAll ? 'Probing All...' : 'Probe All Nodes'}</span>
              </button>
            )}
            <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
              {avgLatency ? `Avg Latency: ${avgLatency}ms` : 'Click Ping to measure latency'}
            </span>
          </div>
        </div>

        {cameras.length === 0 ? (
          <div style={{ padding: '48px 24px', textAlign: 'center' }}>
            <Camera size={36} color="var(--text-muted)" style={{ margin: '0 auto 12px' }} />
            <h4 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-main)', margin: '0 0 6px' }}>
              No Camera Nodes Registered
            </h4>
            <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: '0 0 18px', maxWidth: '420px', marginLeft: 'auto', marginRight: 'auto' }}>
              Add CCTV RTSP streams or network IP cameras to start multi-gate ANPR monitoring and virtual line crossing.
            </p>
            <button
              onClick={onAddCameraClick}
              style={{
                backgroundColor: 'var(--accent-primary)',
                color: 'var(--accent-primary-text)',
                border: 'none',
                borderRadius: '8px',
                padding: '9px 18px',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              Configure First Node
            </button>
          </div>
        ) : (
          <div style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: '420px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bg-card-subtle)' }}>
                <tr style={{ backgroundColor: 'var(--bg-card-subtle)', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-secondary)', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                  <th style={{ padding: '12px 16px', width: '32px' }}></th>
                  <th style={{ padding: '12px 16px' }}>Node Name &amp; Identifier</th>
                  <th style={{ padding: '12px 16px' }}>Protocol &amp; Stream URL</th>
                  <th style={{ padding: '12px 16px' }}>Role</th>
                  <th style={{ padding: '12px 16px' }}>Resolution &amp; FPS</th>
                  <th style={{ padding: '12px 16px' }}>Observations</th>
                  <th style={{ padding: '12px 16px' }}>Status / Latency</th>
                  <th style={{ padding: '12px 16px', textAlign: 'right' }}>Actions</th>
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

                        <td style={{ padding: '14px 16px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '3px', flexWrap: 'wrap' }}>
                            <span style={{
                              padding: '2px 6px',
                              borderRadius: '4px',
                              fontSize: '10px',
                              fontWeight: 800,
                              backgroundColor: isRTSP ? 'rgba(59, 130, 246, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                              color: isRTSP ? '#3b82f6' : '#10b981'
                            }}>
                              {t.protocol || (isRTSP ? 'RTSP' : 'HTTP/IP')}
                            </span>
                            {isRTSP && (
                              <span style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                padding: '2px 6px',
                                borderRadius: '4px',
                                fontSize: '10px',
                                fontWeight: 700,
                                backgroundColor: isPublicRtsp ? 'rgba(16, 185, 129, 0.12)' : 'rgba(245, 158, 11, 0.12)',
                                color: isPublicRtsp ? '#10b981' : '#f59e0b'
                              }}>
                                {isPublicRtsp ? <Globe size={10} /> : <Lock size={10} />}
                                {isPublicRtsp ? 'PUBLIC (NO AUTH)' : 'AUTH'}
                              </span>
                            )}
                          </div>
                          <span style={{ fontSize: '11px', fontFamily: 'monospace', color: 'var(--text-secondary)', wordBreak: 'break-all' }}>
                            {streamUrl}
                          </span>
                        </td>

                        <td style={{ padding: '14px 16px' }}>
                          <span style={{
                            backgroundColor: 'var(--bg-card-subtle)',
                            padding: '3px 8px',
                            borderRadius: '6px',
                            fontSize: '11px',
                            fontWeight: 600,
                            color: 'var(--text-main)',
                            border: '1px solid var(--border-subtle)'
                          }}>
                            {t.physical_role || cam.physical_role || cam.role || 'ENTRY'}
                          </span>
                        </td>

                        <td style={{ padding: '14px 16px' }}>
                          <div style={{ color: 'var(--text-main)', fontWeight: 600 }}>{effectiveResolution}</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                            {effectiveFps} FPS • {t.grabber_type || 'Standby'}
                          </div>
                        </td>

                        <td style={{ padding: '14px 16px' }}>
                          <div style={{ color: 'var(--text-main)', fontWeight: 700 }}>{obsCount} obs</div>
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{entryCount} entries</div>
                        </td>

                        <td style={{ padding: '14px 16px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{
                              width: '8px',
                              height: '8px',
                              borderRadius: '50%',
                              backgroundColor: isPinging ? '#f59e0b' : statusColor,
                              boxShadow: `0 0 6px ${isPinging ? '#f59e0b' : statusColor}`
                            }} />
                            <span style={{ fontSize: '12px', fontWeight: 600, color: isPinging ? '#f59e0b' : statusColor }}>
                              {isPinging ? 'PROBING...' : statusLabel}
                            </span>
                          </div>
                          {ping?.checkedAt && (
                            <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>
                              Checked {ping.checkedAt}
                            </div>
                          )}
                        </td>

                        <td style={{ padding: '14px 16px', textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                            <button
                              onClick={() => toggleExpand(cam.id)}
                              style={{
                                background: 'none',
                                border: '1px solid var(--border-subtle)',
                                borderRadius: '6px',
                                padding: '5px 8px',
                                color: 'var(--text-secondary)',
                                fontSize: '11px',
                                fontWeight: 600,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}
                              title="Inspect Detailed Node Parameters"
                            >
                              <Eye size={12} />
                              <span>Details</span>
                            </button>

                            <button
                              onClick={() => handlePingNode(cam)}
                              disabled={isPinging}
                              style={{
                                background: 'none',
                                border: '1px solid var(--border-subtle)',
                                borderRadius: '6px',
                                padding: '5px 8px',
                                color: 'var(--text-secondary)',
                                fontSize: '11px',
                                fontWeight: 600,
                                cursor: isPinging ? 'wait' : 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}
                              title="Probe Live Stream & Measure Latency"
                            >
                              {isPinging ? <Loader2 size={12} className="animate-spin" /> : <Activity size={12} />}
                              <span>Ping</span>
                            </button>

                            {onDeleteCamera && (
                              <button
                                onClick={() => onDeleteCamera(cam.id)}
                                style={{
                                  background: 'none',
                                  border: '1px solid rgba(239, 68, 68, 0.3)',
                                  borderRadius: '6px',
                                  padding: '5px 8px',
                                  color: '#ef4444',
                                  cursor: 'pointer'
                                }}
                                title="Delete Node"
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Expanded Detailed Camera Inspector */}
                      {isExpanded && (
                        <tr style={{ borderBottom: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
                          <td colSpan={8} style={{ padding: '0 18px 18px 44px' }}>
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

      {/* Grid: AI Inference Pipeline & Housekeeping Maintenance */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '16px' }}>
        {/* Card 1: Edge AI Inference Engine */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '16px',
          border: '1px solid var(--border-subtle)',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              backgroundColor: 'rgba(59, 130, 246, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#3b82f6'
            }}>
              <Zap size={18} />
            </div>
            <div>
              <h4 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                Vision AI Pipeline Engine
              </h4>
              <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: 0 }}>
                YOLOv11 vehicle/plate detector &amp; dual-tier EasyOCR / YOLO character reader
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 10px', backgroundColor: 'var(--bg-card-subtle)', borderRadius: '8px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Model Weights File</span>
              <span style={{ fontWeight: 700, color: 'var(--text-main)', fontFamily: 'monospace' }}>
                {pipelineInfo?.weights_file || 'best.pt'} ({pipelineInfo?.weights_present === false ? 'Missing' : 'Loaded'})
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 10px', backgroundColor: 'var(--bg-card-subtle)', borderRadius: '8px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Detection Confidence Threshold</span>
              <span style={{ fontWeight: 700, color: '#10b981', fontFamily: 'monospace' }}>
                &gt;= {pipelineInfo?.detection_conf_threshold ?? 0.35}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 10px', backgroundColor: 'var(--bg-card-subtle)', borderRadius: '8px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Plate Quality Min Score</span>
              <span style={{ fontWeight: 700, color: '#10b981', fontFamily: 'monospace' }}>
                &gt;= {pipelineInfo?.plate_quality_min_score ?? 0.40}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 10px', backgroundColor: 'var(--bg-card-subtle)', borderRadius: '8px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Motion Vector Pre-filter</span>
              <span style={{ fontWeight: 700, color: '#10b981' }}>ACTIVE (Skips static background)</span>
            </div>
          </div>
        </div>

        {/* Card 2: Autonomous Sweeper & Database Housekeeping */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '16px',
          border: '1px solid var(--border-subtle)',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              backgroundColor: 'rgba(245, 158, 11, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#f59e0b'
            }}>
              <RefreshCw size={18} />
            </div>
            <div>
              <h4 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                Housekeeping Sweeper &amp; Maintenance
              </h4>
              <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: 0 }}>
                Background worker reconciling open vehicle passes &amp; memory buffers
              </p>
            </div>
          </div>

          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            The sweeper runs an automated 60-second loop. It expires stale cross-camera handoffs into human review, keeps crop retention within the {pipelineInfo?.crop_retention_hours ?? 24}h TTL policy, and prevents memory leaks.
          </div>

          {sweeperMessage && (
            <div style={{
              padding: '8px 12px',
              backgroundColor: 'rgba(16, 185, 129, 0.1)',
              border: '1px solid rgba(16, 185, 129, 0.3)',
              borderRadius: '8px',
              fontSize: '11px',
              color: '#10b981',
              fontWeight: 600
            }}>
              {sweeperMessage}
            </div>
          )}

          <div style={{ display: 'flex', gap: '10px', marginTop: 'auto' }}>
            <button
              onClick={handleTriggerSweeper}
              disabled={sweeperRunning}
              style={{
                flex: 1,
                padding: '9px 14px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-card-subtle)',
                border: '1px solid var(--border-medium)',
                color: 'var(--text-main)',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px'
              }}
            >
              <RefreshCw size={13} className={sweeperRunning ? 'animate-spin' : ''} />
              <span>{sweeperRunning ? 'Sweeping...' : 'Trigger Sweeper Cycle Now'}</span>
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
