import React, { useState, useEffect } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer
} from 'recharts';
import {
  ArrowLeft,
  Car,
  ShieldCheck,
  Calendar,
  Building,
  Mail,
  Edit3,
  QrCode,
  Download,
  Share2,
  CheckCircle2,
  Sparkles,
  BarChart3,
  TrendingUp,
  Clock,
  Compass,
  Zap,
  Activity,
  PlusCircle,
  ExternalLink,
  ChevronRight,
  ShieldAlert,
  Layers,
  Bike
} from 'lucide-react';
import { fetchUserMonthlyStats } from '../services/api';

export default function UserProfileView({
  currentUser: propUser,
  onBackToHome,
  onNavigateToSettings
}) {
  const [activeSection, setActiveSection] = useState('pass'); // 'pass', 'history'
  const [statsData, setStatsData] = useState(null);
  const [isLoadingStats, setIsLoadingStats] = useState(true);

  const currentUser = {
    id: propUser?.id || 'usr-me',
    name: propUser?.name || 'Campus Member',
    role: propUser?.role === 'admin' ? 'Security Administrator' : propUser?.role === 'guard' ? 'Gate Security Officer' : 'Campus Resident',
    userType: propUser?.role === 'admin' ? 'ADMIN' : propUser?.role === 'guard' ? 'GUARD' : 'STUDENT',
    department: propUser?.department || 'Campus Member',
    email: propUser?.email || '',
    phone: propUser?.phone || '',
    vehicles: Array.isArray(propUser?.vehicles) ? propUser.vehicles : [],
    vehicleType: 'Registered Vehicle',
    passStatus: 'Active Clearance',
    validTill: '31 Dec 2026',
    semester: propUser?.is_superadmin ? 'Superadmin Operator' : 'Verified Resident Permit',
    rollNumber: propUser?.google_id ? `GID-${String(propUser.google_id).slice(-6)}` : (propUser?.id || 'MEMBER').toUpperCase(),
    initials: (propUser?.name || 'CM').split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()
  };

  useEffect(() => {
    let isMounted = true;
    async function loadStats() {
      setIsLoadingStats(true);
      try {
        const data = await fetchUserMonthlyStats();
        if (isMounted && data) {
          setStatsData(data);
        }
      } catch (e) {
        console.warn('Could not load user monthly stats:', e);
      } finally {
        if (isMounted) setIsLoadingStats(false);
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
    peak_travel_window: 'No trips yet',
    avg_daily_trips: '0',
    on_time_ingress_rate: '--',
    avg_barrier_lift_ms: '--',
    most_frequent_gate: 'No entries yet'
  };

  const registeredVehiclesList = statsData?.registered_vehicles || [];

  const dailyTrendData = statsData?.daily_ingress_trend || [];
  const hourlyData = statsData?.hourly_distribution || [];
  const gateData = statsData?.gate_distribution || [];
  const recentEntriesList = statsData?.recent_entries || [];

  const qrDataPayload = JSON.stringify({
    passId: `CG-PASS-${currentUser.rollNumber}`,
    name: currentUser.name,
    plate: registeredVehiclesList[0]?.registration_number || 'UNREGISTERED',
    status: registeredVehiclesList.length > 0 ? 'AUTHORIZED' : 'NO_VEHICLE',
    validTill: currentUser.validTill,
    issuedBy: 'CampusGate Security Council'
  });

  // Custom Chart Tooltip
  const CustomTooltip = ({ active, payload, label }) => {
    if (active && payload && payload.length) {
      const dataPoint = payload[0].payload;
      return (
        <div style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '10px',
          padding: '10px 14px',
          boxShadow: 'var(--shadow-elevated)',
          fontSize: '12px'
        }}>
          <div style={{ color: 'var(--text-main)', fontWeight: 800, marginBottom: '4px' }}>
            {dataPoint.date} ({dataPoint.weekday})
          </div>
          <div style={{ color: 'var(--accent-primary)', display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700 }}>
            <Activity size={14} />
            <span>Campus Trips: {dataPoint.trips}</span>
          </div>
          <div style={{ color: 'var(--text-muted)', fontSize: '11px', marginTop: '4px' }}>
            Status: {dataPoint.trips > 0 ? 'Gate Ingress Verified' : 'No Travel Recorded'}
          </div>
        </div>
      );
    }
    return null;
  };

  return (
    <div style={{
      maxWidth: '1080px',
      margin: '0 auto',
      padding: '24px 20px',
      display: 'flex',
      flexDirection: 'column',
      gap: '24px'
    }}>
      {/* Top Header Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <button
          onClick={onBackToHome}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-main)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '10px',
            padding: '8px 16px',
            fontSize: '12px',
            fontWeight: 700,
            cursor: 'pointer',
            transition: 'all 0.2s'
          }}
        >
          <ArrowLeft size={16} />
          <span>Back to Home</span>
        </button>

        {!propUser && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 600 }}>Demo Persona:</span>
            <select
              value={selectedUserIndex}
              onChange={(e) => setSelectedUserIndex(parseInt(e.target.value))}
              style={{
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '8px',
                padding: '6px 12px',
                fontSize: '12px',
                color: 'var(--text-main)',
                fontWeight: 600
              }}
            >
              {MOCK_ALL_USERS.map((u, i) => (
                <option key={u.id} value={i}>
                  {u.name} ({u.role})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* =========================================================
          USER PROFILE HERO & MONTHLY KPI HIGHLIGHT CARDS
         ========================================================= */}
      <div style={{
        backgroundColor: 'var(--bg-card)',
        borderRadius: '20px',
        border: '1px solid var(--border-subtle)',
        padding: '24px 28px',
        boxShadow: 'var(--shadow-elevated)',
        display: 'flex',
        flexDirection: 'column',
        gap: '20px'
      }}>
        {/* User Identity Row */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '18px' }}>
            <div style={{
              width: '68px',
              height: '68px',
              borderRadius: '18px',
              background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '24px',
              fontWeight: 800,
              color: '#ffffff',
              boxShadow: '0 8px 20px rgba(37, 99, 235, 0.3)'
            }}>
              {currentUser.initials}
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <h1 style={{ fontSize: '24px', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                  {currentUser.name}
                </h1>
                <span style={{
                  fontSize: '11px',
                  fontWeight: 800,
                  backgroundColor: 'rgba(16, 185, 129, 0.12)',
                  color: 'var(--color-emerald)',
                  border: '1px solid rgba(16, 185, 129, 0.3)',
                  padding: '3px 10px',
                  borderRadius: '99px',
                  textTransform: 'uppercase'
                }}>
                  {currentUser.passStatus}
                </span>
              </div>

              <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                {currentUser.role} • {currentUser.department}
              </div>

              <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', marginTop: '2px' }}>
                Campus ID: {currentUser.rollNumber} • {currentUser.email}
              </div>
            </div>
          </div>

          <button
            onClick={onNavigateToSettings}
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--accent-primary-text)',
              border: 'none',
              borderRadius: '10px',
              padding: '10px 18px',
              fontSize: '12px',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              cursor: 'pointer',
              boxShadow: '0 4px 12px rgba(37, 99, 235, 0.25)'
            }}
          >
            <PlusCircle size={15} />
            <span>Register New Vehicle</span>
          </button>
        </div>

        {/* 4 Interactive Monthly Summary Metric Tiles */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '14px',
          paddingTop: '8px'
        }}>
          {/* Card 1: Total Trips This Month */}
          <div style={{
            backgroundColor: 'var(--bg-card-subtle)',
            borderRadius: '14px',
            padding: '16px 18px',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: 'var(--text-secondary)', fontSize: '12px', fontWeight: 600 }}>
              <span>Monthly Campus Trips</span>
              <Activity size={16} color="#3b82f6" />
            </div>
            <div style={{ fontSize: '28px', fontWeight: 800, color: 'var(--text-main)', letterSpacing: '-0.5px' }}>
              {summary.total_trips_this_month}
            </div>
            <div style={{ fontSize: '11px', color: 'var(--color-emerald)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '4px' }}>
              <TrendingUp size={12} />
              <span>{summary.days_active_this_month} active days this month</span>
            </div>
          </div>

          {/* Card 2: Registered Vehicles */}
          <div style={{
            backgroundColor: 'var(--bg-card-subtle)',
            borderRadius: '14px',
            padding: '16px 18px',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: 'var(--text-secondary)', fontSize: '12px', fontWeight: 600 }}>
              <span>Registered Vehicles</span>
              <Car size={16} color="#10b981" />
            </div>
            <div style={{ fontSize: '28px', fontWeight: 800, color: 'var(--text-main)', letterSpacing: '-0.5px' }}>
              {summary.registered_vehicles_count}
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              {registeredVehiclesList.length > 0
                ? registeredVehiclesList.map(v => v.registration_number).join(', ')
                : 'No vehicles registered yet'}
            </div>
          </div>

          {/* Card 3: Travel Frequency */}
          <div style={{
            backgroundColor: 'var(--bg-card-subtle)',
            borderRadius: '14px',
            padding: '16px 18px',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: 'var(--text-secondary)', fontSize: '12px', fontWeight: 600 }}>
              <span>Travel Frequency</span>
              <Calendar size={16} color="#f59e0b" />
            </div>
            <div style={{ fontSize: '24px', fontWeight: 800, color: 'var(--text-main)' }}>
              {summary.weekly_travel_frequency}
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
              Avg: {summary.avg_daily_trips} trips / commute day
            </div>
          </div>

          {/* Card 4: FastPass Clearance Speed */}
          <div style={{
            backgroundColor: 'var(--bg-card-subtle)',
            borderRadius: '14px',
            padding: '16px 18px',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', color: 'var(--text-secondary)', fontSize: '12px', fontWeight: 600 }}>
              <span>Gate Clearance</span>
              <Zap size={16} color="#8b5cf6" />
            </div>
            <div style={{ fontSize: '24px', fontWeight: 800, color: 'var(--color-emerald)', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span>{summary.avg_barrier_lift_ms}</span>
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
              {summary.on_time_ingress_rate} Instant Boom Lift
            </div>
          </div>
        </div>
      </div>

      {/* =========================================================
          SECTION NAVIGATION BAR (PASS, LOG)
         ========================================================= */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        borderBottom: '1px solid var(--border-subtle)',
        paddingBottom: '12px',
        overflowX: 'auto'
      }}>
        <button
          onClick={() => setActiveSection('pass')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '10px 18px',
            borderRadius: '10px',
            border: activeSection === 'pass' ? '1px solid var(--accent-primary)' : '1px solid transparent',
            backgroundColor: activeSection === 'pass' ? 'rgba(37, 99, 235, 0.12)' : 'transparent',
            color: activeSection === 'pass' ? 'var(--accent-primary)' : 'var(--text-secondary)',
            fontSize: '13px',
            fontWeight: 700,
            cursor: 'pointer',
            transition: 'all 0.2s'
          }}
        >
          <QrCode size={16} />
          <span>Digital Gate Pass (QR)</span>
        </button>

        <button
          onClick={() => setActiveSection('history')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '10px 18px',
            borderRadius: '10px',
            border: activeSection === 'history' ? '1px solid var(--accent-primary)' : '1px solid transparent',
            backgroundColor: activeSection === 'history' ? 'rgba(37, 99, 235, 0.12)' : 'transparent',
            color: activeSection === 'history' ? 'var(--accent-primary)' : 'var(--text-secondary)',
            fontSize: '13px',
            fontWeight: 700,
            cursor: 'pointer',
            transition: 'all 0.2s'
          }}
        >
          <Clock size={16} />
          <span>Ingress Gate Logs ({recentEntriesList.length})</span>
        </button>
      </div>

      {/* =========================================================
          TAB 1: DIGITAL SMART GATE PASS (QR BADGE CARD)
         ========================================================= */}
      {activeSection === 'pass' && (
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '20px',
          border: '1px solid var(--border-subtle)',
          overflow: 'hidden',
          boxShadow: 'var(--shadow-elevated)',
          display: 'flex',
          flexDirection: 'column'
        }}>
          {/* Pass Top Ribbon */}
          <div style={{
            backgroundColor: 'var(--accent-primary)',
            color: 'var(--accent-primary-text)',
            padding: '16px 24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <ShieldCheck size={22} />
              <div>
                <div style={{ fontSize: '14px', fontWeight: 800, letterSpacing: '0.5px', textTransform: 'uppercase' }}>
                  CampusGate Official Digital Pass
                </div>
                <div style={{ fontSize: '11px', opacity: 0.85 }}>
                  Madhav Institute of Technology & Science • Security Division
                </div>
              </div>
            </div>

            <div style={{
              fontSize: '11px',
              fontWeight: 800,
              backgroundColor: 'rgba(255, 255, 255, 0.2)',
              padding: '4px 10px',
              borderRadius: '99px',
              textTransform: 'uppercase',
              letterSpacing: '0.4px'
            }}>
              RFID & OCR Linked
            </div>
          </div>

          {/* Pass Content Body: Split Left (Details) & Right (Large QR Code) */}
          <div style={{
            padding: '28px',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            gap: '28px',
            alignItems: 'center'
          }}>
            {/* Left Details */}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '18px' }}>
                <div style={{
                  width: '64px',
                  height: '64px',
                  borderRadius: '16px',
                  background: 'linear-gradient(135deg, #3b82f6, #1d4ed8)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '22px',
                  fontWeight: 800,
                  color: '#fff',
                  boxShadow: '0 4px 12px rgba(37, 99, 235, 0.3)'
                }}>
                  {currentUser.initials}
                </div>

                <div>
                  <h3 style={{ fontSize: '22px', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
                    {currentUser.name}
                  </h3>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                    {currentUser.role} • {currentUser.department}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                    ID: {currentUser.rollNumber}
                  </div>
                </div>
              </div>

              {/* Quick Badge Metadata Grid */}
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, 1fr)',
                gap: '12px',
                backgroundColor: 'var(--bg-card-subtle)',
                padding: '16px',
                borderRadius: '12px',
                border: '1px solid var(--border-subtle)'
              }}>
                <div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>Vehicle License Plate</div>
                  <div className="plate-number" style={{ fontSize: '15px', color: 'var(--accent-primary)', marginTop: '2px' }}>
                    {registeredVehiclesList[0]?.registration_number || 'No Vehicle Registered'}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>Clearance Status</div>
                  <div style={{ fontSize: '13px', fontWeight: 800, color: 'var(--color-emerald)', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <CheckCircle2 size={14} />
                    <span>{currentUser.passStatus}</span>
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>Valid Until</div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)', marginTop: '2px' }}>
                    {currentUser.validTill}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 600 }}>Permit Category</div>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: 'var(--text-main)', marginTop: '2px' }}>
                    {currentUser.semester}
                  </div>
                </div>
              </div>
            </div>

            {/* Right: High-Res Scannable QR Pass */}
            <div style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: '#ffffff',
              padding: '20px',
              borderRadius: '16px',
              boxShadow: '0 4px 16px rgba(0,0,0,0.08)',
              border: '1px solid #e2e8f0'
            }}>
              <QRCodeSVG
                value={qrDataPayload}
                size={170}
                level="H"
                includeMargin={false}
              />
              <div style={{
                fontSize: '10px',
                fontWeight: 800,
                color: '#475569',
                marginTop: '12px',
                textTransform: 'uppercase',
                letterSpacing: '0.6px',
                textAlign: 'center'
              }}>
                Scan at Gate Barrier Scanner
              </div>
              <div style={{
                fontSize: '9px',
                color: '#94a3b8',
                fontFamily: 'monospace',
                marginTop: '2px'
              }}>
                ID: {currentUser.rollNumber}
              </div>
            </div>
          </div>

          {/* Pass Footer Action */}
          <div style={{
            backgroundColor: 'var(--bg-card-subtle)',
            padding: '14px 28px',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              Need to register a new vehicle or update pass validity?
            </div>
            <button
              onClick={onNavigateToSettings}
              style={{
                backgroundColor: 'var(--accent-primary)',
                color: 'var(--accent-primary-text)',
                border: 'none',
                borderRadius: '8px',
                padding: '8px 16px',
                fontSize: '12px',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                cursor: 'pointer'
              }}
            >
              <Edit3 size={14} />
              <span>Apply / Update Vehicle Pass</span>
            </button>
          </div>
        </div>
      )}

      {/* =========================================================
          TAB 4: RECENT INGRESS GATE LOG
         ========================================================= */}
      {activeSection === 'history' && (
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '18px',
          border: '1px solid var(--border-subtle)',
          padding: '24px',
          boxShadow: 'var(--shadow-elevated)'
        }}>
          <h3 style={{ fontSize: '17px', fontWeight: 800, color: 'var(--text-main)', margin: '0 0 4px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Clock size={18} color="#3b82f6" />
            <span>Recent Personal Gate Ingress Logs</span>
          </h3>
          <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '0 0 18px 0' }}>
            Audit trail of your recent entries into the campus gates with verification speed and checkpoint details.
          </p>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '12px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                  <th style={{ padding: '10px 14px' }}>Time & Date</th>
                  <th style={{ padding: '10px 14px' }}>Gate Checkpoint</th>
                  <th style={{ padding: '10px 14px' }}>Vehicle Plate</th>
                  <th style={{ padding: '10px 14px' }}>Verification Method</th>
                  <th style={{ padding: '10px 14px' }}>Barrier Response</th>
                  <th style={{ padding: '10px 14px' }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {recentEntriesList.map((entry) => (
                  <tr key={entry.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '12px 14px', fontWeight: 700, color: 'var(--text-main)' }}>
                      {entry.timestamp}
                    </td>
                    <td style={{ padding: '12px 14px', color: 'var(--text-secondary)' }}>
                      {entry.gate}
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <span className="plate-number" style={{ fontSize: '12px', fontWeight: 800, color: 'var(--accent-primary)' }}>
                        {entry.plate}
                      </span>
                    </td>
                    <td style={{ padding: '12px 14px', color: 'var(--text-secondary)' }}>
                      {entry.verification_method}
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <span style={{ color: 'var(--color-emerald)', fontWeight: 700 }}>
                        {entry.barrier_status} ({entry.clearance_ms}ms)
                      </span>
                    </td>
                    <td style={{ padding: '12px 14px' }}>
                      <span style={{
                        fontSize: '10px',
                        fontWeight: 800,
                        backgroundColor: 'rgba(16, 185, 129, 0.12)',
                        color: 'var(--color-emerald)',
                        padding: '3px 8px',
                        borderRadius: '6px'
                      }}>
                        {entry.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
