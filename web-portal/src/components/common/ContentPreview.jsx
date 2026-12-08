import React, { useState } from "react";
import { isModelContentType } from "../../lib/contentTypes";
import LandmarkModelPreview from "./LandmarkModelPreview";

const previewPanelStyle = {
  background: "#0a0a0a",
  borderRadius: "4px",
  padding: "1rem",
  marginBottom: "1rem",
};

const ContentPreview = ({ content, poiNames = {}, showRawData = false }) => {
  const [modelStates, setModelStates] = useState({});
  const [placedStops, setPlacedStops] = useState({});

  if (!content) return null;

  const data = content.data || {};
  const modelUrl = data.modelUrl || data.modelPath;
  const previewKey = `${content.id || ""}:${modelUrl || ""}`;
  const facts = Array.isArray(data.facts) && data.facts.length
    ? data.facts
    : data.fact ? [data.fact] : [];
  const modelState = modelStates[previewKey] || "loading";
  const updateModelState = (state) => setModelStates((current) => ({ ...current, [previewKey]: state }));
  const exhibits = data.tourPackageVersion === 2 && Array.isArray(data.exhibits)
    ? data.exhibits.filter((entry) => typeof entry?.anchor === "string" && typeof entry.poiId === "string") : [];
  const readPlacedStops = (viewer) => {
    updateModelState("loaded");
    if (!exhibits.length) return;
    const gltf = viewer.originalGltfJson;
    const roots = gltf?.scenes?.[gltf.scene]?.nodes;
    if (!Array.isArray(roots)) return;
    const nodes = new Map(roots.map((index) => gltf?.nodes?.[index]).filter(Boolean)
      .map((node) => [node.name, node]));
    const pins = exhibits.flatMap(({ anchor, poiId }, index) => {
      const node = nodes.get(anchor);
      if (!anchor.startsWith("ScenARy_Stop_") || node?.mesh != null || !Array.isArray(node?.translation) ||
        node.translation.length !== 3 || !node.translation.every(Number.isFinite)) return [];
      return [{ anchor, poiId, number: index + 1, position: node.translation.map((value) => `${value}m`).join(" ") }];
    });
    setPlacedStops((current) => ({ ...current, [previewKey]: pins }));
  };

  return (
    <div style={{ color: "#ccc" }}>
      {content.type === "Information" && (
        <div style={previewPanelStyle}>
          {data.imageUrl && (
            <img
              src={data.imageUrl}
              alt=""
              style={{ width: "100%", maxHeight: "240px", objectFit: "contain" }}
            />
          )}
          <p style={{ whiteSpace: "pre-wrap", lineHeight: 1.6 }}>
            {data.description || "No description provided."}
          </p>
        </div>
      )}

      {content.type === "Fun Fact" && (
        <div style={previewPanelStyle}>
          {facts.length ? (
            <ol>
              {facts.map((fact, index) => (
                <li key={index} style={{ marginBottom: "0.75rem", whiteSpace: "pre-wrap" }}>
                  {fact}
                </li>
              ))}
            </ol>
          ) : "No fun facts provided."}
        </div>
      )}

      {isModelContentType(content.type) && (
        modelUrl ? (
          <div>
            <LandmarkModelPreview
              key={previewKey}
              src={modelUrl}
              alt={content.title || "VR model"}
              onLoad={(event) => readPlacedStops(event.currentTarget)}
              onError={() => updateModelState("error")}
            >
              {(placedStops[previewKey] ?? []).map(({ anchor, poiId, number, position }) => (
                <span key={anchor} slot={`hotspot-review-${number}`} data-position={position}
                  title={poiNames[poiId] || poiId}
                  style={{ borderRadius: "50%", padding: "4px 9px", background: "#d4af37", color: "#111", fontWeight: 700 }}>
                  {number}
                </span>
              ))}
            </LandmarkModelPreview>
            {modelState === "loading" && (
              <p style={{ ...previewPanelStyle, color: "#fbbf24" }}>
                Loading VR model (uploading can take a while)...
              </p>
            )}
            {modelState === "error" && (
              <p style={{ ...previewPanelStyle, color: "#f87171" }}>
                The model could not be rendered. Open the model URL directly to check Storage access, then check the browser console for the model-loading error.
              </p>
            )}
            {exhibits.length > 0 && (
              <details style={previewPanelStyle}>
                <summary>{exhibits.length} points of interest</summary>
                <ol>
                  {exhibits.map(({ anchor, poiId }) => <li key={anchor}>{poiNames[poiId] || poiId}</li>)}
                </ol>
              </details>
            )}
          </div>
        ) : (
          <div style={previewPanelStyle}>No model URL provided.</div>
        )
      )}

      {content.type === "Quiz" && (
        <div style={previewPanelStyle}>
          <p style={{ marginTop: 0, color: "#aaa" }}>
            Question order: <strong>{data.shuffleQuestions ? "Shuffled" : "Fixed"}</strong>
            {" · "}
            Multiple-choice answer order: <strong>{data.shuffleAnswers ? "Shuffled" : "Fixed"}</strong>
          </p>
          {data.quizzes?.length ? (
            <ol>
              {data.quizzes.map((quiz, index) => (
                <li key={quiz.id || index} style={{ marginBottom: "1rem", overflowWrap: "anywhere" }}>
                  <p style={{ margin: "0 0 0.35rem", fontWeight: 600 }}>
                    {quiz.question || "Unfinished question"}
                  </p>
                  {quiz.questionType === "multiple-choice" && quiz.options?.length > 0 && (
                    <p style={{ margin: "0 0 0.35rem", color: "#aaa" }}>
                      <strong>Choices:</strong> {quiz.options.join(" · ")}
                    </p>
                  )}
                  <p style={{ margin: 0, color: "#aaa" }}>
                    <strong>Correct answer:</strong> {quiz.correctAnswer || "Not set"}
                  </p>
                </li>
              ))}
            </ol>
          ) : (
            "No quiz questions provided."
          )}
        </div>
      )}

      {showRawData && (
        <details>
          <summary>View raw content data</summary>
          <pre style={{ ...previewPanelStyle, overflow: "auto", fontSize: "0.8rem", color: "#4ade80" }}>
            {JSON.stringify(data, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
};

export default ContentPreview;
