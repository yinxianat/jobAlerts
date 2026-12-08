"use client";
/**
 * Unsaved-changes guard for the story editor (SB-6). While `dirty`:
 * - closing or reloading the tab shows the browser's own "Leave site?" prompt;
 * - clicking any same-origin link (sidebar, tab bar, Back) opens a dialog instead of leaving.
 * The browser Back button inside the app is not intercepted (see the build report).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button.js";
import Dialog from "@/components/ui/Dialog.js";

/**
 * @param {boolean} dirty
 * @returns {{dialog:any, leave:(href:string) => void, release:() => void}} render `dialog`; `leave`
 *   navigates through the guard; `release` turns the guard off (after a save or delete)
 */
export function useUnsavedGuard(dirty) {
  const router = useRouter();
  const [pending, setPending] = useState(null);
  const activeRef = useRef(dirty);
  useEffect(() => {
    activeRef.current = dirty;
  }, [dirty]);

  useEffect(() => {
    const onBeforeUnload = (e) => {
      if (!activeRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const onClick = (e) => {
      if (!activeRef.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      let url;
      try {
        url = new URL(a.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      setPending(url.pathname + url.search + url.hash);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  // Off until `dirty` changes again (a save makes it false anyway; a delete navigates away).
  const release = useCallback(() => {
    activeRef.current = false;
  }, []);

  const leave = useCallback(
    (href) => {
      if (activeRef.current) setPending(href);
      else router.push(href);
    },
    [router]
  );

  const dialog = (
    <Dialog
      open={pending !== null}
      onClose={() => setPending(null)}
      title="Leave without saving?"
      description="Your changes to this story will be lost."
      actions={
        <>
          <Button variant="secondary" onClick={() => setPending(null)}>
            Keep editing
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              const href = pending;
              release();
              setPending(null);
              router.push(href);
            }}
          >
            Leave
          </Button>
        </>
      }
    />
  );

  return { dialog, leave, release };
}
