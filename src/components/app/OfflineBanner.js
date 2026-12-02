"use client";
/**
 * Offline banner (UX §4.6): "You're offline. Changes won't save until you
 * reconnect." CareerPlans has no offline queue (plan §25 E17).
 */
import { useEffect, useRef, useState } from "react";
import { useOnline } from "#lib/client/hooks.js";
import Icon from "@/components/ui/icons.js";

export default function OfflineBanner() {
  const online = useOnline();
  const [backOnline, setBackOnline] = useState(false);
  const wasOffline = useRef(false);
  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
      return undefined;
    }
    if (!wasOffline.current) return undefined;
    wasOffline.current = false;
    queueMicrotask(() => setBackOnline(true));
    const t = setTimeout(() => setBackOnline(false), 2500);
    return () => clearTimeout(t);
  }, [online]);
  if (online && !backOnline) return null;
  return (
    <div role="status" className={`sticky top-0 z-40 flex min-h-9 items-center gap-2 px-4 py-1.5 text-[14px] ${online ? "bg-success-soft text-success" : "bg-warning-soft text-text"}`}>
      <Icon name={online ? "check" : "wifiOff"} size={18} className={online ? "" : "text-warning"} />
      <p className="min-w-0">{online ? "Back online." : "You're offline. Changes won't save until you reconnect."}</p>
    </div>
  );
}
