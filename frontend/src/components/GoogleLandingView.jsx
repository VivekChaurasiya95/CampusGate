import React, { useState, useEffect, useRef } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  Search,
  Camera,
  ShieldCheck,
  FileCheck2
} from 'lucide-react';
import {
  loginWithOAuth,
  checkPlateAuthorization,
  initGoogleIdentityButton,
  setStoredAuth,
  API_BASE
} from '../services/api';

export default function GoogleLandingView({
  currentUser,
  onLoginSuccess,
  onOpenApplyPass,
  onNavigateTab
}) {
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isDark, setIsDark] = useState(() => {
    if (typeof document === 'undefined') return true;
    return document.documentElement.getAttribute('data-theme') !== 'light';
  });

  const FALLBACK_CLIENT_ID = '611350784550-nccrm5bbfkcb3ffgek9tu035djj0viil.apps.googleusercontent.com';
  const [googleClientId, setGoogleClientId] = useState(
    import.meta.env.VITE_GOOGLE_CLIENT_ID || FALLBACK_CLIENT_ID
  );
  const [gsiLoaded, setGsiLoaded] = useState(false);
  const googleBtnContainerRef = useRef(null);

  // Live Plate Checker State
  const [plateQuery, setPlateQuery] = useState('');
  const [checkLoading, setCheckLoading] = useState(false);
  const [checkResult, setCheckResult] = useState(null);
  const [animatedPlaceholder, setAnimatedPlaceholder] = useState('Enter plate (e.g. MP07CA1234)');

  // Subtle typewriter placeholder cycling sample plates when input is empty
  useEffect(() => {
    if (plateQuery) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const samples = [
      'Enter plate (e.g. MP07CA1234)',
      'Check permit for DL01AB5678',
      'Verify pass: KA02MM9091',
      'Lookup plate: HR26OO2468'
    ];
    let wordIdx = 0;
    let charIdx = 0;
    let deleting = false;
    let timer = null;

    const tick = () => {
      const target = samples[wordIdx];
      if (!deleting) {
        charIdx += 1;
        setAnimatedPlaceholder(target.slice(0, charIdx));
        if (charIdx === target.length) {
          deleting = true;
          timer = setTimeout(tick, 1800);
          return;
        }
        timer = setTimeout(tick, 55);
      } else {
        charIdx -= 1;
        setAnimatedPlaceholder(target.slice(0, charIdx));
        if (charIdx === 0) {
          deleting = false;
          wordIdx = (wordIdx + 1) % samples.length;
          timer = setTimeout(tick, 320);
          return;
        }
        timer = setTimeout(tick, 28);
      }
    };

    timer = setTimeout(tick, 500);
    return () => clearTimeout(timer);
  }, [plateQuery]);

  useEffect(() => {
    const syncTheme = () => {
      setIsDark(document.documentElement.getAttribute('data-theme') !== 'light');
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  // Fetch official Google Client ID from backend
  useEffect(() => {
    async function loadConfig() {
      try {
        const res = await fetch(`${API_BASE}/auth/config`);
        const cType = res.headers.get('content-type') || '';
        if (res.ok && cType.includes('application/json')) {
          const data = await res.json();
          if (data.google_client_id && !data.google_client_id.includes('YOUR_GOOGLE_CLIENT_ID')) {
            setGoogleClientId(data.google_client_id);
          }
        }
      } catch (e) {
        console.warn('Could not fetch auth config:', e);
      }
    }
    loadConfig();
  }, []);

  // Initialize official Google Identity Services button
  useEffect(() => {
    if (!googleClientId || currentUser) return;

    const renderGoogleBtn = () => {
      if (window.google?.accounts?.id && googleBtnContainerRef.current) {
        try {
          const ok = initGoogleIdentityButton(
            googleBtnContainerRef.current,
            googleClientId,
            handleGoogleCredentialSuccess,
            { width: 320, shape: 'pill' }
          );
          if (ok) {
            setGsiLoaded(true);
            return true;
          }
        } catch (err) {
          console.warn('Google GSI button render error:', err);
        }
      }
      return false;
    };

    if (!renderGoogleBtn()) {
      const interval = setInterval(() => {
        if (renderGoogleBtn()) clearInterval(interval);
      }, 300);
      const timeout = setTimeout(() => clearInterval(interval), 6000);
      return () => {
        clearInterval(interval);
        clearTimeout(timeout);
      };
    }
  }, [googleClientId, currentUser]);

  const handleGoogleCredentialSuccess = async (googleJwt) => {
    setIsLoading(true);
    setErrorMessage('');
    try {
      const res = await fetch(`${API_BASE}/auth/oauth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: googleJwt })
      });
      const cType = res.headers.get('content-type') || '';
      if (res.ok && cType.includes('application/json')) {
        const data = await res.json();
        setStoredAuth(data.access_token, data.user);
        onLoginSuccess(data.user);
      } else {
        const err = cType.includes('application/json') ? await res.json() : { detail: 'Google authentication failed.' };
        setErrorMessage(err.detail || 'Google authentication failed.');
      }
    } catch (err) {
      setErrorMessage(`Verification error: ${err.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleTriggerGooglePopup = () => {
    setErrorMessage('');
    setIsLoading(true);

    if (googleClientId && window.google?.accounts?.oauth2) {
      try {
        const tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: googleClientId,
          scope: 'https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email openid',
          callback: async (tokenResponse) => {
            if (tokenResponse.error) {
              setIsLoading(false);
              setErrorMessage(
                `Google Sign-In Error: ${tokenResponse.error_description || tokenResponse.error}.`
              );
              return;
            }
            try {
              const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                headers: { Authorization: `Bearer ${tokenResponse.access_token}` }
              });
              const profile = await profileRes.json();

              const res = await fetch(`${API_BASE}/auth/oauth/google`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  email: profile.email,
                  name: profile.name,
                  avatar: profile.picture,
                  google_id: profile.sub
                })
              });
              const cType = res.headers.get('content-type') || '';
              if (res.ok && cType.includes('application/json')) {
                const data = await res.json();
                setStoredAuth(data.access_token, data.user);
                onLoginSuccess(data.user);
              } else {
                const err = cType.includes('application/json') ? await res.json() : {};
                setErrorMessage(err.detail || 'Google authentication failed.');
              }
            } catch (err) {
              setErrorMessage(`Sign-in error: ${err.message}`);
            } finally {
              setIsLoading(false);
            }
          }
        });
        tokenClient.requestAccessToken({ prompt: 'select_account' });
        return;
      } catch (err) {
        console.warn('OAuth2 tokenClient error:', err);
      }
    }

    setIsLoading(false);
    setErrorMessage('Google Sign-In could not initialize. Please reload the page.');
  };

  const handleCheckPlate = async (e) => {
    e.preventDefault();
    if (!plateQuery.trim()) return;
    setCheckLoading(true);
    setCheckResult(null);

    const clean = plateQuery.trim().toUpperCase().replace(/\s+/g, '');
    try {
      const res = await checkPlateAuthorization(clean);
      if (res && res.authorized) {
        setCheckResult({
          authorized: true,
          plate: clean,
          owner: res.owner,
          department: res.department,
          message: 'Authorized for campus gate entry.'
        });
      } else {
        setCheckResult({
          authorized: false,
          plate: clean,
          message: 'No active pass found for this vehicle.'
        });
      }
    } catch {
      setCheckResult({
        authorized: false,
        plate: clean,
        message: 'Could not verify plate right now.'
      });
    } finally {
      setCheckLoading(false);
    }
  };

  const logoSrc = isDark ? '/campusgate-mark-dark.png?v=3' : '/campusgate-mark-light.png?v=3';

  return (
    <div style={{
      minHeight: '100vh',
      width: '100%',
      backgroundColor: 'var(--bg-base)',
      color: 'var(--text-main)',
      display: 'flex',
      flexDirection: 'column',
      boxSizing: 'border-box'
    }}>
      {/* Minimal Sticky Top Bar — Brand & Sign In Only */}
      {!currentUser && (
        <header style={{
          position: 'sticky',
          top: 0,
          zIndex: 50,
          backdropFilter: 'blur(12px)',
          backgroundColor: 'var(--bg-base)',
          borderBottom: '1px solid var(--border-subtle)'
        }}>
          <div style={{
            maxWidth: '1080px',
            margin: '0 auto',
            padding: '0 24px',
            height: '64px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <img
                src={logoSrc}
                alt="CampusGate"
                style={{ width: '28px', height: '28px', objectFit: 'contain', display: 'block' }}
              />
              <span style={{ fontSize: '16px', fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--text-main)' }}>
                Campus<span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Gate</span>
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <button
                onClick={() => {
                  const el = document.getElementById('login-card');
                  if (el) el.scrollIntoView({ behavior: 'smooth' });
                }}
                style={{
                  padding: '8px 18px',
                  borderRadius: '999px',
                  backgroundColor: 'var(--accent-primary)',
                  color: 'var(--accent-primary-text)',
                  fontSize: '13px',
                  fontWeight: 600,
                  border: 'none',
                  cursor: 'pointer'
                }}
              >
                Sign In
              </button>
              <img
                src="/mits-logo.png?v=2"
                alt="MITS Gwalior"
                title="Madhav Institute of Technology & Science, Gwalior"
                style={{
                  width: '38px',
                  height: '38px',
                  objectFit: 'contain',
                  display: 'block',
                  flexShrink: 0,
                  background: 'transparent'
                }}
              />
            </div>
          </div>
        </header>
      )}

      {/* Main Hero */}
      <section
        className="cg-landing-hero"
        style={{
          maxWidth: '1080px',
          width: '100%',
          margin: '0 auto',
          padding: currentUser ? '32px 24px' : '64px 24px 56px',
          boxSizing: 'border-box',
          alignItems: 'center'
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', minWidth: 0 }}>
          <h1 style={{
            fontSize: 'clamp(32px, 4.5vw, 48px)',
            fontWeight: 700,
            lineHeight: 1.08,
            letterSpacing: '-0.03em',
            color: 'var(--text-main)',
            margin: 0
          }}>
            Automated Vehicle Access &amp; Auditing.
          </h1>

          <p style={{
            fontSize: '15px',
            lineHeight: 1.6,
            color: 'var(--text-secondary)',
            margin: 0,
            maxWidth: '480px'
          }}>
            Real-time license plate recognition, instant permit verification, and tamper-evident gate entry logs — built for campus security.
          </p>

          {/* Live Plate Authorization Checker */}
          <div style={{ maxWidth: '420px', marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label style={{
              fontSize: '11px',
              fontWeight: 600,
              color: 'var(--text-muted)',
              textTransform: 'uppercase',
              letterSpacing: '0.06em'
            }}>
              Check Vehicle Authorization
            </label>
            <form
              onSubmit={handleCheckPlate}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '11px',
                padding: '5px 5px 5px 12px'
              }}
            >
              <Search size={15} color="var(--text-muted)" style={{ flexShrink: 0 }} />
              <input
                type="text"
                value={plateQuery}
                onChange={(e) => setPlateQuery(e.target.value)}
                placeholder={animatedPlaceholder}
                style={{
                  flex: 1,
                  minWidth: 0,
                  background: 'none',
                  border: 'none',
                  outline: 'none',
                  fontSize: '13px',
                  fontFamily: 'var(--font-mono)',
                  color: 'var(--text-main)'
                }}
              />
              <button
                type="submit"
                disabled={checkLoading}
                style={{
                  flexShrink: 0,
                  padding: '8px 16px',
                  borderRadius: '8px',
                  backgroundColor: 'var(--accent-primary)',
                  color: 'var(--accent-primary-text)',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                {checkLoading ? 'Checking...' : 'Verify'}
              </button>
            </form>

            {checkResult && (
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '9px 12px',
                borderRadius: '9px',
                fontSize: '12px',
                backgroundColor: checkResult.authorized ? 'var(--color-emerald-bg)' : 'var(--color-crimson-bg)',
                border: `1px solid ${checkResult.authorized ? 'var(--color-emerald-border)' : 'var(--color-crimson-border)'}`,
                color: checkResult.authorized ? 'var(--color-emerald)' : 'var(--color-crimson)'
              }}>
                {checkResult.authorized ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                <span>
                  <strong style={{ fontFamily: 'var(--font-mono)' }}>{checkResult.plate}</strong> — {checkResult.message}
                  {checkResult.owner ? ` (${checkResult.owner})` : ''}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Google Sign-In Card */}
        {!currentUser && (
          <div
            id="login-card"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-subtle)',
              borderRadius: '16px',
              padding: '28px',
              display: 'flex',
              flexDirection: 'column',
              gap: '18px',
              boxShadow: 'var(--shadow-card)'
            }}
          >
            <div>
              <h2 style={{ fontSize: '18px', fontWeight: 700, color: 'var(--text-main)', margin: 0, letterSpacing: '-0.01em' }}>
                Sign in to CampusGate
              </h2>
              <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '6px 0 0', lineHeight: 1.5 }}>
                Use your Google account to view your digital vehicle pass or access the operator console.
              </p>
            </div>

            {errorMessage && (
              <div style={{
                padding: '10px 12px',
                borderRadius: '9px',
                backgroundColor: 'var(--color-crimson-bg)',
                border: '1px solid var(--color-crimson-border)',
                color: 'var(--color-crimson)',
                fontSize: '12px',
                lineHeight: 1.45
              }}>
                {errorMessage}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
              <div ref={googleBtnContainerRef} style={{ minHeight: '44px', display: 'flex', justifyContent: 'center' }} />

              {!gsiLoaded && (
                <button
                  type="button"
                  onClick={handleTriggerGooglePopup}
                  disabled={isLoading}
                  style={{
                    width: '100%',
                    padding: '11px 16px',
                    borderRadius: '999px',
                    backgroundColor: 'var(--accent-primary)',
                    color: 'var(--accent-primary-text)',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: isLoading ? 'wait' : 'pointer'
                  }}
                >
                  {isLoading ? 'Signing in...' : 'Continue with Google'}
                </button>
              )}
            </div>

            <div style={{
              borderTop: '1px solid var(--border-subtle)',
              paddingTop: '16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              fontSize: '12px',
              color: 'var(--text-muted)'
            }}>
              <span>New to campus?</span>
              <button
                type="button"
                onClick={() => {
                  if (onOpenApplyPass) {
                    onOpenApplyPass();
                  } else {
                    window.location.href = '/?tab=settings&view=form';
                  }
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  borderBottom: '1px solid var(--border-medium)',
                  padding: '0 0 1px 0',
                  color: 'var(--text-main)',
                  fontSize: '12px',
                  fontWeight: 600,
                  textDecoration: 'none',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px'
                }}
              >
                <span>Apply for a pass</span>
                <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* How It Works */}
      <section style={{
        borderTop: '1px solid var(--border-subtle)',
        backgroundColor: 'var(--bg-surface)',
        width: '100%'
      }}>
        <div style={{
          maxWidth: '1080px',
          margin: '0 auto',
          padding: '48px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: '28px'
        }}>
          <div>
            <h2 style={{ fontSize: '19px', fontWeight: 700, color: 'var(--text-main)', margin: 0, letterSpacing: '-0.015em' }}>
              How it works
            </h2>
            <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0' }}>
              From gate camera capture to verified entry log.
            </p>
          </div>

          <div className="cg-landing-cols">
            {[
              {
                num: '01',
                icon: Camera,
                title: 'Camera Capture',
                desc: 'RTSP gate cameras detect approaching vehicles and crop license plates in real time using YOLOv11.'
              },
              {
                num: '02',
                icon: ShieldCheck,
                title: 'Instant Verification',
                desc: 'Multi-frame character recognition resolves the plate and checks it against the authorized campus registry.'
              },
              {
                num: '03',
                icon: FileCheck2,
                title: 'Logged & Cleared',
                desc: 'Authorized passes clear automatically. Unknown or low-confidence reads route cleanly to operator review.'
              }
            ].map((step) => {
              const StepIcon = step.icon;
              return (
                <div
                  key={step.num}
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '14px',
                    padding: '22px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '14px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{
                      width: '36px',
                      height: '36px',
                      borderRadius: '10px',
                      backgroundColor: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--text-main)'
                    }}>
                      <StepIcon size={17} strokeWidth={1.9} />
                    </div>
                    <span style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: '11px',
                      fontWeight: 600,
                      color: 'var(--text-muted)',
                      padding: '3px 8px',
                      borderRadius: '6px',
                      border: '1px solid var(--border-subtle)',
                      backgroundColor: 'var(--bg-surface)'
                    }}>
                      {step.num}
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <h3 style={{ fontSize: '14.5px', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                      {step.title}
                    </h3>
                    <p style={{ fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.55, margin: 0 }}>
                      {step.desc}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Core System */}
      <section style={{
        maxWidth: '1080px',
        width: '100%',
        margin: '0 auto',
        padding: '48px 24px',
        display: 'flex',
        flexDirection: 'column',
        gap: '24px'
      }}>
        <div>
          <h2 style={{ fontSize: '19px', fontWeight: 700, color: 'var(--text-main)', margin: 0, letterSpacing: '-0.015em' }}>
            Core System
          </h2>
          <p style={{ fontSize: '13px', color: 'var(--text-muted)', margin: '4px 0 0' }}>
            Built for reliable multi-gate campus operations.
          </p>
        </div>

        <div className="cg-landing-cols">
          {[
            {
              title: 'Multi-Camera Handoff',
              desc: 'Shared vision engine tracks vehicles across entry, parking, and exit nodes without duplicating model load.'
            },
            {
              title: 'Digital Vehicle Pass',
              desc: 'Students and faculty register vehicles via mobile QR and carry a scannable digital clearance pass.'
            },
            {
              title: 'Reviewable Audit Log',
              desc: 'Every entry event, camera snapshot, and guard decision is persisted in PostgreSQL with filters and CSV export.'
            }
          ].map((item) => (
            <div
              key={item.title}
              style={{
                backgroundColor: 'var(--bg-card)',
                border: '1px solid var(--border-subtle)',
                borderRadius: '14px',
                padding: '20px',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px'
              }}
            >
              <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-main)', margin: 0 }}>
                {item.title}
              </h3>
              <p style={{ fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.55, margin: 0 }}>
                {item.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Minimal Footer */}
      <footer style={{
        marginTop: 'auto',
        borderTop: '1px solid var(--border-subtle)',
        width: '100%'
      }}>
        <div style={{
          maxWidth: '1080px',
          margin: '0 auto',
          padding: '20px 24px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          fontSize: '12px',
          color: 'var(--text-muted)'
        }}>
          <span>© CampusGate</span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <span>Powered by</span>
            <img
              src="/sdc-logo.png?v=2"
              alt="SDC"
              title="Software Development Club"
              style={{
                width: '24px',
                height: '24px',
                objectFit: 'contain',
                display: 'block',
                background: 'transparent'
              }}
            />
          </div>
        </div>
      </footer>

      <style>{`
        .cg-landing-hero {
          display: grid;
          grid-template-columns: ${currentUser ? '1fr' : 'minmax(0, 1.25fr) minmax(300px, 0.9fr)'};
          gap: 44px;
        }
        .cg-landing-cols {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 18px;
        }
        @media (max-width: 820px) {
          .cg-landing-hero {
            grid-template-columns: 1fr;
            gap: 28px;
          }
          .cg-landing-cols {
            grid-template-columns: 1fr;
          }
        }
      `}</style>
    </div>
  );
}
