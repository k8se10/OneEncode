import { useCallback, useEffect, useState } from "react";
import { clearStoredToken, fetchStatus, getStoredToken, storeToken } from "./api";
import { Channel } from "./Channel";
import { Home } from "./Home";
import { Pipeline } from "./Pipeline";
import { Platforms } from "./PlatformsPage";
import { useStatus } from "./useStatus";
import { Wizard } from "./Wizard";
import "./App.css";

const ADVANCED_KEY = "oneencode-advanced";
const SETUP_DONE_KEY = "oneencode-setup-done";

/**
 * The orchestrator's own auto-launched browser tab (src/index.ts) passes
 * the dashboard token as a ?token= query param so login is zero-manual-step
 * on startup — see that file's comment for the security tradeoff this
 * deliberately accepts. Read once on load; the caller is responsible for
 * stripping it from the address bar immediately after (see the effect
 * below) so it doesn't linger visibly in the URL/browser history.
 */
function getUrlToken(): string | null {
  return new URLSearchParams(window.location.search).get("token");
}

function LoginGate({ onAuthed }: { onAuthed: (token: string) => void }) {
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const submit = async () => {
    setChecking(true);
    setError(null);
    try {
      await fetchStatus(input.trim());
      storeToken(input.trim());
      onAuthed(input.trim());
    } catch {
      setError("That token didn't work. It's in state/ui-token.txt in the OneEncode folder.");
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="login-gate panel">
      <img className="logo" src="/logo.png" alt="OneEncode" />
      <p>
        Paste the dashboard token from <code>state/ui-token.txt</code>:
      </p>
      <input
        type="password"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && submit()}
        placeholder="dashboard token"
        autoFocus
      />
      <button className="btn primary" onClick={submit} disabled={checking || !input.trim()}>
        {checking ? "Checking…" : "Connect"}
      </button>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

type Tab = "home" | "channel" | "platforms" | "pipeline";

function Dashboard({ token, onAuthLost }: { token: string; onAuthLost: () => void }) {
  const { status, error, refresh } = useStatus(token, onAuthLost);
  const [tab, setTab] = useState<Tab>("home");
  const [advanced, setAdvanced] = useState(() => localStorage.getItem(ADVANCED_KEY) === "1");
  // null until the first status arrives and tells us whether this is a fresh install.
  const [setupOpen, setSetupOpen] = useState<boolean | null>(null);

  if (status && setupOpen === null) {
    const hasPlatform = status.legs.some((l) => l.type === "rtmp-push");
    setSetupOpen(!hasPlatform && localStorage.getItem(SETUP_DONE_KEY) !== "1");
  }

  const openTab = (next: Tab) => {
    setSetupOpen(false);
    setTab(next);
  };

  const closeSetup = () => {
    localStorage.setItem(SETUP_DONE_KEY, "1");
    openTab("home");
    void refresh();
  };

  const toggleAdvanced = () => {
    localStorage.setItem(ADVANCED_KEY, advanced ? "0" : "1");
    setAdvanced(!advanced);
    if (advanced && tab === "pipeline") setTab("home");
  };

  const tabs: Array<[Tab, string]> = [
    ["home", "Home"],
    ["channel", "Channel"],
    ["platforms", "Platforms"],
    ...(advanced ? [["pipeline", "Pipeline"] as [Tab, string]] : []),
  ];

  return (
    <div className="app">
      <header className="topbar">
        <img className="logo-header" src="/favicon.png" alt="OneEncode" />
        <nav>
          {tabs.map(([key, label]) => (
            <button key={key} className={`tab ${tab === key && !setupOpen ? "active" : ""}`} onClick={() => openTab(key)}>
              {label}
            </button>
          ))}
        </nav>
        <button className="btn small" onClick={() => setSetupOpen(true)}>
          Setup guide
        </button>
        <label className="switch">
          <input type="checkbox" checked={advanced} onChange={toggleAdvanced} />
          Advanced
        </label>
      </header>

      {error && <div className="alert">{error}</div>}
      {status?.problems.map((problem) => (
        <div key={problem} className="alert">
          {problem}
        </div>
      ))}

      {!status ? (
        <p className="hint">Loading…</p>
      ) : setupOpen ? (
        <Wizard token={token} status={status} onClose={closeSetup} />
      ) : tab === "home" ? (
        <Home
          token={token}
          status={status}
          refresh={refresh}
          goToPlatforms={() => setTab("platforms")}
          goToChannel={() => setTab("channel")}
        />
      ) : tab === "channel" ? (
        <Channel token={token} status={status} />
      ) : tab === "platforms" ? (
        <Platforms token={token} armed={status.broadcastArmed} />
      ) : (
        <Pipeline token={token} status={status} refresh={refresh} />
      )}
    </div>
  );
}

function App() {
  const [token, setToken] = useState<string | null>(() => getUrlToken() ?? getStoredToken());

  // Persist a URL-provided token (see getUrlToken) so future manual reloads
  // don't need it again, then strip it from the address bar immediately —
  // it shouldn't linger visibly in the URL/browser history any longer than
  // this one initial load requires.
  useEffect(() => {
    const urlToken = getUrlToken();
    if (!urlToken) return;
    storeToken(urlToken);
    const url = new URL(window.location.href);
    url.searchParams.delete("token");
    window.history.replaceState({}, "", url.toString());
  }, []);

  const onAuthLost = useCallback(() => {
    clearStoredToken();
    setToken(null);
  }, []);

  return token ? <Dashboard token={token} onAuthLost={onAuthLost} /> : <LoginGate onAuthed={setToken} />;
}

export default App;
