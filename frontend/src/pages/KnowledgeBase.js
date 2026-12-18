import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import api from "../utils/api";
import { useAuth } from "../context/AuthContext";
import { toast } from "sonner";
import { Plus, Trash2, Globe, FileText, HelpCircle, ToggleLeft, ToggleRight, Loader2, ChevronUp, ChevronDown, ArrowUpCircle, Pencil, X, Save, Wrench, Download, Upload, BookOpen, Library, Type, AlignLeft, Flag, Link2, Paperclip, Folder, FolderOpen, ChevronRight, ChevronsUpDown, ChevronsDownUp, FolderInput, FolderPlus, GripVertical, Check, FolderPen, FolderMinus, AlertTriangle, Eye } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from "../components/ui/dropdown-menu";
import { colors, fonts, T, onFocus, onBlur, rowEnter, rowLeave } from "../theme";
import { TAB_SCALE, PAGE_COLUMN, S, RadioCard, Row, PageHeader, TabBar, SummaryItem, SummaryDivider, SummaryBar, OutlineButton,
  textareaStyle } from "../components/SettingsUI";

const formInput = { ...T.input, height: "46px", fontSize: "15px", padding: "0 16px" };
const PRIORITY_DESCS = { 0: "Searched as usual", 1: "Preferred over Normal", 2: "Checked first" };
const MANUAL_DESCS = { faq: "A question and its answer", tech_note: "Symptoms, cause and fix of a technical issue" };

// Priority as option cards on the add forms (the edit dialog keeps the compact selector).
function PriorityCards({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Priority" style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "14px" }}>
      {PRIORITY_LEVELS.map(({ value: v, label }) => (
        <RadioCard key={v} active={value === v} label={label} desc={PRIORITY_DESCS[v]} onClick={() => onChange(v)}
          testId={`priority-${label.toLowerCase()}`} />
      ))}
    </div>
  );
}

// The button under an add form.
function FormActions({ children }) {
  return <div style={{ display: "flex", justifyContent: "flex-end", padding: "18px 0 22px", borderTop: `1px solid ${colors.border.subtle}` }}>{children}</div>;
}
const actionButton = { ...T.btnPrimary, background: "#0A6CF5", boxShadow: "none", padding: "12px 22px", fontSize: "15px", borderRadius: "10px" };

const typeIcon = { faq: HelpCircle, tech_note: Wrench, url: Globe, document: FileText };
const typeColor = { faq: colors.brand.blue, tech_note: colors.brand.warning, url: colors.brand.success, document: colors.text.secondary };
const typeLabel = { faq: "FAQ", tech_note: "Tech Note" };
const UNCATEGORIZED = "Uncategorized";
const categoryOf = (source) => (source.category || "").trim() || UNCATEGORIZED;
const NEW_CATEGORY = "__new_category__";
// A typed name that matches an existing category apart from case or spaces goes into that category.
const resolveCategory = (name, categories) => {
  const n = (name || "").trim().replace(/\s+/g, " ");
  return categories.find(c => c.toLowerCase() === n.toLowerCase()) || n;
};

// Spec 043: choose the category (folder) an entry is filed under, or create a new one.
// Housekeeping for the Sources list only: the bot and the agents never see it.
function CategoryPicker({ value, onChange, categories, inputStyle, testId = "category" }) {
  const [creating, setCreating] = useState(() => !!value && !categories.includes(value));
  // Once a new category is saved it appears in the list; show it selected there.
  useEffect(() => { if (creating && value && categories.includes(value)) setCreating(false); }, [categories]); // eslint-disable-line react-hooks/exhaustive-deps
  const optionStyle = { backgroundColor: colors.bg.surface, color: colors.text.primary };
  return (
    <div style={{ display: "grid", gap: "10px" }}>
      <select style={{ ...inputStyle, cursor: "pointer", colorScheme: "dark" }} aria-label="Category"
        value={creating ? NEW_CATEGORY : (categories.includes(value) ? value : "")}
        onChange={e => {
          const v = e.target.value;
          if (v === NEW_CATEGORY) { setCreating(true); onChange(""); } else { setCreating(false); onChange(v); }
        }}
        data-testid={`${testId}-select`} onFocus={onFocus} onBlur={onBlur}>
        <option value="" style={optionStyle}>{UNCATEGORIZED}</option>
        {categories.map(c => <option key={c} value={c} style={optionStyle}>{c}</option>)}
        <option value={NEW_CATEGORY} style={optionStyle}>+ New category…</option>
      </select>
      {creating && (
        <input style={inputStyle} value={value} onChange={e => onChange(e.target.value)} maxLength={80} autoFocus
          placeholder="New category name" aria-label="New category name" data-testid={`${testId}-new-input`}
          onFocus={onFocus} onBlur={onBlur} />
      )}
    </div>
  );
}

// Manual entry types: same storage, editing, chunking and search; only the label differs.
const MANUAL_TYPES = {
  faq: {
    label: "FAQ", titleLabel: "Question / Title *", contentLabel: "Answer / Content *",
    titlePlaceholder: "e.g. How do I reset my password?", contentPlaceholder: "Provide a clear, detailed answer...",
  },
  tech_note: {
    label: "Tech Note", titleLabel: "Title *", contentLabel: "Technical content *",
    titlePlaceholder: "e.g. Node stuck syncing after the v2.3 upgrade",
    contentPlaceholder: "Symptoms, cause, fix or workaround, affected versions...",
  },
};

const PRIORITY_LEVELS = [
  { value: 0, label: "Normal", color: colors.text.secondary },
  { value: 1, label: "Medium", color: colors.brand.warning },
  { value: 2, label: "High", color: colors.brand.error },
];

function TypeBadge({ type }) {
  const Icon = typeIcon[type] || HelpCircle;
  const c = typeColor[type] || colors.brand.blue;
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: "5px", padding: "2px 8px", borderRadius: "10px",
      fontSize: "11px", fontFamily: fonts.mono, textTransform: "uppercase", letterSpacing: "0.05em",
      backgroundColor: `${c}18`, color: c
    }}>
      <Icon size={10} />{typeLabel[type] || type}
    </span>
  );
}

function PriorityBadge({ priority }) {
  const level = PRIORITY_LEVELS.find(p => p.value === priority) || PRIORITY_LEVELS[0];
  return (
    <span data-testid="priority-badge" style={{
      display: "inline-flex", alignItems: "center", gap: "4px", padding: "2px 8px", borderRadius: "10px",
      fontSize: "11px", fontFamily: fonts.mono, letterSpacing: "0.03em",
      backgroundColor: `${level.color}18`, color: level.color
    }}>
      {priority >= 2 && <ArrowUpCircle size={10} />}
      {level.label}
    </span>
  );
}

function PrioritySelector({ value, onChange, style }) {
  return (
    <div style={{ display: "flex", gap: "6px", ...style }}>
      {PRIORITY_LEVELS.map(({ value: v, label, color }) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          data-testid={`priority-${label.toLowerCase()}`}
          style={{
            padding: "6px 12px", borderRadius: "8px", fontSize: "12px", fontFamily: fonts.body,
            fontWeight: value === v ? "600" : "400", cursor: "pointer", transition: "all 0.2s",
            border: `1px solid ${value === v ? color : colors.border.default}`,
            backgroundColor: value === v ? `${color}12` : colors.bg.base,
            color: value === v ? color : colors.text.secondary,
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// Spec 044: drag-and-drop payload type, so only Knowledge Base rows can be dropped on a folder.
const KB_DRAG_TYPE = "application/x-kb-source";

// Spec 044: "Move to…" on a Sources row: another category, Uncategorized, or a new category.
function MoveMenu({ source, categories, onMove, onNew }) {
  const current = (source.category || "").trim();
  const itemStyle = { cursor: "pointer", fontFamily: fonts.body, fontSize: "13px", gap: "8px" };
  const entry = (name, label) => (
    <DropdownMenuItem key={label} style={itemStyle} disabled={name === current} onSelect={() => onMove(source, name)}
      data-testid={`move-to-${label}`}>
      {name === current ? <Check size={14} /> : <Folder size={14} />}{label}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button title="Move to…" aria-label="Move to another category" data-testid="move-source-btn"
          style={{ background: "none", border: "none", cursor: "pointer", color: colors.text.secondary, padding: "4px", transition: "color 0.2s ease" }}
          onMouseEnter={e => e.currentTarget.style.color = colors.brand.cyan}
          onMouseLeave={e => e.currentTarget.style.color = colors.text.secondary}>
          <FolderInput size={15} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" style={{ minWidth: "220px", maxHeight: "320px", overflowY: "auto" }} data-testid="move-menu">
        <DropdownMenuLabel style={{ fontFamily: fonts.body, fontSize: "12px", color: colors.text.muted, fontWeight: 500 }}>Move to</DropdownMenuLabel>
        {categories.map(c => entry(c, c))}
        {entry("", UNCATEGORIZED)}
        <DropdownMenuSeparator />
        <DropdownMenuItem style={itemStyle} onSelect={() => onNew(source)} data-testid="move-to-new">
          <FolderPlus size={14} />New category…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Spec 044: name a new category and move the entry into it.
function NewCategoryModal({ source, categories, onClose, onMove }) {
  const [name, setName] = useState("");
  const submit = (e) => {
    e.preventDefault();
    if (!name.trim()) { toast.error("Enter a category name"); return; }
    onMove(source, resolveCategory(name, categories));
    onClose();
  };
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, backgroundColor: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)",
      display: "flex", alignItems: "center", justifyContent: "center" }} onClick={onClose}>
      <form onSubmit={submit} onClick={e => e.stopPropagation()} data-testid="new-category-modal"
        onKeyDown={e => { if (e.key === "Escape") onClose(); }}
        style={{ width: "100%", maxWidth: "440px", backgroundColor: colors.bg.surface, border: `1px solid ${colors.border.default}`,
          borderRadius: "14px", padding: "24px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "6px" }}>
          <FolderPlus size={16} color={colors.brand.cyan} />
          <h2 style={{ fontFamily: fonts.heading, fontSize: "16px", fontWeight: 600, color: colors.text.primary, margin: 0 }}>Move to a new category</h2>
        </div>
        <p style={{ ...T.hint, marginBottom: "14px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{source.title}</p>
        <input style={T.input} value={name} onChange={e => setName(e.target.value)} maxLength={80} autoFocus
          placeholder="New category name" aria-label="New category name" data-testid="new-category-input" onFocus={onFocus} onBlur={onBlur} />
        <div style={{ display: "flex", gap: "10px", marginTop: "18px", justifyContent: "flex-end" }}>
          <button type="button" onClick={onClose} style={T.btnGhost}>Cancel</button>
          <button type="submit" style={T.btnPrimary} data-testid="new-category-move-btn"><FolderInput size={14} />Move</button>
        </div>
      </form>
    </div>
  );
}

// Spec 045: rename a category (an existing name merges the two) or remove it (entries become Uncategorized).
function CategoryDialog({ mode, name, count, categories, onClose, onDone }) {
  const [value, setValue] = useState(name);
  const [saving, setSaving] = useState(false);
  const removing = mode === "remove";
  const target = removing ? "" : resolveCategory(value, categories.filter(c => c !== name));
  const mergeInto = !removing && target !== name && categories.includes(target) ? target : null;
  const unchanged = !removing && target === name;
  const submit = async (e) => {
    e.preventDefault();
    if (!removing && !target) { toast.error("Enter a category name"); return; }
    if (unchanged) { onClose(); return; }
    setSaving(true);
    try {
      const { data } = await api.post("/knowledge/categories/rename", { from: name, to: target });
      onDone(name, data.to, data.moved);
    } catch (err) {
      toast.error(typeof err.response?.data?.detail === "string" ? err.response.data.detail
        : removing ? "Couldn't remove the category" : "Couldn't rename the category");
      setSaving(false);
    }
  };
  const entries = `${count} ${count === 1 ? "entry" : "entries"}`;
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, backgroundColor: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)",
      display: "flex", alignItems: "center", justifyContent: "center" }} onClick={onClose}>
      <form onSubmit={submit} onClick={e => e.stopPropagation()} data-testid={`category-${mode}-dialog`}
        onKeyDown={e => { if (e.key === "Escape") onClose(); }}
        style={{ width: "100%", maxWidth: "460px", backgroundColor: colors.bg.surface, border: `1px solid ${colors.border.default}`,
          borderRadius: "14px", padding: "24px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" }}>
          {removing ? <FolderMinus size={16} color={colors.brand.error} /> : <FolderPen size={16} color={colors.brand.cyan} />}
          <h2 style={{ fontFamily: fonts.heading, fontSize: "16px", fontWeight: 600, color: colors.text.primary, margin: 0,
            overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {removing ? `Remove category "${name}"?` : `Rename "${name}"`}
          </h2>
        </div>
        {removing ? (
          <p style={{ fontFamily: fonts.body, fontSize: "14px", color: colors.text.secondary, margin: 0, lineHeight: 1.5 }}>
            Its {entries} move to {UNCATEGORIZED}. Nothing is deleted, and the bot is not affected.
          </p>
        ) : (
          <>
            <input style={T.input} value={value} onChange={e => setValue(e.target.value)} maxLength={80} autoFocus
              aria-label="Category name" data-testid="category-rename-input" onFocus={e => { e.target.select(); onFocus(e); }} onBlur={onBlur} />
            <p style={{ ...T.hint, marginTop: "8px" }}>
              {mergeInto
                ? <span data-testid="category-merge-warning" style={{ color: colors.brand.warning }}>
                    <AlertTriangle size={12} style={{ verticalAlign: "-1px", marginRight: "5px" }} />
                    "{mergeInto}" already exists. {count === 1 ? "This entry" : `These ${count} entries`} will be merged into it.
                  </span>
                : `Renames it on all ${entries}.`}
            </p>
          </>
        )}
        <div style={{ display: "flex", gap: "10px", marginTop: "20px", justifyContent: "flex-end" }}>
          <button type="button" onClick={onClose} style={T.btnGhost}>Cancel</button>
          <button type="submit" disabled={saving} data-testid={`category-${mode}-confirm`}
            style={{ ...T.btnPrimary, ...(removing ? { background: colors.brand.error, boxShadow: "none" } : {}), opacity: saving ? 0.6 : 1 }}>
            {saving ? <Loader2 size={14} className="animate-spin" /> : removing ? <FolderMinus size={14} /> : <FolderPen size={14} />}
            {removing ? "Remove category" : mergeInto ? "Merge" : "Rename"}
          </button>
        </div>
      </form>
    </div>
  );
}

// Spec 046: what a regular user sees for an entry: everything, nothing editable.
function ViewModal({ source, onClose }) {
  const field = (label, value) => (
    <div>
      <p style={T.label}>{label}</p>
      <div style={{ fontFamily: fonts.body, fontSize: "14px", color: colors.text.primary, wordBreak: "break-word" }}>{value}</div>
    </div>
  );
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, backgroundColor: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)",
      display: "flex", alignItems: "center", justifyContent: "center" }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} data-testid="view-source-modal" tabIndex={-1}
        onKeyDown={e => { if (e.key === "Escape") onClose(); }}
        style={{ width: "100%", maxWidth: "640px", maxHeight: "85vh", overflowY: "auto", backgroundColor: colors.bg.surface,
          border: `1px solid ${colors.border.default}`, borderRadius: "14px", padding: "28px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", marginBottom: "20px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
            <Eye size={16} color={colors.brand.cyan} style={{ flexShrink: 0 }} />
            <h2 style={{ fontFamily: fonts.heading, fontSize: "17px", fontWeight: 600, color: colors.text.primary, margin: 0 }}>{source.title}</h2>
          </div>
          <button onClick={onClose} aria-label="Close" data-testid="view-modal-close"
            style={{ background: "none", border: "none", cursor: "pointer", color: colors.text.secondary, padding: "4px" }}>
            <X size={18} />
          </button>
        </div>
        <div style={{ display: "grid", gap: "16px" }}>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <TypeBadge type={source.type} /><PriorityBadge priority={source.priority || 0} />
            <span style={{ fontFamily: fonts.mono, fontSize: "11px", color: source.is_active ? colors.brand.success : colors.text.muted }}>
              {source.is_active ? "ACTIVE" : "OFF"}
            </span>
          </div>
          {field("Category", categoryOf(source))}
          {source.url && field("URL", <a href={source.url} target="_blank" rel="noreferrer" style={{ color: colors.brand.light }}>{source.url}</a>)}
          {source.filename && field("File", source.filename)}
          {field("Content", (
            <div data-testid="view-content" style={{ whiteSpace: "pre-wrap", fontSize: "13px", lineHeight: 1.6, color: colors.text.secondary,
              backgroundColor: colors.bg.base, border: `1px solid ${colors.border.subtle}`, borderRadius: "10px", padding: "14px 16px" }}>
              {source.content}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function EditModal({ source, categories, onClose, onSaved }) {
  const [title, setTitle] = useState(source.title || "");
  const [category, setCategory] = useState(source.category || "");
  const [content, setContent] = useState(source.content || "");
  const [url, setUrl] = useState(source.url || "");
  const [priority, setPriority] = useState(source.priority || 0);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!title.trim()) { toast.error("Title is required"); return; }
    setSaving(true);
    try {
      const payload = { title: title.trim(), content: content.trim(), priority, category: resolveCategory(category, categories) };
      if (source.type === "url" && url.trim()) payload.url = url.trim();
      const res = await api.put(`/knowledge/sources/${source.id}`, payload);
      toast.success("Source updated");
      onSaved(res.data);
    } catch (e) { toast.error(e.response?.data?.detail || "Failed to update"); }
    finally { setSaving(false); }
  };

  return (
    <div style={{
      position: "fixed", inset: 0, zIndex: 1000,
      backgroundColor: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)",
      display: "flex", alignItems: "center", justifyContent: "center",
    }} onClick={onClose}>
      <div
        onClick={e => e.stopPropagation()}
        data-testid="edit-source-modal"
        style={{
          width: "100%", maxWidth: "600px", maxHeight: "85vh", overflowY: "auto",
          backgroundColor: colors.bg.surface, border: `1px solid ${colors.border.default}`,
          borderRadius: "14px", padding: "28px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "24px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <Pencil size={16} color={colors.brand.cyan} />
            <h2 style={{ fontFamily: fonts.heading, fontSize: "17px", fontWeight: "600", color: colors.text.primary, margin: 0 }}>
              Edit Source
            </h2>
            <TypeBadge type={source.type} />
          </div>
          <button onClick={onClose} data-testid="edit-modal-close" style={{ background: "none", border: "none", cursor: "pointer", color: colors.text.secondary, padding: "4px" }}>
            <X size={18} />
          </button>
        </div>

        <div style={{ display: "grid", gap: "16px" }}>
          <div>
            <label style={T.label}>Title *</label>
            <input
              style={T.input} value={title} onChange={e => setTitle(e.target.value)}
              placeholder="Source title" data-testid="edit-title-input"
              onFocus={onFocus} onBlur={onBlur}
            />
          </div>

          <div>
            <label style={T.label}>Category</label>
            <CategoryPicker value={category} onChange={setCategory} categories={categories} inputStyle={T.input} testId="edit-category" />
            <p style={T.hint}>For your own filing in the Sources list. The bot never sees it.</p>
          </div>

          {source.type === "url" && (
            <div>
              <label style={T.label}>URL</label>
              <input
                style={T.input} value={url} onChange={e => setUrl(e.target.value)}
                placeholder="https://..." data-testid="edit-url-input"
                onFocus={onFocus} onBlur={onBlur}
              />
            </div>
          )}

          <div>
            <label style={T.label}>Content</label>
            <textarea
              style={{ ...T.textarea, minHeight: "180px" }} value={content} onChange={e => setContent(e.target.value)}
              placeholder="Source content..." data-testid="edit-content-input"
              onFocus={onFocus} onBlur={onBlur}
            />
            <p style={T.hint}>{content.length.toLocaleString()} characters</p>
          </div>

          <div>
            <label style={T.label}>Priority</label>
            <PrioritySelector value={priority} onChange={setPriority} />
          </div>
        </div>

        <div style={{ display: "flex", gap: "10px", marginTop: "24px", justifyContent: "flex-end" }}>
          <button onClick={onClose} data-testid="edit-cancel-btn" style={T.btnGhost}>Cancel</button>
          <button onClick={handleSave} disabled={saving} data-testid="edit-save-btn"
            style={{ ...T.btnPrimary, opacity: saving ? 0.6 : 1 }}>
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            {saving ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function KnowledgeBase() {
  const { selectedInstance, user } = useAuth();
  // Spec 046: regular users can only view the knowledge base; the server enforces the same.
  const canEdit = user?.role === "superadmin";
  const instanceId = selectedInstance?.id;
  const [activeTab, setActiveTab] = useState("sources");
  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(false);
  const [faq, setFaq] = useState({ type: "faq", title: "", content: "", priority: 0, category: "" });
  const [urlEntry, setUrlEntry] = useState({ url: "", title: "", priority: 0, category: "" });
  const [docTitle, setDocTitle] = useState("");
  const [docPriority, setDocPriority] = useState(0);
  const [docCategory, setDocCategory] = useState("");
  const [scraping, setScraping] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState(null);
  const [openCategories, setOpenCategories] = useState(() => new Set());
  const [dragOver, setDragOver] = useState(null);       // folder a row is being dragged over
  const [movingToNew, setMovingToNew] = useState(null); // row waiting for a new category name
  const [viewing, setViewing] = useState(null);
  const [categoryAction, setCategoryAction] = useState(null); // { mode: "rename" | "remove", name, count }
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef(null);
  const importRef = useRef(null);

  const loadSources = useCallback(() => {
    api.get(`/knowledge/sources`).then(r => setSources(r.data)).catch(() => {});
  }, [instanceId]);

  useEffect(() => { loadSources(); }, [loadSources, instanceId]);
  useEffect(() => { setOpenCategories(new Set()); }, [instanceId]);

  // Spec 043: the Sources list as expandable categories: named ones A-Z, then Uncategorized.
  // Within a category entries keep the list order (priority, highest first).
  const categoryGroups = useMemo(() => {
    const groups = {};
    sources.forEach(s => { (groups[categoryOf(s)] ||= []).push(s); });
    const named = Object.keys(groups).filter(c => c !== UNCATEGORIZED).sort((a, b) => a.localeCompare(b));
    return [...named, ...(groups[UNCATEGORIZED] ? [UNCATEGORIZED] : [])].map(name => ({ name, sources: groups[name] }));
  }, [sources]);
  const namedCategories = categoryGroups.map(g => g.name).filter(c => c !== UNCATEGORIZED);
  const allOpen = categoryGroups.length > 0 && categoryGroups.every(g => openCategories.has(g.name));
  const toggleCategory = (name) => setOpenCategories(prev => {
    const next = new Set(prev);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });

  const handleExport = async () => {
    setExporting(true);
    try {
      const { data } = await api.get("/knowledge/export");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kb-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${data.count} rows`);
    } catch { toast.error("Export failed"); }
    finally { setExporting(false); }
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data?.sources)) { toast.error("Not a knowledge base export: no 'sources' list"); return; }
      if ((data.version ?? 1) !== 1) { toast.error(`Unsupported export version ${data.version}`); return; }
      const { data: r } = await api.post("/knowledge/import", { version: data.version ?? 1, sources: data.sources });
      const parts = [`Imported ${r.imported} of ${r.articles} articles from ${r.rows} rows`];
      if (r.skipped_existing) parts.push(`${r.skipped_existing} already in this workspace`);
      if (r.incomplete?.length) parts.push(`${r.incomplete.length} with missing parts`);
      toast.success(parts.join("; "), r.embeddings_pending ? {
        description: "Keyword search works now; search by meaning is being prepared in the background.",
      } : undefined);
      loadSources();
    } catch (err) {
      if (err instanceof SyntaxError) toast.error("The file isn't valid JSON");
      else toast.error(typeof err.response?.data?.detail === "string" ? err.response.data.detail : "Import failed");
    } finally {
      setImporting(false);
      if (importRef.current) importRef.current.value = "";
    }
  };

  // Spec 042: what content cleaning removed, shown under the success message.
  const cleaned = (data) => {
    const summary = data?.cleaning?.summary;
    return summary ? { description: `Cleaned: removed ${summary}.` } : undefined;
  };

  const addFaq = async () => {
    if (!faq.title.trim() || !faq.content.trim()) { toast.error("Title and content are required"); return; }
    setLoading(true);
    try {
      const { data } = await api.post(`/knowledge/sources/faq`, { ...faq, category: resolveCategory(faq.category, namedCategories) });
      toast.success(`${MANUAL_TYPES[faq.type].label} added to ${categoryOf(data)}`, cleaned(data));
      // Type and category stay selected for the next entry.
      setFaq((p) => ({ type: p.type, title: "", content: "", priority: 0, category: data.category || "" }));
      loadSources();
    } catch (e) {
      const detail = e.response?.data?.detail;
      toast.error(typeof detail === "string" ? detail : `Failed to add ${MANUAL_TYPES[faq.type].label}`);
    }
    finally { setLoading(false); }
  };

  const scrapeUrl = async () => {
    if (!urlEntry.url.trim()) { toast.error("URL is required"); return; }
    setScraping(true);
    try {
      const payload = { url: urlEntry.url, title: urlEntry.title, priority: urlEntry.priority,
        category: resolveCategory(urlEntry.category, namedCategories) };
      const { data } = await api.post(`/knowledge/sources/url`, payload);
      toast.success(`URL scraped and saved to ${categoryOf(data)}${data.parts > 1 ? ` in ${data.parts} parts` : ""}`, cleaned(data));
      if (data.truncated) toast.warning(`Page text was cut to ${data.content.length.toLocaleString()} of ${data.original_chars.toLocaleString()} characters`);
      setUrlEntry({ url: "", title: "", priority: 0, category: data.category || "" });
      loadSources();
    } catch (e) { toast.error(e.response?.data?.detail || "Failed to scrape URL"); }
    finally { setScraping(false); }
  };

  const uploadFile = async () => {
    const file = fileRef.current?.files?.[0];
    if (!file) { toast.error("Please select a file"); return; }
    if (!docTitle.trim()) { toast.error("Title is required"); return; }
    const form = new FormData();
    form.append("file", file);
    form.append("title", docTitle);
    form.append("priority", docPriority);
    form.append("category", resolveCategory(docCategory, namedCategories));
    setUploading(true);
    try {
      const { data } = await api.post(`/knowledge/sources/upload`, form);
      toast.success(`Document uploaded to ${categoryOf(data)}${data.parts > 1 ? ` in ${data.parts} parts` : ""}`, cleaned(data));
      if (data.truncated) toast.warning(`Document text was cut to ${data.content.length.toLocaleString()} of ${data.original_chars.toLocaleString()} characters`);
      setDocTitle("");
      setDocPriority(0);
      setDocCategory(data.category || "");
      if (fileRef.current) fileRef.current.value = "";
      loadSources();
    } catch (e) { toast.error(e.response?.data?.detail || "Upload failed"); }
    finally { setUploading(false); }
  };

  const deleteSource = async (id) => {
    try {
      await api.delete(`/knowledge/sources/${id}`);
      toast.success("Source deleted");
      setSources(prev => prev.filter(s => s.id !== id));
    } catch { toast.error("Failed to delete"); }
  };

  const toggleSource = async (id) => {
    try {
      const r = await api.patch(`/knowledge/sources/${id}/toggle`);
      setSources(prev => prev.map(s => s.id === id ? { ...s, is_active: r.data.is_active } : s));
    } catch { toast.error("Failed to toggle"); }
  };

  const updatePriority = async (id, newPriority) => {
    try {
      await api.patch(`/knowledge/sources/${id}/priority`, { priority: newPriority });
      setSources(prev => {
        const updated = prev.map(s => s.id === id ? { ...s, priority: newPriority } : s);
        return updated.sort((a, b) => (b.priority || 0) - (a.priority || 0));
      });
      const label = PRIORITY_LEVELS.find(p => p.value === newPriority)?.label || "Normal";
      toast.success(`Priority set to ${label}`);
    } catch { toast.error("Failed to update priority"); }
  };

  // Spec 044: file an entry under another category (drag-and-drop or Move to…). Only the category
  // changes, so the entry's search parts are left as they are.
  const moveSource = async (source, category) => {
    const target = (category || "").trim();
    if (target === (source.category || "").trim()) return;
    const label = target || UNCATEGORIZED;
    setSources(prev => prev.map(s => s.id === source.id ? { ...s, category: target } : s));
    try {
      await api.put(`/knowledge/sources/${source.id}`, { category: target });
      toast.success(`Moved "${source.title}" to ${label}`);
    } catch (e) {
      setSources(prev => prev.map(s => s.id === source.id ? { ...s, category: source.category } : s));
      toast.error(typeof e.response?.data?.detail === "string" ? e.response.data.detail : `Couldn't move it to ${label}`);
    }
  };

  // Spec 045: after a category was renamed, merged or removed on the server.
  const handleCategoryChanged = (from, to, moved) => {
    setSources(prev => prev.map(s => categoryOf(s) === from ? { ...s, category: to } : s));
    setOpenCategories(prev => {
      if (!prev.has(from)) return prev;
      const next = new Set(prev); next.delete(from); next.add(to || UNCATEGORIZED); return next;
    });
    const entries = `${moved} ${moved === 1 ? "entry" : "entries"}`;
    toast.success(to ? `Renamed "${from}" to "${to}" (${entries})` : `Removed "${from}"; ${entries} moved to ${UNCATEGORIZED}`);
    setCategoryAction(null);
  };

  const handleEditSaved = (updated) => {
    setSources(prev => {
      const list = prev.map(s => s.id === updated.id ? updated : s);
      return list.sort((a, b) => (b.priority || 0) - (a.priority || 0));
    });
    setEditing(null);
  };

  const tabs = [
    { id: "sources", label: `Sources (${sources.length})`, icon: Library },
    ...(canEdit ? [
      { id: "faq", label: "Add FAQ / Tech Note", icon: HelpCircle },
      { id: "url", label: "Scrape URL", icon: Globe },
      { id: "document", label: "Upload document", icon: FileText },
    ] : []),
  ];
  const tab = canEdit ? activeTab : "sources";
  const typeCounts = sources.reduce((acc, src) => { acc[src.type] = (acc[src.type] || 0) + 1; return acc; }, {});
  const activeCount = sources.filter(src => src.is_active).length;

  return (
    <div style={{ ...T.page, padding: "32px 40px" }}>
     <div style={PAGE_COLUMN}>
      <PageHeader icon={<BookOpen size={40} color={colors.brand.lighter} />} title="Knowledge Base"
        subtitle="FAQs, Tech Notes, web pages and documents the bot answers from." />

      <SummaryBar testId="kb-summary">
        <SummaryItem icon={<Library size={24} color={colors.brand.lighter} />} label="Sources" value={`${sources.length}`}
          extra={<span style={{ fontFamily: fonts.body, fontSize: "14px", fontWeight: 500, color: colors.text.secondary }}>{activeCount} active</span>} />
        <SummaryDivider />
        <div style={{ flex: 1, minWidth: 0 }}>
          <SummaryItem icon={<BookOpen size={24} color={colors.text.primary} />} label="By type"
            value={<span style={{ fontSize: "16px" }}>
              {[["faq", "FAQ"], ["tech_note", "Tech Note"], ["url", "Web page"], ["document", "Document"]]
                .map(([t, l]) => `${typeCounts[t] || 0} ${l}${typeCounts[t] === 1 ? "" : "s"}`).join(" · ")}
            </span>} />
        </div>
        {canEdit ? (<>
          <input ref={importRef} type="file" accept="application/json,.json" onChange={handleImportFile}
            style={{ display: "none" }} data-testid="kb-import-input" />
          <OutlineButton icon={importing ? Loader2 : Upload} onClick={() => importRef.current?.click()} testId="kb-import-btn">
            {importing ? "Importing…" : "Import"}
          </OutlineButton>
          <OutlineButton icon={exporting ? Loader2 : Download} onClick={() => { if (!exporting && sources.length) handleExport(); }} testId="kb-export-btn">
            Export
          </OutlineButton>
        </>) : (
          <span data-testid="kb-view-only" title="Only an administrator can change the knowledge base"
            style={{ display: "inline-flex", alignItems: "center", gap: "6px", padding: "8px 14px", borderRadius: "10px",
              border: `1px solid ${colors.border.default}`, fontFamily: fonts.body, fontSize: "13px", color: colors.text.secondary }}>
            <Eye size={14} />View only
          </span>
        )}
      </SummaryBar>

      <TabBar label="Knowledge Base" tabs={tabs} value={tab} onChange={setActiveTab} testPrefix="tab" />

      {/* FAQ / Tech Note */}
      {tab === "faq" && (
        <div style={{ ...S.card, padding: "6px 28px", marginTop: "30px" }}>
          <Row first icon={typeIcon[faq.type]} title="Entry type" desc="Stored, searched and edited the same way; only the label differs." testId="kb-entry-type">
            <div role="radiogroup" aria-label="Entry type" style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "18px" }}>
              {Object.entries(MANUAL_TYPES).map(([value, { label }]) => (
                <RadioCard key={value} active={faq.type === value} label={label} desc={MANUAL_DESCS[value]}
                  onClick={() => setFaq(p => ({ ...p, type: value }))} testId={`entry-type-${value}`} />
              ))}
            </div>
          </Row>
          <Row icon={Type} title={MANUAL_TYPES[faq.type].titleLabel.replace(" *", "")} desc="Required.">
            <input style={formInput} value={faq.title} onChange={e => setFaq(p => ({ ...p, title: e.target.value }))}
              placeholder={MANUAL_TYPES[faq.type].titlePlaceholder} data-testid="faq-title-input" onFocus={onFocus} onBlur={onBlur} />
          </Row>
          <Row icon={AlignLeft} title={MANUAL_TYPES[faq.type].contentLabel.replace(" *", "")} desc="Required.">
            <textarea style={{ ...textareaStyle, minHeight: faq.type === "tech_note" ? "200px" : "130px" }} value={faq.content}
              onChange={e => setFaq(p => ({ ...p, content: e.target.value }))}
              placeholder={MANUAL_TYPES[faq.type].contentPlaceholder} data-testid="faq-content-input" onFocus={onFocus} onBlur={onBlur} />
          </Row>
          <Row icon={Folder} title="Category" desc="Optional: the folder it's filed under in Sources. Only for you; the bot never sees it.">
            <CategoryPicker value={faq.category} onChange={v => setFaq(p => ({ ...p, category: v }))} categories={namedCategories} inputStyle={formInput} testId="faq-category" />
          </Row>
          <Row icon={Flag} title="Priority" desc="High priority sources are checked first when answering questions.">
            <PriorityCards value={faq.priority} onChange={v => setFaq(p => ({ ...p, priority: v }))} />
          </Row>
          <FormActions>
            <button onClick={addFaq} disabled={loading} data-testid="faq-add-btn" style={{ ...actionButton, opacity: loading ? 0.6 : 1 }}>
              {loading ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
              Add {MANUAL_TYPES[faq.type].label}
            </button>
          </FormActions>
        </div>
      )}

      {/* URL scraper */}
      {tab === "url" && (
        <div style={{ ...S.card, padding: "6px 28px", marginTop: "30px" }}>
          <Row first icon={Link2} title="URL" desc="The page's content is extracted and indexed for the bot to learn from.">
            <input style={formInput} value={urlEntry.url} onChange={e => setUrlEntry(p => ({ ...p, url: e.target.value }))}
              placeholder="https://docs.yoursite.com/faq" data-testid="url-input" onFocus={onFocus} onBlur={onBlur} />
          </Row>
          <Row icon={Type} title="Title" desc="Optional: detected from the page when blank.">
            <input style={formInput} value={urlEntry.title} onChange={e => setUrlEntry(p => ({ ...p, title: e.target.value }))}
              placeholder="Auto-detected from page title" data-testid="url-title-input" onFocus={onFocus} onBlur={onBlur} />
          </Row>
          <Row icon={Folder} title="Category" desc="Optional: the folder it's filed under in Sources. Only for you; the bot never sees it.">
            <CategoryPicker value={urlEntry.category} onChange={v => setUrlEntry(p => ({ ...p, category: v }))} categories={namedCategories} inputStyle={formInput} testId="url-category" />
          </Row>
          <Row icon={Flag} title="Priority" desc="High priority sources are checked first when answering questions.">
            <PriorityCards value={urlEntry.priority} onChange={v => setUrlEntry(p => ({ ...p, priority: v }))} />
          </Row>
          <FormActions>
            <button onClick={scrapeUrl} disabled={scraping} data-testid="url-scrape-btn" style={{ ...actionButton, opacity: scraping ? 0.6 : 1 }}>
              {scraping ? <Loader2 size={15} className="animate-spin" /> : <Globe size={15} />}
              {scraping ? "Scraping..." : "Scrape & Save"}
            </button>
          </FormActions>
        </div>
      )}

      {/* Document upload */}
      {tab === "document" && (
        <div style={{ ...S.card, padding: "6px 28px", marginTop: "30px" }}>
          <Row first icon={Type} title="Title" desc="Required.">
            <input style={formInput} value={docTitle} onChange={e => setDocTitle(e.target.value)}
              placeholder="e.g. Product Documentation v2" data-testid="doc-title-input" onFocus={onFocus} onBlur={onBlur} />
          </Row>
          <Row icon={Paperclip} title="File" desc="A .txt or .pdf file. Its content is extracted and indexed for the bot.">
            <input ref={fileRef} type="file" accept=".txt,.pdf" data-testid="doc-file-input"
              style={{ ...T.input, padding: "11px 14px", fontSize: "14px", cursor: "pointer" }} />
          </Row>
          <Row icon={Folder} title="Category" desc="Optional: the folder it's filed under in Sources. Only for you; the bot never sees it.">
            <CategoryPicker value={docCategory} onChange={setDocCategory} categories={namedCategories} inputStyle={formInput} testId="doc-category" />
          </Row>
          <Row icon={Flag} title="Priority" desc="High priority sources are checked first when answering questions.">
            <PriorityCards value={docPriority} onChange={setDocPriority} />
          </Row>
          <FormActions>
            <button onClick={uploadFile} disabled={uploading} data-testid="doc-upload-btn" style={{ ...actionButton, opacity: uploading ? 0.6 : 1 }}>
              {uploading ? <Loader2 size={15} className="animate-spin" /> : <FileText size={15} />}
              {uploading ? "Uploading..." : "Upload Document"}
            </button>
          </FormActions>
        </div>
      )}

      {/* Sources */}
      {tab === "sources" && (
      <div style={{ ...S.card, overflow: "hidden", marginTop: "30px", ...TAB_SCALE }} data-testid="kb-sources">
        <div style={{ padding: "16px 20px", borderBottom: `1px solid ${colors.border.default}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <p style={{ fontFamily: fonts.heading, fontSize: "15px", fontWeight: "600", color: colors.text.primary, margin: 0 }}>
            All Sources
            <span style={{ marginLeft: "10px", fontFamily: fonts.mono, fontSize: "11px", color: colors.text.secondary }}>{sources.length}</span>
          </p>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <p style={{ fontFamily: fonts.body, fontSize: "11px", color: colors.text.muted, margin: 0 }}>
              Sorted by priority (highest first)
            </p>
            {categoryGroups.length > 0 && (
              <button data-testid="kb-category-toggle-all"
                onClick={() => setOpenCategories(allOpen ? new Set() : new Set(categoryGroups.map(g => g.name)))}
                style={{ display: "inline-flex", alignItems: "center", gap: "5px", marginLeft: "8px", padding: "5px 10px",
                  borderRadius: "8px", border: `1px solid ${colors.border.default}`, background: "none", cursor: "pointer",
                  color: colors.text.secondary, fontFamily: fonts.body, fontSize: "12px" }}>
                {allOpen ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
                {allOpen ? "Collapse all" : "Expand all"}
              </button>
            )}
          </div>
        </div>
        {sources.length === 0 ? (
          <div style={{ padding: "48px", textAlign: "center" }}>
            <p style={{ fontFamily: fonts.body, color: colors.text.secondary, fontSize: "14px" }}>{canEdit ? "No knowledge sources yet. Add your first one with the Add FAQ / Tech Note, Scrape URL or Upload document tab." : "No knowledge sources yet."}</p>
          </div>
        ) : (
          <div data-testid="kb-categories">
            {categoryGroups.map((group, i) => {
              const open = openCategories.has(group.name);
              const active = group.sources.filter(src => src.is_active).length;
              const named = group.name !== UNCATEGORIZED;
              const FolderIcon = open ? FolderOpen : Folder;
              return (
                <section key={group.name} data-testid="kb-category" style={{ borderBottom: `1px solid ${colors.border.subtle}` }}
                  onDragOver={e => {
                    if (!canEdit || !e.dataTransfer.types.includes(KB_DRAG_TYPE)) return;
                    e.preventDefault(); e.dataTransfer.dropEffect = "move";
                    if (dragOver !== group.name) setDragOver(group.name);
                  }}
                  onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(d => d === group.name ? null : d); }}
                  onDrop={e => {
                    const id = e.dataTransfer.getData(KB_DRAG_TYPE);
                    setDragOver(null);
                    const src = sources.find(s => s.id === id);
                    if (src && canEdit) { e.preventDefault(); moveSource(src, named ? group.name : ""); }
                  }}>
                  <div onMouseEnter={rowEnter} onMouseLeave={rowLeave}
                    style={{ display: "flex", alignItems: "center",
                      backgroundColor: dragOver === group.name ? `${colors.brand.cyan}1A` : "transparent",
                      outline: dragOver === group.name ? `2px dashed ${colors.brand.cyan}` : "none", outlineOffset: "-4px",
                      transition: "background-color 0.2s ease" }}>
                  <button onClick={() => toggleCategory(group.name)} aria-expanded={open} aria-controls={`kb-category-${i}`}
                    data-testid={`kb-category-toggle-${group.name}`}
                    style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: "10px",
                      padding: named && canEdit ? "14px 8px 14px 20px" : "14px 20px",
                      backgroundColor: "transparent", border: "none", cursor: "pointer", textAlign: "left" }}>
                    <ChevronRight size={16} color={colors.text.secondary}
                      style={{ flexShrink: 0, transition: "transform 0.15s ease", transform: open ? "rotate(90deg)" : "none" }} />
                    <FolderIcon size={17} color={named ? colors.brand.cyan : colors.text.muted} style={{ flexShrink: 0 }} />
                    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                      fontFamily: fonts.heading, fontSize: "14px", fontWeight: 600, color: named ? colors.text.primary : colors.text.secondary }}>
                      {group.name}
                    </span>
                    <span style={{ fontFamily: fonts.mono, fontSize: "11px", color: colors.text.muted, whiteSpace: "nowrap" }}>
                      {group.sources.length} {group.sources.length === 1 ? "entry" : "entries"}
                      {active < group.sources.length ? ` · ${group.sources.length - active} off` : ""}
                    </span>
                  </button>
                  {named && canEdit && (
                    <div style={{ display: "flex", gap: "2px", paddingRight: "14px" }}>
                      <button title="Rename category" aria-label={`Rename category ${group.name}`} data-testid={`kb-category-rename-${group.name}`}
                        onClick={() => setCategoryAction({ mode: "rename", name: group.name, count: group.sources.length })}
                        style={{ background: "none", border: "none", cursor: "pointer", color: colors.text.secondary, padding: "6px", borderRadius: "6px", display: "inline-flex", transition: "color 0.2s ease" }}
                        onMouseEnter={e => e.currentTarget.style.color = colors.brand.cyan}
                        onMouseLeave={e => e.currentTarget.style.color = colors.text.secondary}>
                        <FolderPen size={15} />
                      </button>
                      <button title="Remove category (entries move to Uncategorized)" aria-label={`Remove category ${group.name}`}
                        data-testid={`kb-category-remove-${group.name}`}
                        onClick={() => setCategoryAction({ mode: "remove", name: group.name, count: group.sources.length })}
                        style={{ background: "none", border: "none", cursor: "pointer", color: colors.text.secondary, padding: "6px", borderRadius: "6px", display: "inline-flex", transition: "color 0.2s ease" }}
                        onMouseEnter={e => e.currentTarget.style.color = colors.brand.error}
                        onMouseLeave={e => e.currentTarget.style.color = colors.text.secondary}>
                        <FolderMinus size={15} />
                      </button>
                    </div>
                  )}
                  </div>
                  {open && (
                    <div id={`kb-category-${i}`} style={{ borderTop: `1px solid ${colors.border.faint}`, backgroundColor: colors.bg.base }}>
                      <table style={{ width: "100%", borderCollapse: "collapse" }}>
                        <thead>
                          <tr style={{ borderBottom: `1px solid ${colors.border.subtle}` }}>
                            {["Type", "Title", "Priority", "Active", "Actions"].map(h => (
                              <th key={h} style={T.th}>{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {group.sources.map(source => (
                            <tr key={source.id} style={{ borderBottom: `1px solid ${colors.border.faint}`, transition: "background-color 0.2s ease", cursor: canEdit ? "grab" : "default" }}
                              onMouseEnter={rowEnter} onMouseLeave={rowLeave} data-testid="knowledge-source-row"
                              {...(canEdit ? {
                                draggable: true, title: "Drag onto a category to move it",
                                onDragStart: e => { e.dataTransfer.setData(KB_DRAG_TYPE, source.id); e.dataTransfer.effectAllowed = "move"; },
                                onDragEnd: () => setDragOver(null),
                              } : {})}>
                              <td style={{ padding: "12px 20px" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                  {canEdit && <GripVertical size={14} color={colors.text.muted} aria-hidden="true" />}
                                  <TypeBadge type={source.type} />
                                </div>
                              </td>
                              <td style={{ padding: "12px 20px", fontFamily: fonts.body, fontSize: "13px", color: colors.text.primary, maxWidth: "300px" }}>
                                <div style={{ fontWeight: 500 }}>
                                  {source.title}
                                  {source.parts > 1 && (
                                    <span data-testid="parts-badge" title="Stored and searched as separate parts" style={{
                                      marginLeft: "8px", padding: "1px 6px", borderRadius: "10px", fontSize: "11px",
                                      fontFamily: fonts.mono, color: colors.text.accent, border: `1px solid ${colors.text.accent}55`,
                                    }}>{source.parts} parts</span>
                                  )}
                                </div>
                                {source.url && <div style={{ fontSize: "11px", color: colors.text.secondary, marginTop: "2px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{source.url}</div>}
                              </td>
                              <td style={{ padding: "12px 20px" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                                  <PriorityBadge priority={source.priority || 0} />
                                  {canEdit && <div style={{ display: "flex", flexDirection: "column", gap: "1px" }}>
                                    <button
                                      onClick={() => updatePriority(source.id, Math.min((source.priority || 0) + 1, 2))}
                                      disabled={(source.priority || 0) >= 2}
                                      data-testid="priority-up-btn"
                                      style={{
                                        background: "none", border: "none", cursor: (source.priority || 0) >= 2 ? "default" : "pointer",
                                        color: (source.priority || 0) >= 2 ? colors.border.subtle : colors.text.secondary,
                                        padding: "0", lineHeight: 1,
                                      }}
                                    >
                                      <ChevronUp size={14} />
                                    </button>
                                    <button
                                      onClick={() => updatePriority(source.id, Math.max((source.priority || 0) - 1, 0))}
                                      disabled={(source.priority || 0) <= 0}
                                      data-testid="priority-down-btn"
                                      style={{
                                        background: "none", border: "none", cursor: (source.priority || 0) <= 0 ? "default" : "pointer",
                                        color: (source.priority || 0) <= 0 ? colors.border.subtle : colors.text.secondary,
                                        padding: "0", lineHeight: 1,
                                      }}
                                    >
                                      <ChevronDown size={14} />
                                    </button>
                                  </div>}
                                </div>
                              </td>
                              <td style={{ padding: "12px 20px" }}>
                                {canEdit ? (
                                  <button onClick={() => toggleSource(source.id)} data-testid="toggle-source-btn"
                                    style={{ background: "none", border: "none", cursor: "pointer", color: source.is_active ? colors.brand.success : colors.text.muted, padding: 0 }}>
                                    {source.is_active ? <ToggleRight size={22} /> : <ToggleLeft size={22} />}
                                  </button>
                                ) : (
                                  <span data-testid="source-active-status" style={{ fontFamily: fonts.mono, fontSize: "11px",
                                    color: source.is_active ? colors.brand.success : colors.text.muted }}>{source.is_active ? "ACTIVE" : "OFF"}</span>
                                )}
                              </td>
                              <td style={{ padding: "12px 20px" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                  {!canEdit && (
                                    <button onClick={() => setViewing(source)} data-testid="view-source-btn" title="View" aria-label={`View ${source.title}`}
                                      style={{ background: "none", border: "none", cursor: "pointer", color: colors.text.secondary, padding: "4px", transition: "color 0.2s ease" }}
                                      onMouseEnter={e => e.currentTarget.style.color = colors.brand.cyan}
                                      onMouseLeave={e => e.currentTarget.style.color = colors.text.secondary}>
                                      <Eye size={15} />
                                    </button>
                                  )}
                                  {canEdit && (<>
                                  <MoveMenu source={source} categories={namedCategories} onMove={moveSource} onNew={setMovingToNew} />
                                  <button onClick={() => setEditing(source)} data-testid="edit-source-btn"
                                    style={{ background: "none", border: "none", cursor: "pointer", color: colors.text.secondary, padding: "4px", transition: "color 0.2s ease" }}
                                    onMouseEnter={e => e.currentTarget.style.color = colors.brand.cyan}
                                    onMouseLeave={e => e.currentTarget.style.color = colors.text.secondary}>
                                    <Pencil size={14} />
                                  </button>
                                  <button onClick={() => deleteSource(source.id)} data-testid="delete-source-btn"
                                    style={{ background: "none", border: "none", cursor: "pointer", color: colors.text.secondary, padding: "4px", transition: "color 0.2s ease" }}
                                    onMouseEnter={e => e.currentTarget.style.color = colors.brand.error}
                                    onMouseLeave={e => e.currentTarget.style.color = colors.text.secondary}>
                                    <Trash2 size={15} />
                                  </button>
                                  </>)}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
      )}

      {viewing && <ViewModal source={viewing} onClose={() => setViewing(null)} />}

      {categoryAction && canEdit && (
        <CategoryDialog {...categoryAction} categories={namedCategories} onClose={() => setCategoryAction(null)} onDone={handleCategoryChanged} />
      )}

      {movingToNew && canEdit && (
        <NewCategoryModal source={movingToNew} categories={namedCategories} onClose={() => setMovingToNew(null)} onMove={moveSource} />
      )}

      {/* Edit Modal */}
      {editing && canEdit && (
        <EditModal source={editing} categories={namedCategories} onClose={() => setEditing(null)} onSaved={handleEditSaved} />
      )}
     </div>
    </div>
  );
}
