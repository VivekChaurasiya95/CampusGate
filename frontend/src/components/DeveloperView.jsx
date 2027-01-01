import React, { useState } from 'react';
import Avatar from './Avatar';
import sarveshPic from '../assets/sarvesh.png';
import {
  Mail,
  Copy,
  Check
} from 'lucide-react';
import './DeveloperView.css';

const LinkedInIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
    <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.46 8.76a1.67 1.67 0 1 0 0-3.34 1.67 1.67 0 0 0 0 3.34M5.07 18.5h2.78v-8.37H5.07v8.37z" />
  </svg>
);

const GitHubIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 2A10 10 0 0 0 2 12c0 4.42 2.87 8.17 6.84 9.5.5.08.66-.23.66-.5v-1.69c-2.77.6-3.36-1.34-3.36-1.34-.46-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.87 1.52 2.34 1.07 2.91.83.1-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.92 0-1.11.38-2 1.03-2.71-.1-.25-.45-1.29.1-2.64 0 0 .84-.27 2.75 1.02.79-.22 1.65-.33 2.5-.33.85 0 1.71.11 2.5.33 1.91-1.29 2.75-1.02 2.75-1.02.55 1.35.2 2.39.1 2.64.65.71 1.03 1.6 1.03 2.71 0 3.82-2.34 4.66-4.57 4.91.36.31.69.92.69 1.85V21c0 .27.16.59.67.5C19.14 20.16 22 16.42 22 12A10 10 0 0 0 12 2z" />
  </svg>
);

function ContributorCard({ contributor: c, copiedEmail, onCopyEmail }) {
  const [imgFailed, setImgFailed] = useState(!c.pic);

  return (
    <article className="dev-profile-card">
      <div className="dev-card-body">
        {/* Clean Horizontal Identity Header (Real Photo Preserved) */}
        <div className="dev-identity">
          <div className="dev-avatar-frame">
            {!imgFailed && c.pic ? (
              <img
                src={c.pic}
                alt={c.name}
                className="dev-avatar-img"
                style={c.imgStyle}
                onError={() => setImgFailed(true)}
              />
            ) : (
              <Avatar user={c} size={52} />
            )}
          </div>
          <div className="dev-identity-text">
            <h2 className="dev-name">{c.name}</h2>
            <p className="dev-role">{c.role}</p>
          </div>
        </div>

        <p className="dev-bio">{c.bio}</p>

        <div className="dev-skills">
          {c.skills.slice(0, 4).map((skill) => (
            <span key={skill}>{skill}</span>
          ))}
        </div>
      </div>

      {/* Pinned Action Footer */}
      <div className="dev-actions">
        {c.linkedin && (
          <a
            href={c.linkedin}
            target="_blank"
            rel="noreferrer"
            className="dev-btn-primary"
            title={`${c.name} on LinkedIn`}
          >
            <LinkedInIcon />
            <span>LinkedIn</span>
          </a>
        )}
        {c.github && (
          <a
            href={c.github}
            target="_blank"
            rel="noreferrer"
            className="dev-btn-secondary"
            title={`${c.name} on GitHub`}
          >
            <GitHubIcon />
            <span>GitHub</span>
          </a>
        )}
        {c.email && !c.linkedin && (
          <>
            <a href={`mailto:${c.email}`} className="dev-btn-primary">
              <Mail size={13} />
              <span>Contact</span>
            </a>
            <button
              type="button"
              className="dev-btn-secondary"
              onClick={() => onCopyEmail(c.email)}
            >
              {copiedEmail === c.email ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedEmail === c.email ? 'Copied' : 'Copy'}</span>
            </button>
          </>
        )}
      </div>
    </article>
  );
}

export default function DeveloperView() {
  const [copiedEmail, setCopiedEmail] = useState(null);

  const handleCopyEmail = (email) => {
    navigator.clipboard.writeText(email);
    setCopiedEmail(email);
    setTimeout(() => setCopiedEmail(null), 2400);
  };

  const CONTRIBUTORS = [
    {
      name: 'Arin Gupta',
      role: 'Lead Architect & CV Systems',
      bio: 'Architects the core edge intelligence, deep learning YOLOv11 ANPR pipeline, and real-time boom barrier automation with tamper-proof audit trails.',
      pic: 'https://algo.mitsgwalior.in/assets/arin-8TawvVYl.png',
      skills: ['YOLOv11 ANPR', 'PyTorch', 'FastAPI', 'Telemetry'],
      linkedin: 'https://www.linkedin.com/in/arin-gupta-2b94b032a/',
      github: 'https://github.com/arin-gupta06',
      email: '24cd10ar15@mitsgwl.ac.in',
      imgStyle: { objectPosition: 'center 15%' }
    },
    {
      name: 'Vivek Chaurasiya',
      role: 'Backend & Infrastructure Lead',
      bio: 'Engineers database architecture, FastAPI query optimization, asynchronous job queues, and reliable barrier controller integration for peak campus hours.',
      pic: 'https://algo.mitsgwalior.in/assets/vivek-zknvPYE4.png',
      skills: ['FastAPI', 'PostgreSQL', 'Redis', 'Scalability'],
      linkedin: 'https://www.linkedin.com/in/vivek-chaurasiya-722037315',
      github: 'https://github.com/VivekChaurasiya95',
      email: 'vivekchaurasiya943@gmail.com',
      imgStyle: { objectPosition: 'center 20%' }
    },
    {
      name: 'Sarvesh Baghel',
      role: 'Field Operations & Deployment Lead',
      bio: 'Oversees ground dataset validation, high-stress gate ingress testing, vehicle registry reconciliation, and hardware deployment across campus barriers.',
      pic: sarveshPic,
      skills: ['Validation', 'Hardware Ops', 'Stress Testing', 'Barriers'],
      linkedin: 'https://www.linkedin.com/in/sarvesh-baghel-b3a726274/',
      github: 'https://github.com/sarveshbaghel',
      email: 'sarveshsingh8462@gmail.com',
      imgStyle: { objectPosition: 'center 15%' }
    }
  ];

  const FACULTY_MENTOR = {
    name: 'Mr. Atul Chauhan',
    role: 'Faculty Mentor & Technical Advisor · MITS DU',
    bio: 'Provides institutional mentorship, systems guidance, and architectural advisory for CampusGate at Madhav Institute of Technology & Science, steering high-throughput real-time engineering standards.',
    pic: 'https://algo.mitsgwalior.in/assets/atul-Du83MsIS.png',
    skills: ['Institutional Guidance', 'Systems Engineering', 'Technical Advisory'],
    email: 'atul@mitsgwalior.in',
    imgStyle: { objectPosition: 'center 15%' }
  };

  return (
    <div className="developer-page">
      {/* Consistent Left-Aligned Header */}
      <header className="developer-header">
        <div>
          <h1 className="developer-title">Engineering Team</h1>
          <p className="developer-subtitle">
            Engineers behind CampusGate at Madhav Institute of Technology &amp; Science, Gwalior.
          </p>
        </div>
        <span className="developer-count">
          <span className="count-dot" />
          3 Contributors · 1 Mentor
        </span>
      </header>

      {/* 3-Column Core Team Grid */}
      <section className="developer-team-grid">
        {CONTRIBUTORS.map((c) => (
          <ContributorCard
            key={c.name}
            contributor={c}
            copiedEmail={copiedEmail}
            onCopyEmail={handleCopyEmail}
          />
        ))}
      </section>

      {/* Faculty Mentor Compact Card (Real Photo Preserved) */}
      <section className="mentor-card">
        <div className="mentor-identity">
          <div className="mentor-avatar-frame">
            <img
              src={FACULTY_MENTOR.pic}
              alt={FACULTY_MENTOR.name}
              className="dev-avatar-img"
              style={FACULTY_MENTOR.imgStyle}
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
          </div>
          <div className="mentor-info">
            <div className="mentor-top">
              <div>
                <h2 className="dev-name">{FACULTY_MENTOR.name}</h2>
                <p className="dev-role">{FACULTY_MENTOR.role}</p>
              </div>
              <div className="mentor-actions">
                <a href={`mailto:${FACULTY_MENTOR.email}`} className="dev-btn-primary">
                  <Mail size={13} />
                  <span>{FACULTY_MENTOR.email}</span>
                </a>
                <button
                  type="button"
                  className="dev-btn-secondary"
                  onClick={() => handleCopyEmail(FACULTY_MENTOR.email)}
                >
                  {copiedEmail === FACULTY_MENTOR.email ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedEmail === FACULTY_MENTOR.email ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
            <p className="mentor-bio">{FACULTY_MENTOR.bio}</p>
          </div>
        </div>
      </section>

      {/* Minimal Stack Footer Strip */}
      <footer className="developer-stack-bar">
        <span className="stack-label">Platform Stack</span>
        <span className="stack-items">YOLOv11 · EasyOCR · FastAPI · PostgreSQL · Redis · React · Docker</span>
      </footer>
    </div>
  );
}
