import { useEffect, useRef } from "react";
import {
  Platform,
  type TextInputInstance,
  type TextInputKeyPressEvent,
  useWindowDimensions,
} from "react-native";

// RN Web forwards the browser keydown event. Keep Return for line breaks
// on touch devices and native keyboards.
export function useMessageComposer(sending: boolean, send: () => void) {
  const ref = useRef<TextInputInstance>(null);
  const { width } = useWindowDimensions();
  const desktop =
    width >= 768 &&
    Platform.OS === "web" &&
    typeof window !== "undefined" &&
    window.matchMedia("(pointer: fine)").matches;
  const wasSending = useRef(false);
  useEffect(() => {
    if (desktop && wasSending.current && !sending) ref.current?.focus();
    wasSending.current = sending;
  }, [desktop, sending]);

  function onKeyPress(event: TextInputKeyPressEvent) {
    const key = event.nativeEvent;
    if (
      !desktop ||
      !(key instanceof KeyboardEvent) ||
      key.key !== "Enter" ||
      key.shiftKey ||
      key.isComposing ||
      key.keyCode === 229
    )
      return;
    event.preventDefault();
    if (!sending && !key.repeat) send();
  }
  return { ref, onKeyPress, desktop };
}
