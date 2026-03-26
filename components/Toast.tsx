"use client";

import { useEffect } from "react";
import { IconAlertTriangle } from "@tabler/icons-react";

export function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onClose, 3000);
    return () => clearTimeout(timer);
  }, [onClose]);

  return (
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] animate-fade-in">
      <div className="bg-[var(--destructive)] text-white px-4 py-2 rounded-lg shadow-lg flex items-center gap-2 text-sm font-medium">
        <IconAlertTriangle className="w-4 h-4" stroke={2} />
        {message}
      </div>
    </div>
  );
}
