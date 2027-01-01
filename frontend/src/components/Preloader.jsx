import React, { useEffect, useState } from 'react';

const Preloader = () => {
  const [fading, setFading] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const fadeTimer = setTimeout(() => setFading(true), 2600);
    const doneTimer = setTimeout(() => setDone(true), 3160);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, []);

  if (done) return null;

  return (
    <div
      className={`cg-preloader ${fading ? 'cg-preloader--fade' : ''}`}
      role="status"
      aria-label="Loading CampusGate"
    >
      <div className="cg-lockup">
        <img
          src="/campusgate-icon.png"
          alt=""
          className="cg-lockup__icon"
        />
        <div className="cg-lockup__mask">
          <span className="cg-lockup__word">
            <span className="cg-word-campus">Campus</span>
            <span className="cg-word-gate">Gate</span>
          </span>
        </div>
      </div>

      <style>{`
        .cg-preloader {
          position: fixed;
          inset: 0;
          z-index: 99999;
          display: flex;
          align-items: center;
          justify-content: center;
          background: radial-gradient(circle at 50% 45%, #111827 0%, #09090b 65%);
          opacity: 1;
          transition: opacity 550ms cubic-bezier(0.22, 1, 0.36, 1), visibility 550ms;
          pointer-events: all;
        }
        .cg-preloader--fade {
          opacity: 0;
          visibility: hidden;
          pointer-events: none;
        }

        .cg-lockup {
          display: flex;
          align-items: center;
          gap: 14px;
        }

        /* Step 1: Icon fades in centered; Step 2: container expands & icon slides left */
        .cg-lockup__icon {
          width: 48px;
          height: 48px;
          border-radius: 12px;
          object-fit: cover;
          display: block;
          flex-shrink: 0;
          position: relative;
          z-index: 2;
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.08);
          opacity: 0;
          transform: translateX(0) scale(0.84);
          animation: cg-icon-enter 650ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }

        .cg-lockup__mask {
          overflow: hidden;
          max-width: 0;
          margin-left: -14px;
          opacity: 0;
          animation: cg-reveal-width 900ms cubic-bezier(0.16, 1, 0.3, 1) 850ms forwards;
        }

        .cg-lockup__word {
          display: inline-block;
          white-space: nowrap;
          font-family: 'Outfit', system-ui, -apple-system, sans-serif;
          font-size: 30px;
          font-weight: 700;
          letter-spacing: -0.025em;
          line-height: 1;
          padding-right: 4px;
          transform: translateX(-24px);
          animation: cg-text-slide 900ms cubic-bezier(0.16, 1, 0.3, 1) 850ms forwards;
        }

        .cg-word-campus {
          color: #f8fafc;
        }
        .cg-word-gate {
          color: #3b82f6;
        }

        @keyframes cg-icon-enter {
          to {
            opacity: 1;
            transform: translateX(0) scale(1);
          }
        }

        @keyframes cg-reveal-width {
          from {
            max-width: 0;
            margin-left: -14px;
            opacity: 0;
          }
          25% {
            opacity: 1;
          }
          to {
            max-width: 210px;
            margin-left: 0;
            opacity: 1;
          }
        }

        @keyframes cg-text-slide {
          from {
            transform: translateX(-20px);
          }
          to {
            transform: translateX(0);
          }
        }

        @media (max-width: 480px) {
          .cg-lockup {
            gap: 11px;
          }
          .cg-lockup__icon {
            width: 40px;
            height: 40px;
            border-radius: 10px;
          }
          .cg-lockup__word {
            font-size: 25px;
          }
          @keyframes cg-reveal-width {
            from {
              max-width: 0;
              margin-left: -11px;
              opacity: 0;
            }
            25% {
              opacity: 1;
            }
            to {
              max-width: 175px;
              margin-left: 0;
              opacity: 1;
            }
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .cg-lockup__icon,
          .cg-lockup__mask,
          .cg-lockup__word {
            animation: none;
            opacity: 1;
            transform: none;
            max-width: none;
            margin-left: 0;
          }
        }
      `}</style>
    </div>
  );
};

export default Preloader;
