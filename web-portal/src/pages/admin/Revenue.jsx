import React, { useEffect, useMemo, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "../../lib/firebase";
import PageHeader from "../../components/common/PageHeader";
import tableStyles from "../../components/common/Tables.module.css";
import dashboardStyles from "../../components/features/dashboard/Dashboard.module.css";
import { getFirebaseErrorMessage } from "../../lib/firebaseErrorMessage";
import { PLATFORM_SHARE_PERCENT, formatPeso, summarizeRevenue } from "../../lib/revenue";

const INSTITUTION_SHARE_PERCENT = 100 - PLATFORM_SHARE_PERCENT;

const StatCard = ({ icon, title, value, note }) => (
  <div className={dashboardStyles.statCard}>
    <div className={dashboardStyles.statIcon} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
      <i className={`fa-solid ${icon}`} style={{ width: "auto", height: "auto" }}></i>
    </div>
    <div className={dashboardStyles.statInfo}>
      <h3>{title}</h3>
      <div className={dashboardStyles.value}>{value}</div>
      {note && <small style={{ color: "#888" }}>{note}</small>}
    </div>
  </div>
);

const Revenue = () => {
  const [institutions, setInstitutions] = useState([]);
  const [landmarks, setLandmarks] = useState([]);
  const [transactionsByInstitution, setTransactionsByInstitution] = useState({});
  const [failedInstitutions, setFailedInstitutions] = useState([]);
  const [collapsed, setCollapsed] = useState(() => new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [institutionSnap, landmarkSnap] = await Promise.all([
          getDocs(collection(db, "institutions")),
          getDocs(collection(db, "landmarks")),
        ]);
        const institutionRows = institutionSnap.docs.map((item) => ({ id: item.id, name: item.data().name || "" }));

        // Passes are stored under each institution, so read each institution's ledger.
        const failed = [];
        const ledgers = await Promise.all(
          institutionRows.map((institution) =>
            getDocs(collection(db, "siteAccess", institution.id, "transactions"))
              .then((snapshot) => [institution.id, snapshot.docs.map((item) => item.data())])
              .catch((ledgerError) => {
                console.error(`Unable to load pass revenue for ${institution.id}:`, ledgerError);
                failed.push(institution.name || institution.id);
                return [institution.id, []];
              }),
          ),
        );
        if (cancelled) return;
        setInstitutions(institutionRows);
        setLandmarks(landmarkSnap.docs.map((item) => ({ id: item.id, ...item.data() })));
        setTransactionsByInstitution(Object.fromEntries(ledgers));
        setFailedInstitutions(failed);
      } catch (loadError) {
        console.error("Unable to load revenue:", loadError);
        if (!cancelled) setError(getFirebaseErrorMessage(loadError, "Unable to load revenue. Check your connection and try again."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const summary = useMemo(
    () => summarizeRevenue({ institutions, landmarks, transactionsByInstitution }),
    [institutions, landmarks, transactionsByInstitution],
  );
  const { overall } = summary;
  const show = (centavos) => (loading ? "Loading..." : error ? "Unavailable" : formatPeso(centavos));

  const toggleInstitution = (institutionId) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(institutionId)) next.delete(institutionId);
      else next.add(institutionId);
      return next;
    });

  return (
    <div className={tableStyles.pageWrapper}>
      <PageHeader
        eyebrow="System Administration"
        title="Revenue"
        description={`Day-pass earnings per site and per institution. The platform keeps ${PLATFORM_SHARE_PERCENT}% of all earnings; institutions keep ${INSTITUTION_SHARE_PERCENT}%.`}
      />

      <div className={dashboardStyles.statsGrid}>
        <StatCard
          icon="fa-sack-dollar"
          title="Overall earnings"
          value={show(overall.grossCentavos)}
          note={`${overall.passCount} recorded day passes across ${summary.institutions.length} institutions`}
        />
        <StatCard
          icon="fa-building-columns"
          title={`Institutions' share (${INSTITUTION_SHARE_PERCENT}%)`}
          value={show(overall.institutionCentavos)}
          note="Combined across all institutions"
        />
        <StatCard
          icon="fa-shield-halved"
          title={`Total earnings · System Admin (${PLATFORM_SHARE_PERCENT}%)`}
          value={show(overall.platformCentavos)}
          note={`${PLATFORM_SHARE_PERCENT}% of overall earnings`}
        />
      </div>

      {error && <p role="alert" style={{ color: "#fca5a5" }}>{error}</p>}
      {failedInstitutions.length > 0 && (
        <p role="alert" style={{ color: "#fbbf24" }}>
          Revenue couldn&apos;t be loaded for {failedInstitutions.join(", ")}, so it isn&apos;t included in these totals.
        </p>
      )}
      <p style={{ color: "#888" }}>
        Totals come from recorded day passes. Passes recorded before sites were tracked appear as &quot;No site recorded&quot;.
      </p>

      <div className={tableStyles.tableContainer}>
        <table className={tableStyles.adminTable}>
          <thead>
            <tr>
              <th>Institution / Site</th>
              <th>Day passes</th>
              <th>Earnings</th>
              <th>Institution share ({INSTITUTION_SHARE_PERCENT}%)</th>
              <th>System Admin share ({PLATFORM_SHARE_PERCENT}%)</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} style={{ textAlign: "center", padding: "2rem" }}>Loading revenue...</td></tr>
            ) : summary.institutions.length === 0 ? (
              <tr><td colSpan={5} style={{ textAlign: "center", padding: "2rem" }}>No institutions found</td></tr>
            ) : (
              summary.institutions.map((institution) => {
                const isOpen = !collapsed.has(institution.id);
                return (
                  <React.Fragment key={institution.id}>
                    <tr style={{ background: "rgba(212, 175, 55, 0.06)" }}>
                      <td style={{ fontWeight: 600, color: "#fff" }}>
                        <button
                          type="button"
                          onClick={() => toggleInstitution(institution.id)}
                          aria-expanded={isOpen}
                          style={{ background: "none", border: "none", color: "inherit", font: "inherit", cursor: "pointer", padding: 0, display: "inline-flex", alignItems: "center", gap: "0.6rem" }}
                        >
                          <i className={`fa-solid ${isOpen ? "fa-chevron-down" : "fa-chevron-right"}`} style={{ fontSize: "0.7rem", color: "#d4af37", width: "0.8rem" }}></i>
                          <i className="fa-solid fa-landmark" style={{ fontSize: "0.8rem", color: "#d4af37" }}></i>
                          {institution.name}
                        </button>
                      </td>
                      <td>{institution.passCount}</td>
                      <td style={{ fontWeight: 600, color: "#fff" }}>{formatPeso(institution.grossCentavos)}</td>
                      <td>{formatPeso(institution.institutionCentavos)}</td>
                      <td>{formatPeso(institution.platformCentavos)}</td>
                    </tr>
                    {isOpen && institution.sites.length === 0 && (
                      <tr><td colSpan={5} style={{ paddingLeft: "3rem", color: "#888" }}>No sites yet</td></tr>
                    )}
                    {isOpen && institution.sites.map((site) => (
                      <tr key={`${institution.id}-${site.id}`}>
                        <td style={{ paddingLeft: "3rem", color: site.unassigned ? "#a8a29e" : undefined, fontStyle: site.unassigned ? "italic" : undefined }}>
                          {site.name}
                        </td>
                        <td>{site.passCount}</td>
                        <td>{formatPeso(site.grossCentavos)}</td>
                        <td>{formatPeso(site.institutionCentavos)}</td>
                        <td>{formatPeso(site.platformCentavos)}</td>
                      </tr>
                    ))}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
          {!loading && !error && summary.institutions.length > 0 && (
            <tfoot>
              <tr style={{ borderTop: "2px solid #d4af37" }}>
                <td style={{ fontWeight: 700, color: "#f3d16f" }}>All institutions</td>
                <td style={{ fontWeight: 700 }}>{overall.passCount}</td>
                <td style={{ fontWeight: 700, color: "#f3d16f" }}>{formatPeso(overall.grossCentavos)}</td>
                <td style={{ fontWeight: 700 }}>{formatPeso(overall.institutionCentavos)}</td>
                <td style={{ fontWeight: 700, color: "#f3d16f" }}>{formatPeso(overall.platformCentavos)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <p style={{ color: "#888", fontSize: "0.85rem" }}>
        Each share is rounded to the nearest centavo, so the per-site shares can differ from the institution and overall shares by a centavo.
      </p>
    </div>
  );
};

export default Revenue;
