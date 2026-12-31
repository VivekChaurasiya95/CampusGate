import React, { useState, useEffect } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Car,
  ShieldCheck,
  ShieldAlert,
  QrCode,
  Clock,
  Activity,
  PlusCircle,
  Zap,
  Calendar
} from 'lucide-react';
import { fetchUserMonthlyStats } from '../services/api';

export default function UserProfileView({
  currentUser: propUser,
  onNavigateToSettings
}) {
  const [activeSection, setActiveSection] = useState('pass'); // 'pass' | 'history'
  const [statsData, setStatsData] = useState(null);

  const currentUser = {
    id: propUser?.id || 'usr-me',
    name: propUser?.name || 'Campus Member',
    role: propUser?.role === 'admin' ? 'Security Administrator' : propUser?.role === 'guard' ? 'Gate Security Officer' : 'Campus Resident',
    department: propUser?.department || 'Campus Member',
    email: propUser?.email || '',
    validTill: '31 Dec 2026',
    semester: propUser?.is_superadmin ? 'Superadmin Operator' : 'Verified Resident Permit',
    rollNumber: propUser?.google_id ? `GID-${String(propUser.google_id).slice(-6)}` : String(propUser?.id || 'MEMBER').toUpperCase(),
    initials: (propUser?.name || 'CM').split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()
  };

  useEffect(() => {
    let isMounted = true;
    async function loadStats() {
      try {
        const data = await fetchUserMonthlyStats();
        if (isMounted && data) setStatsData(data);
      } catch (e) {
        console.warn('Could not load user monthly stats:', e);
      }
    }
    loadStats();
    return () => { isMounted = false; };
  }, [currentUser.email, currentUser.name]);

  const summary = statsData?.summary || {
    total_trips_this_month: 0,
    registered_vehicles_count: 0,
    days_active_this_month: 0,
    weekly_travel_frequency: '0 days / week',
    avg_daily_trips: 0,
    avg_barrier_lift_ms: 'N/A'
  };

  const registeredVehiclesList = statsData?.registered_vehicles || [];
  const recentEntriesList = statsData?.recent_entries || [];
  const hasVehicle = registeredVehiclesList.length > 0;
  const primaryPlate = hasVehicle ? registeredVehiclesList[0].registration_number : null;

  const qrDataPayload = JSON.stringify({
    passId: `CG-PASS-${currentUser.rollNumber}`,
    name: currentUser.name,
    plate: primaryPlate || 'UNREGISTERED',
    status: hasVehicle ? 'AUTHORIZED' : 'NO_VEHICLE',
    validTill: currentUser.validTill,
    issuedBy: 'CampusGate Security Division'
  });

  const kpis = [
    {
      label: 'Monthly Trips',
      value: summary.total_trips_this_month ?? 0,
      sub: summary.days_active_this_month > 0
        ? `${summary.days_active_this_month} active days this month`
        : 'No trips recorded yet',
      icon: Activity,
      accent: '#38bdf8'
    },
    {
      label: 'Registered Vehicles',
      value: registeredVehiclesList.length,
      sub: hasVehicle ? `${primaryPlate} linked` : 'No vehicle linked yet',
      icon: Car,
      accent: '#10b981'
    },
    {
      label: 'Travel Frequency',
      value: summary.weekly_travel_frequency || '0 days / week',
      sub: `Avg ${summary.avg_daily_trips ?? 0} trips / active day`,
      icon: Calendar,
      accent: '#f59e0b'
    },
    {
      label: 'Clearance Time',
      value: summary.avg_barrier_lift_ms && summary.avg_barrier_lift_ms !== 'N/A' ? summary.avg_barrier_lift_ms : '--',
      sub: hasVehicle ? 'Automatic boom gate lift' : 'Link a vehicle to activate',
      icon: Zap,
      accent: '#a78bfa'
    }
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px', maxWidth: '1120px', margin: '0 auto' }}>
      {/* Elevated Profile Header Card */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        borderRadius: '18px',
        padding: '28px',
        border: '1px solid var(--border-subtle)',
        boxShadow: '0 10px 32px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.05)',
        display: 'flex',
        flexDirection: 'column',
        gap: '24px'
      }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '16px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '18px', minWidth: 0 }}>
            <div style={{
              width: '58px',
              height: '58px',
              borderRadius: '16px',
              background: 'linear-gradient(135deg, #2563eb, #38bdf8)',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '20px',
              fontWeight: 800,
              letterSpacing: '0.02em',
              boxShadow: '0 8px 20px rgba(37, 99, 235, 0.28)',
              flexShrink: 0
            }}>
              {currentUser.initials}
            </div>

            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <h2 style={{ fontSize: '22px', fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--text-main)', margin: 0 }}>
                  {currentUser.name}
                </h2>
                <span style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '3px 10px',
                  borderRadius: '999px',
                  fontSize: '10px',
                  fontWeight: 700,
                  letterSpacing: '0.05em',
                  textTransform: 'uppercase',
                  color: hasVehicle ? '#10b981' : '#f59e0b',
                  backgroundColor: hasVehicle ? 'rgba(16,185,129,0.12)' : 'rgba(245,158,11,0.12)',
                  border: `1px solid ${hasVehicle ? 'rgba(16,185,129,0.28)' : 'rgba(245,158,11,0.28)'}`
                }}>
                  {hasVehicle ? <ShieldCheck size={12} /> : <ShieldAlert size={12} />}
                  <span>{hasVehicle ? 'Active Clearance' : 'No Vehicle Linked'}</span>
                </span>
              </div>
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                {currentUser.role} · {currentUser.department}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', marginTop: '3px' }}>
                {currentUser.rollNumber}{currentUser.email ? ` · ${currentUser.email}` : ''}
              </div>
            </div>
          </div>

          {onNavigateToSettings && (
            <button
              onClick={onNavigateToSettings}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 16px',
                borderRadius: '10px',
                border: 'none',
                backgroundColor: 'var(--accent-primary)',
                color: 'var(--accent-primary-text)',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: '0 6px 18px rgba(0, 0, 0, 0.18)',
                whiteSpace: 'nowrap'
              }}
            >
              <PlusCircle size={15} />
              <span>{hasVehicle ? 'Manage Vehicles' : 'Register Vehicle'}</span>
            </button>
          )}
        </div>

        {/* 4 Crisp KPI Tiles */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: '14px'
        }}>
          {kpis.map((kpi) => {
            const Icon = kpi.icon;
            return (
              <div
                key={kpi.label}
                style={{
                  padding: '16px 18px',
                  borderRadius: '13px',
                  backgroundColor: 'var(--bg-card-subtle)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '12px', fontWeight: 500, color: 'var(--text-muted)' }}>
                    {kpi.label}
                  </span>
                  <Icon size={15} style={{ color: kpi.accent }} />
                </div>
                <div style={{
                  fontSize: '24px',
                  fontWeight: 800,
                  letterSpacing: '-0.02em',
                  color: 'var(--text-main)',
                  fontVariantNumeric: 'tabular-nums'
                }}>
                  {kpi.value}
                </div>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  {kpi.sub}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Matching Underline Tabs */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        borderRadius: '18px',
        border: '1px solid var(--border-subtle)',
        boxShadow: '0 10px 32px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.05)',
        overflow: 'hidden'
      }}>
        <div style={{
          display: 'flex',
          gap: '6px',
          padding: '0 24px',
          borderBottom: '1px solid var(--border-subtle)'
        }}>
          {[
            { id: 'pass', label: 'Digital Gate Pass (QR)', icon: QrCode },
            { id: 'history', label: `Ingress Logs (${recentEntriesList.length})`, icon: Clock }
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveSection(tab.id)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '15px 14px',
                  background: 'none',
                  border: 'none',
                  borderBottom: active ? '2px solid #38bdf8' : '2px solid transparent',
                  color: active ? 'var(--text-main)' : 'var(--text-secondary)',
                  fontSize: '13px',
                  fontWeight: active ? 600 : 500,
                  cursor: 'pointer'
                }}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {activeSection === 'pass' ? (
          <div style={{
            padding: '28px',
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1.35fr) minmax(240px, 0.65fr)',
            gap: '28px',
            alignItems: 'center'
          }}>
            {/* Left: Cohesive Digital Credential */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingBottom: '14px',
                borderBottom: '1px solid var(--border-subtle)'
              }}>
                <div>
                  <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#38bdf8' }}>
                    CampusGate Digital Pass
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Madhav Institute of Technology &amp; Science · Security Division
                  </div>
                </div>
                <span style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                  textTransform: 'uppercase',
                  color: hasVehicle ? '#10b981' : 'var(--text-muted)',
                  padding: '4px 10px',
                  borderRadius: '999px',
                  backgroundColor: hasVehicle ? 'rgba(16,185,129,0.12)' : 'var(--bg-card-subtle)',
                  border: `1px solid ${hasVehicle ? 'rgba(16,185,129,0.28)' : 'var(--border-subtle)'}`
                }}>
                  {hasVehicle ? 'RFID & OCR Linked' : 'Identity Only'}
                </span>
              </div>

              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: '16px'
              }}>
                <div>
                  <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '6px' }}>
                    Vehicle License Plate
                  </div>
                  {hasVehicle ? (
                    <span style={{
                      display: 'inline-block',
                      fontFamily: 'var(--font-mono)',
                      fontSize: '16px',
                      fontWeight: 800,
                      letterSpacing: '0.06em',
                      color: 'var(--text-main)',
                      padding: '8px 14px',
                      borderRadius: '9px',
                      backgroundColor: 'var(--bg-card-subtle)',
                      border: '1px solid var(--border-medium)',
                      whiteSpace: 'nowrap'
                    }}>
                      {primaryPlate}
                    </span>
                  ) : (
                    <span style={{
                      display: 'inline-block',
                      fontSize: '13px',
                      fontWeight: 500,
                      color: 'var(--text-muted)',
                      padding: '8px 14px',
                      borderRadius: '9px',
                      backgroundColor: 'var(--bg-card-subtle)',
                      border: '1px dashed var(--border-medium)',
                      whiteSpace: 'nowrap'
                    }}>
                      No vehicle linked
                    </span>
                  )}
                </div>

                <div>
                  <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '6px' }}>
                    Clearance Status
                  </div>
                  <div style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '13px',
                    fontWeight: 700,
                    color: hasVehicle ? '#10b981' : '#f59e0b',
                    paddingTop: '8px'
                  }}>
                    <span style={{
                      width: '7px',
                      height: '7px',
                      borderRadius: '50%',
                      backgroundColor: hasVehicle ? '#10b981' : '#f59e0b'
                    }} />
                    <span>{hasVehicle ? 'Active Clearance' : 'Pending Vehicle Link'}</span>
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '4px' }}>
                    Valid Until
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
                    {currentUser.validTill}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '4px' }}>
                    Permit Category
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-main)' }}>
                    {currentUser.semester}
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Compact Elevated QR Panel (only QR matrix gets white quiet zone) */}
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '12px',
              padding: '22px',
              borderRadius: '14px',
              backgroundColor: 'var(--bg-card-subtle)',
              border: '1px solid var(--border-subtle)'
            }}>
              <div style={{
                padding: '12px',
                borderRadius: '12px',
                backgroundColor: '#ffffff',
                boxShadow: '0 8px 24px rgba(0, 0, 0, 0.25)'
              }}>
                <QRCodeSVG value={qrDataPayload} size={148} level="M" includeMargin={false} />
              </div>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-secondary)' }}>
                  {hasVehicle ? 'Scan at Gate Barrier' : 'Personal Identity QR'}
                </div>
                <div style={{ fontSize: '11px', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', marginTop: '2px' }}>
                  {currentUser.rollNumber}
                </div>
              </div>
            </div>
          </div>
        ) : recentEntriesList.length === 0 ? (
          <div style={{ padding: '56px 24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
            <Clock size={30} style={{ opacity: 0.4, marginBottom: '10px' }} />
            <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)' }}>No ingress logs yet</div>
            <div style={{ marginTop: '4px' }}>Entries for your registered vehicles will appear here automatically.</div>
          </div>
        ) : (
          <div style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: '380px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bg-card)' }}>
                <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                  {['Plate', 'Gate', 'Status', 'Timestamp'].map((h) => (
                    <th key={h} style={{
                      padding: '12px 24px',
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
                {recentEntriesList.map((e) => (
                  <tr key={e.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '14px 24px', fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: '13px', color: 'var(--text-main)' }}>
                      {e.plate}
                    </td>
                    <td style={{ padding: '14px 24px', fontSize: '13px', color: 'var(--text-secondary)' }}>
                      {e.gate}
                    </td>
                    <td style={{ padding: '14px 24px', fontSize: '11px', fontWeight: 700, color: e.status === 'AUTHORIZED' ? '#10b981' : '#f59e0b' }}>
                      {e.status}
                    </td>
                    <td style={{ padding: '14px 24px', fontSize: '12px', color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                      {e.timestamp}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
