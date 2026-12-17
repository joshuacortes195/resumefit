"use client";

import { useEffect } from "react";
import { installInteractions } from "@/components/ui";

// turns on the press pulse, toggle squash and magnetic buttons for every page. runs once in the browser
export function InteractionsBoot() {
  // installs the listeners on mount and takes them off again on unmount
  useEffect(() => installInteractions(), []);
  return null;
}
