import { Save, ChevronDown } from "lucide-react";
import { colors, fonts, T } from "@/theme";

// Shared look for the settings pages (Discord Settings, Bot Settings): a centred column, a header with
// Save, filled tabs, cards of rows, option cards, switches, status badges and expandable cards.

export const ACCENT = "#0A6CF5";   // selected options, switches, Save and the active tab

// Shared components sized for smaller pages (key settings, activity, persona) are scaled up on these
// pages so their text matches the rows.
export const TAB_SCALE = { zoom: 1.2 };

export const PAGE_COLUMN = { maxWidth: "1280px", margin: "0 auto" };

export const S = {
  card: { backgroundColor: colors.bg.surface, border: `1px solid ${colors.border.default}`, borderRadius: "14px" },
  rowTitle: { fontFamily: fonts.heading, fontSize: "20px", fontWeight: 600, color: colors.text.primary, margin: 0 },
  rowDesc: { fontFamily: fonts.body, fontSize: "15px", color: colors.text.secondary, margin: "4px 0 0", lineHeight: 1.55 },
  tile: { width: "48px", height: "48px", borderRadius: "12px", backgroundColor: colors.bg.panel, border: `1px solid ${colors.border.subtle}`,
    display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 },
};

export function Toggle({ on, onChange, label, testId }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} data-testid={testId} onClick={() => onChange(!on)}
      style={{ flexShrink: 0, width: "68px", height: "36px", padding: 0, borderRadius: "18px", cursor: "pointer", position: "relative",
        backgroundColor: on ? ACCENT : colors.bg.panel, border: `1px solid ${on ? ACCENT : colors.border.default}`, transition: "all 0.2s" }}>
      <span style={{ position: "absolute", top: "4px", left: on ? "36px" : "4px", width: "26px", height: "26px", borderRadius: "50%",
        backgroundColor: "#FFFFFF", boxShadow: "0 1px 3px rgba(0,0,0,0.3)", transition: "left 0.2s" }} />
    </button>
  );
}

// A selectable card with a radio dot, a title and one line under it.
export function RadioCard({ active, label, desc, onClick, testId }) {
  return (
    <button type="button" role="radio" aria-checked={active} onClick={onClick} data-testid={testId}
      style={{ display: "flex", alignItems: "flex-start", gap: "12px", padding: "14px 16px", textAlign: "left", cursor: "pointer", minWidth: 0,
        borderRadius: "10px", border: `1.5px solid ${active ? ACCENT : colors.border.default}`,
        backgroundColor: active ? "rgba(10,108,245,0.14)" : "transparent", transition: "all 0.2s" }}>
      <span style={{ width: "22px", height: "22px", borderRadius: "50%", flexShrink: 0, marginTop: "1px", boxSizing: "border-box",
        border: `2px solid ${active ? ACCENT : colors.text.muted}`, backgroundColor: active ? ACCENT : "transparent",
        display: "flex", alignItems: "center", justifyContent: "center" }}>
        {active && <span style={{ width: "8px", height: "8px", borderRadius: "50%", backgroundColor: "#FFFFFF" }} />}
      </span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontFamily: fonts.heading, fontSize: "16px", fontWeight: 600, color: colors.text.primary }}>{label}</span>
        <span style={{ display: "block", fontFamily: fonts.body, fontSize: "13px", color: colors.text.secondary, marginTop: "4px" }}>{desc}</span>
      </span>
    </button>
  );
}

// One row of the Bot behavior card: icon, title and description, and its control.
export function Row({ icon: Icon, title, desc, children, aside, first = false, testId }) {
  return (
    <div data-testid={testId} style={{ padding: "22px 0", borderTop: first ? "none" : `1px solid ${colors.border.subtle}` }}>
      <div className="grid items-start gap-4 min-[1000px]:grid-cols-[minmax(0,3fr)_minmax(0,8fr)]">
        <div style={{ display: "flex", gap: "16px", alignItems: "flex-start" }}>
          <Icon size={26} color={colors.text.primary} style={{ flexShrink: 0, marginTop: "2px" }} />
          <div>
            <p style={S.rowTitle}>{title}</p>
            {desc && <p style={S.rowDesc}>{desc}</p>}
          </div>
        </div>
        <div style={{ minWidth: 0 }}>{children}</div>
      </div>
      {aside}
    </div>
  );
}

export function Pill({ tone, children, testId }) {
  const c = { ok: colors.brand.success, warn: colors.brand.warning, bad: colors.brand.error, off: colors.text.muted }[tone] || colors.text.muted;
  return (
    <span data-testid={testId} style={{ display: "inline-flex", alignItems: "center", gap: "8px", padding: "5px 14px", borderRadius: "999px",
      fontFamily: fonts.body, fontSize: "14px", fontWeight: 600, color: c, backgroundColor: `${c}1f`, border: `1px solid ${c}55`, whiteSpace: "nowrap" }}>
      <span style={{ width: "10px", height: "10px", borderRadius: "50%", backgroundColor: c }} />{children}
    </span>
  );
}

// A card that opens to show more: icon, title, one line, a status pill and a chevron.
export function Expandable({ icon: Icon, title, desc, pill, open, onToggle, children, testId }) {
  return (
    <div style={{ ...S.card, marginTop: "20px" }} data-testid={testId}>
      <button type="button" onClick={onToggle} aria-expanded={open}
        style={{ width: "100%", display: "flex", alignItems: "center", gap: "18px", padding: "20px 28px", background: "none", border: "none",
          cursor: "pointer", textAlign: "left" }}>
        <Icon size={26} color={colors.text.primary} style={{ flexShrink: 0 }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ ...S.rowTitle, display: "block" }}>{title}</span>
          <span style={{ ...S.rowDesc, display: "block" }}>{desc}</span>
        </span>
        {pill}
        <ChevronDown size={20} color={colors.text.secondary} style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 0.2s", flexShrink: 0 }} />
      </button>
      {open && <div style={{ padding: "0 28px 24px", borderTop: `1px solid ${colors.border.subtle}` }}>{children}</div>}
    </div>
  );
}


// The page header: an icon tile, the title and one line, and Save on the right (none without onSave).
export function PageHeader({ icon, title, subtitle, onSave, saving, saveTestId }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "24px" }}>
      <div style={{ ...S.tile, width: "72px", height: "72px", borderRadius: "14px" }}>{icon}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <h1 style={{ ...T.h1, fontSize: "40px", margin: 0, lineHeight: 1.1 }}>{title}</h1>
        <p style={{ fontFamily: fonts.body, fontSize: "18px", color: colors.text.secondary, margin: "6px 0 0" }}>{subtitle}</p>
      </div>
      {onSave && <button type="button" onClick={onSave} disabled={saving} data-testid={saveTestId}
        style={{ ...T.btnPrimary, background: ACCENT, boxShadow: "none", padding: "14px 24px", fontSize: "17px", fontWeight: 600,
          borderRadius: "10px", opacity: saving ? 0.6 : 1, flexShrink: 0 }}>
        <Save size={20} /> {saving ? "Saving…" : "Save changes"}
      </button>}
    </div>
  );
}

// Filled tabs on a blue line. tabs: [{ id, label, icon }].
export function TabBar({ label, tabs, value, onChange, testPrefix }) {
  return (
    <div role="tablist" aria-label={label} style={{ display: "flex", gap: "8px", marginTop: "30px", borderBottom: `2px solid ${ACCENT}` }}>
      {tabs.map(({ id, label: text, icon: Icon }) => {
        const active = value === id;
        return (
          <button key={id} type="button" role="tab" aria-selected={active} onClick={() => onChange(id)} data-testid={`${testPrefix}-${id}`}
            style={{ display: "flex", alignItems: "center", gap: "14px", padding: "16px 40px", cursor: "pointer",
              border: "none", borderRadius: "10px 10px 0 0", backgroundColor: active ? ACCENT : "transparent",
              color: active ? colors.text.white : colors.text.primary, fontFamily: fonts.body, fontSize: "18px", fontWeight: active ? 600 : 500 }}>
            <Icon size={22} /> {text}
          </button>
        );
      })}
    </div>
  );
}

// A small tile with an icon, a label and a value, for the summary bar.
export function SummaryItem({ icon, label, value, extra }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "18px", minWidth: 0 }}>
      <div style={S.tile}>{icon}</div>
      <div style={{ minWidth: 0 }}>
        {label && <p style={{ fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary, margin: 0 }}>{label}</p>}
        <p style={{ fontFamily: fonts.heading, fontSize: label ? "19px" : "21px", fontWeight: 600, color: colors.text.primary, margin: label ? "2px 0 0" : 0,
          display: "flex", alignItems: "center", gap: "16px", flexWrap: "wrap" }}>{value}{extra}</p>
      </div>
    </div>
  );
}

export function SummaryDivider() {
  return <div style={{ width: "1px", alignSelf: "stretch", backgroundColor: colors.border.default, margin: "0 12px" }} />;
}

// The outlined button at the end of a summary bar (Manage connection, View usage...).
export function OutlineButton({ icon: Icon, children, onClick, testId }) {
  return (
    <button type="button" onClick={onClick} data-testid={testId}
      style={{ display: "flex", alignItems: "center", gap: "10px", padding: "12px 22px", background: "none", cursor: "pointer",
        border: `1.5px solid ${ACCENT}`, borderRadius: "10px", color: colors.brand.light, fontFamily: fonts.body, fontSize: "17px", fontWeight: 600 }}>
      {Icon && <Icon size={20} />} {children}
    </button>
  );
}

// The summary bar under the header: items separated by dividers, with a button at the end.
export function SummaryBar({ children, testId }) {
  return (
    <div style={{ ...S.card, marginTop: "28px", padding: "18px 26px", display: "flex", alignItems: "center", gap: "20px", flexWrap: "wrap" }} data-testid={testId}>
      {children}
    </div>
  );
}

export const textareaStyle = { ...T.textarea, fontSize: "15px", padding: "12px 16px", minHeight: "120px" };
export const noteStyle = { fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary, margin: "10px 0 0", lineHeight: 1.55 };
