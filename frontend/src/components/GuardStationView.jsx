import React, { useState, useEffect } from 'react';
import {
  Camera,
  CheckCircle2,
  AlertTriangle,
  QrCode,
  Search,
  Lock,
  Unlock,
  Car,
  PlusCircle
} from 'lucide-react';
import { API_BASE, checkPlateAuthorization, getCameraDetections, getCameraStreamUrl } from '../services/api';

export default function GuardStationView({
  cameras = [],
  onAllowEntry,
  onRejectEntry,
  onIssueVisitorPass,
  recentEntries = []
}) {
  const [selectedCameraId, setSelectedCameraId] = useState(() => cameras[0]?.id || '');
  const [manualInput, setManualInput] = useState('');
  const [barrierStatus, setBarrierStatus] = useState('CLOSED');
  const [actionMessage, setActionMessage] = useState('');
  const [activeSubMode, setActiveSubMode] = useState('live'); // 'live' | 'qr_scan' | 'visitor_modal'
  const [recentGateFilter, setRecentGateFilter] = useState('SELECTED'); // 'SELECTED' | 'ALL'
  const [streamError, setStreamError] = useState(false);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [activeDetection, setActiveDetection] = useState(null);

  const [visitorForm, setVisitorForm] = useState({
    driverName: '',
    hostPerson: '',
    purpose: 'Campus Visit',
    vehicleType: 'Car'
  });

  useEffect(() => {
    if (cameras.length > 0 && !cameras.some((c) => c.id === selectedCameraId)) {
      setSelectedCameraId(cameras[0].id);
      setStreamError(false);
    }
  }, [cameras, selectedCameraId]);

  const selectedCamera = cameras.find((c) => c.id === selectedCameraId) || null;

  // Poll live ANPR detections for the selected gate camera
  useEffect(() => {
    if (!selectedCameraId || !selectedCamera || selectedCamera.is_mock) return;
    let active = true;
    const pollDetections = async () => {
      try {
        const det = await getCameraDetections(selectedCameraId);
        if (!active || !det) return;
        const livePlate = det.plates?.find((p) => p.resolved) || det.recent_plates?.[0];
        const plateText = livePlate?.resolved || livePlate?.plate;
        if (plateText) {
          const auth = await checkPlateAuthorization(plateText);
          if (!active) return;
          setActiveDetection({
            plate: plateText,
            owner: auth?.owner || 'Unregistered Visitor',
            associated: auth?.department ? `${auth.role || 'Member'} • ${auth.department}` : (auth?.authorized ? 'Authorized Pass' : 'Not in Registry'),
            type: 'Vehicle',
            time: livePlate?.seen_at || new Date().toLocaleTimeString(),
            gate: selectedCamera?.name || selectedCameraId,
            status: auth?.authorized ? 'AUTHORIZED' : 'NOT_MATCHED',
            confidence: livePlate?.conf ? `${Math.round(livePlate.conf * 100)}%` : '--',
            reason: auth?.authorized ? 'Live ANPR Permit Verified' : 'Unlisted Vehicle'
          });
        }
      } catch {
        // Ignore transient polling errors
      }
    };
    pollDetections();
    const timer = setInterval(pollDetections, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [selectedCameraId, selectedCamera]);

  const handleOpenBarrier = () => {
    setBarrierStatus('OPEN');
    const plateLabel = activeDetection?.plate || 'Vehicle';
    setActionMessage(`Barrier opened for ${plateLabel}`);
    if (onAllowEntry) onAllowEntry();
    setTimeout(() => {
      setBarrierStatus('CLOSED');
      setActionMessage('');
    }, 4000);
  };

  const handleDenyEntry = () => {
    setBarrierStatus('CLOSED');
    const plateLabel = activeDetection?.plate || 'Vehicle';
    setActionMessage(`Entry denied for ${plateLabel}`);
    if (onRejectEntry) onRejectEntry();
    setTimeout(() => {
      setActionMessage('');
    }, 4000);
  };

  const handleManualPlateLookup = async (e) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    const clean = manualInput.trim().toUpperCase().replace(/\s+/g, '');
    setLookupLoading(true);
    try {
      const res = await checkPlateAuthorization(clean);
      setActiveDetection({
        plate: clean,
        owner: res?.owner || 'Unregistered',
        associated: res?.department ? `${res.role || 'Member'} • ${res.department}` : (res?.authorized ? 'Authorized Pass' : 'Not in Registry'),
        type: 'Vehicle',
        time: 'Just now',
        gate: selectedCamera?.name || 'Manual Check',
        status: res?.authorized ? 'AUTHORIZED' : 'NOT_MATCHED',
        confidence: 'Manual Lookup',
        reason: res?.authorized ? 'Active permit verified' : 'No active permit found'
      });
    } finally {
      setLookupLoading(false);
      setManualInput('');
    }
  };

  const handleCreateVisitorPass = (e) => {
    e.preventDefault();
    if (!visitorForm.driverName || !visitorForm.hostPerson) return;
    const plate = activeDetection?.plate || 'VISITOR';
    if (onIssueVisitorPass) {
      onIssueVisitorPass(plate, visitorForm);
    }
    setActionMessage(`Temporary visitor pass issued for ${plate}`);
    setActiveDetection((prev) => ({
      ...(prev || {}),
      plate,
      owner: visitorForm.driverName,
      associated: `Visitor (Host: ${visitorForm.hostPerson})`,
      status: 'AUTHORIZED',
      reason: '1-Day Temporary Pass'
    }));
    setActiveSubMode('live');
    setTimeout(() => setActionMessage(''), 4000);
  };

  const isAuthorized = activeDetection?.status === 'AUTHORIZED';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px', minWidth: 0 }}>
      {/* Top Header */}
      <div style={{
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '14px'
      }}>
        <div>
          <h2 style={{ fontSize: '22px', fontWeight: 700, color: 'var(--text-main)', margin: 0, letterSpacing: '-0.02em' }}>
            Guard Desk
          </h2>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0' }}>
            {selectedCamera ? `Active node: ${selectedCamera.name}` : 'Select a gate camera to monitor arrivals'}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div style={{
            display: 'flex',
            backgroundColor: 'var(--bg-card)',
            padding: '3px',
            borderRadius: '9px',
            border: '1px solid var(--border-subtle)'
          }}>
            <button
              onClick={() => setActiveSubMode('live')}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: '6px',
                border: 'none',
                fontSize: '12px',
                fontWeight: activeSubMode === 'live' ? 600 : 500,
                cursor: 'pointer',
                backgroundColor: activeSubMode === 'live' ? 'var(--bg-card-hover)' : 'transparent',
                color: activeSubMode === 'live' ? 'var(--text-main)' : 'var(--text-muted)'
              }}
            >
              <Camera size={13} />
              <span>Camera</span>
            </button>
            <button
              onClick={() => setActiveSubMode('qr_scan')}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                borderRadius: '6px',
                border: 'none',
                fontSize: '12px',
                fontWeight: activeSubMode === 'qr_scan' ? 600 : 500,
                cursor: 'pointer',
                backgroundColor: activeSubMode === 'qr_scan' ? 'var(--bg-card-hover)' : 'transparent',
                color: activeSubMode === 'qr_scan' ? 'var(--text-main)' : 'var(--text-muted)'
              }}
            >
              <QrCode size={13} />
              <span>QR Pass</span>
            </button>
          </div>

          <select
            value={selectedCameraId}
            onChange={(e) => {
              setSelectedCameraId(e.target.value);
              setStreamError(false);
              setActiveDetection(null);
            }}
            style={{
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              border: '1px solid var(--border-medium)',
              borderRadius: '9px',
              padding: '7px 12px',
              fontSize: '12px',
              fontWeight: 500
            }}
          >
            {cameras.length === 0 ? (
              <option value="">No Cameras Registered</option>
            ) : (
              cameras.map((cam) => (
                <option key={cam.id} value={cam.id}>
                  {cam.name} ({cam.id})
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      {actionMessage && (
        <div style={{
          padding: '12px 16px',
          borderRadius: '10px',
          backgroundColor: actionMessage.toLowerCase().includes('denied') ? 'rgba(239, 68, 68, 0.1)' : 'rgba(16, 185, 129, 0.1)',
          border: `1px solid ${actionMessage.toLowerCase().includes('denied') ? 'rgba(239, 68, 68, 0.3)' : 'rgba(16, 185, 129, 0.3)'}`,
          color: actionMessage.toLowerCase().includes('denied') ? '#ef4444' : '#10b981',
          fontSize: '13px',
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          gap: '8px'
        }}>
          <CheckCircle2 size={16} />
          <span>{actionMessage}</span>
        </div>
      )}

      {/* Main Split View: Live Camera Stream + Permit Verification */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
        gap: '20px',
        alignItems: 'start'
      }}>
        {/* Left: Live Stream & Plate Lookup */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '16px',
          border: '1px solid var(--border-subtle)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column'
        }}>
          <div style={{
            padding: '12px 18px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}>
            <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)' }}>
              {selectedCamera ? selectedCamera.name : 'Gate Camera Feed'}
            </span>
            <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
              {selectedCamera ? selectedCamera.id : 'OFFLINE'}
            </span>
          </div>

          <div style={{
            position: 'relative',
            backgroundColor: '#09090b',
            minHeight: '300px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}>
            {activeSubMode === 'qr_scan' ? (
              <div style={{ padding: '40px 24px', textAlign: 'center', color: '#94a3b8' }}>
                <QrCode size={48} style={{ margin: '0 auto 12px', color: '#3b82f6' }} />
                <div style={{ fontSize: '14px', fontWeight: 700, color: '#f8fafc', marginBottom: '4px' }}>
                  QR Pass Scanner Ready
                </div>
                <div style={{ fontSize: '12px' }}>
                  Scan resident QR pass or enter plate number below to verify access.
                </div>
              </div>
            ) : selectedCamera && !streamError ? (
              <img
                key={selectedCamera.id}
                src={getCameraStreamUrl(selectedCamera.id)}
                alt={selectedCamera.name}
                onError={() => setStreamError(true)}
                style={{ width: '100%', height: '320px', objectFit: 'cover', display: 'block' }}
              />
            ) : (
              <div style={{ padding: '40px 24px', textAlign: 'center', color: '#94a3b8' }}>
                <Camera size={40} style={{ margin: '0 auto 10px', opacity: 0.6 }} />
                <div style={{ fontSize: '14px', fontWeight: 600, color: '#e2e8f0' }}>
                  {selectedCamera ? 'Stream Offline / Standby' : 'No Camera Configured'}
                </div>
                <div style={{ fontSize: '12px', marginTop: '4px' }}>
                  {selectedCamera
                    ? `Source: ${selectedCamera.stream_url || 'Not set'}`
                    : 'Add a camera in Infrastructure & Nodes to view live video.'}
                </div>
              </div>
            )}
          </div>

          {/* Manual Plate Lookup */}
          <form
            onSubmit={handleManualPlateLookup}
            style={{
              padding: '14px 16px',
              borderTop: '1px solid var(--border-subtle)',
              display: 'flex',
              gap: '10px'
            }}
          >
            <input
              type="text"
              placeholder="Enter plate number (e.g. MP07CA1234)..."
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              style={{
                flex: 1,
                backgroundColor: 'var(--bg-card-subtle)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '8px',
                padding: '9px 12px',
                fontSize: '13px',
                fontFamily: 'monospace',
                color: 'var(--text-main)'
              }}
            />
            <button
              type="submit"
              disabled={lookupLoading}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                backgroundColor: 'var(--accent-primary)',
                color: 'var(--accent-primary-text)',
                border: 'none',
                borderRadius: '8px',
                padding: '9px 14px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              <Search size={14} />
              <span>{lookupLoading ? 'Checking...' : 'Lookup Plate'}</span>
            </button>
          </form>
        </div>

        {/* Right: Permit Verification & Barrier Controls */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '16px',
          border: '1px solid var(--border-subtle)',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{
              fontSize: '12px',
              fontWeight: 700,
              color: activeDetection ? (isAuthorized ? '#10b981' : '#f59e0b') : 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}>
              {isAuthorized ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
              <span>
                {activeDetection
                  ? (isAuthorized ? 'AUTHORIZED PERMIT' : activeDetection.status)
                  : 'WAITING FOR VEHICLE'}
              </span>
            </span>

            <span style={{
              padding: '3px 9px',
              borderRadius: '6px',
              fontSize: '11px',
              fontWeight: 700,
              backgroundColor: barrierStatus === 'OPEN' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.12)',
              color: barrierStatus === 'OPEN' ? '#10b981' : '#ef4444'
            }}>
              BARRIER: {barrierStatus}
            </span>
          </div>

          {activeDetection ? (
            <>
              <div style={{
                padding: '14px 16px',
                borderRadius: '10px',
                border: '2px solid var(--border-medium)',
                backgroundColor: 'var(--bg-card-subtle)',
                fontFamily: 'monospace',
                fontSize: '24px',
                fontWeight: 800,
                letterSpacing: '2px',
                color: 'var(--text-main)',
                textAlign: 'center'
              }}>
                {activeDetection.plate}
              </div>

              <div style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '12px',
                padding: '14px',
                borderRadius: '10px',
                backgroundColor: 'var(--bg-card-subtle)',
                fontSize: '12px'
              }}>
                <div>
                  <div style={{ color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase' }}>Owner</div>
                  <div style={{ fontWeight: 700, color: 'var(--text-main)', marginTop: '2px' }}>{activeDetection.owner}</div>
                </div>
                <div>
                  <div style={{ color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase' }}>Details</div>
                  <div style={{ fontWeight: 600, color: 'var(--text-main)', marginTop: '2px' }}>{activeDetection.associated}</div>
                </div>
                <div>
                  <div style={{ color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase' }}>Gate / Time</div>
                  <div style={{ fontWeight: 600, color: 'var(--text-main)', marginTop: '2px' }}>{activeDetection.gate} • {activeDetection.time}</div>
                </div>
                <div>
                  <div style={{ color: 'var(--text-muted)', fontSize: '10px', textTransform: 'uppercase' }}>Confidence</div>
                  <div style={{ fontWeight: 600, color: 'var(--text-main)', marginTop: '2px' }}>{activeDetection.confidence}</div>
                </div>
              </div>
            </>
          ) : (
            <div style={{
              padding: '28px 16px',
              textAlign: 'center',
              borderRadius: '10px',
              backgroundColor: 'var(--bg-card-subtle)',
              color: 'var(--text-muted)',
              fontSize: '13px'
            }}>
              <Car size={28} style={{ margin: '0 auto 8px', opacity: 0.6 }} />
              No vehicle detected yet. Enter a plate number on the left to check authorization.
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <button
              onClick={handleOpenBarrier}
              style={{
                width: '100%',
                padding: '12px 16px',
                borderRadius: '10px',
                border: 'none',
                backgroundColor: '#10b981',
                color: '#ffffff',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px'
              }}
            >
              <Unlock size={16} />
              <span>Grant Entry &amp; Raise Barrier</span>
            </button>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <button
                onClick={handleDenyEntry}
                style={{
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border: '1px solid rgba(239, 68, 68, 0.3)',
                  backgroundColor: 'rgba(239, 68, 68, 0.08)',
                  color: '#ef4444',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px'
                }}
              >
                <Lock size={14} />
                <span>Deny / Lock</span>
              </button>

              <button
                onClick={() => setActiveSubMode(activeSubMode === 'visitor_modal' ? 'live' : 'visitor_modal')}
                style={{
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border: '1px solid var(--border-subtle)',
                  backgroundColor: 'var(--bg-card-subtle)',
                  color: 'var(--text-main)',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px'
                }}
              >
                <PlusCircle size={14} />
                <span>Visitor Pass</span>
              </button>
            </div>
          </div>

          {activeSubMode === 'visitor_modal' && (
            <form
              onSubmit={handleCreateVisitorPass}
              style={{
                padding: '14px',
                borderRadius: '10px',
                backgroundColor: 'var(--bg-card-subtle)',
                border: '1px solid var(--border-subtle)',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px'
              }}
            >
              <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-main)' }}>
                Issue 1-Day Visitor Pass
              </div>
              <input
                type="text"
                placeholder="Driver Name"
                value={visitorForm.driverName}
                onChange={(e) => setVisitorForm({ ...visitorForm, driverName: e.target.value })}
                required
                style={{
                  padding: '8px 10px',
                  borderRadius: '6px',
                  border: '1px solid var(--border-subtle)',
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-main)',
                  fontSize: '12px'
                }}
              />
              <input
                type="text"
                placeholder="Host / Department"
                value={visitorForm.hostPerson}
                onChange={(e) => setVisitorForm({ ...visitorForm, hostPerson: e.target.value })}
                required
                style={{
                  padding: '8px 10px',
                  borderRadius: '6px',
                  border: '1px solid var(--border-subtle)',
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-main)',
                  fontSize: '12px'
                }}
              />
              <button
                type="submit"
                style={{
                  padding: '8px 12px',
                  borderRadius: '6px',
                  border: 'none',
                  backgroundColor: 'var(--accent-primary)',
                  color: 'var(--accent-primary-text)',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Create Pass
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Recent Gate Activity — filtered by selected gate with quick All toggle */}
      {(() => {
        const entryMatchesGate = (entry) => {
          if (!selectedCameraId) return true;
          const entryCamId = entry.camera_id || entry.entry_camera_id || entry.source_camera_id;
          const entryCamName = (entry.camera_name || entry.gate || '').toLowerCase();
          const selectedName = (selectedCamera?.name || '').toLowerCase();
          if (entryCamId && String(entryCamId) === String(selectedCameraId)) return true;
          if (selectedName && entryCamName && entryCamName === selectedName) return true;
          return false;
        };

        const filteredEntries = recentGateFilter === 'SELECTED'
          ? recentEntries.filter(entryMatchesGate)
          : recentEntries;

        const resolveCameraForEntry = (entry) => {
          const entryCamId = entry.camera_id || entry.entry_camera_id || entry.source_camera_id;
          if (entryCamId) {
            const byId = cameras.find((c) => String(c.id) === String(entryCamId));
            if (byId) return byId;
          }
          const entryCamName = (entry.camera_name || entry.gate || '').toLowerCase();
          if (entryCamName) {
            return cameras.find((c) => (c.name || '').toLowerCase() === entryCamName) || null;
          }
          return null;
        };

        return recentEntries.length > 0 && (
          <div style={{
            backgroundColor: 'var(--bg-card)',
            borderRadius: '14px',
            border: '1px solid var(--border-subtle)',
            padding: '16px 20px'
          }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '10px',
              marginBottom: '12px'
            }}>
              <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-main)' }}>
                Recent Gate Detections
                <span style={{ fontWeight: 400, color: 'var(--text-muted)', fontSize: '12px', marginLeft: '8px' }}>
                  {recentGateFilter === 'SELECTED' && selectedCamera
                    ? `· ${selectedCamera.name} (${filteredEntries.length})`
                    : `· All Gates (${filteredEntries.length})`}
                </span>
              </div>

              <div style={{
                display: 'inline-flex',
                backgroundColor: 'var(--bg-surface)',
                padding: '2px',
                borderRadius: '8px',
                border: '1px solid var(--border-subtle)'
              }}>
                <button
                  type="button"
                  onClick={() => setRecentGateFilter('SELECTED')}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    border: 'none',
                    fontSize: '11px',
                    fontWeight: recentGateFilter === 'SELECTED' ? 600 : 500,
                    cursor: 'pointer',
                    backgroundColor: recentGateFilter === 'SELECTED' ? 'var(--bg-card)' : 'transparent',
                    color: recentGateFilter === 'SELECTED' ? 'var(--text-main)' : 'var(--text-muted)'
                  }}
                >
                  {selectedCamera ? selectedCamera.name : 'Current Gate'}
                </button>
                <button
                  type="button"
                  onClick={() => setRecentGateFilter('ALL')}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    border: 'none',
                    fontSize: '11px',
                    fontWeight: recentGateFilter === 'ALL' ? 600 : 500,
                    cursor: 'pointer',
                    backgroundColor: recentGateFilter === 'ALL' ? 'var(--bg-card)' : 'transparent',
                    color: recentGateFilter === 'ALL' ? 'var(--text-main)' : 'var(--text-muted)'
                  }}
                >
                  All Gates
                </button>
              </div>
            </div>

            {filteredEntries.length === 0 ? (
              <div style={{
                padding: '16px',
                borderRadius: '10px',
                border: '1px dashed var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                fontSize: '12px',
                color: 'var(--text-muted)',
                textAlign: 'center'
              }}>
                No recent detections recorded for <strong style={{ color: 'var(--text-main)' }}>{selectedCamera?.name || 'this gate'}</strong> yet.
              </div>
            ) : (
              <div style={{ display: 'flex', gap: '10px', overflowX: 'auto', paddingBottom: '4px' }}>
                {filteredEntries.slice(0, 10).map((entry, idx) => {
                  const matchedCam = resolveCameraForEntry(entry);
                  return (
                    <button
                      key={entry.id || idx}
                      onClick={() => {
                        if (matchedCam && matchedCam.id !== selectedCameraId) {
                          setSelectedCameraId(matchedCam.id);
                          setStreamError(false);
                        }
                        setActiveDetection({
                          plate: entry.plate_number || 'UNKNOWN',
                          owner: entry.owner_name || 'Registered Member',
                          associated: entry.associated_person || 'Campus Record',
                          type: entry.vehicle_type || 'Car',
                          time: entry.first_seen_at ? new Date(entry.first_seen_at).toLocaleTimeString() : 'Recent',
                          gate: entry.camera_name || matchedCam?.name || 'Gate Camera',
                          status: entry.entry_status || 'AUTHORIZED',
                          confidence: entry.confidence ? `${Math.round(entry.confidence * 100)}%` : '--',
                          reason: entry.review_reason || ''
                        });
                      }}
                      style={{
                        padding: '10px 14px',
                        borderRadius: '10px',
                        border: '1px solid var(--border-subtle)',
                        backgroundColor: 'var(--bg-card-subtle)',
                        textAlign: 'left',
                        cursor: 'pointer',
                        minWidth: '155px',
                        flexShrink: 0
                      }}
                    >
                      <div style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: '13px', color: 'var(--text-main)' }}>
                        {entry.plate_number || 'UNKNOWN'}
                      </div>
                      <div style={{ fontSize: '11px', color: entry.entry_status === 'AUTHORIZED' ? '#10b981' : '#f59e0b', fontWeight: 600, marginTop: '2px' }}>
                        {entry.entry_status || 'OBSERVED'}
                      </div>
                      {recentGateFilter === 'ALL' && (
                        <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '2px' }}>
                          {entry.camera_name || matchedCam?.name || 'Gate'}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}
