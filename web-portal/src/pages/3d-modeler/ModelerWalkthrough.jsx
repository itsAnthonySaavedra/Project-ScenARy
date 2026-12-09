import { useState } from "react";
import Modal from "../../components/common/Modal";
import ModelSpawnPointEditor from "../../components/common/ModelSpawnPointEditor";
import common from "../../components/common/Common.module.css";
import styles from "./Workspace.module.css";

const stages = ["Choose a destination", "Preview and place a starting point", "Review and submit"];
const practicePois = [{ id: "practice-monument", name: "Courtyard monument", contentTypes: ["Information"] }];

export default function ModelerWalkthrough({ onClose, onFinish }) {
  const [step, setStep] = useState(0);
  const [destination, setDestination] = useState("");
  const [previewReady, setPreviewReady] = useState(false);
  const [appearanceChecked, setAppearanceChecked] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [spawn, setSpawn] = useState(null);
  const [markers, setMarkers] = useState([]);
  const [submitted, setSubmitted] = useState(false);

  const canContinue = step === 0 ? Boolean(destination) : previewReady && appearanceChecked && spawn?.positionChosen && enabled;

  return <Modal isOpen size="wide" title="Practice creating a VR tour" onClose={() => onClose(false)}
    actions={<div className={styles.actions}>
      <button type="button" className={common.btnOutline} onClick={() => onClose(false)}>Skip for now</button>
      <button type="button" className={common.btnOutline} onClick={() => onClose(true)}>Don’t show again</button>
      {step > 0 && !submitted && <button type="button" className={common.btnOutline} onClick={() => setStep(step - 1)}>Back</button>}
      {step < 2 && <button type="button" className={common.btnPrimary} disabled={!canContinue}
        onClick={() => setStep(step + 1)}>Continue</button>}
      {step === 2 && (submitted
        ? <button type="button" className={common.btnPrimary} onClick={onFinish}>Open workspace</button>
        : <button type="button" className={common.btnPrimary} onClick={() => setSubmitted(true)}>Send practice model</button>)}
    </div>}
  >
    <p className={styles.muted}>Practice tour · your choices stay in this walkthrough.</p>
    {submitted ? <div role="status">
      <h3>Practice submission complete</h3>
      <p>A real submission appears in <strong>Submissions</strong> with its site, file, and review status.</p>
    </div> : <>
      <h3>{step + 1} of {stages.length} · {stages[step]}</h3>
      {step === 0 && <label className={styles.field}>
        Choose a practice site at the Demo Institution.
        <select className={common.formControl} value={destination} onChange={(event) => setDestination(event.target.value)}>
          <option value="">Select a site</option>
          <option>Practice Courtyard</option>
        </select>
      </label>}
      {step === 1 && <div className={styles.practicePreview}>
        <p>Rotate the sample GLB. Choose <strong>Place starting point</strong> and click the courtyard ground. You can also choose where visitors face and place the sample POI.</p>
        <ModelSpawnPointEditor enabled={enabled} onEnabledChange={setEnabled} modelerMode
          value={spawn} onChange={setSpawn} modelUrl="/assets/models/modeler-practice.glb"
          poiOptions={practicePois} stops={markers} onStopsChange={setMarkers} onPreviewStatus={(status) => {
            setPreviewReady(status === "ready");
            if (status !== "ready") setAppearanceChecked(false);
          }} showMaterialNotice={false} />
        <label><input type="checkbox" checked={appearanceChecked} disabled={!previewReady}
          onChange={(event) => setAppearanceChecked(event.target.checked)} /> I checked the model’s appearance.</label>
      </div>}
      {step === 2 && <>
        <dl className={styles.details}>
          <dt>Institution</dt><dd>Demo Institution</dd>
          <dt>Site</dt><dd>{destination}</dd>
          <dt>Model</dt><dd>modeler-practice.glb</dd>
          <dt>Starting point</dt><dd>Placed in the preview</dd>
          <dt>Points of Interest (POIs)</dt><dd>{markers.length ? "Courtyard monument" : "None selected"}</dd>
        </dl>
        <p>For a real submission, the Curator reviews the model before it can go live.</p>
      </>}
    </>}
  </Modal>;
}
