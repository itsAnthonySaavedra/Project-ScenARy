import assert from "node:assert/strict";
import test from "node:test";
import { getPlatformShareCentavos, isCountableTransaction, summarizeRevenue } from "./revenue.js";

const pass = (amountCentavos, landmarkId) => ({ currency: "PHP", amountCentavos, landmarkId });

test("isCountableTransaction accepts only whole, non-negative PHP centavo amounts", () => {
  assert.equal(isCountableTransaction(pass(5000)), true);
  assert.equal(isCountableTransaction(pass(0)), true);
  assert.equal(isCountableTransaction(pass(-100)), false);
  assert.equal(isCountableTransaction(pass(12.5)), false);
  assert.equal(isCountableTransaction({ currency: "USD", amountCentavos: 5000 }), false);
  assert.equal(isCountableTransaction(null), false);
});

test("getPlatformShareCentavos takes 30% rounded to the centavo", () => {
  assert.equal(getPlatformShareCentavos(10000), 3000);
  assert.equal(getPlatformShareCentavos(5), 2); // 1.5 rounds up
  assert.equal(getPlatformShareCentavos(0), 0);
});

test("summarizeRevenue totals each site, each institution and overall, with a 30/70 split", () => {
  const summary = summarizeRevenue({
    institutions: [{ id: "cebu", name: "Cebu Heritage" }, { id: "bohol", name: "Bohol Museum" }],
    landmarks: [
      { id: "cross", institutionId: "cebu", landmarkName: "Magellan's Cross" },
      { id: "fort", institutionId: "cebu", landmarkName: "Fort San Pedro" },
      { id: "hills", institutionId: "bohol", landmarkName: "Chocolate Hills" },
    ],
    transactionsByInstitution: {
      cebu: [pass(5000, "cross"), pass(5000, "cross"), pass(3000, "fort"), pass(2000), pass(1000, "gone"), { currency: "USD", amountCentavos: 9999 }],
      bohol: [pass(10000, "hills")],
    },
  });

  const [cebu, bohol] = summary.institutions;
  assert.equal(cebu.name, "Cebu Heritage");
  assert.equal(cebu.grossCentavos, 16000);
  assert.equal(cebu.passCount, 5);
  assert.equal(cebu.platformCentavos, 4800);
  assert.equal(cebu.institutionCentavos, 11200);
  assert.deepEqual(
    cebu.sites.map((site) => [site.name, site.grossCentavos, site.passCount]),
    [
      ["Magellan's Cross", 10000, 2],
      ["Fort San Pedro", 3000, 1],
      ["No site recorded", 2000, 1],
      ["Removed or unknown site", 1000, 1],
    ],
  );
  assert.equal(bohol.grossCentavos, 10000);

  assert.equal(summary.overall.grossCentavos, 26000);
  assert.equal(summary.overall.passCount, 6);
  assert.equal(summary.overall.platformCentavos, 7800);
  assert.equal(summary.overall.institutionCentavos, 18200);
});

test("summarizeRevenue lists sites and institutions that have earned nothing yet", () => {
  const summary = summarizeRevenue({
    institutions: [{ id: "a", name: "A" }],
    landmarks: [{ id: "site", institutionId: "a", landmarkName: "Site" }],
  });
  assert.equal(summary.institutions[0].grossCentavos, 0);
  assert.deepEqual(summary.institutions[0].sites.map((site) => site.grossCentavos), [0]);
  assert.equal(summary.overall.platformCentavos, 0);
});

test("summarizeRevenue doesn't credit a site belonging to another institution", () => {
  const summary = summarizeRevenue({
    institutions: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
    landmarks: [{ id: "b-site", institutionId: "b", landmarkName: "B site" }],
    transactionsByInstitution: { a: [pass(500, "b-site")] },
  });
  const a = summary.institutions.find((row) => row.id === "a");
  const b = summary.institutions.find((row) => row.id === "b");
  assert.equal(a.sites[0].name, "Removed or unknown site");
  assert.equal(b.grossCentavos, 0);
});
