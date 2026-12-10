"use client";

import { useState } from "react";
import { Copy, Check } from "lucide-react";

export function VaultCopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={label}
      aria-label={label}
      className="vault-icon-btn"
      style={copied ? { color: "#16a34a", borderColor: "#16a34a" } : undefined}
    >
      {copied ? <Check size={16} /> : <Copy size={16} />}
    </button>
  );
}
