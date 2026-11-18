"use client";

import { useEffect, useState } from "react";
import { getEnhancementApi } from "@/lib/api";
import type { ProcessingModeOption } from "@/types/enhancement";

/**
 * The processing modes the backend offers right now, with availability.
 * Empty in demo mode and while loading; null if the backend could not be asked.
 */
export function useProcessingModes(): ProcessingModeOption[] | null {
  const [modes, setModes] = useState<ProcessingModeOption[] | null>([]);

  useEffect(() => {
    let current = true;
    getEnhancementApi()
      .listModes()
      .then((result) => current && setModes(result))
      .catch(() => current && setModes(null));
    return () => {
      current = false;
    };
  }, []);

  return modes;
}
