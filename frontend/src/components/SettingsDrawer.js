"use client";

import { useState } from "react";
import { X } from "lucide-react";

export default function SettingsDrawer({ open, onClose, onSaveKeys, statusInfo }) {
  const [openaiKey, setOpenaiKey] = useState("");
  const [geminiKey, setGeminiKey] = useState("");
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveKeys({
        openai_api_key: openaiKey,
        gemini_api_key: geminiKey,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="panel-title">
          <span>Optional API Key Settings</span>
          <button type="button" className="btn-flat" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <p style={{ fontSize: "12px", color: "#555555" }}>
          Zero API keys are required. Leave both fields blank to stay on local fallback mode.
        </p>

        <div className="banner-pill">
          {statusInfo?.banner_text || "API key not set — using local fallback"}
        </div>

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <label style={{ fontSize: "12px", fontWeight: 600 }}>
            OpenAI API Key (Optional)
            <input
              type="password"
              className="input-wire"
              style={{ width: "100%", marginTop: "4px" }}
              placeholder="sk-... (optional)"
              value={openaiKey}
              onChange={(e) => setOpenaiKey(e.target.value)}
            />
          </label>

          <label style={{ fontSize: "12px", fontWeight: 600 }}>
            Gemini API Key (Optional)
            <input
              type="password"
              className="input-wire"
              style={{ width: "100%", marginTop: "4px" }}
              placeholder="AIza... (optional)"
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
            />
          </label>

          <div style={{ display: "flex", gap: "8px", marginTop: "6px" }}>
            <button type="submit" className="btn-flat active" disabled={saving}>
              {saving ? "Saving..." : "Save & Apply"}
            </button>
            <button
              type="button"
              className="btn-flat"
              onClick={() => {
                setOpenaiKey("");
                setGeminiKey("");
                onSaveKeys({ openai_api_key: "", gemini_api_key: "" });
              }}
            >
              Clear (Use Local Fallback)
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}