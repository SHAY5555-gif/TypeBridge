import React from "react";

// Shared 24-unit geometry. Tint follows the control in light and dark modes.
function icon(paths) {
  return function Glyph({ size = 24, strokeWidth = 1.8, ...props }) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
        {paths}
      </svg>
    );
  };
}

export const ArrowDownCircle = icon(<><circle cx="12" cy="12" r="9.7" fill="currentColor" fillOpacity=".12"/><path d="M12 6.8v10.3M7.8 13l4.2 4.2 4.2-4.2"/></>);
export const BookOpen = icon(<><path d="M12 6.3c-2.8-2.45-6.2-2.7-9.6-2.1v14.5c3.4-.7 6.8-.35 9.6 2.05 2.8-2.4 6.2-2.75 9.6-2.05V4.2c-3.4-.6-6.8-.35-9.6 2.1Z" fill="currentColor" fillOpacity=".12"/><path d="M12 6.3v14M5.7 8.4q1.7 0 3.3.7M5.7 12q1.7 0 3.3.7" strokeWidth="1.55"/></>);
export const ChevronDown = icon(<><path d="M5 8.7l7 7 7-7"/></>);
export const ClipboardPaste = icon(<><rect x="8.5" y="2.3" width="7" height="4.3" rx="1.55" fill="currentColor" fillOpacity=".12"/><path d="M8 4.6H6a2.6 2.6 0 0 0-2.6 2.6v11.6A2.6 2.6 0 0 0 6 21.4h7.5M16 4.6h.7a2.6 2.6 0 0 1 2.6 2.6v1.1M21.4 14.9H9.2m4.25-4.15L9.2 14.9l4.25 4.15"/></>);
export const Clock = icon(<><circle cx="12" cy="12" r="9.7"/><path d="M12 6.5v5.9l3.8 2.1"/></>);
export const Cloud = icon(<><path d="M7.5 19.2a5.3 5.3 0 0 1-1.2-10.46 6.8 6.8 0 0 1 13.05 1.94 4.55 4.55 0 0 1-2.1 8.52Z" fill="currentColor" fillOpacity=".12"/></>);
export const Code2 = icon(<><path d="M7.3 6.6 2 12l5.3 5.4M16.7 6.6 22 12l-5.3 5.4M14 3.9 10 20.1"/></>);
export const Copy = icon(<><rect x="8.5" y="8.5" width="13" height="13" rx="3" fill="currentColor" fillOpacity=".12"/><path d="M5.6 15.5H5.4a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3h7a3 3 0 0 1 3 3v.2"/></>);
export const Database = icon(<><path d="M4 6c0-4.7 16-4.7 16 0s-16 4.7-16 0Zm0 0v12c0 4.7 16 4.7 16 0V6M4 12c0 4.7 16 4.7 16 0"/></>);
export const Download = icon(<><path d="M3 15.7V18a2.8 2.8 0 0 0 2.8 2.8h12.4A2.8 2.8 0 0 0 21 18v-2.3M12 3v12M6.9 9.9 12 15l5.1-5.1"/></>);
export const Eye = icon(<><path d="M2.2 12c2.6-4.3 5.7-6.6 9.8-6.6s7.2 2.3 9.8 6.6c-2.6 4.3-5.7 6.6-9.8 6.6S4.8 16.3 2.2 12Z"/><circle cx="12" cy="12" r="3.3" fill="currentColor" fillOpacity=".12"/></>);
export const FileText = icon(<><path d="M14 2.5H7.1a2.6 2.6 0 0 0-2.6 2.6v13.8a2.6 2.6 0 0 0 2.6 2.6h9.8a2.6 2.6 0 0 0 2.6-2.6V8Z"/><path d="M13.7 2.9v3.6a1.8 1.8 0 0 0 1.8 1.8h3.6M8.4 12.3h7.2M8.4 16.2h4.3"/></>);
export const Flame = icon(<><path d="M10 2.2c.5 5.2-5.9 7.3-5.9 12.1 0 4.3 3.4 7.3 7.9 7.3s7.9-3 7.9-7.5a8.4 8.4 0 0 0-3.1-6.3c.1 1.8-.7 3-2 3.8C15.6 7.2 13 3.8 10 2.2Z" fill="currentColor" fillOpacity=".12"/><path d="M9.4 20.6c-1.1-2.2.7-4.4 2.6-6.1 1.5 1.9 3.6 3.6 2.6 6.1" strokeWidth="1.55"/></>);
export const Gauge = icon(<><path d="M3.8 18.5a9.7 9.7 0 1 1 16.4 0H3.8Z" fill="currentColor" fillOpacity=".12"/><path d="M11 15.1l5.5-6M12 6.5v1.3M6.1 10.2l.95.95"/><circle cx="11" cy="15.1" r="1.45" fill="currentColor" stroke="none"/></>);
export const Globe = icon(<><circle cx="12" cy="12" r="9.6"/><path d="M2.5 12h19M12 2.4q-7.6 9.6 0 19.2 7.6-9.6 0-19.2Z" strokeWidth="1.55"/></>);
export const Keyboard = icon(<><rect x="1.8" y="5" width="20.4" height="14" rx="3" fill="currentColor" fillOpacity=".12"/><circle cx="5.4" cy="9" r="0.9" fill="currentColor" stroke="none"/><circle cx="5.4" cy="12.1" r="0.9" fill="currentColor" stroke="none"/><circle cx="9.8" cy="9" r="0.9" fill="currentColor" stroke="none"/><circle cx="9.8" cy="12.1" r="0.9" fill="currentColor" stroke="none"/><circle cx="14.2" cy="9" r="0.9" fill="currentColor" stroke="none"/><circle cx="14.2" cy="12.1" r="0.9" fill="currentColor" stroke="none"/><circle cx="18.6" cy="9" r="0.9" fill="currentColor" stroke="none"/><circle cx="18.6" cy="12.1" r="0.9" fill="currentColor" stroke="none"/><path d="M7.7 15.45h8.6" strokeWidth="1.55"/></>);
export const Languages = icon(<><path d="M2.4 6h11.4M8 3v3M11.6 6c-.65 4.5-4.05 8.8-9 11.2M4.5 9.6c1.25 2.7 3.2 4.7 6.1 6.3M12.2 21l4.8-11 4.8 11M14 17.1h6"/></>);
export const Link2 = icon(<><path d="M9.6 7 13 3.6a5.25 5.25 0 0 1 7.4 7.4L17 14.4m-2.6 2.6L11 20.4A5.25 5.25 0 0 1 3.6 13L7 9.6m1.4 6L15.6 8.4"/></>);
export const LogOut = icon(<><path d="M11.5 3H6.3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3h5.2M10 12h11.3m-4.4-4.4 4.4 4.4-4.4 4.4"/></>);
export const Mail = icon(<><rect x="2.3" y="4.5" width="19.4" height="15" rx="3.4" fill="currentColor" fillOpacity=".12"/><path d="M3.7 6.4 10.4 12a2.5 2.5 0 0 0 3.2 0l6.7-5.6"/></>);
export const MessageSquare = icon(<><path d="M9 19.6h7.2a5.2 5.2 0 0 0 5.2-5.2V9a5.2 5.2 0 0 0-5.2-5.2H7.8A5.2 5.2 0 0 0 2.6 9v5c0 1.7.56 2.7 1.55 3.85l-.68 3.38Z" fill="currentColor" fillOpacity=".12"/><path d="M7 9.5h10M7 13.4h6.4"/></>);
export const Mic = icon(<><rect x="8.3" y="2.3" width="7.4" height="12.8" rx="3.7" fill="currentColor" fillOpacity=".12"/><path d="M4.6 10.7v.6a7.4 7.4 0 0 0 14.8 0v-.6M12 18.7v2.8M9 21.5h6"/></>);
export const Monitor = icon(<><rect x="2.2" y="3.9" width="19.6" height="13.2" rx="3" fill="currentColor" fillOpacity=".12"/><path d="M12 17.5v3M8.3 20.5h7.4"/></>);
export const Moon = icon(<><path d="M20.8 14.4A9.4 9.4 0 0 1 9.6 3.2a9.4 9.4 0 1 0 11.2 11.2Z" fill="currentColor" fillOpacity=".12"/></>);
export const Pause = icon(<><rect x="5" y="3.5" width="5.1" height="17" rx="1.9" fill="currentColor" stroke="none"/><rect x="13.9" y="3.5" width="5.1" height="17" rx="1.9" fill="currentColor" stroke="none"/></>);
export const Pin = icon(<><path d="M8 3.2h8L15.4 10l3.3 4.3v1.5H5.3v-1.5L8.6 10Z" fill="currentColor" fillOpacity=".12"/><path d="M12 15.8v5.8M7 3.2h10"/></>);
export const Play = icon(<><path d="M6 5.1c0-1.65 1.52-2.53 2.95-1.67l11 6.94a1.86 1.86 0 0 1 0 3.26l-11 6.94C7.52 21.43 6 20.55 6 18.9Z" fill="currentColor" stroke="none"/></>);
export const Plus = icon(<><path d="M12 4v16M4 12h16"/></>);
export const RefreshCw = icon(<><path d="M4 11.1a8 8 0 0 1 13.9-4.5L20.5 9m0-5v5h-5M20 12.9a8 8 0 0 1-13.9 4.5L3.5 15m0 5v-5h5"/></>);
export const RotateCcw = icon(<><path d="M3 4.4v5.4h5.4M3.3 9.5A9.1 9.1 0 1 1 4 16.7"/></>);
export const ScanSearch = icon(<><path d="M3 8V6a3 3 0 0 1 3-3h2m8 0h2a3 3 0 0 1 3 3v2m0 8v2a3 3 0 0 1-3 3h-2M8 21H6a3 3 0 0 1-3-3v-2M14.6 14.6l2.2 2.2"/><circle cx="11.4" cy="11.4" r="4.3" fill="currentColor" fillOpacity=".12"/></>);
export const Search = icon(<><circle cx="10.6" cy="10.5" r="7.8"/><path d="M16.5 16.3l5.1 5.1"/></>);
export const Send = icon(<><path d="M21.3 3.85 16.15 20.2q-.55 1.65-1.75.3l-4.3-6.6-6.6-4.3q-1.35-1.2.3-1.75l16.35-5.15q1.7-.55 1.15 1.15Z" fill="currentColor" fillOpacity=".12"/><path d="M10.2 13.8 20.6 3.4"/></>);
export const ShieldCheck = icon(<><path d="M12 2.1c2.75 1.9 5.6 2.9 8.3 3.6v5.1c0 5.8-4.8 9.6-8.3 11.1-3.5-1.5-8.3-5.3-8.3-11.1V5.7c2.7-.7 5.55-1.7 8.3-3.6Z" fill="currentColor" fillOpacity=".12"/><path d="m8.4 11.8 2.5 2.5 4.8-5.1"/></>);
export const Sliders = icon(<><path d="M2.5 6H6m5 0h10.5m-19 6H13m5 0h3.5m-19 6H6m5 0h10.5"/><circle cx="8.5" cy="6" r="2.45" fill="currentColor" fillOpacity=".12"/><circle cx="15.5" cy="12" r="2.45" fill="currentColor" fillOpacity=".12"/><circle cx="8.5" cy="18" r="2.45" fill="currentColor" fillOpacity=".12"/></>);
export const Smartphone = icon(<><rect x="5.3" y="2.1" width="13.4" height="19.8" rx="3.2" fill="currentColor" fillOpacity=".12"/><path d="M10.4 18.5h3.2M10 2.4h4"/></>);
export const Sparkles = icon(<><path d="M10 4.6c.85 5.95 2.55 7.65 8.5 8.5-5.95.85-7.65 2.55-8.5 8.5-.85-5.95-2.55-7.65-8.5-8.5 5.95-.85 7.65-2.55 8.5-8.5Z" fill="currentColor" fillOpacity=".12"/><path d="M18.6 2.35v5.9m-2.95-2.95h5.9"/></>);
export const Square = icon(<><rect x="4.2" y="4.2" width="15.6" height="15.6" rx="3.8" fill="currentColor" stroke="none"/></>);
export const Sun = icon(<><circle cx="12" cy="12" r="4.65" fill="currentColor" fillOpacity=".12"/><path d="M12 1.9v2m0 16.2v2M1.9 12h2m16.2 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"/></>);
export const Trash2 = icon(<><path d="M3.1 5.7h17.8M9 5.5V4.2a1.9 1.9 0 0 1 1.9-1.9h2.2A1.9 1.9 0 0 1 15 4.2v1.3M5.6 6.3l.7 12.4a2.8 2.8 0 0 0 2.8 2.7h5.8a2.8 2.8 0 0 0 2.8-2.7l.7-12.4M10 10.2v6.9M14 10.2v6.9"/></>);
export const Undo2 = icon(<><path d="M8.5 4.2 2.8 9.9l5.7 5.7M3 9.9h10.9c4.9 0 7.3 2.8 7.3 7.1v2.4"/></>);
export const Upload = icon(<><path d="M3 15.7V18a2.8 2.8 0 0 0 2.8 2.8h12.4A2.8 2.8 0 0 0 21 18v-2.3M12 15V3M6.9 8.1 12 3l5.1 5.1"/></>);
export const X = icon(<><path d="M5.4 5.4l13.2 13.2m0-13.2L5.4 18.6"/></>);
export const Waveform = icon(<><path d="M2.5 10.5v3M6.3 6v12M10.1 2.5v19M13.9 8v8M17.7 5.5v13M21.5 10v4"/></>);
export const Settings = icon(<><path d="M10.8 2h2.4c.7 0 1.1.4 1.35 1.1l.52 1.56 1.85 1.07 1.73-.33q1.05-.3 1.62.67l1.18 2.05q.57 1-.19 1.82l-1.15 1.28v1.77l1.15 1.22q.76.8.19 1.8l-1.18 2.05q-.57 1-1.62.73l-1.73-.42-1.85 1.01-.52 1.54Q14.25 22 13.2 22h-2.4q-1.05 0-1.35-1.08l-.52-1.54-1.85-1.01-1.73.42q-1.05.27-1.62-.73l-1.18-2.05q-.57-1 .19-1.8l1.15-1.22v-1.77L2.74 9.94q-.76-.82-.19-1.82l1.18-2.05q.57-.97 1.62-.67l1.73.33 1.85-1.07.52-1.56Q9.8 2 10.8 2Z" fill="currentColor" fillOpacity=".12" strokeWidth="1.55"/><circle cx="12" cy="12" r="3.55"/></>);
export const User = icon(<><circle cx="12" cy="7.1" r="4.45" fill="currentColor" fillOpacity=".12"/><path d="M3.85 20.8c.2-4.3 3.2-6.5 8.15-6.5s7.95 2.2 8.15 6.5"/></>);
export const Devices = icon(<><path d="M11 17H5.1a2.9 2.9 0 0 1-2.9-2.9v-8A2.9 2.9 0 0 1 5.1 3.2h11.2a3 3 0 0 1 2.9 2.5M6.2 20.5h4.7M9 17v3.5"/><rect x="14" y="8.5" width="7.9" height="12.8" rx="2" fill="currentColor" fillOpacity=".12"/><circle cx="18" cy="18.55" r="0.9" fill="currentColor" stroke="none"/></>);
export const Microphone = icon(<><rect x="7.75" y="1.7" width="8.5" height="14" rx="4.25" fill="currentColor" stroke="none"/><path d="M4.6 10.7v.6a7.4 7.4 0 0 0 14.8 0v-.6M12 18.7v2.8M9 21.5h6"/></>);
export const Snippets = icon(<><path d="M7.6 7.3a5 5 0 0 1 4.9-4.8h4a5 5 0 0 1 5 5v4a5 5 0 0 1-4.8 4.9"/><rect x="2.5" y="7.6" width="13.9" height="13.9" rx="4" fill="currentColor" fillOpacity=".12"/><path d="M9.5 10.8v7.5m-3-5.5v3.5m6-3.5v3.5" strokeWidth="1.55"/></>);
export const Meeting = icon(<><circle cx="9" cy="8" r="3.8"/><path d="M2.4 20q.3-5.7 6.6-5.7t6.6 5.7M15.7 4.6a3.7 3.7 0 0 1 0 7.1M17.4 14.8q4.1.85 4.2 5.2"/></>);
export const Note = icon(<><path d="M20.8 14.5V7A3.8 3.8 0 0 0 17 3.2H7A3.8 3.8 0 0 0 3.2 7v10A3.8 3.8 0 0 0 7 20.8h7.5Z" fill="currentColor" fillOpacity=".12"/><path d="M14.1 20.6v-3.7a2.8 2.8 0 0 1 2.8-2.8h3.7M7.3 8.2h9.4M7.3 12.1h4.3"/></>);
export const Live = icon(<><rect x="2.2" y="4.1" width="19.6" height="15.8" rx="4" fill="currentColor" fillOpacity=".12"/><path d="M5.6 10.4v3.2M8.8 8v8M12 10.4v3.2M15 10h3.4M15 14h2.1" strokeWidth="1.55"/></>);
export const History = icon(<><path d="M2.8 4.6v5.1h5.1M3.1 9.4a9.4 9.4 0 1 1 .7 7.2M12 6.9v5.4l3.5 2.2"/></>);
export const Key = icon(<><path d="M10.2 11.1a6 6 0 1 1 3 3l-2.6 2.6H8.1v2.5L6 21.3H2.7v-3.2Z" fill="currentColor" fillOpacity=".12"/><circle cx="16.75" cy="7.3" r="1.2" fill="currentColor" stroke="none"/></>);
export const ArrowLeft = icon(<><path d="M15.5 4.5 8 12l7.5 7.5"/></>);
export const Check = icon(<><path d="M3.8 12.3l5.5 5.5L20.2 6.9"/></>);
export const Filter = icon(<><path d="M2.5 6H6m5 0h10.5m-19 6H13m5 0h3.5m-19 6H6m5 0h10.5"/><circle cx="8.5" cy="6" r="2.45" fill="currentColor" fillOpacity=".12"/><circle cx="15.5" cy="12" r="2.45" fill="currentColor" fillOpacity=".12"/><circle cx="8.5" cy="18" r="2.45" fill="currentColor" fillOpacity=".12"/></>);
export const Volume = icon(<><path d="M3 9h3.5l5-4.3v14.6l-5-4.3H3Z" fill="currentColor" fillOpacity=".12"/><path d="M15.3 8.7a4.8 4.8 0 0 1 0 6.6M18.4 5.6a9.1 9.1 0 0 1 0 12.8"/></>);
export const Edit = icon(<><path d="M3.1 20.9l1.25-5.45L16.1 3.7a2.65 2.65 0 0 1 3.75 0l.45.45a2.65 2.65 0 0 1 0 3.75L8.55 19.65Z" fill="currentColor" fillOpacity=".12"/><path d="M14.2 5.6l4.2 4.2M4.8 15.3l3.9 3.9"/></>);
export const Floating = icon(<><rect x="1.9" y="7" width="20.2" height="10" rx="5" fill="currentColor" fillOpacity=".12"/><path d="M7 11v2m3.3-3.9v5.8m3.4-4.6v3.4M17 11v2" strokeWidth="1.55"/></>);
