import React, { useState } from "react";
import { Link } from "react-router-dom";
import styles from "../components/common/Common.module.css";

const COLLAB_EMAIL = "scenaryqa@gmail.com"; // Replace with your team's email

export default function CollabPage() {
  const [copied, setCopied] = useState("");
  const [proposal, setProposal] = useState({
    firstName: "",
    lastName: "",
    organizationTitle: "",
    siteOrLandmark: "",
    briefDescription: "",
  });

  const handleChange = (e) => {
    const { name, value } = e.target;
    setProposal((prev) => ({ ...prev, [name]: value }));
  };

  const handleProposalSubmit = (event) => {
    event.preventDefault();
    window.location.href = mailtoLink;
  };

  const scrollToProposal = () => {
    document.getElementById("propose-form")?.scrollIntoView({ behavior: "smooth" });
  };

  const subjectText = `ScenARy Curator Collaboration Request - ${
    proposal.siteOrLandmark.trim() || proposal.organizationTitle.trim() || "Cultural Site"
  }`;

  const bodyText = [
    `Curator / Contact Name: ${[proposal.firstName, proposal.lastName].map((name) => name.trim()).filter(Boolean).join(" ") || "[Your Name]"}`,
    `Organization / Title: ${
      proposal.organizationTitle.trim() || "[Your organization and title]"
    }`,
    `Site / Landmark: ${proposal.siteOrLandmark.trim() || "[Site or Landmark Name]"}`,
    "",
    "Brief Description & Notes:",
    proposal.briefDescription.trim() ||
      "[Briefly describe the site and your role as its curator]",
    "",
    "Please attach proof of your authority to represent this site, such as an appointment or authorization letter, an official institution page, or other relevant documentation.",
  ].join("\n");

  const mailtoLink = `mailto:${COLLAB_EMAIL}?subject=${encodeURIComponent(
    subjectText
  )}&body=${encodeURIComponent(bodyText)}`;

  const handleCopy = async (text, label) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(""), 2000);
    } catch {
      setCopied("");
    }
  };

  const inputStyle = {
    width: "100%",
    minWidth: 0,
    maxWidth: "100%",
    boxSizing: "border-box",
    padding: "0.65rem",
    borderRadius: "6px",
    background: "rgba(255,255,255,0.06)",
    border: "1px solid rgba(255,255,255,0.15)",
    color: "#fff",
    fontSize: "0.9rem",
  };

  return (
    <main style={{ width: "100%", minWidth: 0, minHeight: "100vh", paddingBottom: "4rem", boxSizing: "border-box" }}>
      {/* --- TOP HEADER BAR (Matching LegalDocument) --- */}
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          maxWidth: "1000px",
          margin: "0 auto",
          padding: "1.5rem clamp(1rem, 4vw, 2rem)",
          boxSizing: "border-box",
          borderBottom: "1px solid rgba(255,255,255,0.1)",
        }}
      >
        <Link
          to="/"
          style={{
            fontFamily: "var(--font-display)",
            fontSize: "1.35rem",
            fontWeight: "bold",
            color: "var(--color-accent-gold)",
            textDecoration: "none",
          }}
        >
          ScenARy
        </Link>
        <Link
          to="/"
          style={{
            color: "#fff",
            textDecoration: "none",
            fontSize: "0.95rem",
          }}
        >
          Home
        </Link>
      </header>

      <div style={{ minWidth: 0, padding: "clamp(1.5rem, 6vw, 3.5rem) clamp(1rem, 4vw, 2rem) 0", boxSizing: "border-box" }}>
        {/* --- HERO / INTRO SECTION --- */}
        <section style={{ textAlign: "center", maxWidth: "800px", margin: "0 auto 4rem" }}>
          <h1
            style={{
              fontFamily: "var(--font-display)",
              fontSize: "2.8rem",
              color: "#fff",
              marginBottom: "1rem",
            }}
          >
            Collaborate with <span style={{ color: "var(--color-accent-gold)" }}>ScenARy</span>
          </h1>
          <p
            style={{
              color: "var(--color-text-muted)",
              fontSize: "1.1rem",
              lineHeight: "1.6",
              marginBottom: "2rem",
            }}
          >
            We partner with cultural institutions and site curators to bring historical landmarks to life through Augmented Reality tours.
          </p>
          <button
            type="button"
            onClick={scrollToProposal}
            className={styles.btnPrimary}
            style={{ textDecoration: "none", cursor: "pointer", border: "none" }}
          >
            Request Curator Collaboration
          </button>
        </section>

        {/* --- BENEFITS CARDS (Using .contentCard) --- */}
        <section
          style={{
            maxWidth: "1000px",
            margin: "0 auto 5rem",
            display: "flex",
            flexDirection: "column",
            gap: "2rem",
          }}
        >
          {/* Benefit 1 */}
          <div className={styles.contentCard}>
            <div className={styles.contentImage}>
              <div className={styles.contentTitleOverlay}>
                <h3>Heritage &amp; Landmark Context</h3>
                <p>Guided Historical &amp; Cultural Tours</p>
              </div>
            </div>
            <div className={styles.contentDetails}>
              <p className={styles.contentDescription}>
                Present landmarks, points of interest, and stories with clear context for visitors. Curators provide site details and reference materials while our team handles spatial and 3D production.
              </p>
            </div>
          </div>

          {/* Benefit 2 */}
          <div className={styles.contentCard}>
            <div className={styles.contentImage}>
              <div className={styles.contentTitleOverlay}>
                <h3>Interactive Visitor Experience</h3>
                <p>On-Site AR &amp; Learning Prompts</p>
              </div>
            </div>
            <div className={styles.contentDetails}>
              <p className={styles.contentDescription}>
                Help students, researchers, and visitors explore landmarks interactively on-site through points of interest, historical notes, and engaging prompts.
              </p>
            </div>
          </div>
        </section>

        {/* --- COLLABORATION PROCESS (Workflow Steps) --- */}
        <section style={{ maxWidth: "1000px", margin: "0 auto 5rem", textAlign: "center" }}>
          <h2
            style={{
              fontFamily: "var(--font-display)",
              color: "var(--color-accent-gold)",
              marginBottom: "3rem",
            }}
          >
            How Collaboration Works
          </h2>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: "2rem",
            }}
          >
            <div
              style={{
                background: "rgba(0,0,0,0.4)",
                padding: "1.5rem",
                borderRadius: "12px",
                border: "1px solid rgba(255,255,255,0.05)",
              }}
            >
              <span style={{ fontSize: "2rem", fontWeight: "bold", color: "var(--color-accent-gold)" }}>
                01
              </span>
              <h4 style={{ margin: "1rem 0 0.5rem", color: "#fff" }}>Submit Details</h4>
              <p style={{ color: "var(--color-text-muted)", fontSize: "0.85rem" }}>
                Share your institution, landmark name, brief site info, and verification details via email.
              </p>
            </div>

            <div
              style={{
                background: "rgba(0,0,0,0.4)",
                padding: "1.5rem",
                borderRadius: "12px",
                border: "1px solid rgba(255,255,255,0.05)",
              }}
            >
              <span style={{ fontSize: "2rem", fontWeight: "bold", color: "var(--color-accent-gold)" }}>
                02
              </span>
              <h4 style={{ margin: "1rem 0 0.5rem", color: "#fff" }}>Verification &amp; Setup</h4>
              <p style={{ color: "var(--color-text-muted)", fontSize: "0.85rem" }}>
                Once verified externally, a System Admin sets up your curator account and sends a password link.
              </p>
            </div>

            <div
              style={{
                background: "rgba(0,0,0,0.4)",
                padding: "1.5rem",
                borderRadius: "12px",
                border: "1px solid rgba(255,255,255,0.05)",
              }}
            >
              <span style={{ fontSize: "2rem", fontWeight: "bold", color: "var(--color-accent-gold)" }}>
                03
              </span>
              <h4 style={{ margin: "1rem 0 0.5rem", color: "#fff" }}>Site &amp; AR Build</h4>
              <p style={{ color: "var(--color-text-muted)", fontSize: "0.85rem" }}>
                Add site details and points of interest while our team prepares needed 3D and AR assets.
              </p>
            </div>

            <div
              style={{
                background: "rgba(0,0,0,0.4)",
                padding: "1.5rem",
                borderRadius: "12px",
                border: "1px solid rgba(255,255,255,0.05)",
              }}
            >
              <span style={{ fontSize: "2rem", fontWeight: "bold", color: "var(--color-accent-gold)" }}>
                04
              </span>
              <h4 style={{ margin: "1rem 0 0.5rem", color: "#fff" }}>Review &amp; Publish</h4>
              <p style={{ color: "var(--color-text-muted)", fontSize: "0.85rem" }}>
                Test points of interest and QR codes before making the tour available.
              </p>
            </div>
          </div>
        </section>

        {/* --- EMAIL SECTION --- */}
        <section id="propose-form" className={styles.settingsContainer}>
          <div
            className={styles.modalContent}
            style={{
              width: "100%",
              minWidth: 0,
              maxWidth: "680px",
              boxSizing: "border-box",
              background: "rgba(0,0,0,0.85)",
              margin: "0 auto",
              textAlign: "left",
              maxHeight: "none",
            }}
          >
            <div
              className={styles.modalHeader}
              style={{
                display: "grid",
                justifyItems: "center",
                gap: "0.75rem",
                minWidth: 0,
                textAlign: "center",
              }}
            >
              <h3>Curator Collaboration Request</h3>
              <p style={{ color: "var(--color-text-muted)", fontSize: "0.9rem", margin: 0, lineHeight: 1.6 }}>
                Send a simple request to verify your role and site. In your email, add easy-to-find proof such as a letter, appointment notice, official website page, or a photo of your authorization.
              </p>
            </div>

            <form onSubmit={handleProposalSubmit} style={{ display: "flex", flexDirection: "column", gap: "1rem", marginTop: "1rem", minWidth: 0 }}>
              <div
                style={{
                  background: "rgba(255,255,255,0.03)",
                  padding: "1rem 1.2rem",
                  borderRadius: "8px",
                  border: "1px solid rgba(255,255,255,0.08)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "0.75rem",
                }}
              >
                <div>
                  <p style={{ color: "var(--color-accent-gold)", fontWeight: "bold", marginBottom: "0.2rem", fontSize: "0.85rem" }}>
                    To:
                  </p>
                  <p style={{ color: "#fff", fontSize: "1rem", margin: 0, overflowWrap: "anywhere" }}>{COLLAB_EMAIL}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(COLLAB_EMAIL, "email")}
                  style={{
                    padding: "0.45rem 0.85rem",
                    borderRadius: "6px",
                    border: "1px solid var(--color-accent-gold)",
                    background: "transparent",
                    color: "var(--color-accent-gold)",
                    cursor: "pointer",
                    fontSize: "0.8rem",
                  }}
                >
                  {copied === "email" ? "Copied Email" : "Copy Email"}
                </button>
              </div>

              <div>
                <label style={{ display: "block", color: "#fff", fontSize: "0.85rem", marginBottom: "0.35rem" }}>
                  First name
                </label>
                <input
                  type="text"
                  name="firstName"
                  value={proposal.firstName}
                  onChange={handleChange}
                  placeholder="Your first name"
                  autoComplete="given-name"
                  required
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={{ display: "block", color: "#fff", fontSize: "0.85rem", marginBottom: "0.35rem" }}>
                  Last name
                </label>
                <input
                  type="text"
                  name="lastName"
                  value={proposal.lastName}
                  onChange={handleChange}
                  placeholder="Your last name"
                  autoComplete="family-name"
                  required
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={{ display: "block", color: "#fff", fontSize: "0.85rem", marginBottom: "0.35rem" }}>
                  Institution and your role
                </label>
                <input
                  type="text"
                  name="organizationTitle"
                  value={proposal.organizationTitle}
                  onChange={handleChange}
                  placeholder="e.g., Fort Museum — Curator"
                  required
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={{ display: "block", color: "#fff", fontSize: "0.85rem", marginBottom: "0.35rem" }}>
                  Site / Landmark
                </label>
                <input
                  type="text"
                  name="siteOrLandmark"
                  value={proposal.siteOrLandmark}
                  onChange={handleChange}
                  placeholder="e.g., Fort San Pedro"
                  required
                  style={inputStyle}
                />
              </div>

              <div>
                <label style={{ display: "block", color: "#fff", fontSize: "0.85rem", marginBottom: "0.35rem" }}>
                  Brief Description &amp; Notes
                </label>
                <textarea
                  name="briefDescription"
                  rows={4}
                  value={proposal.briefDescription}
                  onChange={handleChange}
                  placeholder="Briefly describe the site and your role as its curator"
                  required
                  style={{ ...inputStyle, resize: "vertical" }}
                />
              </div>

              <div>
                <label style={{ display: "block", color: "#fff", fontSize: "0.85rem", marginBottom: "0.35rem" }}>
                  Proof you represent the site
                </label>
                <p style={{ color: "var(--color-text-muted)", fontSize: "0.82rem", margin: 0 }}>
                  Attach clear, easy-to-read files or photos that show you are allowed to manage the site. Examples include an appointment letter, authorization letter, or official institution page.
                </p>
              </div>

              <div style={{ display: "flex", justifyContent: "center", flexWrap: "wrap", gap: "0.75rem", marginTop: "0.25rem" }}>
                <button
                  type="submit"
                  className={styles.btnPrimary}
                  style={{ maxWidth: "100%", boxSizing: "border-box", whiteSpace: "normal", overflowWrap: "anywhere", border: "none", cursor: "pointer" }}
                >
                  Open in Email App
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleCopy(`To: ${COLLAB_EMAIL}\nSubject: ${subjectText}\n\n${bodyText}`, "draft")
                  }
                  style={{
                    padding: "0.8rem 1.25rem",
                    borderRadius: "4px",
                    border: "1px solid rgba(255,255,255,0.25)",
                    background: "transparent",
                    color: "#fff",
                    cursor: "pointer",
                    fontSize: "0.85rem",
                    maxWidth: "100%",
                    boxSizing: "border-box",
                    overflowWrap: "anywhere",
                  }}
                >
                  {copied === "draft" ? "Copied Full Email Draft" : "Copy Subject & Body"}
                </button>
              </div>

              <p style={{ color: "var(--color-text-muted)", fontSize: "0.78rem", margin: "0.25rem 0 0" }}>
                Add supporting proof in your email client before sending, such as an appointment or site authorization letter, an official institution page, or other relevant documentation. The proposal is reviewed by the ScenARy team by email; it does not create an account automatically.
              </p>
            </form>
          </div>
        </section>
      </div>
    </main>
  );
}