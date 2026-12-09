// Day-pass revenue for the System Admin Revenue page. Passes are recorded at
// siteAccess/{institutionId}/transactions/{id} with an integer `amountCentavos` in PHP and, for
// newer passes, the `landmarkId` of the site it was for. All sums are in centavos to avoid
// floating-point rounding.

/** The platform's share of every peso earned, as a whole percentage. */
export const PLATFORM_SHARE_PERCENT = 30;

/** Only PHP records with a whole, non-negative centavo amount count as revenue. */
export const isCountableTransaction = (transaction) =>
  transaction?.currency === "PHP" &&
  Number.isSafeInteger(transaction.amountCentavos) &&
  transaction.amountCentavos >= 0;

/** The platform's share of an amount, rounded to the nearest centavo. */
export const getPlatformShareCentavos = (centavos) =>
  Math.round((centavos * PLATFORM_SHARE_PERCENT) / 100);

const withShares = (row) => {
  const platformCentavos = getPlatformShareCentavos(row.grossCentavos);
  return { ...row, platformCentavos, institutionCentavos: row.grossCentavos - platformCentavos };
};

const byEarningsThenName = (a, b) =>
  b.grossCentavos - a.grossCentavos || a.name.localeCompare(b.name);

/**
 * Totals per landmark, per institution and overall.
 * - institutions: [{ id, name }]
 * - landmarks: [{ id, institutionId, landmarkName }]
 * - transactionsByInstitution: { [institutionId]: [transaction, ...] }
 * Passes without a site, or for a site that no longer exists, get their own row so every
 * institution total still adds up.
 */
export const summarizeRevenue = ({ institutions = [], landmarks = [], transactionsByInstitution = {} }) => {
  const landmarkById = new Map(landmarks.map((landmark) => [landmark.id, landmark]));

  const institutionRows = institutions.map((institution) => {
    const sites = new Map(
      landmarks
        .filter((landmark) => landmark.institutionId === institution.id)
        .map((landmark) => [
          landmark.id,
          { id: landmark.id, name: landmark.landmarkName || "Unnamed site", grossCentavos: 0, passCount: 0 },
        ]),
    );

    for (const transaction of transactionsByInstitution[institution.id] || []) {
      if (!isCountableTransaction(transaction)) continue;
      const landmark = landmarkById.get(transaction.landmarkId);
      const siteKey = !transaction.landmarkId
        ? "__no-site__"
        : landmark && landmark.institutionId === institution.id
          ? landmark.id
          : "__unknown-site__";
      if (!sites.has(siteKey)) {
        sites.set(siteKey, {
          id: siteKey,
          name: siteKey === "__no-site__" ? "No site recorded" : "Removed or unknown site",
          grossCentavos: 0,
          passCount: 0,
          unassigned: true,
        });
      }
      const site = sites.get(siteKey);
      site.grossCentavos += transaction.amountCentavos;
      site.passCount += 1;
    }

    const siteRows = [...sites.values()].map(withShares).sort(byEarningsThenName);
    return withShares({
      id: institution.id,
      name: institution.name || "Unnamed institution",
      grossCentavos: siteRows.reduce((total, site) => total + site.grossCentavos, 0),
      passCount: siteRows.reduce((total, site) => total + site.passCount, 0),
      sites: siteRows,
    });
  }).sort(byEarningsThenName);

  const overall = withShares({
    name: "All institutions",
    grossCentavos: institutionRows.reduce((total, row) => total + row.grossCentavos, 0),
    passCount: institutionRows.reduce((total, row) => total + row.passCount, 0),
  });

  return { institutions: institutionRows, overall };
};

export const formatPeso = (centavos) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(centavos / 100);
