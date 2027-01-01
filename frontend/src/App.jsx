import React, { useState, useEffect } from 'react';
import Sidebar from './components/Sidebar';
import Header from './components/Header';
import DashboardView from './components/DashboardView';
import LiveMonitoringView from './components/LiveMonitoringView';
import VehiclesView from './components/VehiclesView';
import EventsView from './components/EventsView';
import AnalyticsView from './components/AnalyticsView';
import SettingsView from './components/SettingsView';
import InfrastructureView from './components/InfrastructureView';
import GuardStationView from './components/GuardStationView';
import PublicHomeView from './components/PublicHomeView';
import UserProfileView from './components/UserProfileView';
import VehicleDetailsModal from './components/VehicleDetailsModal';
import AddCameraModal from './components/AddCameraModal';
import AuthModal from './components/AuthModal';
import GoogleLandingView from './components/GoogleLandingView';
import UserHomeView from './components/UserHomeView';
import DeveloperView from './components/DeveloperView';
import Preloader from './components/Preloader';
import {
  getCameras,
  addCamera,
  deleteCamera,
  getEntries,
  getEntriesSummary,
  getAuthorizedVehicles,
  addAuthorizedVehicle,
  updateAuthorizedVehicle,
  deleteAuthorizedVehicle,
  triggerSimulation,
  controlBarrier,
  resolveEntryReview,
  connectLiveFeed,
  getStoredUser,
  setStoredAuth,
  clearStoredAuth,
  MOCK_CAMERAS,
  MOCK_RECENT_ENTRIES,
  MOCK_REGISTERED_VEHICLES,
  MOCK_SECURITY_EVENTS,
  API_BASE
} from './services/api';

export default function App() {
  // Global Authentication State - returns null if not signed in to show Landing Screen
  const [currentUser, setCurrentUser] = useState(() => {
    return getStoredUser() || null;
  });

  const handleSignOut = () => {
    clearStoredAuth();
    localStorage.removeItem('campusgate_active_tab');
    setCurrentUser(null);
    setActiveTab('home');
    showToast('Signed out of CampusGate', 'info');
  };

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isPublicFormRoute, setIsPublicFormRoute] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const path = window.location.pathname.toLowerCase();
    return (
      path === '/register' ||
      params.get('view') === 'form' ||
      params.get('action') === 'register' ||
      params.get('tab') === 'settings'
    );
  });
  const [activeTab, setActiveTabState] = useState(() => {
    return localStorage.getItem('campusgate_active_tab') || 'home';
  });
  const setActiveTab = (tab) => {
    localStorage.setItem('campusgate_active_tab', tab);
    setActiveTabState(tab);
    setIsMobileMenuOpen(false);
  };
  const [selectedVehicle, setSelectedVehicle] = useState(null);
  const [isAddCameraModalOpen, setIsAddCameraModalOpen] = useState(false);
  const [wsStatus, setWsStatus] = useState('DISCONNECTED');
  const [toastMessage, setToastMessage] = useState(null);

  const showToast = (msg, type = 'info') => {
    setToastMessage({ msg, type });
    setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  };

  // Theme state (White & Black dual-mode, defaulting to 'light')
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem('campusgate_theme') || 'light';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('campusgate_theme', theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme(prev => (prev === 'light' ? 'dark' : 'light'));
  };

  // Switch persona or login
  const handleLoginSuccess = (user) => {
    setStoredAuth(null, user);
    setCurrentUser(user);
    showToast(`Welcome back, ${user.name}! Signed in as ${user.role.toUpperCase()}`, 'success');
    setActiveTab('home'); // First page after login is always the customized Home page!
  };

  // Core Datasets (live from backend, zero hardcoded mock defaults)
  const [stats, setStats] = useState({
    totalToday: 0,
    verifiedToday: 0,
    unknownToday: 0,
    activeAlerts: 0,
    totalRegistered: 0
  });

  const [cameras, setCameras] = useState([]);
  const [recentEntries, setRecentEntries] = useState([]);
  const [registeredVehicles, setRegisteredVehicles] = useState([]);
  const [securityEvents, setSecurityEvents] = useState([]);
  const [settingsInitialView, setSettingsInitialView] = useState('overview');

  // Check URL query parameters or pathname for direct navigation or OAuth callbacks
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const path = window.location.pathname.toLowerCase();

    // Check for Google OAuth redirect callback tokens
    const token = params.get('token') || params.get('jwt') || params.get('access_token');
    const authError = params.get('auth_error');

    if (authError) {
      showToast(`Google Sign-In failed: ${decodeURIComponent(authError)}`, 'error');
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState({}, document.title, cleanUrl);
    } else if (token) {
      localStorage.setItem('campusgate_jwt', token);
      fetch(`${API_BASE}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` }
      })
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (data && data.user) {
            setStoredAuth(token, data.user);
            setCurrentUser(data.user);
            showToast(`Welcome back, ${data.user.name}! Signed in via Google OAuth.`, 'success');
            setActiveTab('home');
          }
        })
        .catch(err => console.warn('Could not verify OAuth token profile:', err));

      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState({}, document.title, cleanUrl);
    }

    if (path === '/developer' || path === '/developers' || params.get('tab') === 'developer') {
      setActiveTab('developer');
    } else if (path === '/register' || params.get('tab') === 'settings' || params.get('view') === 'form' || params.get('action') === 'register') {
      setIsPublicFormRoute(true);
      setActiveTab('apply_pass');
    }
  }, []);

  // Fetch initial & authenticated data whenever user session changes
  useEffect(() => {
    async function loadData() {
      // 1. Fetch live audit summary from database/redis
      try {
        const summary = await getEntriesSummary();
        if (summary) {
          setStats(prev => ({
            ...prev,
            totalToday: summary.total_entries || 0,
            verifiedToday: summary.authorized_count || 0,
            unknownToday: (summary.unauthorized_count || 0) + (summary.review_required_count || 0),
            activeAlerts: (summary.review_required_count || 0) + (summary.unresolved_count || 0)
          }));
        }
      } catch (e) {
        console.warn('Error loading summary:', e);
      }

      // 2. Fetch live cameras (no fallback to fake mock cameras)
      const cams = await getCameras();
      setCameras(Array.isArray(cams) ? cams : []);

      // 3. Fetch recent entry audit trail & derive flagged security events
      const entries = await getEntries(50);
      setRecentEntries(Array.isArray(entries) ? entries : []);
      if (Array.isArray(entries)) {
        const flagged = entries
          .filter(e => e.entry_status !== 'AUTHORIZED' || e.identity_status === 'REVIEW_REQUIRED')
          .map(e => ({
            id: e.id,
            time: new Date(e.first_seen_at || Date.now()).toLocaleTimeString(),
            vehicle_no: e.plate_number || 'UNKNOWN',
            type: e.identity_status === 'REVIEW_REQUIRED' ? 'Review Required' : 'Unlisted',
            camera: e.camera_name || 'Gate Camera',
            status: 'Open',
            severity: e.entry_status === 'NOT_MATCHED' ? 'high' : 'medium',
            action_taken: e.review_reason || 'Pending Operator Audit',
            image_url: e.image_url
          }));
        setSecurityEvents(flagged);
      }

      // 4. Fetch authorized vehicles roster
      const auth = await getAuthorizedVehicles();
      setRegisteredVehicles(Array.isArray(auth) ? auth : []);
      setStats(prev => ({ ...prev, totalRegistered: Array.isArray(auth) ? auth.length : 0 }));
    }
    loadData();
  }, [currentUser?.email]);

  // Periodically sync entry logs from backend DB (captures events written by vision-worker container)
  useEffect(() => {
    if (!currentUser?.email) return;
    if (!['events', 'overview', 'guard_console'].includes(activeTab)) return;

    let active = true;
    const syncEntries = async () => {
      if (document.hidden) return;
      try {
        const [entries, summary] = await Promise.all([
          getEntries(50),
          getEntriesSummary()
        ]);
        if (!active) return;
        if (Array.isArray(entries)) {
          setRecentEntries(entries);
          const flagged = entries
            .filter(e => e.entry_status !== 'AUTHORIZED' || e.identity_status === 'REVIEW_REQUIRED')
            .map(e => ({
              id: e.id,
              time: new Date(e.first_seen_at || Date.now()).toLocaleTimeString(),
              vehicle_no: e.plate_number || 'UNKNOWN',
              type: e.identity_status === 'REVIEW_REQUIRED' ? 'Review Required' : 'Unlisted',
              camera: e.camera_name || 'Gate Camera',
              status: 'Open',
              severity: e.entry_status === 'NOT_MATCHED' ? 'high' : 'medium',
              action_taken: e.review_reason || 'Pending Operator Audit',
              image_url: e.image_url
            }));
          setSecurityEvents(flagged);
        }
        if (summary) {
          setStats(prev => ({
            ...prev,
            totalToday: summary.total_entries_today || 0,
            verifiedToday: summary.authorized_count || 0,
            unknownToday: (summary.unauthorized_count || 0) + (summary.review_required_count || 0),
            activeAlerts: (summary.review_required_count || 0) + (summary.unresolved_count || 0)
          }));
        }
      } catch {
        // Ignore transient sync errors
      }
    };

    syncEntries();
    const timer = setInterval(syncEntries, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [currentUser?.email, activeTab]);

  // Connect WebSocket once on mount
  useEffect(() => {
    const cleanupWs = connectLiveFeed(
      (data) => handleIncomingLiveEvent(data),
      (status) => setWsStatus(status)
    );

    return () => cleanupWs();
  }, []);

  const handleIncomingLiveEvent = (data) => {
    if (!data || data.type === 'BARRIER_EVENT') return;
    const isAuthorized = (data.entry_status || data.authorization_state) === 'AUTHORIZED';
    const plate = data.plate_number || data.plate || 'UNKNOWN';
    const newEntry = {
      id: data.id || data.entry_id || `ent-${Date.now()}`,
      plate_number: plate,
      confidence: data.confidence || 0.96,
      entry_status: data.entry_status || data.authorization_state || (isAuthorized ? 'AUTHORIZED' : 'FLAGGED_UNLISTED'),
      identity_status: data.identity_status || 'IDENTIFIED',
      review_reason: data.review_reason || (isAuthorized ? 'Automated Clearance' : 'Manual Guard Check'),
      first_seen_at: data.first_seen_at || new Date().toISOString(),
      camera_name: data.camera_name || data.camera_id || 'Gate 1 - Main Entry',
      vehicle_type: 'Car',
      make_model: 'Campus Vehicle',
      color: 'Silver',
      owner_name: isAuthorized ? 'Authorized Member' : 'Unregistered Visitor',
      associated_person: isAuthorized ? 'Campus Member' : 'Guest Pass',
      image_url: data.image_url || (data.plate_crop_path ? `${API_BASE}/vision/crops/${encodeURIComponent(data.plate_crop_path)}` : null),
      timeline: [
        {
          time: new Date().toLocaleTimeString(),
          location: data.camera_name || data.camera_id || 'Gate 1 - Main Entry',
          action: isAuthorized ? 'Entry Granted' : 'Alert Triggered',
          status: isAuthorized ? 'verified' : 'alert'
        }
      ]
    };

    setRecentEntries(prev => [newEntry, ...prev.slice(0, 29)]);
    setStats(prev => ({
      ...prev,
      totalToday: prev.totalToday + 1,
      verifiedToday: isAuthorized ? prev.verifiedToday + 1 : prev.verifiedToday,
      unknownToday: !isAuthorized ? prev.unknownToday + 1 : prev.unknownToday,
      activeAlerts: !isAuthorized ? prev.activeAlerts + 1 : prev.activeAlerts
    }));

    showToast(
      `${newEntry.plate_number} detected at ${newEntry.camera_name} — ${newEntry.entry_status}`,
      isAuthorized ? 'success' : 'alert'
    );
  };

  // Live Ingestion Trigger (Backend only, no fake local plate injection)
  const handleTriggerSimulation = async () => {
    try {
      const liveSim = await triggerSimulation();
      if (liveSim) {
        showToast(`Event processed: ${liveSim.plate_number}`, 'success');
        return;
      }
      showToast('No active camera detection available for simulation', 'info');
    } catch (err) {
      showToast('Backend simulation unavailable', 'alert');
    }
  };

  // Vehicle Management - Wired to Backend Database
  const handleAddVehicle = async (newVehicle) => {
    const saved = await addAuthorizedVehicle(newVehicle);
    setRegisteredVehicles(prev => [saved, ...prev]);
    setStats(prev => ({ ...prev, totalRegistered: prev.totalRegistered + 1 }));
    showToast(`Vehicle ${newVehicle.plate_number} registered successfully!`, 'success');
  };

  const handleUpdateVehicle = async (updated) => {
    setRegisteredVehicles(prev => prev.map(v => v.plate_number === updated.plate_number ? { ...v, ...updated } : v));
    try {
      await updateAuthorizedVehicle(updated.plate_number, updated);
      showToast(`Vehicle ${updated.plate_number} details saved!`, 'success');
    } catch (e) {
      console.warn('Update vehicle failed:', e);
    }
  };

  const handleDeleteVehicle = async (plateNumber) => {
    setRegisteredVehicles(prev => prev.filter(v => v.plate_number !== plateNumber));
    setStats(prev => ({ ...prev, totalRegistered: Math.max(0, prev.totalRegistered - 1) }));
    try {
      await deleteAuthorizedVehicle(plateNumber);
      showToast(`Vehicle ${plateNumber} removed from database registry`, 'info');
    } catch (e) {
      console.warn('Delete vehicle failed:', e);
    }
  };

  const handleResolveEvent = async (eventId, action) => {
    const newAuthState = action === 'ALLOW' ? 'AUTHORIZED' : 'NOT_MATCHED';
    const newIdentityState = action === 'ALLOW' ? 'IDENTIFIED' : 'UNRESOLVED';

    setSecurityEvents(prev => prev.map(e => {
      if (e.id === eventId) {
        return {
          ...e,
          status: action === 'ALLOW' ? 'Cleared' : 'Intercepted',
          action_taken: action === 'ALLOW' ? 'Guard Overridden - Allowed' : 'Security Patrol Dispatched'
        };
      }
      return e;
    }));
    setRecentEntries(prev => prev.map(e => {
      if (e.id === eventId) {
        return {
          ...e,
          entry_status: newAuthState,
          identity_status: newIdentityState,
          review_reason: action === 'ALLOW' ? 'Approved by Operator' : 'Rejected by Operator'
        };
      }
      return e;
    }));

    const isEphemeral = !eventId || /^(ent|sim|evt)-/.test(String(eventId));
    if (!isEphemeral) {
      try {
        await resolveEntryReview(eventId, action === 'ALLOW' ? 'APPROVED' : 'REJECTED');
      } catch (e) {
        console.warn('Resolve event failed:', e);
      }
    }
    showToast(`Incident resolved: ${action}`, 'success');
  };

  const handleBarrierAction = async (action, plate = null) => {
    try {
      await controlBarrier(action, 'Gate 1 - Main Ingress', plate);
      showToast(`Gate Barrier ${action === 'OPEN' ? 'Raised' : 'Lowered'}`, 'success');
    } catch (e) {
      console.warn('Barrier action failed:', e);
    }
  };

  const handleIssueVisitorPass = (plateNumber, visitorData) => {
    handleAddVehicle({
      id: Date.now(),
      plate_number: plateNumber,
      owner_name: visitorData.driverName,
      associated_person: `Visitor (Host: ${visitorData.hostPerson})`,
      department: `Visitor Pass - ${visitorData.purpose}`,
      vehicle_type: visitorData.vehicleType || 'Car',
      valid_till: 'Today (Temporary Clearance)',
      status: 'Active',
      passes_issued: 1
    });
    showToast(`1-Day Visitor Pass generated for ${plateNumber}!`, 'success');
  };

  const role = currentUser?.role || 'user';
  const isGuardOrAdmin = role === 'guard' || role === 'admin';
  const isAdmin = role === 'admin';

  // Public QR Vehicle Registration Route (accessible on mobile without login)
  if (!currentUser && isPublicFormRoute) {
    return (
      <>
        <Preloader />
        <div style={{ minHeight: '100vh', backgroundColor: 'var(--bg-base)', color: 'var(--text-main)', padding: '20px 14px' }}>
          <SettingsView
            vehicles={registeredVehicles}
            onAddVehicle={handleAddVehicle}
            onUpdateVehicle={handleUpdateVehicle}
            onDeleteVehicle={handleDeleteVehicle}
            initialView="form"
            isPublicPortal={true}
            onBackToHome={() => {
              window.history.replaceState({}, document.title, '/');
              setIsPublicFormRoute(false);
            }}
          />
        </div>
      </>
    );
  }

  // If not authenticated, render the dedicated 1-page Google Sign-In Landing View
  if (!currentUser) {
    return (
      <>
        <Preloader />
        <GoogleLandingView onLoginSuccess={handleLoginSuccess} />
      </>
    );
  }

  return (
    <>
      <Preloader />
      <div style={{
      display: 'flex',
      minHeight: '100vh',
      width: '100%',
      maxWidth: '100vw',
      overflowX: 'hidden',
      backgroundColor: 'var(--bg-base)',
      color: 'var(--text-main)'
    }}>
      {/* Role-Aware Global Sidebar */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        currentUser={currentUser}
        stats={stats}
        onSignOut={handleSignOut}
        isMobileOpen={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
      />

      {/* Main Content Area */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, width: '100%', overflowX: 'hidden' }}>
        {/* Top Header with User Profile & Simulation Actions */}
        <Header
          onSearch={(query) => console.log('Search:', query)}
          onTriggerSimulation={handleTriggerSimulation}
          wsStatus={wsStatus}
          currentUser={currentUser}
          onSignOut={handleSignOut}
          theme={theme}
          toggleTheme={toggleTheme}
          onNavigateHome={() => setActiveTab('home')}
          onNavigateProfile={() => setActiveTab('profile')}
          onToggleMobileMenu={() => setIsMobileMenuOpen(prev => !prev)}
        />

        {/* Global Router Canvas */}
        <main className="cg-main" style={{
          flex: 1,
          padding: activeTab === 'landing' ? 0 : '24px 28px',
          overflowY: 'auto',
          overflowX: 'hidden',
          minWidth: 0,
          width: '100%'
        }}>
          {/* =========================================================
              1. MEMBER BASE APPS (Strictly for all authenticated users)
             ========================================================= */}
          {activeTab === 'home' && (
            <UserHomeView
              currentUser={currentUser}
              onOpenApplyPass={() => setActiveTab('apply_pass')}
              onNavigateTab={(tab) => setActiveTab(tab)}
            />
          )}

          {(activeTab === 'digital_pass' || activeTab === 'profile') && (
            <UserProfileView
              currentUser={currentUser}
              onBackToHome={() => setActiveTab('home')}
              onNavigateToSettings={() => setActiveTab('apply_pass')}
            />
          )}

          {activeTab === 'apply_pass' && (
            <div style={{ maxWidth: '1000px', margin: '0 auto' }}>
              <SettingsView
                vehicles={registeredVehicles}
                onAddVehicle={handleAddVehicle}
                onUpdateVehicle={handleUpdateVehicle}
                onDeleteVehicle={handleDeleteVehicle}
                initialView="overview"
              />
            </div>
          )}

          {activeTab === 'landing' && (
            <GoogleLandingView
              currentUser={currentUser}
              onLoginSuccess={handleLoginSuccess}
              onOpenApplyPass={() => setActiveTab('apply_pass')}
              onNavigateTab={(tab) => setActiveTab(tab)}
            />
          )}

          {activeTab === 'developer' && (
            <DeveloperView />
          )}

          {/* =========================================================
              2. EXTRA: GUARD OPERATIONS TABS (Guard + Admin only)
              (Administrative CCTV & Ingress Overview are strictly protected)
             ========================================================= */}
          {isGuardOrAdmin && (
            <>
              {activeTab === 'overview' && (
                <DashboardView
                  stats={stats}
                  cameras={cameras}
                  recentEntries={recentEntries}
                  onSelectEntry={(entry) => setSelectedVehicle(entry)}
                  onNavigateTab={(tab) => setActiveTab(tab)}
                  onAddCameraClick={() => setIsAddCameraModalOpen(true)}
                />
              )}
              {activeTab === 'guard_console' && (
                <GuardStationView
                  cameras={cameras}
                  onAllowEntry={async () => {
                    await handleBarrierAction('OPEN');
                    showToast('Entry Granted - Gate Barrier Raised', 'success');
                  }}
                  onRejectEntry={async () => {
                    await handleBarrierAction('CLOSE');
                    showToast('Entry Denied - Gate Barrier Locked Down', 'alert');
                  }}
                  onIssueVisitorPass={handleIssueVisitorPass}
                  recentEntries={recentEntries}
                />
              )}

              {activeTab === 'events' && (
                <EventsView
                  events={securityEvents}
                  recentEntries={recentEntries}
                  cameras={cameras}
                  onResolveEvent={handleResolveEvent}
                  isAdmin={isAdmin}
                  onLogsDeleted={async () => {
                    const [entries, summary] = await Promise.all([
                      getEntries(50),
                      getEntriesSummary()
                    ]);
                    setRecentEntries(Array.isArray(entries) ? entries : []);
                    if (summary) setStats(summary);
                    showToast('Selected date logs deleted.', 'success');
                  }}
                />
              )}
            </>
          )}

          {/* =========================================================
              3. EXTRA: ADMIN GOVERNANCE TABS (Admin only)
             ========================================================= */}
          {isAdmin && (
            <>
              {activeTab === 'live' && (
                <LiveMonitoringView
                  cameras={cameras}
                  onAddCameraClick={() => setIsAddCameraModalOpen(true)}
                  onDeleteCamera={async (id) => {
                    try {
                      await deleteCamera(id);
                      setCameras(prev => prev.filter(c => c.id !== id));
                      showToast('Camera node permanently removed', 'info');
                    } catch (err) {
                      showToast(err.message || 'Failed to delete camera from backend', 'alert');
                    }
                  }}
                  onSelectVehicle={(v) => setSelectedVehicle(v)}
                />
              )}

              {/* Infrastructure & Nodes strictly restricted to Admin */}
              {activeTab === 'settings' && (
                <InfrastructureView
                  cameras={cameras}
                  onAddCameraClick={() => setIsAddCameraModalOpen(true)}
                  onDeleteCamera={async (id) => {
                    try {
                      await deleteCamera(id);
                      setCameras(prev => prev.filter(c => c.id !== id));
                      showToast('Camera node permanently removed', 'info');
                    } catch (err) {
                      showToast(err.message || 'Failed to delete camera from backend', 'alert');
                    }
                  }}
                  onLoadDemoCameras={() => {
                    setCameras(MOCK_CAMERAS);
                    showToast('Default gate camera nodes loaded!', 'success');
                  }}
                />
              )}

              {activeTab === 'roster' && (
                <VehiclesView
                  vehicles={registeredVehicles}
                  onAddVehicle={handleAddVehicle}
                  onUpdateVehicle={handleUpdateVehicle}
                  onDeleteVehicle={handleDeleteVehicle}
                  onSelectVehicle={(v) => setSelectedVehicle(v)}
                />
              )}

              {activeTab === 'analytics' && (
                <AnalyticsView />
              )}
            </>
          )}
        </main>
      </div>

      {/* OAuth Login & Session Verification Modal */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        onLoginSuccess={handleLoginSuccess}
        onSignOut={handleSignOut}
        currentUser={currentUser}
      />

      {/* Add Camera Modal Overlay */}
      <AddCameraModal
        isOpen={isAddCameraModalOpen}
        onClose={() => setIsAddCameraModalOpen(false)}
        onAddCamera={async (newCam) => {
          try {
            const saved = await addCamera(newCam);
            setCameras(prev => [...prev, saved]);
            showToast(`Camera node "${newCam.name}" configured and active!`, 'success');
          } catch (err) {
            showToast(err.message || 'Failed to add camera node', 'alert');
          }
        }}
      />

      {/* Vehicle Inspector Modal */}
      {selectedVehicle && (
        <VehicleDetailsModal
          vehicle={selectedVehicle}
          onClose={() => setSelectedVehicle(null)}
          onTrackOnMap={(v) => {
            setSelectedVehicle(v);
            setActiveTab('live');
          }}
        />
      )}

      {/* Real-Time Toast Alert */}
      {toastMessage && (
        <div style={{
          position: 'fixed',
          bottom: '24px',
          right: '24px',
          backgroundColor: toastMessage.type === 'alert' ? 'var(--color-crimson-bg)' : 'var(--color-emerald-bg)',
          border: `1px solid ${toastMessage.type === 'alert' ? 'var(--color-crimson-border)' : 'var(--color-emerald-border)'}`,
          borderRadius: '12px',
          padding: '12px 18px',
          boxShadow: 'var(--shadow-elevated)',
          zIndex: 200,
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          color: toastMessage.type === 'alert' ? 'var(--color-crimson)' : 'var(--color-emerald)',
          fontSize: '13px',
          fontWeight: 700
        }}>
          <span>{toastMessage.msg}</span>
        </div>
      )}
    </div>
    </>
  );
}
