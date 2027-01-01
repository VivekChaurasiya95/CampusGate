import React, { useState, useRef, useEffect } from 'react';
import {
  Video,
  Map,
  Plus,
  Maximize2,
  RefreshCw,
  Sliders,
  CheckCircle2,
  AlertTriangle,
  Camera,
  Navigation,
  ArrowRight,
  GitBranch,
  ShieldCheck,
  Activity,
  Trash2,
  Layers,
  Sparkles
} from 'lucide-react';
import { API_BASE, getCameraDetections, getCameraStreamUrl, getHandoffs, scanFrame } from '../services/api';

export default function LiveMonitoringView({
  cameras = [],
  onAddCameraClick,
  onDeleteCamera,
  onLoadDemoCameras,
  onSelectVehicle
}) {
  const [subView, setSubView] = useState('ALL'); // 'ALL', 'CAMERAS', 'TOPOLOGY'
  const [streamReloadKeys, setStreamReloadKeys] = useState({});
  const [cameraDetections, setCameraDetections] = useState({});

  useEffect(() => {
    if (!cameras || cameras.length === 0) return;
    let active = true;
    const poll = async () => {
      if (document.hidden) return;
      const activeCams = cameras.filter((c) => c.is_active !== false && !c.is_mock);
      if (activeCams.length === 0) return;
      const results = await Promise.all(
        activeCams.map(async (c) => {
          try {
            const d = await getCameraDetections(c.id);
            return [c.id, d];
          } catch {
            return [c.id, null];
          }
        })
      );
      if (!active) return;
      const map = {};
      results.forEach(([id, d]) => {
        if (d) map[id] = d;
      });
      setCameraDetections(map);
    };
    poll();
    const timer = setInterval(poll, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [cameras]);
  const [isWebcamActive, setIsWebcamActive] = useState(false);
  const [webcamError, setWebcamError] = useState(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const startWebcam = async () => {
    try {
      setWebcamError(null);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      streamRef.current = stream;
      setIsWebcamActive(true);
    } catch (err) {
      console.error("Camera access error:", err);
      if (err.name === 'NotReadableError' || err.message?.includes('Device in use')) {
        setWebcamError("Camera is currently in use by another application (e.g., test_webcam.py running in your terminal). Please stop it by pressing 'q' in that window, then click Test Laptop Cam again.");
      } else if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setWebcamError("Camera permission was denied in your browser. Please click the camera/lock icon in your browser address bar to allow camera access.");
      } else {
        setWebcamError(err.message || "Failed to access laptop webcam. Please ensure camera permission is granted in browser.");
      }
    }
  };

  const stopWebcam = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsWebcamActive(false);
  };

  // Connect stream to video element whenever active
  useEffect(() => {
    if (isWebcamActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [isWebcamActive]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
      }
    };
  }, []);

  const [webcamPlates, setWebcamPlates] = useState([]);
  const [webcamScanStatus, setWebcamScanStatus] = useState('idle');

  // Periodically send laptop webcam snapshots to backend ANPR engine
  useEffect(() => {
    if (!isWebcamActive) {
      setWebcamPlates([]);
      setWebcamScanStatus('idle');
      return;
    }
    let active = true;
    let busy = false;
    const canvas = document.createElement('canvas');

    const scanCurrentFrame = () => {
      if (!active || busy || document.hidden) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth) return;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      busy = true;
      setWebcamScanStatus('scanning');
      canvas.toBlob(async (blob) => {
        try {
          if (blob && active) {
            const res = await scanFrame(blob);
            if (active && Array.isArray(res?.detected_plates)) {
              setWebcamPlates(res.detected_plates);
              setWebcamScanStatus('ok');
            }
          }
        } catch {
          if (active) setWebcamScanStatus('error');
        } finally {
          busy = false;
        }
      }, 'image/jpeg', 0.8);
    };

    const timer = setInterval(scanCurrentFrame, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isWebcamActive]);

  const hasCameras = (cameras && cameras.length > 0) || isWebcamActive;

  const [simulatedHandoff, setSimulatedHandoff] = useState([]);

  useEffect(() => {
    let active = true;
    const loadHandoffs = async () => {
      const rows = await getHandoffs(20);
      if (!active || !Array.isArray(rows)) return;
      setSimulatedHandoff(
        rows.map((h) => ({
          id: h.id,
          sourceCam: h.source_camera_id,
          destCam: h.matched_camera_id || h.candidate_camera_ids || 'Pending',
          plate: h.entry_event_id ? h.entry_event_id.slice(0, 8).toUpperCase() : 'UNRESOLVED',
          status: h.status === 'MATCHED' ? 'RECONCILED' : h.status,
          timeDelta: h.window_end && h.window_start ? `${Math.round((new Date(h.window_end) - new Date(h.window_start)) / 1000)}s window` : '--',
          confidence: h.status === 'MATCHED' ? 0.95 : 0.0,
          reason: h.resolution_reason || 'Awaiting downstream camera observation'
        }))
      );
    };
    loadHandoffs();
    const timer = setInterval(loadHandoffs, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header Bar */}
      <div style={{
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '16px'
      }}>
        <div>
          <h2 style={{ fontSize: '24px', fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--text-main)', margin: 0 }}>
            Cameras
          </h2>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '6px' }}>
            Live RTSP camera wall, virtual entry gates, and cross-camera handoff monitoring.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {/* Sub-view toggle */}
          <div style={{
            display: 'flex',
            backgroundColor: 'var(--bg-card)',
            padding: '3px',
            borderRadius: '9px',
            border: '1px solid var(--border-subtle)'
          }}>
            <button
              onClick={() => setSubView('ALL')}
              style={{
                padding: '6px 12px',
                borderRadius: '6px',
                border: 'none',
                fontSize: '12px',
                fontWeight: subView === 'ALL' ? 600 : 500,
                cursor: 'pointer',
                backgroundColor: subView === 'ALL' ? 'var(--bg-card-hover)' : 'transparent',
                color: subView === 'ALL' ? 'var(--text-main)' : 'var(--text-muted)'
              }}
            >
              All
            </button>
            <button
              onClick={() => setSubView('CAMERAS')}
              style={{
                padding: '6px 12px',
                borderRadius: '6px',
                border: 'none',
                fontSize: '12px',
                fontWeight: subView === 'CAMERAS' ? 600 : 500,
                cursor: 'pointer',
                backgroundColor: subView === 'CAMERAS' ? 'var(--bg-card-hover)' : 'transparent',
                color: subView === 'CAMERAS' ? 'var(--text-main)' : 'var(--text-muted)'
              }}
            >
              Matrix
            </button>
            <button
              onClick={() => setSubView('TOPOLOGY')}
              style={{
                padding: '6px 12px',
                borderRadius: '6px',
                border: 'none',
                fontSize: '12px',
                fontWeight: subView === 'TOPOLOGY' ? 600 : 500,
                cursor: 'pointer',
                backgroundColor: subView === 'TOPOLOGY' ? 'var(--bg-card-hover)' : 'transparent',
                color: subView === 'TOPOLOGY' ? 'var(--text-main)' : 'var(--text-muted)'
              }}
            >
              Topology
            </button>
          </div>

          <button
            onClick={isWebcamActive ? stopWebcam : startWebcam}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              backgroundColor: isWebcamActive ? 'var(--color-crimson-bg)' : 'var(--bg-card)',
              color: isWebcamActive ? 'var(--color-crimson)' : 'var(--text-main)',
              border: `1px solid ${isWebcamActive ? 'var(--color-crimson-border)' : 'var(--border-medium)'}`,
              padding: '7px 13px',
              borderRadius: '9px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            <Camera size={14} />
            <span>{isWebcamActive ? 'Stop Laptop Cam' : 'Laptop Cam'}</span>
          </button>

          <button
            onClick={onAddCameraClick}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--accent-primary-text)',
              padding: '7px 14px',
              borderRadius: '9px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            <Plus size={15} />
            <span>Add Camera</span>
          </button>
        </div>
      </div>

      {/* Webcam Error Banner if permission denied */}
      {webcamError && (
        <div style={{
          backgroundColor: 'rgba(239, 68, 68, 0.12)',
          border: '1px solid rgba(239, 68, 68, 0.3)',
          borderRadius: '10px',
          padding: '12px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          color: '#fca5a5',
          fontSize: '13px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <AlertTriangle size={18} color="#ef4444" />
            <span><strong>Webcam Error:</strong> {webcamError}</span>
          </div>
          <button
            onClick={() => setWebcamError(null)}
            style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '12px' }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Part 1: Live Camera Streams Matrix or Empty State */}
      {(subView === 'ALL' || subView === 'CAMERAS') && (
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '16px',
          padding: '22px',
          border: '1px solid var(--border-subtle)'
        }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '18px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Video size={16} color="var(--text-secondary)" />
              <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                Live Feeds ({cameras.length + (isWebcamActive ? 1 : 0)})
              </h3>
            </div>
            {hasCameras ? (
              <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500 }}>
                ● {cameras.length + (isWebcamActive ? 1 : 0)} active stream{cameras.length + (isWebcamActive ? 1 : 0) === 1 ? '' : 's'}
              </span>
            ) : (
              <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500 }}>
                ○ No cameras configured
              </span>
            )}
          </div>

          {/* If NO cameras are configured and webcam is not active, display the required clean empty state */}
          {!hasCameras ? (
            <div style={{
              backgroundColor: 'var(--bg-card-subtle)',
              borderRadius: '14px',
              border: '2px dashed var(--border-medium)',
              padding: '50px 24px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: '340px'
            }}>
              <div style={{
                width: '64px',
                height: '64px',
                borderRadius: '50%',
                backgroundColor: 'rgba(59, 130, 246, 0.12)',
                border: '1px solid rgba(59, 130, 246, 0.25)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#3b82f6',
                marginBottom: '16px'
              }}>
                <Camera size={30} />
              </div>

              <h4 style={{ fontSize: '18px', fontWeight: 700, color: 'var(--text-main)', margin: '0 0 6px' }}>
                No camera feed configured
              </h4>
              <p style={{
                fontSize: '13px',
                color: 'var(--text-secondary)',
                maxWidth: '440px',
                margin: '0 auto 24px',
                lineHeight: 1.5
              }}>
                There are currently no active RTSP surveillance camera feeds configured. You can instantly test ANPR scanning with your <strong>laptop camera</strong> or add campus gate cameras.
              </p>

              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', justifyContent: 'center' }}>
                <button
                  onClick={startWebcam}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    backgroundColor: '#059669',
                    color: 'var(--accent-primary-text)',
                    borderRadius: '10px',
                    padding: '11px 20px',
                    fontSize: '13px',
                    fontWeight: 600,
                    boxShadow: '0 4px 14px rgba(5, 150, 105, 0.4)'
                  }}
                >
                  <Camera size={16} />
                  <span>Test With Laptop Webcam</span>
                </button>

                <button
                  onClick={onAddCameraClick}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    backgroundColor: 'var(--accent-primary)',
                    color: 'var(--accent-primary-text)',
                    borderRadius: '10px',
                    padding: '11px 22px',
                    fontSize: '13px',
                    fontWeight: 600,
                    boxShadow: 'var(--shadow-elevated)'
                  }}
                >
                  <Plus size={16} />
                  <span>Add Camera for Configuration</span>
                </button>

                {onLoadDemoCameras && (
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
                      padding: '11px 18px',
                      fontSize: '13px',
                      fontWeight: 600
                    }}
                  >
                    <Sparkles size={15} />
                    <span>Quick Load Demo Cameras</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            /* Configured Camera Grid with Realistic High-Tech CCTV Monitor Display */
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, 1fr)',
              gap: '16px'
            }}>
              {/* Laptop Webcam Card (when active) */}
              {isWebcamActive && (
                <div
                  style={{
                    backgroundColor: 'var(--bg-card-subtle)',
                    borderRadius: '12px',
                    border: '2px solid rgba(16, 185, 129, 0.6)',
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    boxShadow: '0 0 24px rgba(16, 185, 129, 0.18)'
                  }}
                >
                  {/* Camera Top Info Bar */}
                  <div style={{
                    padding: '10px 14px',
                    backgroundColor: 'var(--bg-card-subtle)',
                    borderBottom: '1px solid var(--border-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{
                        width: '8px',
                        height: '8px',
                        borderRadius: '50%',
                        backgroundColor: '#ef4444',
                        boxShadow: '0 0 8px #ef4444'
                      }} />
                      <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)' }}>
                        Laptop Built-in Webcam
                      </span>
                      <span style={{
                        backgroundColor: 'rgba(16, 185, 129, 0.2)',
                        color: '#34d399',
                        fontSize: '10px',
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: '4px',
                        border: '1px solid rgba(16, 185, 129, 0.4)'
                      }}>
                        LOCAL SENSOR TEST
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <span style={{ fontSize: '11px', color: '#10b981', fontFamily: 'monospace', fontWeight: 600 }}>
                        30 FPS • 720p HD
                      </span>
                      <button
                        onClick={stopWebcam}
                        style={{
                          backgroundColor: 'rgba(239, 68, 68, 0.2)',
                          color: '#ef4444',
                          border: 'none',
                          borderRadius: '4px',
                          padding: '3px 8px',
                          fontSize: '11px',
                          cursor: 'pointer',
                          fontWeight: 600
                        }}
                        title="Disconnect Laptop Cam"
                      >
                        Stop
                      </button>
                    </div>
                  </div>

                  {/* CCTV Viewport for Laptop Webcam */}
                  <div style={{
                    position: 'relative',
                    width: '100%',
                    aspectRatio: '16/9',
                    backgroundColor: 'var(--bg-base)',
                    overflow: 'hidden'
                  }}>
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover'
                      }}
                    />

                    {/* LIVE BADGE */}
                    <div style={{
                      position: 'absolute',
                      top: '10px',
                      right: '10px',
                      backgroundColor: 'rgba(239, 68, 68, 0.9)',
                      padding: '3px 8px',
                      borderRadius: '4px',
                      color: 'var(--accent-primary-text)',
                      fontSize: '9px',
                      fontWeight: 800,
                      letterSpacing: '0.4px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      zIndex: 3
                    }}>
                      <span style={{ width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#fff' }} />
                      LIVE WEBCAM
                    </div>

                    {/* Live Backend ANPR Badges for Laptop Webcam */}
                    {webcamPlates.length > 0 && (
                      <div style={{
                        position: 'absolute',
                        top: '10px',
                        left: '10px',
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: '4px',
                        zIndex: 4,
                        maxWidth: '72%'
                      }}>
                        {webcamPlates.slice(0, 3).map((p, idx) => (
                          <span
                            key={idx}
                            style={{
                              backgroundColor: p.is_valid ? 'rgba(16, 185, 129, 0.92)' : 'rgba(245, 158, 11, 0.92)',
                              color: '#000',
                              fontSize: '10px',
                              fontWeight: 800,
                              fontFamily: 'var(--font-mono)',
                              padding: '2px 6px',
                              borderRadius: '4px'
                            }}
                          >
                            {p.plate} • {Math.round((p.conf || 0) * 100)}%
                          </span>
                        ))}
                      </div>
                    )}

                    {/* ANPR Scan Target Box */}
                    <div style={{
                      position: 'absolute',
                      top: '18%',
                      left: '20%',
                      right: '20%',
                      bottom: '26%',
                      border: '2px dashed rgba(56, 189, 248, 0.7)',
                      borderRadius: '8px',
                      pointerEvents: 'none',
                      display: 'flex',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      padding: '6px',
                      zIndex: 2
                    }}>
                      <span style={{
                        backgroundColor: 'rgba(15, 23, 42, 0.85)',
                        color: 'var(--accent-primary)',
                        fontSize: '9px',
                        fontFamily: 'monospace',
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: '4px',
                        border: '1px solid var(--border-medium)'
                      }}>
                        ANPR SCAN TARGET
                      </span>
                      <span style={{
                        backgroundColor: 'rgba(15, 23, 42, 0.85)',
                        color: '#10b981',
                        fontSize: '9px',
                        fontFamily: 'monospace',
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: '4px'
                      }}>
                        HOLD NUMBER PLATE HERE
                      </span>
                    </div>

                    {/* Virtual Entry Tripwire Line */}
                    <div style={{
                      position: 'absolute',
                      bottom: '16%',
                      left: '5%',
                      right: '5%',
                      height: '2px',
                      backgroundColor: '#10b981',
                      boxShadow: '0 0 10px #10b981',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      pointerEvents: 'none',
                      zIndex: 3
                    }}>
                      <span style={{
                        backgroundColor: '#064e3b',
                        color: '#6ee7b7',
                        fontSize: '9px',
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: '3px'
                      }}>
                        VIRTUAL GATE SENSOR
                      </span>
                      <span style={{
                        backgroundColor: '#064e3b',
                        color: '#6ee7b7',
                        fontSize: '9px',
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: '3px'
                      }}>
                        CROSSING ARMED
                      </span>
                    </div>

                    {/* Camera Footer Tag */}
                    <div style={{
                      position: 'absolute',
                      bottom: '6px',
                      left: '10px',
                      right: '10px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      pointerEvents: 'none',
                      zIndex: 3
                    }}>
                      <span style={{
                        backgroundColor: 'rgba(0,0,0,0.7)',
                        padding: '2px 6px',
                        borderRadius: '4px',
                        fontSize: '10px',
                        color: 'var(--text-secondary)',
                        fontFamily: 'monospace'
                      }}>
                        STREAM: LOCAL_MEDIA_TRACK_0
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {cameras.map((cam, idx) => (
                <div
                  key={cam.id || idx}
                  style={{
                    backgroundColor: 'var(--bg-card-subtle)',
                    borderRadius: '12px',
                    border: '1px solid var(--border-subtle)',
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column'
                  }}
                >
                  {/* Camera Top Info Bar */}
                  <div style={{
                    padding: '10px 14px',
                    backgroundColor: 'var(--bg-card-subtle)',
                    borderBottom: '1px solid var(--border-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{
                        width: '7px',
                        height: '7px',
                        borderRadius: '50%',
                        backgroundColor: '#10b981',
                        boxShadow: '0 0 6px #10b981'
                      }} />
                      <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)' }}>{cam.name}</span>
                      <span style={{
                        backgroundColor: 'rgba(59, 130, 246, 0.15)',
                        color: '#60a5fa',
                        fontSize: '10px',
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: '4px'
                      }}>
                        {cam.role}
                      </span>
                      <span style={{
                        backgroundColor: cam.streamType === 'IP' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(59, 130, 246, 0.15)',
                        color: cam.streamType === 'IP' ? '#10b981' : '#3b82f6',
                        fontSize: '9px',
                        fontWeight: 800,
                        padding: '2px 5px',
                        borderRadius: '4px'
                      }}>
                        {cam.streamType === 'IP' ? 'IP CAM' : 'RTSP'}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                        {cam.fps || 30} FPS • {cam.resolution || '1080p'}
                      </span>
                      <button style={{ background: 'none', color: 'var(--text-secondary)', padding: '2px' }} title="Calibrate Line Crossing">
                        <Sliders size={13} />
                      </button>
                      <button
                        onClick={() => setStreamReloadKeys(prev => ({ ...prev, [cam.id]: Date.now() }))}
                        style={{ background: 'none', color: 'var(--text-secondary)', padding: '2px', cursor: 'pointer' }}
                        title="Restart Stream"
                      >
                        <RefreshCw size={13} />
                      </button>
                      {onDeleteCamera && (
                        <button
                          onClick={() => onDeleteCamera(cam.id)}
                          style={{ background: 'none', color: '#ef4444', padding: '2px' }}
                          title="Remove Camera Node"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* CCTV Monitor Viewport */}
                  <div style={{
                    position: 'relative',
                    width: '100%',
                    aspectRatio: '16/9',
                    backgroundColor: 'var(--bg-base)',
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}>
                    {/* Live Camera Stream (MJPEG) with Radar Grid Fallback */}
                    <img
                      key={`${cam.id}-${streamReloadKeys[cam.id] || 0}`}
                      src={getCameraStreamUrl(cam.id, streamReloadKeys[cam.id])}
                      alt={cam.name}
                      style={{
                        position: 'absolute',
                        inset: 0,
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        zIndex: 1,
                        opacity: 0.92
                      }}
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />

                    {/* Simulated High-Tech CCTV Viewport Background */}
                    <div style={{
                      position: 'absolute',
                      inset: 0,
                      backgroundImage: `
                        radial-gradient(ellipse at center, rgba(30, 41, 59, 0.4) 0%, rgba(5, 8, 17, 0.95) 100%),
                        linear-gradient(rgba(255, 255, 255, 0.02) 1px, transparent 1px),
                        linear-gradient(90deg, rgba(255, 255, 255, 0.02) 1px, transparent 1px)
                      `,
                      backgroundSize: '100% 100%, 30px 30px, 30px 30px'
                    }} />

                    {/* Red Live Pill */}
                    <div style={{
                      position: 'absolute',
                      top: '10px',
                      right: '10px',
                      backgroundColor: 'rgba(239, 68, 68, 0.9)',
                      padding: '2px 6px',
                      borderRadius: '4px',
                      color: 'var(--accent-primary-text)',
                      fontSize: '9px',
                      fontWeight: 800,
                      letterSpacing: '0.4px',
                      zIndex: 3
                    }}>
                      LIVE
                    </div>

                    {/* Live Scanned Plates Strip (from real backend ANPR) */}
                    {cameraDetections[cam.id]?.recent_plates?.length > 0 && (
                      <div style={{
                        position: 'absolute',
                        top: '10px',
                        left: '10px',
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: '4px',
                        zIndex: 3,
                        maxWidth: '75%'
                      }}>
                        {cameraDetections[cam.id].recent_plates.slice(0, 3).map((p, pIdx) => (
                          <span
                            key={pIdx}
                            style={{
                              backgroundColor: p.is_latched ? 'rgba(16, 185, 129, 0.92)' : 'rgba(245, 158, 11, 0.92)',
                              color: '#000',
                              fontSize: '10px',
                              fontWeight: 800,
                              fontFamily: 'var(--font-mono)',
                              padding: '2px 6px',
                              borderRadius: '4px'
                            }}
                          >
                            {p.plate} {p.conf ? `• ${Math.round(p.conf * 100)}%` : ''}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* RTSP stream URL overlay at bottom */}
                    <div style={{
                      position: 'absolute',
                      bottom: '8px',
                      left: '10px',
                      fontSize: '10px',
                      fontFamily: 'var(--font-mono)',
                      color: 'rgba(255, 255, 255, 0.75)',
                      backgroundColor: 'rgba(0,0,0,0.6)',
                      padding: '2px 6px',
                      borderRadius: '4px',
                      zIndex: 3
                    }}>
                      {cam.rtsp_url}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Part 2: Live Camera Topology & Scanned Plate Feed */}
      {(subView === 'ALL' || subView === 'TOPOLOGY') && (
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
          gap: '20px'
        }}>
          {/* Registered Camera Nodes Summary */}
          <div style={{
            backgroundColor: 'var(--bg-card)',
            borderRadius: '16px',
            padding: '22px',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                  Active Camera Nodes
                </h3>
                <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px', marginBottom: 0 }}>
                  Live registered surveillance endpoints and ANPR status
                </p>
              </div>
              <span style={{
                backgroundColor: hasCameras ? 'rgba(16, 185, 129, 0.12)' : 'var(--bg-card-subtle)',
                color: hasCameras ? '#10b981' : 'var(--text-muted)',
                fontSize: '11px',
                fontWeight: 700,
                padding: '3px 8px',
                borderRadius: '6px'
              }}>
                {hasCameras ? `${cameras.length} Active` : 'No Nodes'}
              </span>
            </div>

            {cameras.length === 0 ? (
              <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px', backgroundColor: 'var(--bg-card-subtle)', borderRadius: '12px' }}>
                No camera nodes registered. Add an RTSP or IP camera above.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {cameras.map((cam) => {
                  const det = cameraDetections[cam.id];
                  return (
                    <div key={cam.id} style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 12px',
                      borderRadius: '10px',
                      backgroundColor: 'var(--bg-card-subtle)',
                      border: '1px solid var(--border-subtle)',
                      fontSize: '12px'
                    }}>
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>{cam.name}</div>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                          {cam.id} • {cam.physical_role || cam.role || 'ENTRY'}
                        </div>
                      </div>
                      <span style={{
                        padding: '3px 8px',
                        borderRadius: '6px',
                        fontSize: '10px',
                        fontWeight: 700,
                        backgroundColor: det?.ai_ready ? 'rgba(16, 185, 129, 0.15)' : 'rgba(59, 130, 246, 0.15)',
                        color: det?.ai_ready ? '#10b981' : '#3b82f6'
                      }}>
                        {det?.ai_ready ? 'ANPR SCANNING' : 'STREAMING'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Live Scanned Plates Pipeline */}
          <div style={{
            backgroundColor: 'var(--bg-card)',
            borderRadius: '16px',
            padding: '22px',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column'
          }}>
            <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Live Scanned Plates
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px', marginBottom: '14px' }}>
              Real-time license plates detected and read from active camera streams
            </p>

            {(() => {
              const allScanned = Object.entries(cameraDetections).flatMap(([cid, det]) =>
                (det?.recent_plates || []).map((p) => ({ ...p, cameraId: cid }))
              );
              if (allScanned.length === 0) {
                return (
                  <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px', backgroundColor: 'var(--bg-card-subtle)', borderRadius: '12px' }}>
                    Scanning video frames for vehicle license plates...
                  </div>
                );
              }
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '360px', overflowY: 'auto', paddingRight: '4px' }}>
                  {allScanned.map((item, idx) => (
                    <div
                      key={`${item.cameraId}-${item.plate}-${idx}`}
                      style={{
                        backgroundColor: 'var(--bg-card-subtle)',
                        borderRadius: '10px',
                        padding: '10px 12px',
                        border: '1px solid var(--border-subtle)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center'
                      }}
                    >
                      <div>
                        <span className="plate-number" style={{ fontSize: '13px', color: 'var(--text-main)', fontWeight: 800 }}>
                          {item.plate}
                        </span>
                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                          Camera: {item.cameraId} • {item.seen_at}
                        </div>
                      </div>
                      <span style={{
                        backgroundColor: item.is_latched ? 'rgba(16, 185, 129, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                        color: item.is_latched ? '#10b981' : '#f59e0b',
                        fontSize: '10px',
                        fontWeight: 700,
                        padding: '3px 7px',
                        borderRadius: '4px'
                      }}>
                        {item.is_latched ? 'LOCKED' : 'READING'} • {Math.round((item.conf || 0) * 100)}%
                      </span>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
