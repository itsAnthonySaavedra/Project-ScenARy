import React, { useEffect, useId, useRef, useState } from "react";
import commonStyles from "./Common.module.css";
import { createDefaultModelSpawnPoint, facingYawFromTarget } from "../../lib/modelSpawnPoint";
import { MAX_TOUR_STOPS } from "../../lib/tourPackage.js";
import LandmarkModelPreview from "./LandmarkModelPreview";
import styles from "./LandmarkModelPreview.module.css";

const axes = ["x", "y", "z"];
const formatVector = (vector = {}) => axes.map((axis) => `${Number(vector[axis]) || 0}m`).join(" ");
const readVector = (vector) => axes.every((axis) => Number.isFinite(vector?.[axis]))
  ? { x: vector.x, y: vector.y, z: vector.z }
  : null;

const ModelSpawnPointEditor = ({
  enabled, onEnabledChange, value, onChange, modelUrl, poiOptions = [], stops = [], onStopsChange,
  onPreviewStatus, showMaterialNotice = true, disabled = false, modelerMode = false, poiSectionId,
}) => {
  const spawnPoint = value || createDefaultModelSpawnPoint();
  const modelViewerRef = useRef(null);
  const poiFieldId = useId();
  const [placement, setPlacement] = useState(null);
  const [placementMessage, setPlacementMessage] = useState("");
  const [modelLoad, setModelLoad] = useState(null);
  const [poiId, setPoiId] = useState("");
  const allowStops = typeof onStopsChange === "function";
  const selectedPoi = poiOptions.find((poi) => poi.id === poiId);
  const selectedMarker = stops.find((marker) => marker.poiId === poiId);
  const modelStatus = modelLoad?.url === modelUrl ? modelLoad.status : "loading";
  const hasCustomStart = enabled && spawnPoint.positionChosen;
  const placementActive = Boolean(!disabled && placement && placement.url === modelUrl &&
    (placement.kind === "stop" ? allowStops && selectedPoi : modelerMode || enabled));
  const settingFacing = placementActive && placement.kind === "facing";

  const updateAxis = (vector, axis, axisValue) => {
    if (modelerMode && !enabled) onEnabledChange(true);
    onChange({
      ...spawnPoint,
      ...(vector === "position" ? { positionChosen: true } : {}),
      [vector]: { ...spawnPoint[vector], [axis]: axisValue },
    });
  };

  const handleViewerClick = (event) => {
    if (!placementActive || modelStatus !== "ready") return;
    event.preventDefault();
    const hit = modelViewerRef.current?.positionAndNormalFromPoint(event.clientX, event.clientY);
    const position = readVector(hit?.position);
    const surfaceNormal = readVector(hit?.normal);
    if (!position || !surfaceNormal) {
      setPlacementMessage("No model surface found there. Click a visible part of the GLB.");
      return;
    }
    if (placement.kind === "spawn") {
      if (modelerMode && surfaceNormal.y < 0.45) {
        setPlacementMessage("Choose a level ground surface for the visitor’s starting point.");
        return;
      }
      onChange({ ...spawnPoint, positionChosen: true, coordinateSpace: "gltf", position, surfaceNormal });
      if (modelerMode) {
        onEnabledChange(true);
        startPlacement("facing");
        return;
      }
      setPlacementMessage("Player spawn placed.");
    } else if (placement.kind === "facing") {
      const yaw = facingYawFromTarget(spawnPoint.position, position);
      if (yaw === null) {
        setPlacementMessage("Click a spot a little farther from the starting point.");
        return;
      }
      onChange({
        ...spawnPoint,
        rotation: { ...spawnPoint.rotation, y: yaw },
        facingDistance: Math.min(12, Math.hypot(position.x - spawnPoint.position.x, position.z - spawnPoint.position.z)),
      });
      setPlacementMessage("Starting point and facing direction set.");
    } else if (selectedMarker || stops.length < MAX_TOUR_STOPS) {
      if (selectedMarker) {
        onStopsChange(stops.map((marker) => marker.id === selectedMarker.id ? { ...marker, position, surfaceNormal } : marker));
      } else {
        onStopsChange([...stops, { id: crypto.randomUUID(), poiId, position, surfaceNormal }]);
      }
      setPlacementMessage(`POI marker placed for ${selectedPoi.name}.`);
    }
    setPlacement(null);
  };

  const startPlacement = (kind) => {
    setPlacement({ kind, url: modelUrl });
    setPlacementMessage(kind === "spawn"
      ? (modelerMode ? "1 of 2 · Click the ground where visitors should start." : "Click the ground where the player should start.")
      : kind === "facing" ? "2 of 2 · Click where visitors should look when they arrive."
        : "Click where visitors should approach this point of interest.");
  };
  const cancelPlacement = () => {
    setPlacement(null);
    setPlacementMessage("");
  };
  const spawnPosition = formatVector(spawnPoint.position);
  const spawnNormal = formatVector(spawnPoint.surfaceNormal);
  const heading = (Number(spawnPoint.rotation?.y) || 0) * Math.PI / 180;
  const facingDistance = spawnPoint.facingDistance || 2;
  const facingPosition = formatVector({
    x: Number(spawnPoint.position.x) + Math.sin(heading) * facingDistance,
    y: Number(spawnPoint.position.y) + 0.25,
    z: Number(spawnPoint.position.z) + Math.cos(heading) * facingDistance,
  });

  const reportModelStatus = (status, scene) => {
    setModelLoad({ url: modelUrl, status });
    onPreviewStatus?.(status, scene);
  };

  useEffect(() => {
    const modelViewer = modelViewerRef.current;
    if (!enabled || modelStatus !== "ready" || typeof modelViewer?.updateHotspot !== "function") return;
    modelViewer.updateHotspot({
      name: "hotspot-spawn",
      position: spawnPosition,
      normal: spawnNormal,
    });
    if (modelerMode && spawnPoint.positionChosen && !settingFacing) {
      modelViewer.updateHotspot({ name: "hotspot-facing", position: facingPosition });
    }
  }, [enabled, modelStatus, spawnPosition, spawnNormal, facingPosition, modelerMode, spawnPoint.positionChosen, settingFacing]);

  const coordinateControls = (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 8rem), 1fr))", gap: "0.6rem", marginTop: 10 }}>
        {[{ key: "position", title: "Position (m)", axes, step: "0.01" }, { key: "rotation", title: "Yaw (deg)", axes: ["y"], step: "1" }].map(({ key, title, axes: vectorAxes, step }) => (
          <div key={key}>
            <strong style={{ display: "block", marginBottom: "0.35rem", fontSize: "0.8rem" }}>{title}</strong>
            {vectorAxes.map((axis) => (
              <label key={axis} style={{ display: "flex", alignItems: "center", gap: "0.35rem", marginBottom: "0.35rem", fontSize: "0.8rem" }}>
                <span style={{ width: 12, textTransform: "uppercase" }}>{axis}</span>
                <input
                  type="number"
                  step={step}
                  value={spawnPoint[key]?.[axis] ?? 0}
                  disabled={disabled}
                  aria-label={`${title} ${axis.toUpperCase()}`}
                  className={commonStyles.formControl}
                  onChange={(event) => updateAxis(key, axis, event.target.value)}
                />
              </label>
            ))}
          </div>
        ))}
      </div>
  );

  return (
    <fieldset style={{ minWidth: 0, border: "1px solid #444", padding: "0.9rem", margin: "1rem 0 0", color: "#ddd" }}>
      <legend style={{ padding: "0 0.35rem", color: "#d4af37" }}>{modelerMode && allowStops ? "Starting point and POIs" : "Visitor starting point"}</legend>
      {!modelerMode && <label style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
        <input type="checkbox" checked={enabled} disabled={disabled} onChange={(event) => {
          cancelPlacement();
          onEnabledChange(event.target.checked);
        }} />
        Set a spawn point for this model
      </label>}
      {!modelerMode && enabled && coordinateControls}
      {(enabled || allowStops || onPreviewStatus) && modelUrl && (
        <div style={{ marginTop: "0.9rem", border: "1px solid #444", borderRadius: 8, padding: "0.75rem", background: "#151515" }}>
          {modelerMode && <div className={styles.startActions}>
            <button type="button" className={commonStyles.btnPrimary}
              disabled={disabled || modelStatus !== "ready"} onClick={() => startPlacement("spawn")}>
              {hasCustomStart ? "Move starting point" : "Place starting point"}
            </button>
            {hasCustomStart && !placementActive && <>
              <button type="button" className={commonStyles.btnOutline}
                disabled={disabled || modelStatus !== "ready"} onClick={() => startPlacement("facing")}>Change facing</button>
              <button type="button" className={commonStyles.btnOutline} disabled={disabled} onClick={() => {
                onChange(createDefaultModelSpawnPoint());
                onEnabledChange(false);
                cancelPlacement();
              }}>Use model start</button>
            </>}
            {placementActive && <button type="button" className={commonStyles.btnOutline}
              onClick={cancelPlacement}>{settingFacing ? "Keep current direction" : "Cancel placement"}</button>}
          </div>}
          {modelerMode && <p role="status" className={styles.startStatus}>
            {modelStatus === "error" ? "This GLB could not be previewed. Check the export and choose the file again."
              : modelStatus === "loading" ? "Loading model preview…"
                : placementMessage || (hasCustomStart ? "Starting point set." : "Choose Place starting point to pick where visitors start and where they look.")}
          </p>}
          {allowStops && <div className={commonStyles.formGroup} id={poiSectionId}>
            <label htmlFor={poiFieldId}>Point of Interest (POI) to place</label>
            <select id={poiFieldId} className={commonStyles.formControl} value={selectedPoi?.id || ""} disabled={disabled}
              onChange={(event) => { cancelPlacement(); setPoiId(event.target.value); }}>
              <option value="">Choose a point of interest</option>
              {poiOptions.map((poi) => <option key={poi.id} value={poi.id}>{poi.name}</option>)}
            </select>
            <small style={{ display: "block", marginBottom: 4 }}>{poiOptions.length
              ? "Select a POI, then place its marker by clicking the preview below."
              : "When the Curator adds a POI with ready content, it will appear here."}</small>
            {stops.length >= MAX_TOUR_STOPS && <small>All {MAX_TOUR_STOPS} marker slots are in use. Reposition an existing marker or remove one.</small>}
          </div>}
          {(!modelerMode || allowStops) && <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
            {allowStops && <button type="button" className={commonStyles.btnPrimary}
              disabled={disabled || modelStatus !== "ready" || !selectedPoi || (!selectedMarker && stops.length >= MAX_TOUR_STOPS)}
              onClick={() => startPlacement("stop")}>{selectedMarker ? "Reposition POI marker" : "Place POI marker"}</button>}
            {!modelerMode && enabled && <button type="button" className={commonStyles.btnOutline}
              disabled={disabled || modelStatus !== "ready"}
              onClick={() => startPlacement("spawn")}>Place spawn</button>}
            {!modelerMode && placementActive && <button type="button" className={commonStyles.btnOutline}
              onClick={cancelPlacement}>Cancel placement</button>}
          </div>}
          <LandmarkModelPreview
            key={modelUrl}
            viewerRef={modelViewerRef}
            src={modelUrl}
            alt="Landmark model preview"
            placementActive={placementActive}
            minCameraOrbit={modelerMode ? "auto auto 12%" : undefined}
            showOverheadView={modelerMode}
            showMaterialNotice={showMaterialNotice}
            onLoad={(event) => reportModelStatus("ready", event.currentTarget.originalGltfJson)}
            onError={() => reportModelStatus("error")}
            onClick={handleViewerClick}
          >
            {enabled && (!modelerMode || spawnPoint.positionChosen) && <button
              slot="hotspot-spawn"
              type="button"
              aria-label={modelerMode ? "Visitor starting point; click to reposition it" : "Current spawn point; click to reposition it"}
              title={modelerMode ? "Visitor starting point" : "Spawn point"}
              disabled={disabled || placementActive}
              data-position={spawnPosition}
              data-normal={spawnNormal}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                if (!disabled) startPlacement("spawn");
              }}
              style={{
                display: "grid",
                placeItems: "center",
                width: 28,
                height: 28,
                padding: 0,
                border: "2px solid #111",
                borderRadius: "50%",
                background: "#d4af37",
                pointerEvents: placementActive ? "none" : "auto",
                cursor: "pointer",
                boxShadow: "0 0 0 2px #fff, 0 2px 8px #000",
              }}
            >
              <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: "#111" }} />
            </button>}
            {modelerMode && hasCustomStart && !settingFacing && <span slot="hotspot-facing"
              data-position={facingPosition} aria-label="Facing direction"
              style={{ pointerEvents: "none", background: "#f3d16f", color: "#18130b", padding: "4px 8px", borderRadius: 6 }}>
              Look here
            </span>}
            {stops.map((stop, index) => (
              <span key={stop.id}
                slot={`hotspot-poi-${stop.id}`}
                data-position={formatVector(stop.position)}
                data-normal={formatVector(stop.surfaceNormal)}
                style={{ pointerEvents: "none", borderRadius: "50%", padding: "4px 9px", background: "#d4af37", color: "#111", fontWeight: 700 }}>
                {index + 1}
              </span>
            ))}
          </LandmarkModelPreview>
          {!modelerMode && <small role="status" style={{ display: "block", minHeight: "1.1rem", marginTop: "0.45rem", color: "#d4af37" }}>
            {modelStatus === "error" ? "This GLB could not be previewed. Check the export and choose the file again."
              : modelStatus === "loading" ? "Loading model preview…"
                : placementMessage || "Drag to orbit and zoom in before placing a point-of-interest marker."}
          </small>}
          {modelerMode && modelStatus === "ready" && <details>
            <summary>Advanced position and rotation</summary>
            {coordinateControls}
          </details>}
          {stops.length > 0 && <ol>
            {stops.map((stop) => {
              const poi = poiOptions.find((option) => option.id === stop.poiId);
              return <li key={stop.id} style={{ marginBottom: 6 }}>
                {poi?.name || "Point of Interest no longer available"}{" "}
                <button type="button" className={commonStyles.btnOutline}
                  disabled={disabled}
                  aria-label={`Remove point-of-interest marker for ${poi?.name || "unavailable point of interest"}`}
                  onClick={() => onStopsChange(stops.filter((item) => item.id !== stop.id))}>Remove</button>
              </li>;
            })}
          </ol>}
        </div>
      )}
    </fieldset>
  );
};

export default ModelSpawnPointEditor;
