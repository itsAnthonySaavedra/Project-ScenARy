import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "./firebase";
import { deleteStorageFile } from "./storageUpload";
import { findStoragePaths, isContentForLandmark } from "./landmarkAttachments.js";

// Firestore allows 500 writes per batch; stay under it.
const BATCH_SIZE = 450;

const record = (snapshot) => ({ id: snapshot.id, ...snapshot.data() });

/**
 * Collects everything stored for one landmark so it can be listed before deleting.
 * Activity logs and visitor analytics are history, so they are left alone.
 */
export const collectLandmarkAttachments = async (landmark) => {
  const landmarkId = landmark.id;
  const institutionId = String(landmark.institutionId || "").trim();

  const [poiSnapshot, institutionContentSnapshot, floorPlanSnapshot, messageSnapshot] = await Promise.all([
    getDocs(query(collection(db, "pois"), where("landmarkId", "==", landmarkId))),
    institutionId
      ? getDocs(query(collection(db, "content"), where("institutionId", "==", institutionId)))
      : Promise.resolve(null),
    getDoc(doc(db, "landmarkFloorPlans", landmarkId)),
    institutionId
      ? getDocs(collection(db, "institutions", institutionId, "landmarkChannels", landmarkId, "messages"))
      : Promise.resolve(null),
  ]);

  const pois = poiSnapshot.docs.map(record);
  const poiIds = new Set(pois.map((poi) => poi.id));
  const linkedContentIds = new Set(
    [
      ...(Array.isArray(landmark.contentIds) ? landmark.contentIds : []),
      landmark.vrPublishedContentId,
      ...pois.flatMap((poi) => (Array.isArray(poi.contentIds) ? poi.contentIds : [])),
    ].filter(Boolean),
  );

  const contentById = new Map();
  (institutionContentSnapshot?.docs || []).map(record).forEach((item) => {
    if (isContentForLandmark(item, landmarkId, poiIds, linkedContentIds)) contentById.set(item.id, item);
  });
  // Linked content saved under another institution id (old data) is still this landmark's.
  const missingIds = [...linkedContentIds].filter((id) => !contentById.has(id));
  const missingSnapshots = await Promise.all(missingIds.map((id) => getDoc(doc(db, "content", id))));
  missingSnapshots.filter((snapshot) => snapshot.exists()).forEach((snapshot) => {
    contentById.set(snapshot.id, record(snapshot));
  });

  const content = [...contentById.values()];
  const floorPlan = floorPlanSnapshot.exists() ? record(floorPlanSnapshot) : null;
  const messages = (messageSnapshot?.docs || []).map(record);

  const storagePaths = new Set();
  [landmark, ...pois, ...content, floorPlan, ...messages].forEach((item) => findStoragePaths(item, storagePaths));

  return { pois, content, floorPlan, messages, storagePaths: [...storagePaths] };
};

/**
 * Permanently deletes a landmark and everything collected for it.
 * The landmark itself is deleted last, so if anything fails part-way the pin is still
 * there and deleting it again picks up whatever is left.
 * Returns the Storage files that could not be removed (the records are gone either way).
 */
export const deleteLandmarkWithAttachments = async (landmark, attachments) => {
  const landmarkId = landmark.id;
  const institutionId = String(landmark.institutionId || "").trim();

  const refs = [
    ...attachments.messages.map((item) =>
      doc(db, "institutions", institutionId, "landmarkChannels", landmarkId, "messages", item.id)),
    ...attachments.content.map((item) => doc(db, "content", item.id)),
    ...attachments.pois.map((item) => doc(db, "pois", item.id)),
    doc(db, "landmarkFloorPlans", landmarkId),
    ...(institutionId ? [doc(db, "institutions", institutionId, "landmarkChannels", landmarkId)] : []),
  ];

  for (let start = 0; start < refs.length; start += BATCH_SIZE) {
    const batch = writeBatch(db);
    refs.slice(start, start + BATCH_SIZE).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }

  const landmarkBatch = writeBatch(db);
  landmarkBatch.delete(doc(db, "landmarks", landmarkId));
  await landmarkBatch.commit();

  const results = await Promise.allSettled(attachments.storagePaths.map((path) => deleteStorageFile(path)));
  return attachments.storagePaths.filter((_, index) => results[index].status === "rejected");
};
