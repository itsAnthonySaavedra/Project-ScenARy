import { useEffect, useRef } from "react";
import styles from "./LandmarkModelPreview.module.css";

export default function SpawnDirectionArrow({ viewerRef, positionKey, choosingDirection }) {
  const arrowRef = useRef(null);

  useEffect(() => {
    const viewer = viewerRef.current;
    const arrow = arrowRef.current;
    if (!viewer || !arrow) return;

    const projectArrow = () => {
      const from = viewer.queryHotspot("hotspot-spawn")?.canvasPosition;
      const to = viewer.queryHotspot("hotspot-facing")?.canvasPosition;
      if (!from || !to || Math.abs(from.z) > 1 || Math.abs(to.z) > 1) {
        arrow.hidden = true;
        return;
      }
      const x = to.x - from.x;
      const y = to.y - from.y;
      const length = Math.hypot(x, y);
      arrow.hidden = length < 3;
      arrow.style.width = `${Math.max(70, length)}px`;
      arrow.style.transform = `translate(${from.x}px, ${from.y}px) rotate(${Math.atan2(y, x)}rad)`;
    };

    const frame = requestAnimationFrame(projectArrow);
    const resize = new ResizeObserver(projectArrow);
    resize.observe(viewer);
    viewer.addEventListener("camera-change", projectArrow);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      viewer.removeEventListener("camera-change", projectArrow);
    };
  }, [positionKey, viewerRef]);

  return <div ref={arrowRef} hidden aria-hidden="true"
    className={`${styles.directionArrow} ${choosingDirection ? styles.directionDraft : ""}`} />;
}
