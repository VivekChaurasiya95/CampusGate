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
  const [breakdownMode, setBreakdownMode] = useState('CATEGORIES'); // 'CATEGORIES' | 'AUDIT'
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '22px' }}>
      {/* Header with Title, Live Telemetry Pill, Range Picker & CSV Export */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '14px'
      }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: '22px', fontWeight: 800, color: 'var(--text-main)', margin: 0 }}>
              Data Analytics &amp; Traffic Insights
            </h2>
            <span style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '3px 9px',
              borderRadius: '999px',
              fontSize: '11px',
              fontWeight: 700,
              backgroundColor: 'rgba(16, 185, 129, 0.12)',
              color: '#10b981'
            }}>
              <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#10b981' }} />
              {liveSummary ? `${liveSummary.total_entries} Live DB Events` : 'Live Telemetry'}
            </span>
          </div>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', marginTop: '3px', marginBottom: 0 }}>
            {dataset.label} • Quantitative vehicle flow, net campus occupancy, ANPR confidence, and corridor audit
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{
            display: 'flex',
            backgroundColor: 'var(--bg-card)',
            padding: '3px',
            borderRadius: '8px',
            border: '1px solid var(--border-subtle)'
          }}>
            {['TODAY', 'LAST 7 DAYS', 'MONTHLY'].map(range => (
              <button
                key={range}
                onClick={() => setTimeRange(range)}
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  border: 'none',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  backgroundColor: timeRange === range ? 'var(--bg-card-subtle)' : 'transparent',
                  color: timeRange === range ? 'var(--accent-primary)' : 'var(--text-muted)'
                }}
              >
                {range}
              </button>
            ))}
          </div>

          <button
            onClick={loadLiveAnalytics}
            disabled={refreshing}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-main)',
              border: '1px solid var(--border-subtle)',
              padding: '8px 12px',
              borderRadius: '8px',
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
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--accent-primary-text)',
              border: 'none',
              padding: '8px 14px',
              borderRadius: '8px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            <Download size={14} />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* 5 KPI Banner Cards */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
        gap: '14px'
      }}>
        <KpiCard
          title="Peak Ingress Window"
          value={dataset.peakWindow}
          subtitle={dataset.peakDetail}
          icon={<Activity size={18} color="#3b82f6" />}
          subtitleColor="#3b82f6"
        />
        <KpiCard
          title="Total Flow Movements"
          value={dataset.totalMovements.toLocaleString()}
          subtitle={dataset.trendText}
          icon={<TrendingUp size={18} color="#10b981" />}
          subtitleColor="#10b981"
        />
        <KpiCard
          title="Authorization Pass Rate"
          value={`${livePassRate}%`}
          subtitle={`${flaggedPct}% flagged for review / unlisted`}
          icon={<ShieldCheck size={18} color="#10b981" />}
          valueColor="#10b981"
        />
        <KpiCard
          title="Avg Corridor Transit"
          value={`${dataset.avgTransitSec}s`}
          subtitle={highestRiskCorridor?.delta > 10 ? `Watch: ${highestRiskCorridor.corridor}` : 'Within expected SLA'}
          icon={<Clock size={18} color="#f59e0b" />}
          subtitleColor="#f59e0b"
        />
        <KpiCard
          title="ANPR Auto-Resolution"
          value={`${dataset.autoResolvedPct}%`}
          subtitle={`Mean OCR Conf: ${avgConfidence} • ${dataset.handoffPct}% handoffs`}
          icon={<GitBranch size={18} color="#8b5cf6" />}
          subtitleColor="#8b5cf6"
        />
      </div>

      {/* Main Charts Row 1: Flow + Net Occupancy Curve & Fleet / Audit Breakdown */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
        gap: '18px'
      }}>
        {/* Hourly / Daily / Weekly Volume & Net Occupancy Chart */}
        <div style={{
          gridColumn: 'span 2',
          backgroundColor: 'var(--bg-card)',
          borderRadius: '16px',
          padding: '22px',
          border: '1px solid var(--border-subtle)',
          boxShadow: 'var(--shadow-card)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
                Ingress, Egress &amp; Net Campus Occupancy ({dataset.label})
              </h3>
              <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px', marginBottom: 0 }}>
                Tracks gate crossings alongside cumulative vehicles remaining inside campus
              </p>
            </div>
          </div>

          <div style={{ width: '100%', height: 300 }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={flowWithOccupancy} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="colorIngress" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="colorEgress" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="colorOccupancy" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                <XAxis dataKey="bucket" stroke="var(--text-muted)" fontSize={11} />
                <YAxis stroke="var(--text-muted)" fontSize={11} />
                <Tooltip content={<CustomTooltip />} />
                <Legend iconType="circle" wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
                <Area type="monotone" dataKey="ingress" name="Ingress (Entering)" stroke="#3b82f6" strokeWidth={2.5} fillOpacity={1} fill="url(#colorIngress)" />
                <Area type="monotone" dataKey="egress" name="Egress (Leaving)" stroke="#10b981" strokeWidth={2.5} fillOpacity={1} fill="url(#colorEgress)" />
                <Area type="monotone" dataKey="occupancy" name="Net Inside Campus" stroke="#8b5cf6" strokeWidth={2} strokeDasharray="4 4" fillOpacity={1} fill="url(#colorOccupancy)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Fleet Categories / Live Audit Outcomes Donut */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '16px',
          padding: '22px',
          border: '1px solid var(--border-subtle)',
          boxShadow: 'var(--shadow-card)',
          display: 'flex',
          flexDirection: 'column'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '6px' }}>
            <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              {breakdownMode === 'CATEGORIES' ? 'Vehicle Categories' : 'Audit Outcomes'}
            </h3>
            <div style={{
              display: 'flex',
              backgroundColor: 'var(--bg-card-subtle)',
              padding: '2px',
              borderRadius: '6px',
              border: '1px solid var(--border-subtle)'
            }}>
              <button
                onClick={() => setBreakdownMode('CATEGORIES')}
                style={{
                  padding: '3px 8px',
                  borderRadius: '5px',
                  border: 'none',
                  fontSize: '10px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  backgroundColor: breakdownMode === 'CATEGORIES' ? 'var(--bg-card)' : 'transparent',
                  color: breakdownMode === 'CATEGORIES' ? 'var(--accent-primary)' : 'var(--text-muted)'
                }}
              >
                Fleet
              </button>
              <button
                onClick={() => setBreakdownMode('AUDIT')}
                style={{
                  padding: '3px 8px',
                  borderRadius: '5px',
                  border: 'none',
                  fontSize: '10px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  backgroundColor: breakdownMode === 'AUDIT' ? 'var(--bg-card)' : 'transparent',
                  color: breakdownMode === 'AUDIT' ? 'var(--accent-primary)' : 'var(--text-muted)'
                }}
              >
                Audit
              </button>
            </div>
          </div>
          <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: 0, marginBottom: '8px' }}>
            {breakdownMode === 'CATEGORIES' ? 'Fleet composition breakdown' : 'Live authorization & review split'}
          </p>

          <div style={{ width: '100%', height: 200 }}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={activeDonutData}
                  cx="50%"
                  cy="50%"
                  innerRadius={52}
                  outerRadius={80}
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

      {/* Row 2: Cross-Camera Corridor Audit + Structured Insights */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
        gap: '18px'
      }}>
        {/* Corridor Travel-Time Benchmark & Anomaly Table */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '16px',
          padding: '22px',
          border: '1px solid var(--border-subtle)',
          boxShadow: 'var(--shadow-card)',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px'
        }}>
          <div>
            <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Corridor Travel-Time Benchmark (Audit Engine)
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px', marginBottom: 0 }}>
              Expected transit window vs actual cross-camera handoff duration
            </p>
          </div>

          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={corridorAudits} margin={{ top: 8, right: 10, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                <XAxis dataKey="corridor" stroke="var(--text-muted)" fontSize={11} />
                <YAxis stroke="var(--text-muted)" fontSize={11} />
                <Tooltip content={<CustomTooltip />} />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                <Bar dataKey="expectedSec" name="Expected Travel (s)" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                <Bar dataKey="actualSec" name="Actual Observed (s)" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Structured Corridor Status Table */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', borderTop: '1px solid var(--border-subtle)', paddingTop: '12px' }}>
            {corridorAudits.map((c, idx) => (
              <div
                key={idx}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '7px 10px',
                  borderRadius: '8px',
                  backgroundColor: 'var(--bg-card-subtle)',
                  fontSize: '12px'
                }}
              >
                <span style={{ fontWeight: 600, color: 'var(--text-main)' }}>{c.corridor}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)', fontSize: '11px' }}>
                    {c.actualSec}s / {c.expectedSec}s ({c.delta >= 0 ? `+${c.delta}s` : `${c.delta}s`})
                  </span>
                  <span style={{
                    padding: '2px 7px',
                    borderRadius: '5px',
                    fontSize: '10px',
                    fontWeight: 800,
                    backgroundColor: `${c.color}20`,
                    color: c.color
                  }}>
                    {c.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Gate Utilization & Actionable Operational Insights */}
        <div style={{
          backgroundColor: 'var(--bg-card)',
          borderRadius: '16px',
          padding: '22px',
          border: '1px solid var(--border-subtle)',
          boxShadow: 'var(--shadow-card)',
          display: 'flex',
          flexDirection: 'column',
          gap: '18px'
        }}>
          <div>
            <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Gate Load Distribution &amp; Operational Insights
            </h3>
            <p style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px', marginBottom: '14px' }}>
              Ingress gate balance and automated reconciliation takeaways
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {dataset.gates.map((gate, i) => (
                <div key={i}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '6px' }}>
                    <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>{gate.name}</span>
                    <span style={{ color: gate.color, fontWeight: 700, fontFamily: 'var(--font-mono)' }}>
                      {gate.share}% ({gate.count.toLocaleString()} vehicles)
                    </span>
                  </div>
                  <div style={{ width: '100%', height: '8px', backgroundColor: 'var(--bg-card-subtle)', borderRadius: '4px', overflow: 'hidden' }}>
                    <div style={{ width: `${gate.share}%`, height: '100%', backgroundColor: gate.color, borderRadius: '4px' }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 3 Structured Insight Cards */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: 'auto' }}>
            <InsightBanner
              icon={<Lightbulb size={15} color="#3b82f6" />}
              title="Peak Load Balancing"
              body={`Peak surge at ${dataset.peakWindow} (${dataset.peakDetail}). Diverting 15–20% of two-wheeler ingress to Gate 2 reduces Gate 1 queue delay.`}
              tint="rgba(59, 130, 246, 0.1)"
              border="rgba(59, 130, 246, 0.25)"
            />
            <InsightBanner
              icon={<CheckCircle2 size={15} color="#10b981" />}
              title="Reconciliation & Human Review"
              body={`${dataset.autoResolvedPct}% of entries resolved automatically; ${liveSummary?.review_required_count ?? 0} live cases currently queued for operator review rather than guessed.`}
              tint="rgba(16, 185, 129, 0.1)"
              border="rgba(16, 185, 129, 0.25)"
            />
            <InsightBanner
              icon={<AlertTriangle size={15} color="#f59e0b" />}
              title="Corridor Latency Watch"
              body={
                highestRiskCorridor
                  ? `${highestRiskCorridor.corridor} averages ${highestRiskCorridor.actualSec}s vs ${highestRiskCorridor.expectedSec}s expected (+${highestRiskCorridor.delta}s). Check downstream camera ${telemetry?.cameras?.length || 4}-node handoff window.`
                  : 'All monitored corridors are operating within expected travel-time bounds.'
              }
              tint="rgba(245, 158, 11, 0.1)"
              border="rgba(245, 158, 11, 0.25)"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function KpiCard({ title, value, subtitle, icon, valueColor = 'var(--text-main)', subtitleColor = 'var(--text-secondary)' }) {
  return (
    <div style={{
      backgroundColor: 'var(--bg-card)',
      borderRadius: '14px',
      padding: '16px 18px',
      border: '1px solid var(--border-subtle)',
      boxShadow: 'var(--shadow-card)'
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 600 }}>{title}</span>
        {icon}
      </div>
      <div style={{ fontSize: '23px', fontWeight: 800, color: valueColor, marginTop: '8px', fontFamily: 'var(--font-mono)' }}>
        {value}
      </div>
      <div style={{ fontSize: '11px', color: subtitleColor, marginTop: '4px' }}>
        {subtitle}
      </div>
    </div>
  );
}

function InsightBanner({ icon, title, body, tint, border }) {
  return (
    <div style={{
      backgroundColor: tint,
      border: `1px solid ${border}`,
      borderRadius: '10px',
      padding: '10px 12px',
      display: 'flex',
      gap: '10px',
      alignItems: 'flex-start'
    }}>
      <div style={{ marginTop: '2px', flexShrink: 0 }}>{icon}</div>
      <div>
        <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--text-main)', marginBottom: '2px' }}>{title}</div>
        <div style={{ fontSize: '11px', color: 'var(--text-secondary)', lineHeight: 1.45 }}>{body}</div>
      </div>
    </div>
  );
}
