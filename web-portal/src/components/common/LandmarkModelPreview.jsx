import { useEffect, useRef, useState } from "react";
import "@google/model-viewer";
import styles from "./LandmarkModelPreview.module.css";

const defaultOrbit = "30deg 69deg 76%";
const defaultExposure = 0.75;

function hasMostlyWhiteMaterials(scene) {
  if (scene?.images?.length || scene?.extensionsUsed?.includes("KHR_materials_pbrSpecularGlossiness")) {
    return false;
  }
  const materials = scene?.materials ?? [];
  const white = materials.filter((material) => {
    const color = material.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1];
    return color[0] >= 0.95 && color[1] >= 0.95 && color[2] >= 0.95;
  });
  return materials.length >= 3 && white.length > materials.length / 2;
}

export default function LandmarkModelPreview({
  src, alt, viewerRef, onLoad, onError, onClick, onPointerMove, onPointerLeave,
  placementActive = false, showMaterialNotice = true,
  minCameraOrbit, showOverheadView = false, arrivalView, overlay, children,
}) {
  const internalRef = useRef(null);
  const ref = viewerRef ?? internalRef;
  const editingCamera = useRef(null);
  const [loaded, setLoaded] = useState(false);
  const [materialNotice, setMaterialNotice] = useState(false);
  const [exposure, setExposure] = useState(defaultExposure);
  const canAdjustView = loaded && !arrivalView && (showOverheadView || !placementActive);

  useEffect(() => {
    const viewer = ref.current;
    if (!loaded || !viewer) return;
    if (arrivalView) {
      const target = viewer.getCameraTarget();
      editingCamera.current ??= {
        target: `${target.x}m ${target.y}m ${target.z}m`,
        orbit: viewer.getCameraOrbit().toString(),
        fieldOfView: `${viewer.getFieldOfView()}deg`,
        minimumOrbit: viewer.minCameraOrbit,
      };
      const { position, rotation } = arrivalView;
      const yaw = Number(rotation.y);
      const heading = yaw * Math.PI / 180;
      const radius = 1;
      const eyeHeight = 1.65;
      // The orbit camera sits opposite its viewing direction. Move the target
      // ahead by the same distance so the camera lands over the start marker.
      viewer.minCameraOrbit = "auto auto 0.05m";
      viewer.cameraTarget = `${Number(position.x) + radius * Math.sin(heading)}m ${Number(position.y) + eyeHeight}m ${Number(position.z) + radius * Math.cos(heading)}m`;
      viewer.cameraOrbit = `${yaw + 180}deg 90deg ${radius}m`;
      viewer.fieldOfView = "55deg";
    } else if (editingCamera.current) {
      const saved = editingCamera.current;
      viewer.minCameraOrbit = saved.minimumOrbit;
      viewer.cameraTarget = saved.target;
      viewer.cameraOrbit = saved.orbit;
      viewer.fieldOfView = saved.fieldOfView;
      editingCamera.current = null;
    } else {
      return;
    }
    viewer.jumpCameraToGoal();
  }, [arrivalView, loaded, ref]);

  const zoom = (scale) => {
    const viewer = ref.current;
    if (!viewer) return;
    const { theta, phi, radius } = viewer.getCameraOrbit();
    viewer.cameraOrbit = `${theta}rad ${phi}rad ${radius * scale}m`;
    viewer.jumpCameraToGoal();
  };

  const reset = () => {
    const viewer = ref.current;
    if (!viewer) return;
    viewer.cameraOrbit = defaultOrbit;
    viewer.cameraTarget = "auto auto auto";
    viewer.fieldOfView = "auto";
    // Orbit gestures change the live camera while leaving these properties unchanged.
    viewer.requestUpdate("cameraOrbit");
    viewer.requestUpdate("cameraTarget");
    viewer.requestUpdate("fieldOfView");
    viewer.jumpCameraToGoal();
    setExposure(defaultExposure);
  };

  const overhead = () => {
    const viewer = ref.current;
    if (!viewer) return;
    const { theta, radius } = viewer.getCameraOrbit();
    viewer.cameraOrbit = `${theta}rad 1deg ${radius}m`;
    viewer.requestUpdate("cameraOrbit");
    viewer.jumpCameraToGoal();
  };

  return (
    <div className={styles.preview}>
      {showMaterialNotice && materialNotice && (
        <p className={styles.materialNotice}>
          This GLB has mostly white materials and no image textures. If it looks different in Blender, check that the
          intended base colors or baked textures are included in the export.
        </p>
      )}
      <div className={styles.viewport}>
        <model-viewer
          ref={ref}
          src={src}
          alt={alt}
          camera-controls={placementActive || arrivalView ? undefined : ""}
          camera-orbit={defaultOrbit}
          min-camera-orbit={minCameraOrbit}
          environment-image="neutral"
          tone-mapping="neutral"
          exposure={exposure}
          shadow-intensity="0.65"
          shadow-softness="0.8"
          interaction-prompt="none"
          className={styles.viewer}
          style={{ cursor: arrivalView ? "default" : placementActive ? "crosshair" : "grab" }}
          onload={(event) => {
            setLoaded(true);
            setMaterialNotice(hasMostlyWhiteMaterials(event.currentTarget.originalGltfJson));
            onLoad?.(event);
          }}
          onerror={(event) => {
            setLoaded(false);
            setMaterialNotice(false);
            onError?.(event);
          }}
          onClick={onClick}
          onPointerMove={onPointerMove}
          onPointerLeave={onPointerLeave}
        >
          {children}
        </model-viewer>
        {overlay}
        {arrivalView && <span className={styles.arrivalLabel}>Visitor view</span>}
      </div>
      <div role="group" aria-label="Model preview controls" className={styles.controls}>
        <button type="button" disabled={!canAdjustView} onClick={() => zoom(0.8)}>Zoom in</button>
        <button type="button" disabled={!canAdjustView} onClick={() => zoom(1.25)}>Zoom out</button>
        {showOverheadView && <button type="button" disabled={!canAdjustView} onClick={overhead}>Overhead view</button>}
        <button type="button" disabled={!canAdjustView} onClick={reset}>Reset view</button>
        <label className={styles.exposure}>
          Preview exposure
          <input type="range" aria-label="Preview exposure" min="0.35" max="1.5" step="0.05"
            value={exposure} disabled={!loaded} onChange={(event) => setExposure(Number(event.target.value))} />
        </label>
      </div>
    </div>
  );
}
