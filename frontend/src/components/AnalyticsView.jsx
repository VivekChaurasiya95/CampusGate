import React, { useState, useEffect, useCallback, useMemo } from 'react';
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
  Legend,
  ResponsiveContainer
} from 'recharts';
import {
  getAnalyticsData,
  getEntriesSummary,
  getEntries,
  getCamerasTelemetry
} from '../services/api';
import {
  TrendingUp,
  Activity,
  ShieldCheck,
  Clock,
  Download,
  RefreshCw,
  GitBranch,
  AlertTriangle,
  CheckCircle2,
  Lightbulb
} from 'lucide-react';

export default function AnalyticsView() {
  const [timeRange, setTimeRange] = useState('TODAY');
  const [breakdownMode, setBreakdownMode] = useState('AUDIT'); // 'CATEGORIES' | 'AUDIT'
  const [analyticsData, setAnalyticsData] = useState(null);
  const [liveSummary, setLiveSummary] = useState(null);
  const [liveEntries, setLiveEntries] = useState([]);
  const [telemetry, setTelemetry] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadLiveAnalytics = useCallback(async () => {
    setRefreshing(true);
    try {
      const [analyticsRes, summaryRes, entriesRes, telemetryRes] = await Promise.allSettled([
        getAnalyticsData(timeRange),
        getEntriesSummary(),
        getEntries(50),
        getCamerasTelemetry()
      ]);
      if (analyticsRes.status === 'fulfilled' && analyticsRes.value) {
        setAnalyticsData(analyticsRes.value);
      }
      if (summaryRes.status === 'fulfilled' && summaryRes.value) {
        setLiveSummary(summaryRes.value);
      }
      if (entriesRes.status === 'fulfilled' && Array.isArray(entriesRes.value)) {
        setLiveEntries(entriesRes.value);
      }
      if (telemetryRes.status === 'fulfilled' && telemetryRes.value) {
        setTelemetry(telemetryRes.value);
      }
    } finally {
      setRefreshing(false);
    }
  }, [timeRange]);

  useEffect(() => {
    loadLiveAnalytics();
    const timer = setInterval(() => {
      if (!document.hidden) loadLiveAnalytics();
    }, 10000);
    return () => clearInterval(timer);
  }, [loadLiveAnalytics]);

  const dataset = useMemo(() => {
    const labelMap = {
      TODAY: 'Today (Hourly)',
      'LAST 7 DAYS': 'Last 7 Days (Daily)',
      MONTHLY: 'Monthly (Weekly)'
    };
    if (analyticsData) {
      return {
        label: labelMap[timeRange] || timeRange,
        peakWindow: analyticsData.peak_window || 'No Traffic',
        peakDetail: analyticsData.peak_detail || 'Waiting for ingress events',
        totalMovements: analyticsData.total_movements || 0,
        trendText: 'Live database telemetry',
        avgTransitSec: analyticsData.avg_transit_sec || 0,
        autoResolvedPct: analyticsData.auto_resolved_pct || 0,
        handoffPct: analyticsData.handoff_pct || 0,
        flowSeries: analyticsData.flow_series || [],
        categories: analyticsData.categories || [],
        corridors: analyticsData.corridors || [],
        gates: analyticsData.gates || []
      };
    }
    return {
      label: labelMap[timeRange] || timeRange,
      peakWindow: '--',
      peakDetail: 'Loading live telemetry...',
      totalMovements: 0,
      trendText: 'Connecting to backend...',
      avgTransitSec: 0,
      autoResolvedPct: 0,
      handoffPct: 0,
      flowSeries: [],
      categories: [],
      corridors: [],
      gates: []
    };
  }, [analyticsData, timeRange]);

  // Compute cumulative occupancy curve for the active flow series
  const flowWithOccupancy = useMemo(() => {
    let runningInside = 0;
    return dataset.flowSeries.map((pt) => {
      runningInside = Math.max(0, runningInside + (pt.ingress - pt.egress));
      return {
        ...pt,
        occupancy: runningInside
      };
    });
  }, [dataset]);

  // Live audit pass rate & breakdown from backend summary
  const auditBreakdown = useMemo(() => {
    const src = analyticsData || liveSummary || {};
    return [
      { name: 'Authorized', value: src.authorized_count || 0, color: '#10b981' },
      { name: 'Unauthorized / Unlisted', value: src.unauthorized_count || 0, color: '#ef4444' },
      { name: 'Review Required', value: src.review_required_count || 0, color: '#f59e0b' },
      { name: 'Handoff Pending', value: src.handoff_pending_count || 0, color: '#3b82f6' }
    ];
  }, [analyticsData, liveSummary]);

  const livePassRate = useMemo(() => {
    const total = analyticsData?.total_movements ?? liveSummary?.total_entries ?? 0;
    const auth = analyticsData?.authorized_count ?? liveSummary?.authorized_count ?? 0;
    if (total > 0) {
      return ((auth / total) * 100).toFixed(1);
    }
    return '0.0';
  }, [analyticsData, liveSummary]);

  const flaggedPct = parseFloat(livePassRate) > 0 ? (100 - parseFloat(livePassRate)).toFixed(1) : '0.0';

  const avgConfidence = useMemo(() => {
    if (analyticsData?.mean_ocr_confidence_pct) {
      return `${analyticsData.mean_ocr_confidence_pct}%`;
    }
    const confs = liveEntries
      .map((e) => Number(e.confidence))
      .filter((c) => !Number.isNaN(c) && c > 0);
    if (confs.length === 0) return '0.0%';
    const avg = confs.reduce((a, b) => a + b, 0) / confs.length;
    return `${(avg * 100).toFixed(1)}%`;
  }, [analyticsData, liveEntries]);

  const corridorAudits = useMemo(() => {
    return dataset.corridors.map((c) => {
      const delta = c.actualSec - c.expectedSec;
      const ratio = c.actualSec / Math.max(c.expectedSec, 1);
      let status = 'OPTIMAL';
      let color = '#10b981';
      if (ratio >= 1.35) {
        status = 'LOITERING RISK';
        color = '#ef4444';
      } else if (ratio >= 1.12) {
        status = 'ELEVATED';
        color = '#f59e0b';
      }
      return { ...c, delta, status, color };
    });
  }, [dataset]);

  const highestRiskCorridor = useMemo(() => {
    return [...corridorAudits].sort((a, b) => b.delta - a.delta)[0];
  }, [corridorAudits]);

  const handleExportCsv = () => {
    const lines = [
      `CampusGate Flow Analytics Export (${timeRange})`,
      `Generated At,${new Date().toISOString()}`,
      '',
      'Bucket,Ingress,Egress,Net Delta,Cumulative Occupancy',
      ...flowWithOccupancy.map(
        (r) => `${r.bucket},${r.ingress},${r.egress},${r.net},${r.occupancy}`
      ),
      '',
      'Corridor,Expected (s),Actual (s),Variance (s),Status',
      ...corridorAudits.map(
        (c) => `${c.corridor},${c.expectedSec},${c.actualSec},${c.delta >= 0 ? '+' : ''}${c.delta},${c.status}`
      )
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `campusgate-analytics-${timeRange.toLowerCase().replace(/\s+/g, '-')}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const CustomTooltip = ({ active, payload, label }) => {
    if (active && payload && payload.length) {
      return (
        <div style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border-subtle)',
          borderRadius: '10px',
          padding: '10px 14px',
          boxShadow: 'var(--shadow-elevated)',
          fontSize: '12px'
        }}>
          <p style={{ color: 'var(--text-main)', fontWeight: 700, margin: '0 0 6px' }}>{label}</p>
          {payload.map((entry, index) => (
            <p key={index} style={{ color: entry.color, margin: '2px 0', display: 'flex', justifyContent: 'space-between', gap: '16px' }}>
              <span>{entry.name}:</span>
              <span style={{ fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{entry.value}</span>
            </p>
          ))}
        </div>
      );
    }
    return null;
  };

  const activeDonutData = breakdownMode === 'CATEGORIES' ? dataset.categories : auditBreakdown;
  const hasFlowData = flowWithOccupancy.some((pt) => pt.ingress > 0 || pt.egress > 0 || pt.occupancy > 0);
  const hasDonutData = activeDonutData.some((d) => Number(d.value) > 0);
  const hasCorridorData = corridorAudits.length > 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div style={{
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '14px'
      }}>
        <div>
          <h2 style={{
            fontSize: '22px',
            fontWeight: 700,
            color: 'var(--text-main)',
            margin: 0,
            letterSpacing: '-0.02em'
          }}>
            Analytics
          </h2>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0' }}>
            {dataset.label} · Traffic flow, occupancy, and corridor performance
            {liveSummary ? ` · ${liveSummary.total_entries.toLocaleString()} events` : ''}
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
            {[
              { id: 'TODAY', label: 'Today' },
              { id: 'LAST 7 DAYS', label: '7 Days' },
              { id: 'MONTHLY', label: 'Monthly' }
            ].map(range => (
              <button
                key={range.id}
                onClick={() => setTimeRange(range.id)}
                style={{
                  padding: '5px 11px',
                  borderRadius: '6px',
                  border: 'none',
                  fontSize: '12px',
                  fontWeight: timeRange === range.id ? 600 : 500,
                  cursor: 'pointer',
                  backgroundColor: timeRange === range.id ? 'var(--bg-card-subtle)' : 'transparent',
                  color: timeRange === range.id ? 'var(--text-main)' : 'var(--text-muted)'
                }}
              >
                {range.label}
              </button>
            ))}
          </div>

          <button
            onClick={loadLiveAnalytics}
            disabled={refreshing}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              border: '1px solid var(--border-medium)',
              padding: '7px 12px',
              borderRadius: '9px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: refreshing ? 'wait' : 'pointer'
            }}
          >
            <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
            <span>Sync</span>
          </button>

          <button
            onClick={handleExportCsv}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--accent-primary-text)',
              border: 'none',
              padding: '7px 14px',
              borderRadius: '9px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            <Download size={13} />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Calm Monochrome KPI Strip */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
        gap: '12px'
      }}>
        <KpiCard
          title="Peak Window"
          value={dataset.peakWindow}
          subtitle={dataset.peakDetail}
        />
        <KpiCard
          title="Total Movements"
          value={dataset.totalMovements.toLocaleString()}
          subtitle={dataset.trendText}
        />
        <KpiCard
          title="Pass Rate"
          value={`${livePassRate}%`}
          subtitle={`${flaggedPct}% flagged / unlisted`}
        />
        <KpiCard
          title="Avg Transit"
          value={`${dataset.avgTransitSec}s`}
          subtitle={highestRiskCorridor?.delta > 10 ? `Watch: ${highestRiskCorridor.corridor}` : 'Within SLA'}
        />
        <KpiCard
          title="Auto-Resolution"
          value={`${dataset.autoResolvedPct}%`}
          subtitle={`OCR ${avgConfidence} · ${dataset.handoffPct}% handoffs`}
        />
      </div>

      {/* Main Charts Row 1 */}
      <div className="cg-analytics-main">
        {/* Flow + Net Occupancy Chart */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          padding: '18px 20px',
          border: '1px solid var(--border-subtle)',
          minWidth: 0
        }}>
          <div style={{ marginBottom: '12px' }}>
            <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
              Traffic Flow &amp; Occupancy
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '2px 0 0' }}>
              Ingress, egress, and cumulative vehicles inside campus
            </p>
          </div>

          <div style={{ width: '100%', height: 225, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {!hasFlowData ? (
              <div style={{
                width: '100%',
                height: '100%',
                borderRadius: '10px',
                border: '1px dashed var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                color: 'var(--text-muted)',
                fontSize: '12px'
              }}>
                <span>No traffic recorded for <strong style={{ color: 'var(--text-main)' }}>{dataset.label}</strong></span>
                <span style={{ fontSize: '11px' }}>Switch to <strong>7 Days</strong> or <strong>Monthly</strong> to inspect earlier events.</span>
              </div>
            ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={flowWithOccupancy} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="colorIngress" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="colorEgress" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="colorOccupancy" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#a1a1aa" stopOpacity={0.18} />
                    <stop offset="95%" stopColor="#a1a1aa" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                <XAxis dataKey="bucket" stroke="var(--text-muted)" fontSize={11} />
                <YAxis stroke="var(--text-muted)" fontSize={11} />
                <Tooltip content={<CustomTooltip />} />
                <Legend iconType="circle" wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                <Area type="monotone" dataKey="ingress" name="Ingress" stroke="#3b82f6" strokeWidth={2} fillOpacity={1} fill="url(#colorIngress)" />
                <Area type="monotone" dataKey="egress" name="Egress" stroke="#10b981" strokeWidth={2} fillOpacity={1} fill="url(#colorEgress)" />
                <Area type="monotone" dataKey="occupancy" name="Inside Campus" stroke="#a1a1aa" strokeWidth={1.75} strokeDasharray="4 4" fillOpacity={1} fill="url(#colorOccupancy)" />
              </AreaChart>
            </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Fleet Categories / Live Audit Outcomes Donut */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          padding: '18px 20px',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          minWidth: 0
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '4px' }}>
            <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
              {breakdownMode === 'CATEGORIES' ? 'Vehicle Categories' : 'Audit Outcomes'}
            </h3>
            <div style={{
              display: 'flex',
              backgroundColor: 'var(--bg-surface)',
              padding: '2px',
              borderRadius: '7px',
              border: '1px solid var(--border-subtle)'
            }}>
              <button
                onClick={() => setBreakdownMode('CATEGORIES')}
                style={{
                  padding: '3px 9px',
                  borderRadius: '5px',
                  border: 'none',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  backgroundColor: breakdownMode === 'CATEGORIES' ? 'var(--bg-card)' : 'transparent',
                  color: breakdownMode === 'CATEGORIES' ? 'var(--text-main)' : 'var(--text-muted)'
                }}
              >
                Fleet
              </button>
              <button
                onClick={() => setBreakdownMode('AUDIT')}
                style={{
                  padding: '3px 9px',
                  borderRadius: '5px',
                  border: 'none',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  backgroundColor: breakdownMode === 'AUDIT' ? 'var(--bg-card)' : 'transparent',
                  color: breakdownMode === 'AUDIT' ? 'var(--text-main)' : 'var(--text-muted)'
                }}
              >
                Audit
              </button>
            </div>
          </div>
          <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '0 0 8px' }}>
            {breakdownMode === 'CATEGORIES' ? 'Fleet composition breakdown' : 'Authorization & review split'}
          </p>

          <div style={{ width: '100%', height: 155, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {!hasDonutData ? (
              <div style={{
                width: '100px',
                height: '100px',
                borderRadius: '50%',
                border: '10px solid var(--border-subtle)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '11px',
                fontWeight: 600,
                color: 'var(--text-muted)'
              }}>
                No data
              </div>
            ) : (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={activeDonutData}
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={70}
                  paddingAngle={4}
                  dataKey="value"
                >
                  {activeDonutData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '7px', marginTop: 'auto' }}>
            {activeDonutData.map((cat, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: cat.color }} />
                  <span style={{ color: 'var(--text-secondary)' }}>{cat.name}</span>
                </div>
                <span style={{ color: 'var(--text-main)', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>
                  {cat.value.toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Row 2: Corridor Benchmark + Gate Load & Insights */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
        gap: '14px'
      }}>
        {/* Corridor Travel-Time Benchmark */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          padding: '18px 20px',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px'
        }}>
          <div>
            <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
              Corridor Travel-Time
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '2px 0 0' }}>
              Expected transit vs actual handoff duration
            </p>
          </div>

          <div style={{ width: '100%', height: 170, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {!hasCorridorData ? (
              <div style={{
                width: '100%',
                height: '100%',
                borderRadius: '10px',
                border: '1px dashed var(--border-subtle)',
                backgroundColor: 'var(--bg-surface)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-muted)',
                fontSize: '12px'
              }}>
                No corridor handoffs recorded yet.
              </div>
            ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={corridorAudits} margin={{ top: 8, right: 10, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                <XAxis dataKey="corridor" stroke="var(--text-muted)" fontSize={11} />
                <YAxis stroke="var(--text-muted)" fontSize={11} />
                <Tooltip content={<CustomTooltip />} />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }} />
                <Bar dataKey="expectedSec" name="Expected (s)" fill="#52525b" radius={[4, 4, 0, 0]} />
                <Bar dataKey="actualSec" name="Actual (s)" fill="#3b82f6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', borderTop: '1px solid var(--border-subtle)', paddingTop: '6px' }}>
            {corridorAudits.map((c, idx) => (
              <div
                key={idx}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 0',
                  borderBottom: idx < corridorAudits.length - 1 ? '1px solid var(--border-subtle)' : 'none',
                  fontSize: '12px'
                }}
              >
                <span style={{ fontWeight: 500, color: 'var(--text-main)' }}>{c.corridor}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', fontSize: '11px' }}>
                    {c.actualSec}s / {c.expectedSec}s ({c.delta >= 0 ? `+${c.delta}s` : `${c.delta}s`})
                  </span>
                  <span style={{ fontSize: '11px', fontWeight: 600, color: c.color }}>
                    {c.status === 'LOITERING RISK' ? 'Risk' : (c.status === 'ELEVATED' ? 'Elevated' : 'Optimal')}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Gate Load & Operational Insights */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '14px',
          padding: '18px 20px',
          border: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px'
        }}>
          <div>
            <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
              Gate Load &amp; Insights
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '2px 0 14px' }}>
              Ingress balance and automated reconciliation notes
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {dataset.gates.map((gate, i) => (
                <div key={i}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '5px' }}>
                    <span style={{ color: 'var(--text-main)', fontWeight: 500 }}>{gate.name}</span>
                    <span style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                      {gate.share}% · {gate.count.toLocaleString()}
                    </span>
                  </div>
                  <div style={{ width: '100%', height: '6px', backgroundColor: 'var(--bg-surface)', borderRadius: '99px', overflow: 'hidden' }}>
                    <div style={{ width: `${gate.share}%`, height: '100%', backgroundColor: 'var(--text-main)', borderRadius: '99px' }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: 'auto', borderTop: '1px solid var(--border-subtle)', paddingTop: '14px' }}>
            <InsightBanner
              title="Peak Load Balancing"
              body={
                dataset.peakWindow && dataset.peakWindow !== 'No Traffic' && dataset.peakWindow !== '--'
                  ? `Peak surge at ${dataset.peakWindow} (${dataset.peakDetail}). Diverting 15–20% of two-wheelers to Gate 2 reduces queue delay.`
                  : 'No peak surge recorded in this window yet.'
              }
              accent="#3b82f6"
            />
            <InsightBanner
              title="Reconciliation & Review"
              body={`${dataset.autoResolvedPct}% resolved automatically; ${liveSummary?.review_required_count ?? 0} cases currently queued for operator review.`}
              accent="#10b981"
            />
            <InsightBanner
              title="Corridor Latency Watch"
              body={
                highestRiskCorridor
                  ? `${highestRiskCorridor.corridor} averages ${highestRiskCorridor.actualSec}s vs ${highestRiskCorridor.expectedSec}s expected (+${highestRiskCorridor.delta}s) across ${telemetry?.cameras?.length || 4} nodes.`
                  : 'All monitored corridors are within expected travel-time bounds.'
              }
              accent="#f59e0b"
            />
          </div>
        </div>
      </div>

      <style>{`
        .cg-analytics-main {
          display: grid;
          grid-template-columns: minmax(0, 1.85fr) minmax(260px, 1fr);
          gap: 14px;
        }
        @media (max-width: 960px) {
          .cg-analytics-main {
            grid-template-columns: 1fr;
          }
        }
      `}</style>
    </div>
  );
}

function KpiCard({ title, value, subtitle }) {
  return (
    <div style={{
      backgroundColor: 'var(--bg-card)',
      borderRadius: '12px',
      padding: '14px 16px',
      border: '1px solid var(--border-subtle)'
    }}>
      <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500 }}>{title}</div>
      <div style={{ fontSize: '20px', fontWeight: 700, color: 'var(--text-main)', marginTop: '4px', fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </div>
      <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
        {subtitle}
      </div>
    </div>
  );
}

function InsightBanner({ title, body, accent }) {
  return (
    <div style={{
      borderLeft: `2px solid ${accent}`,
      padding: '2px 0 2px 12px'
    }}>
      <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-main)', marginBottom: '2px' }}>{title}</div>
      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', lineHeight: 1.45 }}>{body}</div>
    </div>
  );
}
