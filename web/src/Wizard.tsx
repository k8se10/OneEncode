import { useState } from "react";
import type { StatusResponse } from "./api";
import { AddPlatform } from "./AddPlatform";

function Copyable({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="copyable">
      <code>{value}</code>
      <button
        className="btn small"
        onClick={() => {
          void navigator.clipboard.writeText(value).then(() => setCopied(true));
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}

export function Wizard({ token, status, onClose }: { token: string; status: StatusResponse; onClose: () => void }) {
  const [step, setStep] = useState(1);
  const connected = status.encode.state === "running";

  return (
    <div className="wizard panel">
      <div className="steps">
        {["Connect OBS", "Add a platform", "Ready"].map((title, i) => (
          <span key={title} className={step === i + 1 ? "current" : step > i + 1 ? "done" : ""}>
            {i + 1}. {title}
          </span>
        ))}
      </div>

      {step === 1 && (
        <div className="stack">
          <p>
            In OBS, open Settings → Stream and set Service to "Custom…". Paste this as the server and leave the stream key
            empty.
          </p>
          <Copyable value={status.ingestUrl} />
          <p className="hint">Under Settings → Output, use H.264 with a keyframe interval of 2 seconds. Then press Start Streaming.</p>
          <div className={`check ${connected ? "ok" : ""}`}>
            <span className="lamp" />
            {connected ? "OBS is connected." : "Waiting for OBS…"}
          </div>
          <div className="actions">
            <button className="btn primary" onClick={() => setStep(2)}>
              {connected ? "Next" : "Skip for now"}
            </button>
            <button className="btn" onClick={onClose}>
              Close setup
            </button>
          </div>
        </div>
      )}

      {step === 2 && (
        <AddPlatform token={token} armed={status.broadcastArmed} onDone={() => setStep(3)} onCancel={() => setStep(3)} />
      )}

      {step === 3 && (
        <div className="stack">
          <p>You're set up. Press Go Live on the home screen when you're ready. Nothing reaches a platform before that.</p>
          <div className="actions">
            <button className="btn primary" onClick={onClose}>
              Finish
            </button>
            <button className="btn" onClick={() => setStep(2)}>
              Add another platform
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
