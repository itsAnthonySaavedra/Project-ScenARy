import React, { useEffect, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "../../lib/firebase";
import tableStyles from "../../components/common/Tables.module.css";
import PageHeader from "../../components/common/PageHeader";
import { downloadCsv } from "../../lib/exportCsv";

const formatDate = (value) => {
  if (!value) return "Unknown";
  const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
};

const roleLabels = {
  superadmin: "Super System Admin",
  admin: "System Admin",
  institution: "Curator",
  curator: "Curator",
  institute: "Curator",
  "3d-modeler": "Model Creator",
};

const getRoleLabel = (role) => roleLabels[String(role || "").trim().toLowerCase()] || "User";

const withEmail = (label, email) => (email ? `${label} (${email})` : label);

// Turns account status changes into a sentence, e.g.
// "System Admin (jane@example.com) deactivated the Model Creator (modeler@example.com)".
const describeLog = (log) => {
  const metadata = log.metadata || {};
  if (log.action === "user.deactivated" || log.action === "user.reactivated") {
    const verb = log.action === "user.deactivated" ? "deactivated" : "reactivated";
    const actor = withEmail(getRoleLabel(log.actorRole), log.actorEmail);
    const target = withEmail(
      metadata.role ? `the ${getRoleLabel(metadata.role)}` : "an account",
      metadata.email,
    );
    return `${actor} ${verb} ${target}`;
  }
  return log.action || "-";
};

const ActivityLogs = () => {
  const [logs, setLogs] = useState([]);
  const [usersById, setUsersById] = useState({});
  const [institutions, setInstitutions] = useState([]);
  const [selectedInstitutionId, setSelectedInstitutionId] = useState("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const fetchLogs = async () => {
      try {
        const [snapshot, usersSnapshot, institutionsSnapshot] = await Promise.all([
          getDocs(collection(db, "auditLogs")),
          getDocs(collection(db, "users")),
          getDocs(collection(db, "institutions")),
        ]);
        const loadedLogs = snapshot.docs
          .map((item) => ({ id: item.id, ...item.data() }))
          .sort((left, right) => {
            const leftTime = left.createdAt?.toMillis?.() || 0;
            const rightTime = right.createdAt?.toMillis?.() || 0;
            return rightTime - leftTime;
          });
        setLogs(loadedLogs);
        setUsersById(Object.fromEntries(usersSnapshot.docs.map((item) => {
          const profile = item.data();
          return [item.id, profile.username || profile.name || profile.displayName || profile.email?.split("@")[0] || "Unknown user"];
        })));
        setInstitutions(institutionsSnapshot.docs.map((item) => ({ id: item.id, name: item.data().name || "Unnamed institution" })));
      } catch (fetchError) {
        console.error("Error fetching activity logs:", fetchError);
        setError("Unable to load activity logs.");
      } finally {
        setLoading(false);
      }
    };

    fetchLogs();
  }, []);

  const filteredLogs = logs.filter((log) => {
    const metadata = JSON.stringify(log.metadata || {});
    const institutionId = log.institutionId || log.metadata?.institutionId || (log.entityType === "institution" ? log.entityId : "");
    const institutionMatches = selectedInstitutionId === "all" || institutionId === selectedInstitutionId;
    return institutionMatches && `${log.action} ${describeLog(log)} ${log.entityType} ${log.actorName || usersById[log.actorId] || ""} ${log.actorEmail || ""} ${log.actorId || ""} ${metadata}`
      .toLowerCase()
      .includes(searchTerm.toLowerCase());
  });
  const exportLogs = () => downloadCsv("scenary-activity-logs.csv", filteredLogs.map((log) => ({
    date: formatDate(log.createdAt),
    action: log.action || "",
    description: describeLog(log),
    reason: log.metadata?.reason || "",
    entity: log.entityType || "",
    actor: log.actorName || usersById[log.actorId] || "System",
    actorEmail: log.actorEmail || "",
  })));

  return (
    <div className={tableStyles.pageWrapper}>
      <PageHeader
        eyebrow="System Administration"
        title="Activity Logs"
        description="Review important actions recorded by the web portal."
      />

      <div className={tableStyles.controls} style={{ justifyContent: "flex-start", gap: "0.75rem", flexWrap: "wrap" }}>
        <input
          className={tableStyles.searchBar}
          type="search"
          placeholder="Search actions or users"
          value={searchTerm}
          onChange={(event) => setSearchTerm(event.target.value)}
        />
        <select value={selectedInstitutionId} onChange={(event) => setSelectedInstitutionId(event.target.value)} aria-label="Filter activity by institution" style={{ minWidth: "240px", padding: "0.8rem", background: "#0a0a0a", color: "#fff", border: "1px solid #333", borderRadius: "6px" }}>
          <option value="all">All institutions</option>
          {institutions.map((institution) => <option key={institution.id} value={institution.id}>{institution.name}</option>)}
        </select>
        <button type="button" onClick={exportLogs} disabled={!filteredLogs.length} className="btn-outline" style={{ padding: "0.8rem 1rem", cursor: filteredLogs.length ? "pointer" : "not-allowed" }}><i className="fa-solid fa-download" style={{ marginRight: "0.4rem" }} />Export CSV</button>
      </div>

      <div className={tableStyles.tableContainer}>
        {loading ? (
          <p style={{ color: "#c19a4b" }}>Loading activity...</p>
        ) : error ? (
          <p style={{ color: "#f87171" }}>{error}</p>
        ) : filteredLogs.length === 0 ? (
          <p style={{ color: "#999" }}>No activity logs found.</p>
        ) : (
          <table className={tableStyles.adminTable}>
            <thead>
              <tr>
                <th>Date</th>
                <th>Action</th>
                <th>Entity</th>
                <th>Actor</th>
              </tr>
            </thead>
            <tbody>
              {filteredLogs.map((log) => (
                <tr key={log.id}>
                  <td>{formatDate(log.createdAt)}</td>
                  <td>
                    {describeLog(log)}
                    {log.metadata?.reason && (
                      <div style={{ color: "#fbbf24", fontSize: "0.85rem", marginTop: "0.25rem" }}>
                        Reason: {log.metadata.reason}
                      </div>
                    )}
                  </td>
                  <td>{log.entityType === "user" ? usersById[log.entityId] || log.metadata?.name || "User" : log.entityType === "institution" ? institutions.find((item) => item.id === log.entityId)?.name || "Institution" : log.entityType || "-"}</td>
                  <td>
                    {log.actorName || usersById[log.actorId] || (log.actorId ? "Unknown user" : "System")}
                    {log.actorEmail && <div style={{ color: "#999", fontSize: "0.85rem" }}>{log.actorEmail}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

export default ActivityLogs;
