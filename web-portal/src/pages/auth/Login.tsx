// src/pages/Login.tsx
import React, { useState, FormEvent } from "react";
import { useSearchParams, useNavigate, useLocation, Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import styles from "./Login.module.css";

const Login: React.FC = () => {
  const { login } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();

  // Determine portal type from URL query
  const requestedType = (searchParams.get("type") || "institution").toLowerCase();
  const loginType =
    requestedType === "admin" || requestedType === "3d-modeler"
      ? requestedType
      : "institution";
  const isAdmin = loginType === "admin";
  const portalLabel = isAdmin
    ? "System Admin"
    : loginType === "3d-modeler" ? "Model Creator" : "Curator";

  const [email, setEmail] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      // Call login from AuthContext with expected role for this tab
      const result = await login(email, password, loginType);

      if (!result.success) {
        setError(result.message || "Login failed");
        setLoading(false);
        return;
      }

      // Normalize role to lowercase to prevent mismatch
      const role = result.role?.toLowerCase();

      // Block login if role doesn't match the portal
      const roleMatchesPortal =
        loginType === "admin"
          ? role === "admin" || role === "superadmin"
          : role === loginType;
      if (!roleMatchesPortal) {
        setError("Access denied: wrong portal for this account.");
        setLoading(false);
        return;
      }

      if (result.mustChangePassword) {
        navigate("/change-password");
      } else {
        navigate(
          role === "3d-modeler"
            ? "/3d-modeler"
            : role === "institution"
              ? "/institution/dashboard"
              : "/admin/dashboard",
        );
      }
      if (result.warning) window.alert(result.warning);
      setLoading(false);
    } catch (err) {
      console.error(err);
      setError("An unexpected error occurred.");
      setLoading(false);
    }
  };

  return (
    <div className={styles.authContainer}>
      <button className={styles.btnBack} onClick={() => navigate("/")}>
        <i className="fa-solid fa-arrow-left"></i> Back to Home
      </button>

      <div className={styles.authWrapper}>
        <div className={styles.glassCard}>
          <div className={styles.logoArea}>
            <img className={styles.brandMark} src="/assets/images/scenary-mark.png" alt="" />
            <h3>ScenARy</h3>
            <p>{portalLabel} Portal</p>
          </div>

          {error && (
            <div
              style={{
                color: "#ef4444",
                background: "rgba(239, 68, 68, 0.1)",
                padding: "0.8rem",
                borderRadius: "4px",
                marginBottom: "1rem",
                fontSize: "0.9rem",
                border: "1px solid rgba(239, 68, 68, 0.2)",
              }}
            >
              <i
                className="fa-solid fa-circle-exclamation"
                style={{ marginRight: "0.5rem" }}
              ></i>
              {error}
            </div>
          )}

          {location.state?.notice && (
            <div role="status" style={{ color: "#86efac", marginBottom: "1rem" }}>
              {location.state.notice}
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className={styles.formGroup}>
              <label>Email</label>
              <input
                type="email"
                className={styles.formControl}
                placeholder="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                disabled={loading}
              />
            </div>

            <div className={styles.formGroup}>
              <label>Password</label>
              <div className={styles.passwordField}>
                <input
                  type={showPassword ? "text" : "password"}
                  className={styles.formControl}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  disabled={loading}
                />
                <button
                  type="button"
                  className={styles.passwordToggle}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((visible) => !visible)}
                  disabled={loading}
                >
                  <i className={`fa-solid ${showPassword ? "fa-eye-slash" : "fa-eye"}`} aria-hidden="true"></i>
                </button>
              </div>
            </div>

            <button
              type="submit"
              className={styles.btnPrimary}
              disabled={loading}
            >
              {loading
                ? "Logging in..."
                : `Login as ${portalLabel}`}
            </button>
          </form>

          <div className={styles.authFooter}>
            <p style={{ fontSize: "0.8rem" }}>
              {isAdmin ? (
                "Restricted area for ScenARy System Admins only."
              ) : loginType === "3d-modeler" ? (
                <>
                  Sign in to your assigned Model Creator workspace.{" "}
                  <Link
                    to="/collab"
                    style={{
                      color: "var(--color-accent-gold)",
                      textDecoration: "underline",
                    }}
                  >
                    Contact our team
                  </Link>
                </>
              ) : (
                <>
                  Not a partner yet?{" "}
                  <Link
                    to="/collab"
                    style={{
                      color: "var(--color-accent-gold)",
                      textDecoration: "underline",
                    }}
                  >
                    Contact our team
                  </Link>
                </>
              )}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Login;