import React from "react";
import { Link } from "react-router-dom";
import styles from "./Landing.module.css";

const Landing = () => {
  return (
    <div
      style={{
        position: "relative",
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <nav className={styles.mainNav}>
        <div className={styles.navLogo}>
          <img className={styles.brandMark} src="/assets/images/scenary-mark.png" alt="ScenARy" />
          ScenARy
        </div>
        <div className={styles.navLinks}>
          <Link to="/login?type=institution" className={styles.btnOutline}>
            Curator Login
          </Link>
          <Link to="/login?type=3d-modeler" className={styles.btnOutline}>
            Model Creator Login
          </Link>
        </div>
      </nav>

      <header className={styles.hero}>
        <div className={styles.heroContent}>
          <h1 className={styles.heroTitle}>
            Bringing History to Life <br /> <span>Together</span>
          </h1>
          <p className={styles.heroText}>
            Experience the past like never before with our augmented reality
            platform. Build, explore, and learn from historical sites in
            immersive detail.
          </p>
          <div className={styles.heroActions}>
            <Link to="/login?type=institution" className={styles.btnPrimary}>
              Start Building
            </Link>
            <Link to="/collab" className={styles.btnOutline}>
              Propose a Collab
            </Link>
          </div>
          <p className={styles.heroText} style={{ fontSize: "0.9rem", marginTop: "-1.5rem" }}>
            Start Building is for approved Curators. New site partners can propose a collaboration.
          </p>
        </div>
      </header>

      <footer className={styles.mainFooter} style={{ marginTop: "auto" }}>
        <div className={styles.footerContent}>
          <div className={styles.footerInfo}>
            <div
              className={styles.logo}
              style={{
                fontFamily: "var(--font-display)",
                fontSize: "1.2rem",
                marginBottom: "1rem",
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
              }}
            >
              <img className={styles.brandMark} src="/assets/images/scenary-mark.png" alt="ScenARy" />
              ScenARy
            </div>
            <p
              style={{
                fontSize: "0.9rem",
                color: "var(--color-text-muted)",
                maxWidth: "300px",
              }}
            >
              An Augmented Reality replica model of historical sites. Contact us
              for more information.
            </p>
          </div>
          <div className={styles.footerLinks}>
            <Link to="/collab">Collab</Link>
            <Link to="/terms-and-conditions">Terms &amp; Conditions</Link>
            <Link to="/privacy-policy">Privacy Policy</Link>
            <Link to="/login?type=admin">System Admin</Link>
          </div>
        </div>
        <div className={styles.footerBottom}>
          &copy; 2025 ScenARy, Inc. All rights reserved.
        </div>
      </footer>
    </div>
  );
};

export default Landing;
