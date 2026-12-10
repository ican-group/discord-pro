import { useState, useEffect, useCallback, useRef } from "react";
import { useAuth } from "../context/AuthContext";
import { toast } from "sonner";
import { Copy, Check, Code2, Globe, Monitor, MessageCircle, Layout, Maximize, ChevronDown, ExternalLink, Link2, RefreshCw, MessageSquareText, Palette, Maximize2, FileCode } from "lucide-react";
import { colors, fonts, T, onFocus, onBlur } from "../theme";
import { TAB_SCALE, PAGE_COLUMN, S, Row, Pill, Toggle, Expandable, PageHeader, TabBar, SummaryItem, SummaryDivider, SummaryBar, OutlineButton,
  textareaStyle, noteStyle } from "../components/SettingsUI";
import api from "../utils/api";

// Embed Code page (spec 016), ported from BridgeBot 5509ca6/1b8e0a3 (last at aa55976^).
// The loader and the widget are served from this site: /api/embed.js and /widget.

function CodeBlock({ code, label, testId }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      toast.success("Copied to clipboard");
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div style={{ marginBottom: "20px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
        <p style={T.monoLabel}>{label}</p>
        <button onClick={copy} data-testid={testId}
          style={{
            display: "flex", alignItems: "center", gap: "6px", padding: "5px 10px",
            backgroundColor: copied ? "rgba(52,211,153,0.08)" : colors.bg.panel,
            color: copied ? colors.brand.success : colors.text.secondary,
            border: `1px solid ${copied ? "rgba(52,211,153,0.3)" : colors.border.default}`,
            borderRadius: "8px", fontSize: "11px", fontFamily: fonts.body, cursor: "pointer",
            transition: "all 0.15s ease",
          }}>
          {copied ? <Check size={11} /> : <Copy size={11} />}
          {copied ? "Copied!" : "Copy"}
        </button>
      </div>
      <pre style={{
        backgroundColor: colors.bg.base, border: `1px solid ${colors.border.subtle}`, borderRadius: "10px",
        padding: "14px 16px", color: colors.text.secondary, fontFamily: fonts.mono,
        fontSize: "11.5px", lineHeight: "1.7", whiteSpace: "pre-wrap", wordBreak: "break-all",
        margin: 0, overflowX: "auto", maxHeight: "260px", overflowY: "auto",
      }}>
        {code}
      </pre>
    </div>
  );
}

const METHOD_TABS = [
  { id: "popup", label: "Popup Widget", icon: MessageCircle, desc: "Floating chat bubble with expandable panel" },
  { id: "inline", label: "Inline Embed", icon: Layout, desc: "Embeds directly into a container div" },
  { id: "fullpage", label: "Full Page", icon: Maximize, desc: "Dedicated full-viewport chat page" },
];

const DEFAULT_THEME = {
  accent: "", bg: "", surface: "", panel: "", text: "",
  textSecondary: "", border: "", userBubble: "", botBubble: "", inputBg: "", font: "", radius: "",
};

const THEME_PRESETS = [
  { label: "Default Dark", theme: {} },
  { label: "Violet Cyber", theme: { accent: "#7C3AED", accentLight: "#00D4FF", bg: "#0B0A1A", surface: "#1A1040", panel: "#251A4D", border: "rgba(124,58,237,0.2)", userBubble: "#7C3AED" } },
  { label: "Ocean Blue", theme: { accent: "#0EA5E9", accentLight: "#38BDF8", bg: "#0C1222", surface: "#132036", panel: "#1A2942", border: "rgba(14,165,233,0.2)", userBubble: "#0EA5E9" } },
  { label: "Emerald", theme: { accent: "#10B981", accentLight: "#34D399", bg: "#0A1410", surface: "#0F1F18", panel: "#142B22", border: "rgba(16,185,129,0.2)", userBubble: "#10B981" } },
  { label: "Rose", theme: { accent: "#F43F5E", accentLight: "#FB7185", bg: "#1A0A10", surface: "#251018", panel: "#321622", border: "rgba(244,63,94,0.2)", userBubble: "#F43F5E" } },
];

function ThemeColorInput({ label, value, onChange, placeholder }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
      <div style={{
        width: "28px", height: "28px", borderRadius: "8px", flexShrink: 0,
        border: `1px solid ${colors.border.default}`,
        backgroundColor: value || placeholder || "#333",
      }} />
      <div style={{ flex: 1 }}>
        <label style={{ fontFamily: fonts.mono, fontSize: "11px", color: colors.text.muted, textTransform: "uppercase", letterSpacing: "0.05em", display: "block", marginBottom: "3px" }}>
          {label}
        </label>
        <input
          value={value} onChange={e => onChange(e.target.value)}
          placeholder={placeholder || "inherit"}
          style={{
            width: "100%", padding: "7px 10px", borderRadius: "8px", fontSize: "13px",
            fontFamily: fonts.mono, backgroundColor: colors.bg.base,
            border: `1px solid ${colors.border.faint}`, color: colors.text.primary,
            outline: "none", boxSizing: "border-box",
          }}
          onFocus={onFocus} onBlur={onBlur}
        />
      </div>
    </div>
  );
}

export default function EmbedCode() {
  const { selectedInstance } = useAuth();
  const instanceId = selectedInstance?.id || "";
  const [activeMethod, setActiveMethod] = useState("popup");
  const [cssUrl, setCssUrl] = useState("");
  const [savedCssUrl, setSavedCssUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showCss, setShowCss] = useState(false);
  const [theme, setTheme] = useState({ ...DEFAULT_THEME });
  const [previewKey, setPreviewKey] = useState(0);
  const [previewStylesheet, setPreviewStylesheet] = useState(null);
  const [stylesheetStatus, setStylesheetStatus] = useState("");
  const previewFrame = useRef(null);
  const [welcomeMessage, setWelcomeMessage] = useState("");
  const [savedWelcomeMessage, setSavedWelcomeMessage] = useState("");
  const [defaultOpen, setDefaultOpen] = useState(false);
  const [savedDefaultOpen, setSavedDefaultOpen] = useState(false);

  const origin = window.location.origin;
  const loaderUrl = `${origin}/api/embed.js`;
  const chatUrl = `${origin}/chat?instance=${encodeURIComponent(instanceId || "")}`;

  // Build theme query string from non-empty values
  const themeQuery = Object.entries(theme)
    .filter(([, v]) => v && v.trim())
    .map(([k, v]) => `${k}=${encodeURIComponent(v.trim())}`)
    .join("&");
  const welcomeQuery = welcomeMessage ? `&welcome=${encodeURIComponent(welcomeMessage)}` : "";
  const widgetUrl = `${origin}/widget?instance=${encodeURIComponent(instanceId || "")}&mode=${activeMethod}${themeQuery ? "&" + themeQuery : ""}${welcomeQuery}`;

  const previewUrl = `${widgetUrl}&preview=1`;
  const sendPreviewStylesheet = useCallback(() => {
    const frame = previewFrame.current?.contentWindow;
    if (!frame) return;
    frame.postMessage({
      type: "bridgebot-preview-stylesheet",
      stylesheet: previewStylesheet || { url: savedCssUrl },
    }, origin);
  }, [origin, previewStylesheet, savedCssUrl]);

  useEffect(() => {
    const onMessage = (event) => {
      if (event.origin !== origin || event.source !== previewFrame.current?.contentWindow) return;
      if (event.data?.type === "bridgebot-preview-ready") sendPreviewStylesheet();
      if (event.data?.type === "bridgebot-preview-stylesheet-status") setStylesheetStatus(event.data.status);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [origin, sendPreviewStylesheet]);

  useEffect(() => { sendPreviewStylesheet(); }, [sendPreviewStylesheet]);

  const previewCssUrl = () => {
    const url = cssUrl.trim();
    try {
      if (url && (url.length > 2048 || new URL(url).protocol !== "https:" || /["<>\s]/.test(url))) throw new Error();
    } catch {
      setStylesheetStatus("Enter a direct HTTPS stylesheet URL.");
      return;
    }
    setStylesheetStatus(url ? "Loading stylesheet…" : "");
    setPreviewStylesheet({ url });
  };

  const previewCssFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".css") || file.size > 256 * 1024) {
      setStylesheetStatus("Choose a .css file up to 256 KB.");
      return;
    }
    try {
      setPreviewStylesheet({ css: await file.text(), name: file.name });
      setStylesheetStatus("Applying stylesheet…");
    } catch {
      setStylesheetStatus("Couldn’t read that CSS file.");
    }
  };

  // Load embed config
  useEffect(() => {
    if (!instanceId) return;
    const controller = new AbortController();
    api.get("/admin/embed-config", { signal: controller.signal }).then(r => {
      if (controller.signal.aborted) return;
      const url = r.data?.custom_css_url || "";
      setCssUrl(url);
      setSavedCssUrl(url);
      setPreviewStylesheet(null);
      setStylesheetStatus("");
      const wm = r.data?.welcome_message || "";
      setWelcomeMessage(wm);
      setSavedWelcomeMessage(wm);
      const dop = r.data?.default_open || false;
      setDefaultOpen(dop);
      setSavedDefaultOpen(dop);
    }).catch(() => {});
    return () => controller.abort();
  }, [instanceId]);

  const saveEmbedConfig = useCallback(async () => {
    if (!instanceId) return;
    setSaving(true);
    try {
      await api.put("/admin/embed-config", {
        custom_css_url: cssUrl.trim(),
        welcome_message: welcomeMessage,
        default_open: defaultOpen,
      });
      setSavedCssUrl(cssUrl.trim());
      setPreviewStylesheet(null);
      setSavedWelcomeMessage(welcomeMessage);
      setSavedDefaultOpen(defaultOpen);
      toast.success("Embed configuration saved");
    } catch (e) {
      toast.error(typeof e.response?.data?.detail === "string" ? e.response.data.detail : "Failed to save configuration");
    } finally { setSaving(false); }
  }, [instanceId, cssUrl, welcomeMessage, defaultOpen]);

  const updateTheme = (key, val) => setTheme(prev => ({ ...prev, [key]: val }));
  const applyPreset = (preset) => setTheme({ ...DEFAULT_THEME, ...preset.theme });
  const refreshPreview = () => setPreviewKey(k => k + 1);

  // Build data attributes string for snippet
  const dataAttrs = Object.entries(theme)
    .filter(([, v]) => v && v.trim())
    .map(([k, v]) => `\n    data-${k.replace(/[A-Z]/g, m => "-" + m.toLowerCase())}="${v.trim()}"`)
    .join("");

  const getSnippets = () => {
    // The widget loads the saved stylesheet, welcome message and bot name itself.
    const cssParam = "";
    const scriptSrc = loaderUrl;

    if (activeMethod === "popup") {
      return {
        primary: {
          label: "Script Tag (Recommended)",
          code: `<!-- BridgeBot Popup Widget -->\n<script src="${scriptSrc}"\n    data-instance="${instanceId}"\n    data-mode="popup"${dataAttrs}>\n</script>`,
        },
        alt: {
          label: "Manual iframe",
          code: `<!-- BridgeBot Popup (iframe) -->\n<iframe\n  src="${widgetUrl}${cssParam}"\n  style="position:fixed;bottom:20px;right:20px;width:380px;\n    height:580px;border:none;z-index:9999;\n    border-radius:16px;\n    box-shadow:0 12px 48px rgba(0,0,0,0.3)"\n  title="Chat"\n></iframe>`,
        },
        react: {
          label: "React Component",
          code: `import { useEffect } from 'react';\n\nexport function BridgeBotPopup() {\n  useEffect(() => {\n    const s = document.createElement('script');\n    s.src = '${scriptSrc}';\n    s.dataset.instance = '${instanceId}';\n    s.dataset.mode = 'popup';${Object.entries(theme).filter(([, v]) => v?.trim()).map(([k, v]) => `\n    s.dataset.${k} = '${v.trim()}';`).join("")}\n    s.async = true;\n    document.body.appendChild(s);\n    return () => s.remove();\n  }, []);\n  return null;\n}`,
        },
      };
    }

    if (activeMethod === "inline") {
      return {
        primary: {
          label: "HTML + Script (Recommended)",
          code: `<!-- BridgeBot Inline Chat -->\n<div id="bridgebot-container"\n  style="width:100%;height:600px;border-radius:12px;\n    overflow:hidden;border:1px solid #e2e8f0">\n</div>\n<script src="${scriptSrc}"\n    data-instance="${instanceId}"\n    data-mode="inline"${dataAttrs}>\n</script>`,
        },
        alt: {
          label: "Direct iframe",
          code: `<!-- BridgeBot Inline Chat -->\n<iframe\n  src="${widgetUrl}${cssParam}"\n  style="width:100%;height:600px;border:none;\n    border-radius:12px"\n  title="Chat"\n></iframe>`,
        },
        react: {
          label: "React Component",
          code: `export function BridgeBotInline({ height = '600px' }) {\n  return (\n    <iframe\n      src="${widgetUrl}${cssParam}"\n      title="Chat"\n      style={{\n        width: '100%', height, border: 'none',\n        borderRadius: '12px'\n      }}\n    />\n  );\n}`,
        },
      };
    }

    return {
      primary: {
        label: "Redirect / Link",
        code: `<!-- Link to BridgeBot -->\n<a href="${widgetUrl}${cssParam}"\n  target="_blank" rel="noopener">\n  Open Chat\n</a>`,
      },
      alt: {
        label: "Full Page iframe",
        code: `<!-- BridgeBot Full Page -->\n<iframe\n  src="${widgetUrl}${cssParam}"\n  style="position:fixed;top:0;left:0;width:100%;\n    height:100%;border:none;z-index:99999"\n  title="Chat"\n></iframe>`,
      },
      react: {
        label: "React Route",
        code: `export function ChatPage() {\n  return (\n    <iframe\n      src="${widgetUrl}${cssParam}"\n      title="Chat"\n      style={{ width: '100%', height: '100vh', border: 'none' }}\n    />\n  );\n}`,
      },
    };
  };

  const snippets = getSnippets();

  const method = METHOD_TABS.find(t => t.id === activeMethod) || METHOD_TABS[0];
  const onOff = (on, testId) => <Pill tone={on ? "ok" : "off"} testId={testId}>{on ? "On" : "Off"}</Pill>;

  return (
    <div style={{ ...T.page, padding: "32px 40px" }} data-testid="embed-code-page">
     <div style={PAGE_COLUMN}>
      <PageHeader icon={<Code2 size={40} color={colors.brand.lighter} />} title="Embed Code"
        subtitle="Add the chat widget to your website: pick a style, match your colours, then copy the code."
        onSave={saveEmbedConfig} saving={saving} saveTestId="save-behavior-btn" />

      <SummaryBar testId="embed-summary">
        <SummaryItem icon={<method.icon size={24} color={colors.brand.lighter} />} label="Widget style" value={method.label} />
        <SummaryDivider />
        <SummaryItem icon={<MessageSquareText size={24} color={colors.text.primary} />} label="Welcome message"
          value={onOff(Boolean(savedWelcomeMessage), "welcome-pill")} />
        <SummaryDivider />
        <SummaryItem icon={<Maximize2 size={22} color={colors.text.primary} />} label="Expand on load"
          value={onOff(savedDefaultOpen, "expand-pill")} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<FileCode size={22} color={colors.text.primary} />} label="Custom stylesheet"
            value={<Pill tone={savedCssUrl ? "ok" : "off"} testId="stylesheet-pill">{savedCssUrl ? "Active" : "None"}</Pill>} />
        </div>
        <OutlineButton icon={ExternalLink} onClick={() => window.open(chatUrl, "_blank", "noopener")} testId="open-chat-page-btn">Open chat page</OutlineButton>
      </SummaryBar>

      <TabBar label="Widget style" tabs={METHOD_TABS} value={activeMethod} onChange={setActiveMethod} testPrefix="method-tab" />
      <p style={{ ...noteStyle, margin: "12px 0 0" }} data-testid="method-tabs">{method.desc}.</p>

      <div className="grid items-start gap-5 min-[1100px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]" style={{ marginTop: 20 }}>
        {/* Behaviour and theme */}
        <div style={{ ...S.card, padding: "6px 28px", minWidth: 0 }}>
          <Row first inline icon={Maximize2} title="Expand on load" desc="The popup opens by itself when the page loads." testId="widget-behavior-card">
            <Toggle on={defaultOpen} onChange={setDefaultOpen} label="Expand on load" testId="default-open-toggle" />
          </Row>
          <Row stacked icon={MessageSquareText} title="Welcome message" desc="The first bot message when the widget loads. Plain text; leave blank for none.">
            <textarea value={welcomeMessage} onChange={e => setWelcomeMessage(e.target.value)}
              placeholder="Hello! 👋 Welcome! I'm your assistant. How can I help you today?" rows={4}
              data-testid="welcome-message-input" style={{ ...textareaStyle, minHeight: "100px" }} onFocus={onFocus} onBlur={onBlur} />
            {savedWelcomeMessage && <p style={{ ...noteStyle, color: colors.brand.success }}>Welcome message active ({savedWelcomeMessage.length} characters).</p>}
          </Row>
          <Row stacked icon={Palette} title="Theme" desc="Match your site. The code and the live preview update as you change it." testId="theme-configurator">
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "16px" }}>
              {THEME_PRESETS.map(preset => (
                <button key={preset.label} type="button" onClick={() => applyPreset(preset)}
                  data-testid={`theme-preset-${preset.label.toLowerCase().replace(/\s/g, "-")}`}
                  style={{
                    padding: "8px 14px", borderRadius: "10px", fontSize: "13px", fontFamily: fonts.body,
                    backgroundColor: colors.bg.base, border: `1px solid ${colors.border.default}`,
                    color: colors.text.primary, cursor: "pointer", display: "flex", alignItems: "center", gap: "8px",
                  }}>
                  <span style={{ width: "12px", height: "12px", borderRadius: "50%", backgroundColor: preset.theme.accent || colors.brand.blue,
                    border: "1px solid rgba(255,255,255,0.15)" }} />
                  {preset.label}
                </button>
              ))}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
              <ThemeColorInput label="Accent" value={theme.accent} onChange={v => updateTheme("accent", v)} placeholder="#3B82F6" />
              <ThemeColorInput label="Accent Light" value={theme.accentLight} onChange={v => updateTheme("accentLight", v)} placeholder="#60A5FA" />
              <ThemeColorInput label="Background" value={theme.bg} onChange={v => updateTheme("bg", v)} placeholder="#0B1120" />
              <ThemeColorInput label="Surface" value={theme.surface} onChange={v => updateTheme("surface", v)} placeholder="#111827" />
              <ThemeColorInput label="Panel" value={theme.panel} onChange={v => updateTheme("panel", v)} placeholder="#1E293B" />
              <ThemeColorInput label="Border" value={theme.border} onChange={v => updateTheme("border", v)} placeholder="rgba(148,163,184,0.15)" />
              <ThemeColorInput label="User Bubble" value={theme.userBubble} onChange={v => updateTheme("userBubble", v)} placeholder="#3B82F6" />
              <ThemeColorInput label="Bot Bubble" value={theme.botBubble} onChange={v => updateTheme("botBubble", v)} placeholder="#1E293B" />
            </div>
          </Row>
        </div>

        {/* Live preview */}
        <div style={{ ...S.card, padding: "20px 22px", minWidth: 0 }} data-testid="widget-preview-card">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "14px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <Monitor size={20} color={colors.brand.lighter} />
              <p style={{ fontFamily: fonts.heading, fontSize: "18px", fontWeight: 600, color: colors.text.primary, margin: 0 }}>Live preview</p>
            </div>
            <button onClick={refreshPreview} data-testid="refresh-preview-btn" style={T.btnGhost}>
              <RefreshCw size={11} /> Refresh
            </button>
          </div>
          <div style={{
            backgroundColor: activeMethod === "inline" ? "#f8fafc" : colors.bg.base,
            border: `1px solid ${colors.border.subtle}`, borderRadius: "10px",
            height: "540px", position: "relative", maxWidth: "100%", overflow: "hidden",
          }}>
            {activeMethod === "popup" && (
              <div style={{ height: "100%", position: "relative", background: "linear-gradient(135deg, #f1f5f9 0%, #e2e8f0 100%)", padding: "20px" }}>
                <div style={{ background: "#fff", borderRadius: "8px", padding: "16px 20px", boxShadow: "0 1px 3px rgba(0,0,0,0.1)", marginBottom: "12px" }}>
                  <div style={{ height: "8px", width: "50%", background: "#cbd5e1", borderRadius: "4px", marginBottom: "8px" }} />
                  <div style={{ height: "6px", width: "85%", background: "#e2e8f0", borderRadius: "4px", marginBottom: "4px" }} />
                  <div style={{ height: "6px", width: "70%", background: "#e2e8f0", borderRadius: "4px" }} />
                </div>
                <div style={{
                  position: "absolute", bottom: "12px", right: "12px",
                  width: "280px", height: "400px", borderRadius: "12px", overflow: "hidden",
                  boxShadow: "0 12px 48px rgba(0,0,0,0.3)",
                }}>
                  <iframe key={previewKey} ref={previewFrame} src={previewUrl} onLoad={sendPreviewStylesheet}
                    title="Popup Preview" data-testid="widget-preview-iframe"
                    style={{ width: "100%", height: "100%", border: "none" }} />
                </div>
                <div style={{
                  position: "absolute", bottom: "12px", right: "300px",
                  width: "44px", height: "44px", borderRadius: "50%",
                  background: theme.accent || colors.brand.blue,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  boxShadow: `0 4px 16px ${theme.accent || colors.brand.blue}40`,
                  animation: "bb-pulse-preview 2.5s ease-in-out infinite",
                }}>
                  <MessageCircle size={18} color="#fff" />
                </div>
              </div>
            )}
            {activeMethod === "inline" && (
              <div style={{ padding: "20px", height: "100%", background: "linear-gradient(135deg, #f1f5f9 0%, #e2e8f0 100%)", display: "flex", flexDirection: "column", alignItems: "center" }}>
                <div style={{ width: "100%", flex: 1, borderRadius: "10px", overflow: "hidden", border: "1px solid #e2e8f0" }}>
                  <iframe key={previewKey} ref={previewFrame} src={previewUrl} onLoad={sendPreviewStylesheet}
                    title="Inline Preview" data-testid="widget-preview-iframe"
                    style={{ width: "100%", height: "100%", border: "none" }} />
                </div>
              </div>
            )}
            {activeMethod === "fullpage" && (
              <iframe key={previewKey} ref={previewFrame} src={previewUrl} onLoad={sendPreviewStylesheet}
                title="Fullpage Preview" data-testid="widget-preview-iframe"
                style={{ width: "100%", height: "100%", border: "none" }} />
            )}
          </div>
          <p style={{ ...noteStyle, fontSize: "13px" }}>
            Try a live message to test the selected bot. Uploaded CSS is preview-only. Theme controls override matching stylesheet variables.
          </p>
        </div>
      </div>

      {/* Code and links */}
      <div className="grid items-start gap-5 min-[1100px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]" style={{ marginTop: 20, ...TAB_SCALE }}>
        <div style={{ ...T.card, minWidth: 0 }} data-testid="embed-snippets-card">
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "6px" }}>
            <Code2 size={16} color={colors.brand.blue} />
            <p style={T.sectionTitle}>Integration code</p>
          </div>
          <p style={T.sectionSub}>
            {activeMethod === "popup" && "Paste the script tag. The launcher auto-injects with your theme colors."}
            {activeMethod === "inline" && "Add the container div and script tag where you want the chat."}
            {activeMethod === "fullpage" && "Link to or embed the full-page chat experience."}
          </p>
          <CodeBlock code={snippets.primary.code} label={snippets.primary.label} testId="copy-primary-btn" />
          <CodeBlock code={snippets.alt.code} label={snippets.alt.label} testId="copy-alt-btn" />
          <CodeBlock code={snippets.react.code} label={snippets.react.label} testId="copy-react-btn" />
        </div>
        <div style={{ ...T.card, minWidth: 0 }} data-testid="direct-urls-card">
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "16px" }}>
            <Globe size={16} color={colors.text.secondary} />
            <p style={T.sectionTitle}>Direct URLs</p>
          </div>
          {[
            { label: "Widget URL", url: widgetUrl, desc: `Direct link to the ${activeMethod} mode widget with theme` },
            { label: "Embed Script", url: loaderUrl, desc: "JavaScript loader URL — add data-* attributes for config" },
            { label: "Standalone Chat Page", url: chatUrl, desc: "Full-page chat experience for sharing" },
          ].map(({ label, url, desc }) => (
            <div key={label} style={{ marginBottom: "12px", padding: "12px 14px", backgroundColor: colors.bg.base, border: `1px solid ${colors.border.subtle}`, borderRadius: "10px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <p style={{ fontFamily: fonts.body, fontSize: "13px", fontWeight: "500", color: colors.text.primary, margin: "0 0 3px" }}>{label}</p>
                  <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.secondary, margin: 0 }}>{desc}</p>
                </div>
                <a href={url} target="_blank" rel="noopener noreferrer"
                  data-testid={`link-${label.toLowerCase().replace(/\s+/g, '-')}`}
                  style={{
                    padding: "5px 10px", backgroundColor: colors.bg.panel,
                    border: `1px solid ${colors.border.default}`, color: colors.brand.cyan,
                    borderRadius: "8px", fontSize: "11px", fontFamily: fonts.body,
                    textDecoration: "none", flexShrink: 0, display: "flex", alignItems: "center", gap: "4px",
                  }}>
                  <ExternalLink size={11} /> Open
                </a>
              </div>
              <code style={{ display: "block", marginTop: "6px", fontFamily: fonts.mono, fontSize: "10.5px", color: colors.text.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {url}
              </code>
            </div>
          ))}
        </div>
      </div>

      {/* Custom stylesheet */}
      <Expandable icon={FileCode} title="Custom stylesheet" desc="Advanced: a CSS file of your own, on top of the theme." testId="css-config-card"
        pill={<Pill tone={savedCssUrl ? "ok" : "off"}>{savedCssUrl ? "Active" : "None"}</Pill>}
        open={showCss} onToggle={() => setShowCss(v => !v)}>
        <div style={{ paddingTop: "20px" }}>
          <p style={{ ...noteStyle, margin: "0 0 14px" }}>Use a direct HTTPS link to a CSS file, or import a local stylesheet to try it in the live preview. Saved with Save changes.</p>
          <div style={{ position: "relative", marginBottom: "12px" }}>
            <Link2 size={15} color={colors.text.muted} style={{ position: "absolute", left: "14px", top: "50%", transform: "translateY(-50%)" }} />
            <input value={cssUrl} onChange={e => setCssUrl(e.target.value)} aria-label="Stylesheet URL"
              placeholder="https://your-site.com/bridgebot-theme.css" data-testid="css-url-input"
              style={{ ...T.input, height: "46px", fontSize: "15px", paddingLeft: "38px" }} onFocus={onFocus} onBlur={onBlur} />
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "8px" }}>
            <button type="button" onClick={previewCssUrl} style={T.btnSecondary}>Preview URL</button>
            <label style={T.btnSecondary}>
              Import CSS for preview
              <input type="file" accept=".css,text/css" onChange={previewCssFile} />
            </label>
            {previewStylesheet && <button type="button" style={T.btnSecondary}
              onClick={() => { setPreviewStylesheet(null); setStylesheetStatus(""); }}>Use saved stylesheet</button>}
          </div>
          {stylesheetStatus && <p role="status" style={noteStyle}>{stylesheetStatus}</p>}
          {savedCssUrl && <p style={{ ...noteStyle, color: colors.brand.success }}>Active: {savedCssUrl}</p>}
          <button onClick={() => setShowAdvanced(!showAdvanced)} data-testid="toggle-css-vars"
            style={{
              display: "flex", alignItems: "center", gap: "6px", background: "none", border: "none",
              cursor: "pointer", color: colors.text.secondary, fontFamily: fonts.body, fontSize: "14px",
              padding: "8px 0", marginTop: "8px",
            }}>
            <ChevronDown size={15} style={{ transform: showAdvanced ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s ease" }} />
            CSS variables reference
          </button>
          {showAdvanced && (
            <div data-testid="css-vars-ref" style={{ backgroundColor: colors.bg.base, border: `1px solid ${colors.border.subtle}`, borderRadius: "10px", padding: "14px 16px", marginTop: "8px" }}>
              <pre style={{ fontFamily: fonts.mono, fontSize: "12px", lineHeight: "1.8", color: colors.text.secondary, margin: 0, whiteSpace: "pre-wrap" }}>{`:root {
  --bb-bg: #0B1120;           /* Main background */
  --bb-surface: #111827;      /* Header background */
  --bb-panel: #1E293B;        /* Cards & panels */
  --bb-input-bg: #111827;     /* Input field */
  --bb-text: #F1F5F9;         /* Primary text */
  --bb-text-secondary: #94A3B8;
  --bb-accent: #3B82F6;       /* Buttons, avatar */
  --bb-accent-light: #60A5FA; /* Hover states */
  --bb-user-bubble: #3B82F6;
  --bb-bot-bubble: #1E293B;
  --bb-border: rgba(148,163,184,0.15);
  --bb-radius: 12px;
  --bb-font: 'Your Font', sans-serif;
}`}</pre>
            </div>
          )}
        </div>
      </Expandable>
     </div>
    </div>
  );
}
