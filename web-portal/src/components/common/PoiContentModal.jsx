import React, { useState } from "react";
import { arrayUnion, collection, doc, serverTimestamp, writeBatch } from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { db } from "../../lib/firebase";
import { createDefaultQuizQuestion } from "../../lib/contentData";
import { getContentAssignmentLimitError } from "../../lib/contentTypes";
import { getContentQualityIssues, getNextRequiredContentType } from "../../lib/contentQuality";
import { writeAuditLog } from "../../lib/auditLog";
import { getFirebaseErrorMessage } from "../../lib/firebaseErrorMessage";
import commonStyles from "./Common.module.css";
import FunFactsEditor from "./FunFactsEditor";
import Modal from "./Modal";
import QuizEditor from "./QuizEditor";

const PoiContentModal = ({ institutionId, poi, type, contents, onClose, onSaved }) => {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [facts, setFacts] = useState([""]);
  const [questions, setQuestions] = useState([createDefaultQuizQuestion()]);
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [shuffleAnswers, setShuffleAnswers] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saved, setSaved] = useState(false);

  const handleClose = () => {
    if (!saving) onClose();
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!institutionId || !poi?.id || !["Information", "Fun Fact", "Quiz"].includes(type)) {
      setError("This point of interest or content type is unavailable. Refresh and try again.");
      return;
    }

    const target = { ...poi, scope: "POI" };
    const expectedType = getNextRequiredContentType(target, contents);
    if (expectedType !== type) {
      setError(`The next required item for this point of interest is ${expectedType || "already complete"}. Refresh the page and continue there.`);
      return;
    }

    const data = type === "Information"
      ? { description: description.trim(), customData: {} }
      : type === "Fun Fact"
        ? { facts: facts.map((fact) => fact.trim()), fact: facts[0]?.trim() || "", customData: {} }
        : {
            quizzes: questions.map((question, index) => ({
              id: index + 1,
              question: question.question.trim(),
              questionType: question.questionType || "true-false",
              ...(question.questionType === "multiple-choice"
                ? { options: question.options.map((option) => option.trim()) }
                : {}),
              correctAnswer: question.questionType === "multiple-choice"
                ? question.correctAnswer.trim()
                : question.correctAnswer,
            })),
            shuffleQuestions,
            shuffleAnswers,
            customData: {},
          };

    const candidate = {
      id: "new-poi-content",
      title: title.trim(),
      type,
      scope: "POI",
      data,
    };
    const qualityIssues = getContentQualityIssues(candidate);
    if (qualityIssues.length) {
      setError(qualityIssues.join(" | "));
      return;
    }
    const limitError = getContentAssignmentLimitError(
      "POI",
      [...(Array.isArray(poi.contentIds) ? poi.contentIds : []), candidate.id],
      [...contents, candidate],
    );
    if (limitError) {
      setError(limitError);
      return;
    }

    setSaving(true);
    setError("");
    setNotice("");
    try {
      const contentRef = doc(collection(db, "content"));
      const batch = writeBatch(db);
      batch.set(contentRef, {
        title: candidate.title,
        type,
        scope: "POI",
        institutionId: institutionId.trim(),
        targetId: poi.id,
        targetName: poi.name,
        status: "Published",
        needsAttention: false,
        data,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, "pois", poi.id), {
        contentIds: arrayUnion(contentRef.id),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setSaved(true);
      setNotice(`${type} was published and attached to ${poi.name || "this point of interest"}.`);
      await onSaved();

      try {
        await writeAuditLog({
          actorId: getAuth().currentUser?.uid,
          actorRole: "institution",
          action: "content.created",
          entityType: "content",
          entityId: contentRef.id,
          metadata: {
            institutionId,
            poiId: poi.id,
            title: candidate.title,
            type,
            scope: "POI",
            status: "Published",
          },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Visitor-stop content was saved, but its audit record could not be written:", auditError);
        setError("The item was saved and attached, but its activity record could not be written.");
      }
    } catch (saveError) {
      console.error("Unable to create visitor-stop content:", saveError);
      setError(getFirebaseErrorMessage(saveError, "Unable to save and attach this item. Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={handleClose}
      title={`Add ${type} to ${poi?.name || "point of interest"}`}
      size="wide"
      actions={(
        <>
          <button type="button" className={commonStyles.btnCancel} onClick={handleClose} disabled={saving}>
            {saved ? "Done" : "Cancel"}
          </button>
          {!saved && (
            <button type="submit" form="poi-content-form" className={commonStyles.btnUpdate} disabled={saving}>
              {saving ? "Saving..." : "Publish and attach"}
            </button>
          )}
        </>
      )}
    >
      <form id="poi-content-form" onSubmit={handleSubmit} style={{ display: "grid", gap: 16 }}>
        <div
          role="status"
          style={{
            padding: 12,
            borderRadius: 8,
            background: "rgba(212,175,55,.08)",
            border: "1px solid rgba(212,175,55,.3)",
            color: "#ddd",
          }}
        >
          This {type} will be published and attached to <strong>{poi?.name || "this point of interest"}</strong>.
          The content type and destination are fixed for this step.
        </div>
        {!saved && (
          <>
            <label style={{ display: "grid", gap: 6 }}>
              Title
              <input
                className={commonStyles.formControl}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                required
                disabled={saving}
              />
            </label>
            {type === "Information" && (
              <label style={{ display: "grid", gap: 6 }}>
                Information for visitors
                <textarea
                  className={commonStyles.formControl}
                  rows={5}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  required
                  disabled={saving}
                />
              </label>
            )}
            {type === "Fun Fact" && <FunFactsEditor facts={facts} setFacts={setFacts} />}
            {type === "Quiz" && (
              <QuizEditor
                questions={questions}
                setQuestions={setQuestions}
                shuffleQuestions={shuffleQuestions}
                setShuffleQuestions={setShuffleQuestions}
                shuffleAnswers={shuffleAnswers}
                setShuffleAnswers={setShuffleAnswers}
              />
            )}
          </>
        )}
        {error && <p role="alert" style={{ color: "#fca5a5", margin: 0 }}>{error}</p>}
        {notice && <p role="status" style={{ color: "#86efac", margin: 0 }}>{notice}</p>}
      </form>
    </Modal>
  );
};

export default PoiContentModal;
