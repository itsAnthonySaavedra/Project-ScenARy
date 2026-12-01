import React, { FormEvent, useEffect, useState } from "react";
import { confirmPasswordReset, verifyPasswordResetCode } from "firebase/auth";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { auth } from "../../lib/firebase";
import { getFirebaseErrorMessage } from "../../lib/firebaseErrorMessage";
import styles from "./Login.module.css";

const getLoginPath = (continueUrl: string | null) => {
  if (continueUrl) {
    try {
      const url = new URL(continueUrl, window.location.origin);
      if (url.origin === window.location.origin && url.pathname === "/login") {
        const type = url.searchParams.get("type");
        if (["admin", "institution", "3d-modeler"].includes(type || "")) {
          return `/login?type=${type}`;
        }
      }
    } catch {
      // Use the Curator login for an invalid continuation URL.
    }
  }
  return "/login?type=institution";
};

const EmailAction: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const mode = searchParams.get("mode");
  const actionCode = searchParams.get("oobCode");
  const continueUrl = searchParams.get("continueUrl");
  const [email, setEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isVerifying, setIsVerifying] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const verifyAction = async () => {
      if (mode !== "resetPassword" || !actionCode) {
        setError("This password setup link is invalid or has expired.");
        setIsVerifying(false);
        return;
      }

      try {
        const verifiedEmail = await verifyPasswordResetCode(auth, actionCode);
        if (active) setEmail(verifiedEmail);
      } catch (verificationError) {
        if (active) {
          console.error("Password setup link verification failed:", verificationError);
          setError(
            getFirebaseErrorMessage(
              verificationError,
              "This password setup link is invalid or has expired. Ask an administrator to send a new one.",
            ),
          );
        }
      } finally {
        if (active) setIsVerifying(false);
      }
    };

    verifyAction();
    return () => {
      active = false;
    };
  }, [actionCode, mode]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");

    if (!actionCode || !email) {
      setError("The password setup link could not be verified. Ask an administrator to send a new one.");
      return;
    }
    if (newPassword.length < 8) {
      setError("Your password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The password and confirmation do not match.");
      return;
    }

    setIsSaving(true);
    try {
      await confirmPasswordReset(auth, actionCode, newPassword);
      navigate(getLoginPath(continueUrl), {
        replace: true,
        state: { notice: "Your password was set. Sign in with your new password." },
      });
    } catch (resetError) {
      console.error("Password setup failed:", resetError);
      setError(
        getFirebaseErrorMessage(
          resetError,
          "Unable to set your password. The link may have expired; ask an administrator to send a new one.",
        ),
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <main className={styles.authContainer}>
      <div className={styles.authWrapper}>
        <section className={styles.glassCard} aria-labelledby="email-action-title">
          <div className={styles.logoArea}>
            <img className={styles.brandMark} src="/assets/images/scenary-mark.png" alt="" />
            <h3 id="email-action-title">Set your ScenARy password</h3>
            <p>Choose a password to finish setting up your account.</p>
          </div>

          {isVerifying ? (
            <p role="status" style={{ color: "var(--color-text-muted)", textAlign: "center" }}>
              Verifying your secure setup link…
            </p>
          ) : error && !email ? (
            <div role="alert" style={{ color: "#fecaca", marginBottom: "1rem" }}>
              {error}
            </div>
          ) : (
            <form onSubmit={handleSubmit}>
              <p style={{ color: "var(--color-text-muted)", marginBottom: "1.25rem" }}>
                Account: <strong style={{ color: "#fff" }}>{email}</strong>
              </p>

              {error && (
                <div role="alert" style={{ color: "#fecaca", marginBottom: "1rem" }}>
                  {error}
                </div>
              )}

              <div className={styles.formGroup}>
                <label htmlFor="setup-password">New password</label>
                <input
                  id="setup-password"
                  className={styles.formControl}
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  required
                  disabled={isSaving}
                />
              </div>

              <div className={styles.formGroup}>
                <label htmlFor="setup-password-confirm">Confirm new password</label>
                <input
                  id="setup-password-confirm"
                  className={styles.formControl}
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  required
                  disabled={isSaving}
                />
              </div>

              <button type="submit" className={styles.btnPrimary} disabled={isSaving}>
                {isSaving ? "Setting password…" : "Set password"}
              </button>
            </form>
          )}

          {!isVerifying && (
            <div className={styles.authFooter}>
              <Link to={getLoginPath(continueUrl)}>Return to Login</Link>
            </div>
          )}
        </section>
      </div>
    </main>
  );
};

export default EmailAction;
