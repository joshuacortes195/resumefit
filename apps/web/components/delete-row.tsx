"use client";

import { useTransition } from "react";
import { Trash2 } from "lucide-react";
import { HoldButton } from "@/components/ui";

// a small bin button for one row in a history list. hold it to delete the row, a quick tap does nothing
export function DeleteRow({ id, action, what }: { id: string; action: (id: string) => Promise<{ ok: boolean }>; what: string }) {
  // true while the delete is running, so the bin can't fire twice
  const [pending, startTransition] = useTransition();

  // the bin is a hold button: the hold fills it and the delete runs when it is full
  return (
    <HoldButton
      label={`Hold to delete this ${what}`}
      disabled={pending}
      onConfirm={() => startTransition(async () => void (await action(id)))}
      wrapClassName="shrink-0"
      className="grid size-11 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-surface hover:text-danger"
    >
      <Trash2 className="size-4" aria-hidden />
    </HoldButton>
  );
}
