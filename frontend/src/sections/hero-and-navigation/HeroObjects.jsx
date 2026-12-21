import React from 'react';

export function HealthInsuranceCard() {
  return (
    <div className="hero-obj-container" aria-hidden="true">
      <div className="hero-insurance-card">
        <div className="hic-top-band">
          <div className="hic-brand">
            <div className="hic-shield">
              <svg viewBox="0 0 32 36" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path
                  d="M16 2L3 7.5V16.8C3 25.1 8.55 32.65 16 34.5C23.45 32.65 29 25.1 29 16.8V7.5L16 2Z"
                  fill="#d6e57b"
                  stroke="#ffffff"
                  strokeWidth="1.6"
                />
                <path
                  d="M14 11.5H18V15.5H22V19.5H18V23.5H14V19.5H10V15.5H14V11.5Z"
                  fill="#004822"
                />
              </svg>
            </div>
            <div className="hic-brand-text">
              <span className="hic-heading">HEALTH INSURANCE</span>
              <span className="hic-subbrand">Arogya CareShield</span>
            </div>
          </div>
          <span className="hic-badge">CASHLESS</span>
        </div>

        <div className="hic-body">
          <div className="hic-policy-row">
            <div className="hic-chip">
              <span />
              <span />
              <span />
              <span />
            </div>
            <div className="hic-policy">
              <span className="hic-label">POLICY NUMBER</span>
              <strong className="hic-policy-num">ARG-HLT-2026-849201</strong>
            </div>
          </div>

          <div className="hic-details-grid">
            <div className="hic-detail">
              <span className="hic-foot-label">MEMBER DETAILS</span>
              <strong className="hic-foot-val">Aarav Sharma • Family (4)</strong>
            </div>
            <div className="hic-detail hic-coverage-box">
              <span className="hic-foot-label">COVERAGE AMOUNT</span>
              <strong className="hic-coverage-val">₹5,00,000</strong>
              <small className="hic-foot-sub">PM-JAY • CGHS Ready</small>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function MedicalTablet() {
  return (
    <div className="hero-obj-container" aria-hidden="true">
      <div className="hero-tablet">
        <div className="htab-bezel">
          <div className="htab-camera" />
          <div className="htab-screen">
            <div className="htab-glare" />

            <div className="htab-topbar">
              <div className="htab-logo">
                <span className="htab-cross">+</span>
                <div>
                  <strong>Arogya</strong>
                  <small>Healthcare Dashboard</small>
                </div>
              </div>
              <span className="htab-live">● Bhopal</span>
            </div>

            <div className="htab-cards-grid">
              <div className="htab-card">
                <div className="htab-card-top">
                  <span className="htab-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none">
                      <path d="M4 20V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14" stroke="#004822" strokeWidth="2" strokeLinecap="round" />
                      <path d="M2 20h20M12 8v6M9 11h6" stroke="#004822" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                  </span>
                  <span className="htab-pill">1.8 km</span>
                </div>
                <strong>Hospitals Nearby</strong>
                <p>AIIMS Bhopal • NABH</p>
                <small>Cashless • OPD ₹10</small>
              </div>

              <div className="htab-card">
                <div className="htab-card-top">
                  <span className="htab-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none">
                      <rect x="5" y="5" width="14" height="14" rx="7" transform="rotate(-45 12 12)" stroke="#004822" strokeWidth="2" />
                      <path d="M8.5 8.5l7 7" stroke="#004822" strokeWidth="2" />
                    </svg>
                  </span>
                  <span className="htab-pill accent">-80%</span>
                </div>
                <strong>Medicine Prices</strong>
                <p>Jan Aushadhi ₹42</p>
                <small>vs ₹210 branded pack</small>
              </div>

              <div className="htab-card">
                <div className="htab-card-top">
                  <span className="htab-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none">
                      <path d="M12 3l8 3.5v5.5c0 4.8-3.4 9-8 10.5C7.4 21 4 16.8 4 12V6.5L12 3z" stroke="#004822" strokeWidth="2" />
                      <path d="M9.5 12.5l1.8 1.8 3.5-3.8" stroke="#004822" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                  <span className="htab-pill">Active</span>
                </div>
                <strong>Coverage Details</strong>
                <p>PM-JAY &amp; CGHS</p>
                <small>₹5.0L • Semi-Pvt Cap</small>
              </div>

              <div className="htab-card">
                <div className="htab-card-top">
                  <span className="htab-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none">
                      <path d="M12 20s-7-4.5-7-9.5A4 4 0 0 1 12 7.8a4 4 0 0 1 7 2.7C19 15.5 12 20 12 20z" stroke="#004822" strokeWidth="2" />
                    </svg>
                  </span>
                  <span className="htab-pill">Daily</span>
                </div>
                <strong>Health Tips</strong>
                <p>Generic Salt Check</p>
                <small>Confirm Rx with doctor</small>
              </div>
            </div>

            <div className="htab-bottom-bar">
              <span>Est. Treatment: ₹18,400</span>
              <strong>Covered: ₹14,200</strong>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DoctorConsultationPhoto() {
  return (
    <div className="hero-obj-container" aria-hidden="true">
      <div className="hero-photo-frame">
        <div className="hpf-inner">
          <img
            src="/hero/doctor-consultation.jpg"
            alt="Doctor consulting with a patient in a modern hospital"
            draggable="false"
          />
        </div>
        <div className="hpf-caption">
          <span>Doctor Consultation</span>
          <span className="hpf-dot">•</span>
          <span>Modern Hospital Care</span>
        </div>
      </div>
    </div>
  );
}

export function MedicalRxSheet() {
  return (
    <div className="hero-obj-container" aria-hidden="true">
      <div className="hero-rx-sheet">
        <div className="hrx-header">
          <span className="hrx-rx">Rx</span>
          <div>
            <strong>PRESCRIPTION &amp; LABS</strong>
            <small>Jan Aushadhi Generic Match</small>
          </div>
        </div>
        <div className="hrx-divider" />
        <div className="hrx-row">
          <span>Metformin 500mg</span>
          <strong>₹18</strong>
        </div>
        <div className="hrx-row">
          <span>Atorvastatin 10mg</span>
          <strong>₹14</strong>
        </div>
        <div className="hrx-row">
          <span>CBC + Vitamin D</span>
          <strong>₹390</strong>
        </div>
        <div className="hrx-divider" />
        <div className="hrx-total">
          <span>Generic Savings</span>
          <strong>-76%</strong>
        </div>
        <div className="hrx-foot">Indicative guidance • Confirm with doctor</div>
      </div>
    </div>
  );
}
