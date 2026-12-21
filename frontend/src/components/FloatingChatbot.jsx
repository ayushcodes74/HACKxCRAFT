import React from "react";

function MicSvg({ size = 18 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" x2="12" y1="19" y2="22" />
    </svg>
  );
}

export default function FloatingChatbot({ open = false, onOpen }) {
  return (
    <div className="chatbot-dock">
      <button
        type="button"
        className="chatbot-fab"
        onClick={() => onOpen?.()}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Open Voice AI Assistant"
      >
        <span>
          <MicSvg size={18} />
        </span>
        <span className="fab-label">Voice AI (EN/HI)</span>
      </button>
    </div>
  );
}
