import assert from "node:assert/strict";
import test from "node:test";
import {
  createPoiCatalog,
  getPoiCatalogSignature,
  hasCompletePoiCatalogCoverage,
  isMatchingPoiCatalog,
} from "./poiCatalog.js";

const landmark = { id: "landmark-1", institutionId: "institution-1" };
const poi = {
  id: "poi-1",
  institutionId: "institution-1",
  landmarkId: "landmark-1",
  name: "Gallery",
  contentIds: ["ar-draft", "ar-incomplete"],
};
const draft = {
  id: "ar-draft",
  institutionId: "institution-1",
  title: "Gallery information",
  type: "Information",
  scope: "POI",
  status: "Awaiting Content",
  data: { description: "A useful description." },
};

test("includes only complete AR drafts when previewing a tour for development", () => {
  const contents = [
    draft,
    {
      ...draft,
      id: "ar-incomplete",
      data: { description: " " },
    },
  ];
  assert.deepEqual(createPoiCatalog("institution-1", landmark, [poi], contents).pois, []);
  assert.deepEqual(
    createPoiCatalog("institution-1", landmark, [poi], contents, { includeDrafts: true }).pois,
    [{ id: "poi-1", name: "Gallery", contentTypes: ["Information"] }],
  );
});

test("validates the current catalog and requires coverage of every site POI", () => {
  const catalog = createPoiCatalog(
    "institution-1",
    landmark,
    [poi],
    [draft],
    { includeDrafts: true },
  );
  const equivalentCatalog = {
    ...catalog,
    pois: [{ ...catalog.pois[0], contentTypes: ["Information"] }],
  };

  assert.equal(isMatchingPoiCatalog(equivalentCatalog, catalog), true);
  assert.equal(
    hasCompletePoiCatalogCoverage(catalog, [poi], "landmark-1"),
    true,
  );
  assert.equal(
    hasCompletePoiCatalogCoverage(catalog, [poi, { ...poi, id: "poi-2" }], "landmark-1"),
    false,
  );
  assert.notEqual(
    getPoiCatalogSignature({ ...catalog, landmarkId: "landmark-2" }),
    getPoiCatalogSignature(catalog),
  );
});

test("includes content linked to a POI through its targetId", () => {
  const catalog = createPoiCatalog(
    "institution-1",
    landmark,
    [{ ...poi, contentIds: [] }],
    [{ ...draft, targetId: "poi-1" }],
    { includeDrafts: true },
  );

  assert.deepEqual(catalog.pois, [
    { id: "poi-1", name: "Gallery", contentTypes: ["Information"] },
  ]);
});

test("requires visitor-visible content links when building the placement catalog", () => {
  const catalog = createPoiCatalog(
    "institution-1",
    landmark,
    [{ ...poi, contentIds: [] }],
    [{ ...draft, targetId: "poi-1" }],
    { includeDrafts: true, linkedOnly: true },
  );
  assert.deepEqual(catalog.pois, []);
});
