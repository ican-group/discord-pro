import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import api from "@/utils/api";
import { T } from "@/theme";

const outcomes = {
  connected: "Zendesk authorized successfully.",
  cancelled: "Zendesk authorization was cancelled.",
  expired: "This authorization request expired. Select Connect to Zendesk to try again.",
  failed: "Zendesk couldn’t complete the connection. Check the OAuth client settings and try again.",
};

function ZendeskConnection({ instanceId }) {
  const [params] = useSearchParams();
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [subdomain, setSubdomain] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api.get("/zendesk", {
      headers: { "X-Instance-ID": instanceId }, signal: controller.signal,
    }).then(({ data }) => {
      setStatus(data);
      setSubdomain(data.subdomain || "");
    }).catch(() => {
      if (!controller.signal.aborted) setError("Couldn’t load the Zendesk connection.");
    });
    return () => controller.abort();
  }, [instanceId]);

  async function connect(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/zendesk/oauth/start", {
        subdomain, client_id: clientId, client_secret: clientSecret,
      }, { headers: { "X-Instance-ID": instanceId } });
      window.location.assign(data.authorization_url);
    } catch (requestError) {
      const detail = requestError.response?.data?.detail;
      setError(typeof detail === "string" ? detail : "Couldn’t start Zendesk authorization.");
      setBusy(false);
    }
  }

  return (
    <div style={{ ...T.card, maxWidth: 640 }}>
      <h2 style={{ ...T.sectionTitle, margin: 0 }}>Zendesk connection</h2>
      <p style={T.sectionSub}>{!status ? "Loading…" : status.expired ? "Token expired"
        : status.connected ? `Connected to ${status.subdomain}.zendesk.com` : "Not connected"}</p>
      {status?.expired && <p style={T.sectionSub}>The access token expired. Reconnect to authorize again.</p>}
      {outcomes[params.get("oauth")] && <p role="status">{outcomes[params.get("oauth")]}</p>}
      {error && <p role="alert">{error}</p>}
      {status && <div>
        <p style={T.sectionSub}>Add this redirect URL to your Zendesk OAuth client.</p>
        <code style={{ overflowWrap: "anywhere" }}>{status.redirect_uri}</code>
        <form onSubmit={connect} style={{ display: "grid", gap: 12, marginTop: 20 }}>
          <label style={T.label}>Zendesk subdomain
            <input style={T.input} value={subdomain} onChange={(e) => setSubdomain(e.target.value)}
              placeholder="midnight-gd" autoComplete="off" required />
          </label>
          <label style={T.label}>OAuth client identifier
            <input style={T.input} value={clientId} onChange={(e) => setClientId(e.target.value)}
              autoComplete="off" required />
          </label>
          <label style={T.label}>OAuth client secret
            <input style={T.input} type="password" value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)} autoComplete="off" required />
          </label>
          <button type="submit" style={T.btnPrimary} disabled={busy}>
            {busy ? "Opening Zendesk…" : status.connected ? "Reconnect Zendesk" : "Connect to Zendesk"}
          </button>
        </form>
      </div>}
    </div>
  );
}

export default function ZendeskSettings() {
  const { selectedInstance } = useAuth();
  return (
    <div>
      <h1 style={T.h1}>Zendesk Settings</h1>
      {selectedInstance && <ZendeskConnection key={selectedInstance.id} instanceId={selectedInstance.id} />}
    </div>
  );
}
