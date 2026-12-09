import React, { useEffect, useId, useRef, useState } from "react";
import commonStyles from "./Common.module.css";
import { createDefaultModelSpawnPoint, facingYawFromTarget } from "../../lib/modelSpawnPoint";
import { MAX_TOUR_STOPS } from "../../lib/tourPackage.js";
import LandmarkModelPreview from "./LandmarkModelPreview";
import SpawnDirectionArrow from "./SpawnDirectionArrow";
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
  const [previewingArrival, setPreviewingArrival] = useState(false);
  const [aimPoint, setAimPoint] = useState(null);
  const lastAimSample = useRef(-Infinity);
  const [modelLoad, setModelLoad] = useState(null);
  const [poiId, setPoiId] = useState("");
  const allowStops = typeof onStopsChange === "function";
  const selectedPoi = poiOptions.find((poi) => poi.id === poiId);
  const selectedMarker = stops.find((marker) => marker.poiId === poiId);
  const modelStatus = modelLoad?.url === modelUrl ? modelLoad.status : "loading";
  const hasCustomStart = enabled && spawnPoint.positionChosen;
  const arrivalView = previewingArrival && hasCustomStart ? spawnPoint : null;
  const placementActive = Boolean(!disabled && !arrivalView && placement && placement.url === modelUrl &&
    (placement.kind === "stop" ? allowStops && selectedPoi : modelerMode || enabled));
  const settingFacing = placementActive && placement.kind === "facing";
  const settingStart = placementActive && placement.kind === "spawn";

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
      setPlacementMessage("Direction set. Open Visitor view to check what they’ll see.");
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

  const handleAimMove = (event) => {
    if (!settingFacing || event.pointerType === "touch" || event.timeStamp - lastAimSample.current < 90) return;
    lastAimSample.current = event.timeStamp;
    const hit = modelViewerRef.current?.positionAndNormalFromPoint(event.clientX, event.clientY);
    setAimPoint(readVector(hit?.position));
  };

  const startPlacement = (kind) => {
    setPreviewingArrival(false);
    setAimPoint(null);
    setPlacement({ kind, url: modelUrl });
    setPlacementMessage(kind === "spawn"
      ? (modelerMode ? "Click the floor where the visitor should stand." : "Click the ground where the player should start.")
      : kind === "facing" ? "Click a spot in front of the start marker to aim the arrow."
        : "Click where visitors should approach this point of interest.");
    if (modelerMode) modelViewerRef.current?.scrollIntoView({ block: "nearest" });
  };
  const cancelPlacement = () => {
    setPlacement(null);
    setPlacementMessage("");
    setAimPoint(null);
  };
  const spawnPosition = formatVector(spawnPoint.position);
  const spawnNormal = formatVector(spawnPoint.surfaceNormal);
  const aimingYaw = settingFacing && aimPoint ? facingYawFromTarget(spawnPoint.position, aimPoint) : null;
  const heading = (aimingYaw ?? (Number(spawnPoint.rotation?.y) || 0)) * Math.PI / 180;
  const facingDistance = aimingYaw === null ? spawnPoint.facingDistance || 2
    : Math.min(12, Math.hypot(aimPoint.x - spawnPoint.position.x, aimPoint.z - spawnPoint.position.z));
  const facingPosition = formatVector({
    x: Number(spawnPoint.position.x) + Math.sin(heading) * facingDistance,
    y: Number(spawnPoint.position.y),
    z: Number(spawnPoint.position.z) + Math.cos(heading) * facingDistance,
  });

  const reportModelStatus = (status, scene) => {
    setModelLoad({ url: modelUrl, status });
    onPreviewStatus?.(status, scene);
  };

  useEffect(() => {
    const modelViewer = modelViewerRef.current;
    if (!enabled || arrivalView || modelStatus !== "ready" || typeof modelViewer?.updateHotspot !== "function") return;
    modelViewer.updateHotspot({
      name: "hotspot-spawn",
      position: spawnPosition,
      normal: spawnNormal,
    });
    if (modelerMode && spawnPoint.positionChosen) {
      modelViewer.updateHotspot({ name: "hotspot-facing", position: facingPosition });
    }
  }, [enabled, arrivalView, modelStatus, spawnPosition, spawnNormal, facingPosition, modelerMode, spawnPoint.positionChosen]);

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
          {!modelerMode && <div className={styles.startActions}>
            {enabled && <button type="button" className={commonStyles.btnOutline}
              disabled={disabled || modelStatus !== "ready"}
              onClick={() => startPlacement("spawn")}>Place spawn</button>}
            {placementActive && <button type="button" className={commonStyles.btnOutline}
              onClick={cancelPlacement}>Cancel placement</button>}
          </div>}
          {modelerMode && <div className={styles.startPanel}>
            <div className={styles.startActions} role="group" aria-label="Visitor starting point controls">
              <button type="button" className={styles.startStep} aria-pressed={settingStart}
                data-next={!hasCustomStart && !placementActive ? "true" : undefined}
                disabled={disabled || modelStatus !== "ready"} onClick={() => startPlacement("spawn")}>
                <span aria-hidden="true">1</span>{hasCustomStart ? "Move start" : "Place start"}
              </button>
              <button type="button" className={styles.startStep} aria-pressed={settingFacing}
                disabled={disabled || !hasCustomStart || modelStatus !== "ready"} onClick={() => startPlacement("facing")}>
                <span aria-hidden="true">2</span>Aim direction
              </button>
              <button type="button" className={styles.startStep} aria-pressed={Boolean(arrivalView)}
                disabled={disabled || !hasCustomStart || modelStatus !== "ready"}
                onClick={() => { cancelPlacement(); setPreviewingArrival(!arrivalView); }}>
                {arrivalView ? "Back to editor" : "Visitor view"}
              </button>
              {placementActive && <button type="button" className={styles.startTextButton}
                onClick={cancelPlacement}>{settingFacing ? "Keep current direction" : "Cancel placement"}</button>}
            </div>
            <p role="status" className={styles.startStatus}>
              {modelStatus === "error" ? "This GLB could not be previewed. Check the export and choose the file again."
                : modelStatus === "loading" ? "Loading model preview…"
                  : arrivalView ? "Eye-level view from the chosen start and direction."
                    : placementMessage || (hasCustomStart ? "The arrow shows which way visitors face when they arrive." : "Place the start on the ground, then aim the arrow.")}
            </p>
          </div>}
          <LandmarkModelPreview
            key={modelUrl}
            viewerRef={modelViewerRef}
            src={modelUrl}
            alt="Landmark model preview"
            placementActive={placementActive}
            minCameraOrbit={modelerMode ? "auto auto 12%" : undefined}
            showOverheadView={modelerMode}
            arrivalView={arrivalView}
            overlay={modelerMode && hasCustomStart && !arrivalView && modelStatus === "ready" && (
              <SpawnDirectionArrow viewerRef={modelViewerRef} positionKey={spawnPosition + facingPosition}
                choosingDirection={settingFacing} />
            )}
            showMaterialNotice={showMaterialNotice}
            onLoad={(event) => reportModelStatus("ready", event.currentTarget.originalGltfJson)}
            onError={() => reportModelStatus("error")}
            onClick={handleViewerClick}
            onPointerMove={modelerMode ? handleAimMove : undefined}
            onPointerLeave={modelerMode ? () => setAimPoint(null) : undefined}
          >
            {enabled && !arrivalView && (!modelerMode || spawnPoint.positionChosen) && <button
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
              className={modelerMode ? styles.startMarker : undefined}
              style={modelerMode ? { pointerEvents: placementActive ? "none" : "auto" } : {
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
              {modelerMode ? "Start" : <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: "#111" }} />}
            </button>}
            {modelerMode && hasCustomStart && !arrivalView && <span slot="hotspot-facing"
              data-position={facingPosition} className={styles.directionAnchor} aria-hidden="true" />}
            {!arrivalView && stops.map((stop, index) => (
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
            {hasCustomStart && <button type="button" className={commonStyles.btnOutline} disabled={disabled} onClick={() => {
              setPreviewingArrival(false);
              onChange(createDefaultModelSpawnPoint());
              onEnabledChange(false);
              cancelPlacement();
            }}>Use model start</button>}
          </details>}
          {allowStops && <div className={styles.poiControls} id={poiSectionId}>
            <label htmlFor={poiFieldId}>Point of Interest (POI) to place</label>
            <div className={styles.startActions}>
              <select id={poiFieldId} className={commonStyles.formControl} value={selectedPoi?.id || ""} disabled={disabled}
                onChange={(event) => { cancelPlacement(); setPoiId(event.target.value); }}>
                <option value="">Choose a point of interest</option>
                {poiOptions.map((poi) => <option key={poi.id} value={poi.id}>{poi.name}</option>)}
              </select>
              <button type="button" className={commonStyles.btnOutline}
                disabled={disabled || modelStatus !== "ready" || !selectedPoi || (!selectedMarker && stops.length >= MAX_TOUR_STOPS)}
                onClick={() => startPlacement("stop")}>{selectedMarker ? "Reposition POI marker" : "Place POI marker"}</button>
            </div>
            {!poiOptions.length && <small>POIs appear here once the curator has linked ready content.</small>}
            {stops.length >= MAX_TOUR_STOPS && <small>All {MAX_TOUR_STOPS} marker slots are in use. Reposition an existing marker or remove one.</small>}
          </div>}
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
